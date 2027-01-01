import 'dotenv/config';
import express from 'express';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import {
  registerLineWebhookRoute,
  registerLineApiRoutes,
  requireVerifiedFirebaseUser,
} from './server/lineOa.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function detectImageMimeFromBytes(buf: Buffer): string | null {
  if (buf.length < 16) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // HEIC / HEIF (ISO BMFF "ftyp" box at offset 4)
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (
      brand === 'heic' ||
      brand === 'heix' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'mif1' ||
      brand === 'msf1' ||
      brand === 'heif'
    ) {
      return brand === 'mif1' || brand === 'msf1' || brand === 'heif' ? 'image/heif' : 'image/heic';
    }
  }
  return null;
}

function parseValidatedScanImage(
  rawInput: string,
  requestedMimeRaw: unknown
): { ok: true; base64Data: string; mimeType: string; approxBytes: number } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  const dataUrlMatch = trimmed.match(/^data:([^;,]+)(?:;[^;,]+)*;base64,(.+)$/i);
  const base64Data = (dataUrlMatch ? dataUrlMatch[2] : trimmed).replace(/\s+/g, '');

  if (!base64Data || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
    return {
      ok: false,
      error: 'รูปแบบข้อมูลรูปภาพไม่ถูกต้อง กรุณาถ่ายภาพหรือเลือกรูปใหม่อีกครั้ง',
    };
  }

  const approxBytes = Math.floor((base64Data.length * 3) / 4);
  if (approxBytes < 100 || approxBytes > 8 * 1024 * 1024) {
    return {
      ok: false,
      error: 'ขนาดไฟล์ภาพไม่เหมาะสม (ต้องไม่เกิน 8MB)',
    };
  }

  const buf = Buffer.from(base64Data, 'base64');
  if (buf.length < 100 || buf.length > 8 * 1024 * 1024) {
    return {
      ok: false,
      error: 'ขนาดไฟล์ภาพไม่เหมาะสม (ต้องไม่เกิน 8MB)',
    };
  }

  const detectedMime = detectImageMimeFromBytes(buf);
  if (!detectedMime) {
    return {
      ok: false,
      error: 'ไฟล์ที่ส่งมาไม่ใช่รูปภาพที่รองรับ (รองรับ JPEG, PNG, WEBP, HEIC)',
    };
  }

  const requestedMime = (
    (typeof requestedMimeRaw === 'string' && requestedMimeRaw.trim()) ||
    (dataUrlMatch ? dataUrlMatch[1] : '') ||
    detectedMime
  ).toLowerCase();

  const normalizedRequested = requestedMime === 'image/jpg' ? 'image/jpeg' : requestedMime;
  if (normalizedRequested && !ALLOWED_MIME_TYPES.has(normalizedRequested)) {
    return {
      ok: false,
      error: 'ประเภทไฟล์ภาพไม่รองรับ (รองรับเฉพาะ JPEG, PNG, WEBP, HEIC)',
    };
  }

  return {
    ok: true,
    base64Data,
    mimeType: detectedMime,
    approxBytes: buf.length,
  };
}

function createSlidingRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message: string;
}): express.RequestHandler {
  const hits = new Map<string, number[]>();
  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);

    if (hits.size > 2000) {
      for (const [k, stamps] of hits.entries()) {
        if (stamps.length === 0 || stamps[stamps.length - 1] <= cutoff) {
          hits.delete(k);
        }
      }
    }

    const prev = (hits.get(ip) || []).filter((ts) => ts > cutoff);
    if (prev.length >= options.maxRequests) {
      res.status(429).json({
        ok: false,
        error: options.message,
      });
      return;
    }
    prev.push(now);
    hits.set(ip, prev);
    next();
  };
}

interface RawBoundingBox {
  ymin?: number;
  xmin?: number;
  ymax?: number;
  xmax?: number;
}

type NormalizedBox = {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
};

type ScanSourceType =
  | 'thai_id_card'
  | 'driver_license'
  | 'passport'
  | 'other_id'
  | 'document'
  | 'chat_or_text'
  | 'portrait_photo';

interface RawScanResult {
  isRelevant?: boolean;
  isThaiNationalId?: boolean;
  sourceType?: string;
  sourceLabelTh?: string;
  idNumberRaw?: string;
  idNumber?: string;
  fullNameTh?: string;
  dateOfBirthText?: string;
  dateOfBirthIso?: string;
  expiryDateText?: string;
  expiryDateIso?: string;
  isLifetime?: boolean;
  addressTh?: string;
  phone?: string;
  occupation?: string;
  income?: string;
  confidenceNoteTh?: string;
  cardOrientationDeg?: number;
  cardBox?: RawBoundingBox;
  faceBox?: RawBoundingBox;
  headBox?: RawBoundingBox;
  unreadableReason?: string;
}

let cachedGeminiClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server');
  }
  if (cachedGeminiClient && cachedGeminiClient.apiKey === apiKey) {
    return cachedGeminiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      timeout: 38000,
    },
  });
  cachedGeminiClient = { apiKey, client };
  return client;
}

function cleanThaiIdDigits(raw?: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 13);
}

function isValidThaiMod11(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * (13 - i);
  }
  const check = (11 - (sum % 11)) % 10;
  return check === Number(digits[12]);
}

function isValidIsoDate(val?: string, opts?: { mustBePast?: boolean }): string {
  const s = String(val || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    return '';
  }
  if (opts?.mustBePast) {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    if (s > todayIso || now.getFullYear() - y > 115) return '';
  }
  return s;
}

function normalizeWhitespace(val?: string, maxLen = 500): string {
  return String(val || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanPhoneDigits(raw?: string): string {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  const normalized = digits.startsWith('+66') ? `0${digits.slice(3)}` : digits.replace(/\D/g, '');
  const onlyDigits = normalized.replace(/\D/g, '');
  if (onlyDigits.length >= 9 && onlyDigits.length <= 10 && onlyDigits.startsWith('0')) {
    return onlyDigits;
  }
  return '';
}

function cleanIncomeDigits(raw?: string): string {
  const s = String(raw || '').replace(/,/g, '').replace(/\.\d+/, '');
  const match = s.match(/\d{4,8}/);
  if (!match) return '';
  const val = Number(match[0]);
  if (!Number.isFinite(val) || val < 1000 || val > 50_000_000) return '';
  return String(val);
}

function normalizeSourceType(raw?: string, isThaiNationalId?: boolean): ScanSourceType {
  const val = String(raw || '').trim().toLowerCase();
  if (
    val === 'thai_id_card' ||
    val === 'driver_license' ||
    val === 'passport' ||
    val === 'other_id' ||
    val === 'document' ||
    val === 'chat_or_text' ||
    val === 'portrait_photo'
  ) {
    return val;
  }
  return isThaiNationalId ? 'thai_id_card' : 'document';
}

function defaultSourceLabelTh(sourceType: ScanSourceType): string {
  switch (sourceType) {
    case 'thai_id_card':
      return 'บัตรประจำตัวประชาชนไทย';
    case 'driver_license':
      return 'ใบขับขี่';
    case 'passport':
      return 'หนังสือเดินทาง (Passport)';
    case 'other_id':
      return 'บัตรประจำตัว / เอกสารราชการ';
    case 'chat_or_text':
      return 'แชท LINE / ข้อความข้อมูลลูกค้า';
    case 'portrait_photo':
      return 'รูปถ่ายบุคคล';
    default:
      return 'เอกสาร / ข้อมูลลูกค้า';
  }
}

function cleanVehicleSerial(raw?: string, maxLen = 60): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\r\n\t\s]+/g, '')
    .replace(/[^A-Z0-9\-/.*_]/g, '')
    .slice(0, maxLen);
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function getErrorStatus(error: unknown): number {
  if (!error || typeof error !== 'object') return 0;
  const errObj = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  const candidate = Number(errObj.status ?? errObj.statusCode ?? errObj.code);
  return Number.isFinite(candidate) ? candidate : 0;
}

function isTransientError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : '';
  return (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('econnreset') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('internal') ||
    msg.includes('503') ||
    msg.includes('500')
  );
}

const ID_SCAN_SYSTEM_INSTRUCTION = [
  'You are an ultra-accurate Thai customer identity & document extraction AI bot for motorcycle leasing.',
  'You extract structured customer details AND exact human portrait coordinates from ANY relevant source:',
  '- Thai National ID cards (physical, angled/skewed, B&W photocopies, mild glare, shadows, stickers, or ThaiD app screenshots)',
  '- Thai Driver Licenses, Passports, Government/Employee/Student IDs, Alien/Work cards',
  '- House registrations (ทะเบียนบ้าน), utility bills, contracts, salary slips, application forms',
  '- LINE/Facebook chat screenshots, business cards, handwritten notes, or raw pasted Thai/English text',
  '- Standalone human portrait photos / selfies (extract faceBox & headBox accurately even with NO text)',
  'CRITICAL Accuracy Rules:',
  '- Read EVERY legible field carefully without guessing or hallucinating; return "" ONLY for fields genuinely absent or completely illegible.',
  '- sourceType: classify accurately as thai_id_card, driver_license, passport, other_id, document, chat_or_text, or portrait_photo.',
  '- sourceLabelTh: short natural Thai label for the detected source.',
  '- idNumberRaw: Copy the EXACT printed 13-digit ID string including spaces/dashes first (e.g. "1 1002 00345 67 8"). Do NOT confuse with laser serial on back or phone numbers.',
  '- idNumber: Strip spaces/dashes to 13 digits only. Double-check visually ambiguous digits (0/8, 1/7, 3/8, 5/6, 2/7, 4/9, 6/8) AND verify the Thai Mod-11 check digit!',
  '- fullNameTh: Exact Thai title + first + last name printed on the card (e.g. "น.ส. สกาวเดือน อินคง"), NEVER the registrar signature at the bottom in parentheses. Check every Thai vowel and tone mark carefully. Use English name only if no Thai name exists.',
  '- dateOfBirthText: Copy the EXACT printed Date of Birth text first (e.g. "8 มี.ค. 2525" or "8 Mar. 1982"). On Thai ID cards, cross-check BOTH the Thai line ("เกิดวันที่") AND English line ("Date of Birth") — NEVER use Issue Date ("วันออกบัตร")!',
  '- dateOfBirthIso: Convert dateOfBirthText accurately to Gregorian YYYY-MM-DD (BE year - 543; keep CE year as-is).',
  '- expiryDateText: Copy the EXACT printed Expiry Date text (e.g. "7 ม.ค. 2573" or "ตลอดชีพ"). Cross-check BOTH Thai ("วันบัตรหมดอายุ") AND English ("Date of Expiry") — NEVER use Issue Date ("วันออกบัตร")!',
  '- expiryDateIso & isLifetime: "ตลอดชีพ" -> isLifetime=true, expiryDateIso=""; else Gregorian YYYY-MM-DD (BE - 543).',
  '- addressTh: Exact clean single-line Thai address (บ้านเลขที่ หมู่ ซอย ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด) without trailing dates or signatures.',
  '- phone: Thai phone number digits only (9-10 digits starting with 0) if present.',
  '- occupation: Short Thai occupation / role if present.',
  '- income: Monthly income numeric digits only if present.',
  '- confidenceNoteTh: Brief 1-sentence Thai note summarizing what was read and flagging any blurry digit/character to double-check.',
  '- cardOrientationDeg: 0, 90, 180, or 270 clockwise degrees needed to rotate the input image so the main text/face is upright left-to-right.',
  '- cardBox: 0-1000 {ymin,xmin,ymax,xmax} tightly framing the physical card/document edges in the INPUT orientation (omit if pure text or full-frame photo).',
  '- faceBox: 0-1000 {ymin,xmin,ymax,xmax} in the INPUT orientation framing ONLY the clearest SOLID real human portrait photo (head + hair + shoulders). On Thai National ID cards this is ALWAYS the solid photo in the bottom-right corner — NEVER the faded translucent ghost watermark in the center, NEVER the Garuda emblem, NEVER the chip!',
  '- headBox: 0-1000 {ymin,xmin,ymax,xmax} in the INPUT orientation framing tightly from top edge of hair to bottom of chin inside faceBox.',
  '- isRelevant: true if the image/text has ANY useful customer data OR a clear human portrait photo; false ONLY if totally unrelated/blank.',
].join('\n');

const BOUNDING_BOX_SCHEMA = {
  type: 'object',
  properties: {
    ymin: { type: 'number', description: '0-1000 top' },
    xmin: { type: 'number', description: '0-1000 left' },
    ymax: { type: 'number', description: '0-1000 bottom' },
    xmax: { type: 'number', description: '0-1000 right' },
  },
  required: ['ymin', 'xmin', 'ymax', 'xmax'],
};

const ID_SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isRelevant: { type: 'boolean' },
    isThaiNationalId: { type: 'boolean' },
    sourceType: {
      type: 'string',
      enum: [
        'thai_id_card',
        'driver_license',
        'passport',
        'other_id',
        'document',
        'chat_or_text',
        'portrait_photo',
      ],
    },
    sourceLabelTh: { type: 'string' },
    idNumberRaw: { type: 'string', description: 'Exact printed ID text with spaces/dashes before stripping' },
    idNumber: { type: 'string', description: '13 digits only or empty if not found/obscured' },
    fullNameTh: { type: 'string', description: 'Exact title + first + last name (exclude registrar signature)' },
    dateOfBirthText: { type: 'string', description: 'Exact printed DOB text (cross-checked Thai & English)' },
    dateOfBirthIso: { type: 'string', description: 'YYYY-MM-DD (Gregorian, BE - 543) or empty' },
    expiryDateText: { type: 'string', description: 'Exact printed expiry text or ตลอดชีพ' },
    expiryDateIso: { type: 'string', description: 'YYYY-MM-DD (Gregorian) or empty if lifetime/absent' },
    isLifetime: { type: 'boolean' },
    addressTh: { type: 'string' },
    phone: { type: 'string', description: 'Digits only e.g. 0891234567 or empty' },
    occupation: { type: 'string' },
    income: { type: 'string', description: 'Numeric monthly income string or empty' },
    confidenceNoteTh: { type: 'string' },
    cardOrientationDeg: {
      type: 'integer',
      description: '0, 90, 180, or 270 clockwise degrees to make image upright',
    },
    cardBox: BOUNDING_BOX_SCHEMA,
    faceBox: BOUNDING_BOX_SCHEMA,
    headBox: BOUNDING_BOX_SCHEMA,
    unreadableReason: { type: 'string', description: 'Short Thai reason only if unreadable' },
  },
  required: ['isRelevant', 'sourceType', 'idNumber', 'fullNameTh', 'cardOrientationDeg'],
};

interface RawVehicleBarcodeResult {
  isReadable?: boolean;
  engineNumber?: string;
  chassisNumber?: string;
  detectedBarcodeText?: string;
  confidenceNote?: string;
  unreadableReason?: string;
}

const VEHICLE_BARCODE_SYSTEM_INSTRUCTION = [
  'Fast motorcycle VIN / Chassis / Engine Number & Barcode extractor (crate stickers, frame plates, crankcases, registration books).',
  'Read BOTH 1D/2D barcodes and printed/stamped text accurately.',
  'Rules:',
  '- chassisNumber: Frame/VIN serial (often 17 chars like MLH..., MH3..., LWB..., or labeled VIN/FRAME/CHASSIS/F/N/เลขถัง).',
  '- engineNumber: Engine serial (e.g. JA14E-0123456, KF40E0012345, or labeled ENGINE/ENG.NO/E/N/เลขเครื่อง).',
  '- detectedBarcodeText: Raw primary barcode string if unlabeled.',
  '- Return ONLY uppercase alphanumeric plus - or / if inside serial (no labels/spaces). Distinguish 0/O, 1/I, 5/S, 8/B, 2/Z.',
  '- Set isReadable=false ONLY if no serial or barcode is readable.',
].join('\n');

const VEHICLE_BARCODE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isReadable: {
      type: 'boolean',
      description: 'True if at least one barcode, engine number, or chassis/VIN number is readable.',
    },
    engineNumber: {
      type: 'string',
      description: 'Extracted motorcycle engine number (เลขเครื่อง), uppercase without spaces, or empty string if not present.',
    },
    chassisNumber: {
      type: 'string',
      description: 'Extracted motorcycle chassis / frame / VIN number (เลขถัง/เลขตัวถัง), uppercase without spaces, or empty string if not present.',
    },
    detectedBarcodeText: {
      type: 'string',
      description: 'Raw decoded text from the clearest barcode in the image if unlabeled.',
    },
    confidenceNote: {
      type: 'string',
      description: 'Brief Thai note describing what was detected (e.g. อ่านจากสติ๊กเกอร์บาร์โค้ดคู่).',
    },
    unreadableReason: {
      type: 'string',
      description: 'Short Thai explanation if the barcode/serial text cannot be read clearly.',
    },
  },
  required: ['isReadable', 'engineNumber', 'chassisNumber'],
};

const THAI_MONTH_MAP: Record<string, string> = {
  'ม.ค.': '01',
  'มกราคม': '01',
  'ก.พ.': '02',
  'กุมภาพันธ์': '02',
  'มี.ค.': '03',
  'มีนาคม': '03',
  'เม.ย.': '04',
  'เมษายน': '04',
  'พ.ค.': '05',
  'พฤษภาคม': '05',
  'มิ.ย.': '06',
  'มิถุนายน': '06',
  'ก.ค.': '07',
  'กรกฎาคม': '07',
  'ส.ค.': '08',
  'สิงหาคม': '08',
  'ก.ย.': '09',
  'กันยายน': '09',
  'ต.ค.': '10',
  'ตุลาคม': '10',
  'พ.ย.': '11',
  'พฤศจิกายน': '11',
  'ธ.ค.': '12',
  'ธันวาคม': '12',
};

const ENG_MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const THAI_NUMERAL_TO_ARABIC: Record<string, string> = {
  '๐': '0',
  '๑': '1',
  '๒': '2',
  '๓': '3',
  '๔': '4',
  '๕': '5',
  '๖': '6',
  '๗': '7',
  '๘': '8',
  '๙': '9',
};

function parseFlexibleDateFallback(rawDate?: string, opts?: { mustBePast?: boolean }): string {
  const s = normalizeWhitespace(rawDate, 100).replace(/[๐-๙]/g, (c) => THAI_NUMERAL_TO_ARABIC[c] ?? c);
  if (!s) return '';

  // 1) Exact ISO YYYY-MM-DD (or BE year YYYY-MM-DD)
  const isoMatch = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    let y = Number(isoMatch[1]);
    if (y >= 2400 && y <= 2699) y -= 543;
    const candidate = `${y}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    const valid = isValidIsoDate(candidate, opts);
    if (valid) return valid;
  }

  // 2) Numeric DD/MM/YYYY or DD-MM-YYYY
  const slashMatch = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  if (slashMatch) {
    let y = Number(slashMatch[3]);
    if (y >= 2400 && y <= 2699) y -= 543;
    const candidate = `${y}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
    const valid = isValidIsoDate(candidate, opts);
    if (valid) return valid;
  }

  // 3) English date (e.g. "8 Mar. 1982", "22 Feb 2022")
  const engMatch = s.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?\s*,?\s*((?:19|20)\d{2})\b/);
  if (engMatch) {
    const mm = ENG_MONTH_MAP[engMatch[2].toLowerCase()];
    if (mm) {
      const candidate = `${engMatch[3]}-${mm}-${engMatch[1].padStart(2, '0')}`;
      const valid = isValidIsoDate(candidate, opts);
      if (valid) return valid;
    }
  }

  // 4) Thai BE date (e.g. "8 มี.ค. 2525", "7 มกราคม 2573")
  const yearMatch = s.match(/(24\d{2}|25\d{2}|26\d{2})/);
  if (!yearMatch) return '';
  const beYear = Number(yearMatch[1]);
  const ceYear = beYear - 543;
  if (ceYear < 1900 || ceYear > 2150) return '';

  let month = '';
  for (const [label, mm] of Object.entries(THAI_MONTH_MAP)) {
    const bare = label.replace(/\.$/, '');
    if (s.includes(label) || (bare.length >= 3 && s.includes(bare))) {
      month = mm;
      break;
    }
  }
  if (!month) return '';

  const dayMatch = s.match(/(?:^|\s)(\d{1,2})(?=\s)/);
  const dayNum = dayMatch ? Math.min(31, Math.max(1, Number(dayMatch[1]))) : 1;
  return isValidIsoDate(`${ceYear}-${month}-${String(dayNum).padStart(2, '0')}`, opts);
}

function normalizeCardOrientation(rawDeg?: unknown): 0 | 90 | 180 | 270 {
  const n = Number(rawDeg);
  if (!Number.isFinite(n)) return 0;
  const mod = ((Math.round(n / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

function sanitizeBox(raw?: RawBoundingBox | null, minSize = 30, allowFull = false): NormalizedBox | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const ymin = Number(raw.ymin);
  const xmin = Number(raw.xmin);
  const ymax = Number(raw.ymax);
  const xmax = Number(raw.xmax);
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return undefined;
  }
  const cymin = Math.max(0, Math.min(1000, Math.round(ymin)));
  const cxmin = Math.max(0, Math.min(1000, Math.round(xmin)));
  const cymax = Math.max(0, Math.min(1000, Math.round(ymax)));
  const cxmax = Math.max(0, Math.min(1000, Math.round(xmax)));
  const h = cymax - cymin;
  const w = cxmax - cxmin;
  if (h < minSize || w < minSize) return undefined;
  if (!allowFull && h > 920 && w > 920) return undefined;
  return { ymin: cymin, xmin: cxmin, ymax: cymax, xmax: cxmax };
}

function rotateBoxClockwise(box: NormalizedBox, deg: 0 | 90 | 180 | 270): NormalizedBox {
  if (deg === 0) return { ...box };
  if (deg === 90) {
    return {
      ymin: box.xmin,
      xmin: 1000 - box.ymax,
      ymax: box.xmax,
      xmax: 1000 - box.ymin,
    };
  }
  if (deg === 180) {
    return {
      ymin: 1000 - box.ymax,
      xmin: 1000 - box.xmax,
      ymax: 1000 - box.ymin,
      xmax: 1000 - box.xmin,
    };
  }
  // 270 clockwise
  return {
    ymin: 1000 - box.xmax,
    xmin: box.ymin,
    ymax: 1000 - box.xmin,
    xmax: box.ymax,
  };
}

function refineDocumentGeometry(
  parsed: RawScanResult,
  sourceType: ScanSourceType
): {
  cardOrientationDeg: 0 | 90 | 180 | 270;
  cardBox?: NormalizedBox;
  faceBox?: NormalizedBox;
  headBox?: NormalizedBox;
  faceBoxSource: 'ai' | 'template' | 'none';
} {
  const deg = normalizeCardOrientation(parsed.cardOrientationDeg);
  const invDeg = ((360 - deg) % 360) as 0 | 90 | 180 | 270;

  const isThaiIdCard = sourceType === 'thai_id_card';
  const rawCardBox = sanitizeBox(parsed.cardBox, 80, true);
  // Allow full portrait frames for standalone photos/selfies
  const rawFaceBox = sanitizeBox(parsed.faceBox, 14, !isThaiIdCard);
  const rawHeadBox = sanitizeBox(parsed.headBox, 10, !isThaiIdCard);

  const uCard = rawCardBox ? rotateBoxClockwise(rawCardBox, deg) : undefined;
  let uFace = rawFaceBox ? rotateBoxClockwise(rawFaceBox, deg) : undefined;
  let uHead = rawHeadBox ? rotateBoxClockwise(rawHeadBox, deg) : undefined;
  let faceBoxSource: 'ai' | 'template' | 'none' = uFace ? 'ai' : 'none';

  // Non-destructive Thai National ID check:
  // TRUST AI's actual faceBox on tilted/photocopied/screenshot cards!
  // Only reject obvious ghost-watermark / wrong-side hallucinations or fall back if AI missed faceBox completely.
  if (isThaiIdCard && uCard) {
    const cardW = uCard.xmax - uCard.xmin;
    const cardH = uCard.ymax - uCard.ymin;
    const cardAspect = cardH > 0 ? cardW / cardH : 0;
    const looksLikeFlatThaiCard =
      cardW >= 100 && cardH >= 65 && Math.max(cardW, cardH) >= 150 && cardAspect >= 1.25 && cardAspect <= 1.98;

    const tmpl: NormalizedBox = {
      xmin: Math.round(uCard.xmin + cardW * 0.742),
      xmax: Math.round(uCard.xmin + cardW * 0.982),
      ymin: Math.round(uCard.ymin + cardH * 0.468),
      ymax: Math.round(uCard.ymin + cardH * 0.922),
    };

    const isClearlyWrongSide = (b: NormalizedBox): boolean => {
      const cx = (b.xmin + b.xmax) / 2;
      const cy = (b.ymin + b.ymax) / 2;
      const bw = b.xmax - b.xmin;
      const bh = b.ymax - b.ymin;
      // Reject ghost watermark / left half / top header / giant whole-card box
      return (
        cx < uCard.xmin + cardW * 0.56 ||
        cx > uCard.xmax + cardW * 0.08 ||
        cy < uCard.ymin + cardH * 0.25 ||
        cy > uCard.ymax + cardH * 0.08 ||
        bw > cardW * 0.44 ||
        bh > cardH * 0.72
      );
    };

    if (!uFace && looksLikeFlatThaiCard) {
      uFace = tmpl;
      faceBoxSource = 'template';
    } else if (uFace && looksLikeFlatThaiCard && isClearlyWrongSide(uFace)) {
      uFace = tmpl;
      faceBoxSource = 'template';
      if (uHead && isClearlyWrongSide(uHead)) {
        uHead = undefined;
      }
    }
  }

  // Ensure headBox stays consistent inside faceBox
  if (uFace && uHead) {
    const hcx = (uHead.xmin + uHead.xmax) / 2;
    const hcy = (uHead.ymin + uHead.ymax) / 2;
    const hw = uHead.xmax - uHead.xmin;
    const fw = uFace.xmax - uFace.xmin;
    const insideFace =
      hcx >= uFace.xmin - 24 &&
      hcx <= uFace.xmax + 24 &&
      hcy >= uFace.ymin - 24 &&
      hcy <= uFace.ymax + 24 &&
      hw <= fw * 1.15;
    if (!insideFace) {
      uHead = undefined;
    }
  }

  return {
    cardOrientationDeg: deg,
    cardBox: rawCardBox,
    faceBox: uFace ? sanitizeBox(rotateBoxClockwise(uFace, invDeg), 14, !isThaiIdCard) : undefined,
    headBox: uHead ? sanitizeBox(rotateBoxClockwise(uHead, invDeg), 10, !isThaiIdCard) : undefined,
    faceBoxSource: uFace ? faceBoxSource : 'none',
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
    next();
  });

  // LINE Webhook MUST be registered before global express.json() so HMAC-SHA256
  // verification reads exact untouched raw request bytes.
  registerLineWebhookRoute(app);

  // Allow larger 12MB JSON payloads only on image-upload endpoints; keep all other JSON routes tighter.
  const imageJsonParser = express.json({ limit: '12mb' });
  app.use(
    ['/api/scan-id-card', '/api/refine-id-face', '/api/scan-vehicle-barcode', '/api/line/send-document'],
    imageJsonParser
  );
  app.use(express.json({ limit: '1mb' }));

  registerLineApiRoutes(app);

  const scanRateLimiter = createSlidingRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 40,
    message: 'มีการสแกนภาพถี่เกินไปชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
  });

  const requireScanAuth: express.RequestHandler = (req, res, next) => {
    const authHeader = req.get('authorization') || '';
    if (!/^Bearer\s+\S+/i.test(authHeader)) {
      res.status(401).json({
        ok: false,
        authRequired: true,
        error: 'กรุณาเข้าสู่ระบบ Google เพื่อใช้งานบอท AI สแกนเอกสารและรูปภาพ',
      });
      return;
    }
    return requireVerifiedFirebaseUser(req, res, next);
  };

  app.post('/api/scan-id-card', scanRateLimiter, requireScanAuth, async (req, res) => {
    const reqStart = Date.now();
    try {
      const body = (req.body || {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
        rawText?: unknown;
      };

      const rawTextInput =
        typeof body.rawText === 'string' ? body.rawText.trim().slice(0, 4000) : '';
      const hasImage = typeof body.imageBase64 === 'string' && Boolean(body.imageBase64.trim());

      if (!hasImage && !rawTextInput) {
        res.status(400).json({
          ok: false,
          error: 'กรุณาแนบรูปภาพหรือวางข้อความข้อมูลลูกค้าเพื่อให้บอท AI วิเคราะห์',
        });
        return;
      }

      let base64Data = '';
      let mimeType = '';
      let approxBytes = 0;

      if (hasImage) {
        const validatedImage = parseValidatedScanImage(body.imageBase64 as string, body.mimeType);
        if (validatedImage.ok === false) {
          res.status(400).json({
            ok: false,
            error: validatedImage.error,
          });
          return;
        }
        base64Data = validatedImage.base64Data;
        mimeType = validatedImage.mimeType;
        approxBytes = validatedImage.approxBytes;
      }

      const ai = getGeminiClient();

      const promptParts: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      if (hasImage) {
        promptParts.push({
          type: 'image',
          mime_type: mimeType,
          data: base64Data,
        });
      }

      const instructionText = hasImage
        ? rawTextInput
          ? `วิเคราะห์ภาพนี้ร่วมกับข้อความเพิ่มเติมต่อไปนี้ เพื่อดึงข้อมูลลูกค้า (ชื่อ, เลข 13 หลัก, วันเกิด, อายุ/วันหมดอายุ, ที่อยู่, เบอร์โทร, อาชีพ, รายได้) และตำแหน่งภาพบุคคล (cardOrientationDeg, cardBox, faceBox, headBox) ส่งกลับเป็น JSON:\n"""\n${rawTextInput}\n"""`
          : 'วิเคราะห์ภาพนี้ไม่ว่าจะเป็นบัตรประชาชนไทย ใบขับขี่ พาสปอร์ต ทะเบียนบ้าน แคปแชท LINE เอกสารอื่น หรือรูปถ่ายบุคคล ดึงข้อมูลลูกค้าทั้งหมดที่เห็นและตำแหน่ง cardOrientationDeg, cardBox, faceBox, headBox ส่งกลับเป็น JSON'
        : `แยกข้อมูลลูกค้าจากข้อความต่อไปนี้ (ชื่อ-นามสกุล, เลขบัตรประชาชน 13 หลัก, วันเกิด ค.ศ., วันหมดอายุ, ที่อยู่, เบอร์โทร, อาชีพ, รายได้) ส่งกลับเป็น JSON:\n"""\n${rawTextInput}\n"""`;

      promptParts.push({
        type: 'text',
        text: instructionText,
      });

      const invokeIdScanModel = (
        model: 'gemini-helium' | 'gemini-3.5-flash-lite',
        thinkingLevel: 'high' | 'medium' | 'low' | 'minimal',
        extraHint?: string
      ) =>
        ai.interactions.create({
          model,
          input: extraHint
            ? [
                ...promptParts,
                {
                  type: 'text',
                  text: extraHint,
                },
              ]
            : promptParts,
          system_instruction: ID_SCAN_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: thinkingLevel },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ID_SCAN_RESPONSE_SCHEMA,
          },
          store: false,
        });

      const parseScanResult = (rawOutput?: string): RawScanResult | null => {
        const raw = (rawOutput || '').trim();
        if (!raw) return null;
        try {
          return JSON.parse(extractJsonText(raw)) as RawScanResult;
        } catch {
          return null;
        }
      };

      let usedModel: 'gemini-helium' | 'gemini-3.5-flash-lite' = 'gemini-helium';
      let parsed: RawScanResult | null = null;

      try {
        const interaction = await invokeIdScanModel('gemini-helium', 'medium');
        parsed = parseScanResult(interaction.output_text);
      } catch (firstErr) {
        if (!isTransientError(firstErr) && getErrorStatus(firstErr) !== 404) {
          throw firstErr;
        }
        if (Date.now() - reqStart > 22000) {
          throw firstErr;
        }
      }

      // Retry with fast fallback model if first call failed OR returned empty/unparseable JSON
      if (!parsed && Date.now() - reqStart <= 25000) {
        await new Promise((r) => setTimeout(r, 250));
        try {
          usedModel = 'gemini-3.5-flash-lite';
          const fallbackInteraction = await invokeIdScanModel('gemini-3.5-flash-lite', 'minimal');
          parsed = parseScanResult(fallbackInteraction.output_text);
        } catch (secondErr) {
          if (!isTransientError(secondErr) && getErrorStatus(secondErr) !== 404) {
            throw secondErr;
          }
          // One final helium-low retry if still under budget
          if (Date.now() - reqStart <= 26000) {
            await new Promise((r) => setTimeout(r, 300));
            usedModel = 'gemini-helium';
            const thirdInteraction = await invokeIdScanModel('gemini-helium', 'low');
            parsed = parseScanResult(thirdInteraction.output_text);
          } else {
            throw secondErr;
          }
        }
      }

      if (!parsed) {
        res.status(502).json({
          ok: false,
          error: 'ไม่สามารถอ่านรูปแบบผลลัพธ์จากบอท AI ได้ กรุณาลองใหม่อีกครั้ง',
        });
        return;
      }

      const pickIdDigits = (r: RawScanResult): string => {
        const fromClean = cleanThaiIdDigits(r.idNumber);
        const fromRaw = cleanThaiIdDigits(r.idNumberRaw);
        if (isValidThaiMod11(fromClean)) return fromClean;
        if (isValidThaiMod11(fromRaw)) return fromRaw;
        return fromClean.length >= fromRaw.length ? fromClean : fromRaw;
      };

      const pickDobIso = (r: RawScanResult): string => {
        const fromText = parseFlexibleDateFallback(r.dateOfBirthText, { mustBePast: true });
        const fromIso =
          isValidIsoDate(r.dateOfBirthIso, { mustBePast: true }) ||
          parseFlexibleDateFallback(r.dateOfBirthIso, { mustBePast: true });
        // Prefer deterministic conversion of raw printed text (avoids BE->CE arithmetic hallucination)
        return fromText || fromIso;
      };

      const pickExpiryIso = (r: RawScanResult): string => {
        if (r.isLifetime || /ตลอดชีพ/.test(String(r.expiryDateText || ''))) return '';
        const fromText = parseFlexibleDateFallback(r.expiryDateText);
        const fromIso =
          isValidIsoDate(r.expiryDateIso) || parseFlexibleDateFallback(r.expiryDateIso);
        return fromText || fromIso;
      };

      let sourceType = normalizeSourceType(parsed.sourceType, parsed.isThaiNationalId);
      let idNumber = pickIdDigits(parsed);
      let fullNameTh = normalizeWhitespace(parsed.fullNameTh, 200);
      let dateOfBirthIso = pickDobIso(parsed);
      let expiryDateIso = pickExpiryIso(parsed);
      let isLifetime = Boolean(parsed.isLifetime) || /ตลอดชีพ/.test(String(parsed.expiryDateText || ''));
      let addressTh = normalizeWhitespace(parsed.addressTh, 500);
      let phone = cleanPhoneDigits(parsed.phone);
      let occupation = normalizeWhitespace(parsed.occupation, 120);
      let income = cleanIncomeDigits(parsed.income);
      let confidenceNoteTh = normalizeWhitespace(parsed.confidenceNoteTh, 240);

      // Targeted high-reasoning verification pass ONLY when Thai ID card came back incomplete or failed Mod-11
      const needsVerificationPass =
        hasImage &&
        sourceType === 'thai_id_card' &&
        Date.now() - reqStart < 15000 &&
        (!isValidThaiMod11(idNumber) || !fullNameTh || !dateOfBirthIso || !addressTh);

      if (needsVerificationPass) {
        try {
          const issues: string[] = [];
          if (!isValidThaiMod11(idNumber)) issues.push('เลขประจำตัวประชาชน 13 หลักยังไม่ผ่านสูตร Mod-11 โปรดอ่านทีละหลักซ้ำอย่างละเอียด');
          if (!fullNameTh) issues.push('ชื่อ-นามสกุลภาษาไทยยังไม่พบ');
          if (!dateOfBirthIso) issues.push('วันเกิดยังไม่พบ โปรดอ่านทั้งบรรทัดไทยและอังกฤษ');
          if (!addressTh) issues.push('ที่อยู่ตามบัตรยังไม่พบ');

          const verifyInteraction = await invokeIdScanModel(
            'gemini-helium',
            'high',
            `ตรวจสอบซ้ำเฉพาะจุดที่ยังไม่ครบหรืออาจคลาดเคลื่อน: ${issues.join(' / ')} โดยเทียบเลขบัตร วันเกิด วันหมดอายุ และที่อยู่ใหม่อีกครั้งให้แม่นยำที่สุด`
          );
          const verified = parseScanResult(verifyInteraction.output_text);
          if (verified) {
            const vId = pickIdDigits(verified);
            if (
              (isValidThaiMod11(vId) && !isValidThaiMod11(idNumber)) ||
              (!idNumber && vId.length >= 6) ||
              (vId.length === 13 && idNumber.length < 13)
            ) {
              idNumber = vId;
            }
            const vName = normalizeWhitespace(verified.fullNameTh, 200);
            if (vName && (!fullNameTh || vName.length > fullNameTh.length + 2)) {
              fullNameTh = vName;
            }
            const vDob = pickDobIso(verified);
            if (vDob && !dateOfBirthIso) {
              dateOfBirthIso = vDob;
            }
            const vExp = pickExpiryIso(verified);
            if (vExp && !expiryDateIso && !isLifetime) {
              expiryDateIso = vExp;
            }
            if (verified.isLifetime) {
              isLifetime = true;
              expiryDateIso = '';
            }
            const vAddr = normalizeWhitespace(verified.addressTh, 500);
            if (vAddr && (!addressTh || vAddr.length > addressTh.length + 4)) {
              addressTh = vAddr;
            }
            if (!phone) phone = cleanPhoneDigits(verified.phone);
            if (!occupation) occupation = normalizeWhitespace(verified.occupation, 120);
            if (!income) income = cleanIncomeDigits(verified.income);
            if (verified.faceBox && !parsed.faceBox) {
              parsed.faceBox = verified.faceBox;
            }
            if (verified.headBox && !parsed.headBox) {
              parsed.headBox = verified.headBox;
            }
            if (verified.cardBox && !parsed.cardBox) {
              parsed.cardBox = verified.cardBox;
            }
            if (!parsed.cardOrientationDeg && verified.cardOrientationDeg) {
              parsed.cardOrientationDeg = verified.cardOrientationDeg;
            }
            const vNote = normalizeWhitespace(verified.confidenceNoteTh, 240);
            if (vNote) confidenceNoteTh = vNote;
            sourceType = normalizeSourceType(verified.sourceType || parsed.sourceType, verified.isThaiNationalId ?? parsed.isThaiNationalId);
          }
        } catch (verifyErr) {
          console.warn(
            '[scan-id-card] verify pass skipped:',
            verifyErr instanceof Error ? verifyErr.message : String(verifyErr)
          );
        }
      }

      const sourceLabelTh =
        normalizeWhitespace(parsed.sourceLabelTh, 80) || defaultSourceLabelTh(sourceType);
      const idNumberValid = isValidThaiMod11(idNumber);

      const geometry = hasImage
        ? refineDocumentGeometry(parsed, sourceType)
        : { cardOrientationDeg: 0 as const, faceBoxSource: 'none' as const };

      const hasAnyUsefulText =
        idNumber.length >= 4 ||
        Boolean(fullNameTh) ||
        Boolean(addressTh) ||
        Boolean(dateOfBirthIso) ||
        Boolean(phone) ||
        Boolean(occupation) ||
        Boolean(income);
      const hasPortrait = hasImage && Boolean(geometry.faceBox);

      if (parsed.isRelevant === false && !hasAnyUsefulText && !hasPortrait) {
        res.status(422).json({
          ok: false,
          error:
            normalizeWhitespace(parsed.unreadableReason, 240) ||
            'ไม่พบข้อมูลลูกค้าหรือใบหน้าบุคคลที่ชัดเจนในภาพ/ข้อความนี้ กรุณาลองภาพที่สว่างและชัดเจนขึ้น',
        });
        return;
      }

      if (!hasAnyUsefulText && !hasPortrait) {
        res.status(422).json({
          ok: false,
          error:
            normalizeWhitespace(parsed.unreadableReason, 240) ||
            'ไม่สามารถดึงข้อมูลจากภาพ/ข้อความได้ กรุณาลองกดปุ่ม "เร่งความชัด" หรือส่งภาพที่ใกล้ขึ้น',
        });
        return;
      }

      console.log(
        `[scan-id-card] OK in ${Date.now() - reqStart}ms via ${usedModel} type=${sourceType} (${Math.round(approxBytes / 1024)}KB, idOk=${idNumberValid}, rot=${geometry.cardOrientationDeg}${needsVerificationPass ? ', verified' : ''}${geometry.cardBox ? ', cardBox' : ''}${geometry.faceBox ? `, face=${geometry.faceBoxSource}` : ''}${geometry.headBox ? ', headBox' : ''})`
      );

      res.json({
        ok: true,
        data: {
          sourceType,
          sourceLabelTh,
          idNumber,
          idNumberValid,
          fullNameTh,
          dateOfBirthIso,
          expiryDateIso,
          isLifetime,
          addressTh,
          ...(phone ? { phone } : {}),
          ...(occupation ? { occupation } : {}),
          ...(income ? { income } : {}),
          ...(confidenceNoteTh ? { confidenceNoteTh } : {}),
          cardOrientationDeg: geometry.cardOrientationDeg,
          faceBoxSource: geometry.faceBoxSource,
          ...(geometry.cardBox ? { cardBox: geometry.cardBox } : {}),
          ...(geometry.faceBox ? { faceBox: geometry.faceBox } : {}),
          ...(geometry.headBox ? { headBox: geometry.headBox } : {}),
        },
      });
    } catch (error) {
      const status = getErrorStatus(error);
      const rawMessage = error instanceof Error ? error.message : String(error);
      console.error(
        `[scan-id-card] ERROR after ${Date.now() - reqStart}ms (status=${status}):`,
        rawMessage
      );

      let httpStatus = 500;
      let msg = 'เกิดข้อผิดพลาดในการวิเคราะห์ข้อมูลด้วยบอท AI กรุณาลองใหม่อีกครั้ง';

      if (rawMessage.includes('GEMINI_API_KEY') || status === 401 || status === 403) {
        httpStatus = 503;
        msg = 'ระบบบอท AI ยังไม่ได้ตั้งค่าคีย์บริการในเซิร์ฟเวอร์ กรุณาตรวจสอบใน Settings > Secrets';
      } else if (status === 429) {
        httpStatus = 429;
        msg = 'ขณะนี้มีผู้ใช้งานบอท AI จำนวนมากชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง';
      } else if (status === 404 || status === 502) {
        httpStatus = 502;
        msg = 'ไม่พบบริการโมเดลวิเคราะห์ภาพ กรุณาลองใหม่อีกครั้ง';
      } else if (status === 503 || rawMessage.toLowerCase().includes('unavailable')) {
        httpStatus = 503;
        msg = 'ระบบวิเคราะห์ภาพมีผู้ใช้งานหนาแน่นชั่วคราว กรุณาลองใหม่อีกครั้ง';
      } else if (
        (error instanceof Error && error.name === 'AbortError') ||
        rawMessage.toLowerCase().includes('timeout') ||
        rawMessage.toLowerCase().includes('timed out') ||
        rawMessage.toLowerCase().includes('aborted')
      ) {
        httpStatus = 504;
        msg = 'การประมวลผลใช้เวลานานเกินกำหนด กรุณาลองใหม่อีกครั้งหรือเช็กสัญญาณอินเทอร์เน็ต';
      }

      res.status(httpStatus).json({ ok: false, error: msg });
    }
  });

  const FACE_POINT_SCHEMA = {
    type: 'object',
    properties: {
      x: { type: 'number', description: '0-1000 horizontal point' },
      y: { type: 'number', description: '0-1000 vertical point' },
    },
    required: ['x', 'y'],
  };

  const ID_FACE_REFINE_SCHEMA = {
    type: 'object',
    properties: {
      hasFace: { type: 'boolean' },
      portraitBox: BOUNDING_BOX_SCHEMA,
      headBox: BOUNDING_BOX_SCHEMA,
      leftEye: FACE_POINT_SCHEMA,
      rightEye: FACE_POINT_SCHEMA,
    },
    required: ['hasFace', 'portraitBox', 'headBox'],
  };

  interface RawRefineFaceResult {
    hasFace?: boolean;
    portraitBox?: RawBoundingBox;
    headBox?: RawBoundingBox;
    leftEye?: { x?: number; y?: number };
    rightEye?: { x?: number; y?: number };
  }

  app.post('/api/refine-id-face', scanRateLimiter, requireScanAuth, async (req, res) => {
    const reqStart = Date.now();
    try {
      const body = (req.body || {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
      };

      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ ok: false, error: 'ไม่พบรูปภาพสำหรับตรวจจับใบหน้า' });
        return;
      }

      const validatedImage = parseValidatedScanImage(body.imageBase64, body.mimeType);
      if (validatedImage.ok === false) {
        res.status(400).json({ ok: false, error: validatedImage.error });
        return;
      }

      const { base64Data, mimeType } = validatedImage;
      const ai = getGeminiClient();

      const callRefine = (
        model: 'gemini-helium' | 'gemini-3.5-flash-lite',
        level: 'medium' | 'low' | 'minimal'
      ) =>
        ai.interactions.create({
          model,
          input: [
            {
              type: 'image',
              mime_type: mimeType,
              data: base64Data,
            },
            {
              type: 'text',
              text: 'Locate exact portraitBox, headBox (hair crown to chin), leftEye, and rightEye of the clearest solid human portrait face in 0-1000 JSON.',
            },
          ],
          system_instruction: [
            'You are a precision portrait-crop localizer for Thai ID cards, driver licenses, passports, documents, screenshots, and standalone human portraits.',
            'Rules:',
            '- hasFace: true if a clear SOLID real human portrait photo/face is present (strictly ignore translucent ghost watermarks, Garuda emblems, background text, or laser digits).',
            '- headBox: Tight 0-1000 {ymin,xmin,ymax,xmax} enclosing ONLY the person head from top edge of hair/crown to bottom of chin, outer ear/hair left-to-right.',
            '- portraitBox: Exact 0-1000 {ymin,xmin,ymax,xmax} framing the person head, neck, and shoulders cleanly inside the photo rectangle (exclude surrounding ID card text, white border margins, or laser numbers).',
            '- leftEye: 0-1000 {x,y} center of the eye on the viewer left side.',
            '- rightEye: 0-1000 {x,y} center of the eye on the viewer right side.',
          ].join('\n'),
          generation_config: { thinking_level: level },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ID_FACE_REFINE_SCHEMA,
          },
          store: false,
        });

      const parseRefine = (raw?: string): RawRefineFaceResult | null => {
        const s = (raw || '').trim();
        if (!s) return null;
        try {
          return JSON.parse(extractJsonText(s)) as RawRefineFaceResult;
        } catch {
          return null;
        }
      };

      let parsed: RawRefineFaceResult | null = null;
      try {
        const r1 = await callRefine('gemini-helium', 'medium');
        parsed = parseRefine(r1.output_text);
      } catch (firstErr) {
        if (!isTransientError(firstErr) && getErrorStatus(firstErr) !== 404) {
          throw firstErr;
        }
      }

      if (!parsed && Date.now() - reqStart <= 18000) {
        const r2 = await callRefine('gemini-3.5-flash-lite', 'minimal');
        parsed = parseRefine(r2.output_text);
      }

      if (!parsed || parsed.hasFace === false) {
        res.json({ ok: true, data: { hasFace: false } });
        return;
      }

      const portraitBox = sanitizeBox(parsed.portraitBox, 30, true);
      const headBox = sanitizeBox(parsed.headBox, 18, false);
      if (!portraitBox && !headBox) {
        res.json({ ok: true, data: { hasFace: false } });
        return;
      }

      let rollDeg = 0;
      let eyeMidpoint: { x: number; y: number } | undefined;
      const lx = Number(parsed.leftEye?.x);
      const ly = Number(parsed.leftEye?.y);
      const rx = Number(parsed.rightEye?.x);
      const ry = Number(parsed.rightEye?.y);
      if (
        Number.isFinite(lx) &&
        Number.isFinite(ly) &&
        Number.isFinite(rx) &&
        Number.isFinite(ry) &&
        rx - lx >= 24 &&
        lx >= 0 &&
        rx <= 1000 &&
        ly >= 0 &&
        ly <= 1000 &&
        ry >= 0 &&
        ry <= 1000
      ) {
        eyeMidpoint = {
          x: Math.round((lx + rx) / 2),
          y: Math.round((ly + ry) / 2),
        };
        const angle = -Math.atan2(ry - ly, rx - lx) * (180 / Math.PI);
        if (Math.abs(angle) >= 1.0 && Math.abs(angle) <= 20) {
          rollDeg = Math.round(angle * 10) / 10;
        }
      }

      console.log(
        `[refine-id-face] OK in ${Date.now() - reqStart}ms (roll=${rollDeg}deg${eyeMidpoint ? ', eyes' : ''}${portraitBox ? ', portraitBox' : ''}${headBox ? ', headBox' : ''})`
      );

      res.json({
        ok: true,
        data: {
          hasFace: true,
          ...(portraitBox ? { portraitBox } : {}),
          ...(headBox ? { headBox } : {}),
          ...(eyeMidpoint ? { eyeMidpoint } : {}),
          rollDeg,
        },
      });
    } catch (error) {
      const status = getErrorStatus(error);
      const rawMessage = error instanceof Error ? error.message : String(error);
      console.warn(
        `[refine-id-face] fallback after ${Date.now() - reqStart}ms (status=${status}): ${rawMessage}`
      );
      res.status(status === 429 ? 429 : 200).json({
        ok: false,
        error: 'ไม่สามารถปรับกรอบใบหน้าอัตโนมัติได้',
      });
    }
  });

  app.post('/api/scan-vehicle-barcode', scanRateLimiter, requireScanAuth, async (req, res) => {
    const reqStart = Date.now();
    try {
      const body = (req.body || {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
        scanTarget?: unknown;
      };

      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({
          ok: false,
          error: 'ไม่พบข้อมูลรูปภาพสำหรับสแกน กรุณาถ่ายภาพหรือเลือกรูปใหม่อีกครั้ง',
        });
        return;
      }

      const validatedImage = parseValidatedScanImage(body.imageBase64, body.mimeType);
      if (validatedImage.ok === false) {
        res.status(400).json({
          ok: false,
          error: validatedImage.error,
        });
        return;
      }

      const { base64Data, mimeType, approxBytes } = validatedImage;

      const scanTarget =
        body.scanTarget === 'engine' || body.scanTarget === 'chassis' ? body.scanTarget : 'both';
      const targetHint =
        scanTarget === 'engine'
          ? 'ผู้ใช้กำลังต้องการอ่านเลขเครื่อง (Engine No.) เป็นหลัก แต่ถ้าเห็นเลขถังด้วยให้ส่งกลับมาด้วย'
          : scanTarget === 'chassis'
          ? 'ผู้ใช้กำลังต้องการอ่านเลขถัง / VIN (Chassis/Frame No.) เป็นหลัก แต่ถ้าเห็นเลขเครื่องด้วยให้ส่งกลับมาด้วย'
          : 'อ่านทั้งเลขเครื่อง (Engine No.) และเลขถัง (Chassis/Frame/VIN No.) ที่พบในภาพนี้';

      const ai = getGeminiClient();

      const callModel = (
        model: 'gemini-3.5-flash-lite' | 'gemini-helium',
        level: 'minimal' | 'low'
      ) =>
        ai.interactions.create({
          model,
          input: [
            {
              type: 'image',
              mime_type: mimeType,
              data: base64Data,
            },
            {
              type: 'text',
              text: `${targetHint} แล้วส่งกลับเป็น JSON ตามสคีมา`,
            },
          ],
          system_instruction: VEHICLE_BARCODE_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: level },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VEHICLE_BARCODE_RESPONSE_SCHEMA,
          },
          store: false,
        });

      let interaction;
      try {
        interaction = await callModel('gemini-3.5-flash-lite', 'minimal');
      } catch (firstErr) {
        if (!isTransientError(firstErr) && getErrorStatus(firstErr) !== 404) {
          throw firstErr;
        }
        if (Date.now() - reqStart > 12000) {
          throw firstErr;
        }
        await new Promise((r) => setTimeout(r, 300));
        interaction = await callModel('gemini-helium', 'low');
      }

      const rawText = (interaction.output_text || '').trim();
      if (!rawText) {
        res.status(502).json({
          ok: false,
          error: 'ระบบวิเคราะห์ภาพไม่ได้ส่งผลลัพธ์กลับมา กรุณาลองใหม่อีกครั้ง',
        });
        return;
      }

      let parsed: RawVehicleBarcodeResult;
      try {
        parsed = JSON.parse(extractJsonText(rawText)) as RawVehicleBarcodeResult;
      } catch {
        res.status(502).json({
          ok: false,
          error: 'ไม่สามารถอ่านรูปแบบผลลัพธ์จากระบบวิเคราะห์ภาพได้ กรุณาลองใหม่อีกครั้ง',
        });
        return;
      }

      let engineNumber = cleanVehicleSerial(parsed.engineNumber, 60);
      let chassisNumber = cleanVehicleSerial(parsed.chassisNumber, 60);
      const detectedBarcodeText = cleanVehicleSerial(parsed.detectedBarcodeText, 60);

      if (!engineNumber && !chassisNumber && detectedBarcodeText) {
        if (scanTarget === 'engine') {
          engineNumber = detectedBarcodeText;
        } else if (scanTarget === 'chassis') {
          chassisNumber = detectedBarcodeText;
        } else if (detectedBarcodeText.length >= 16) {
          chassisNumber = detectedBarcodeText;
        } else {
          engineNumber = detectedBarcodeText;
        }
      }

      if (!parsed.isReadable && !engineNumber && !chassisNumber && !detectedBarcodeText) {
        res.status(422).json({
          ok: false,
          error:
            normalizeWhitespace(parsed.unreadableReason, 240) ||
            'ไม่พบบาร์โค้ด หรือตัวอักษรเลขเครื่อง/เลขถังที่อ่านได้ชัด กรุณาถ่ายภาพให้ใกล้ขึ้นและโฟกัสชัดเจน',
        });
        return;
      }

      console.log(
        `[scan-vehicle-barcode] OK in ${Date.now() - reqStart}ms (${Math.round(approxBytes / 1024)}KB)`
      );

      res.json({
        ok: true,
        data: {
          engineNumber,
          chassisNumber,
          detectedBarcodeText,
          confidenceNote: normalizeWhitespace(parsed.confidenceNote, 180),
        },
      });
    } catch (error) {
      const status = getErrorStatus(error);
      const rawMessage = error instanceof Error ? error.message : String(error);
      console.error(
        `[scan-vehicle-barcode] ERROR after ${Date.now() - reqStart}ms (status=${status}):`,
        rawMessage
      );

      let httpStatus = 500;
      let msg = 'เกิดข้อผิดพลาดในการสแกนเลขเครื่อง/เลขถัง กรุณาลองใหม่อีกครั้ง';

      if (rawMessage.includes('GEMINI_API_KEY') || status === 401 || status === 403) {
        httpStatus = 503;
        msg = 'ระบบวิเคราะห์ภาพยังไม่ได้ตั้งค่าคีย์บริการในเซิร์ฟเวอร์ กรุณาตรวจสอบใน Settings > Secrets';
      } else if (status === 429) {
        httpStatus = 429;
        msg = 'ขณะนี้มีผู้ใช้งานจำนวนมาก (Quota เต็มชั่วคราว) กรุณารอสักครู่แล้วลองใหม่อีกครั้ง';
      } else if (status === 404 || status === 502) {
        httpStatus = 502;
        msg = 'ไม่พบบริการโมเดลวิเคราะห์ภาพ กรุณาลองใหม่อีกครั้ง';
      } else if (status === 503 || rawMessage.toLowerCase().includes('unavailable')) {
        httpStatus = 503;
        msg = 'ระบบวิเคราะห์ภาพมีผู้ใช้งานหนาแน่นชั่วคราว กรุณาลองใหม่อีกครั้ง';
      } else if (
        rawMessage.toLowerCase().includes('timeout') ||
        rawMessage.toLowerCase().includes('aborted')
      ) {
        httpStatus = 504;
        msg = 'การประมวลผลใช้เวลานานเกินกำหนด กรุณาลองถ่ายใหม่หรือเช็กสัญญาณอินเทอร์เน็ต';
      }

      res.status(httpStatus).json({ ok: false, error: msg });
    }
  });

  const serveStaticDist = () => {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  };

  if (!IS_PRODUCTION) {
    try {
      const { createServer } = await import('vite');
      const vite = await createServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch {
      serveStaticDist();
    }
  } else {
    serveStaticDist();
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MotoLease Calc server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
