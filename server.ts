import 'dotenv/config';
import express from 'express';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { registerLineWebhookRoute, registerLineApiRoutes } from './server/lineOa.ts';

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
  if (approxBytes < 100 || approxBytes > 6 * 1024 * 1024) {
    return {
      ok: false,
      error: 'ขนาดไฟล์ภาพไม่เหมาะสม (ต้องไม่เกิน 6MB)',
    };
  }

  const buf = Buffer.from(base64Data, 'base64');
  if (buf.length < 100 || buf.length > 6 * 1024 * 1024) {
    return {
      ok: false,
      error: 'ขนาดไฟล์ภาพไม่เหมาะสม (ต้องไม่เกิน 6MB)',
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

interface RawScanResult {
  isThaiNationalId?: boolean;
  idNumber?: string;
  fullNameTh?: string;
  dateOfBirthIso?: string;
  expiryDateIso?: string;
  isLifetime?: boolean;
  addressTh?: string;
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
      timeout: 25000,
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

function isValidIsoDate(val?: string): string {
  const s = String(val || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  return s;
}

function normalizeWhitespace(val?: string, maxLen = 500): string {
  return String(val || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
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
  'Fast, high-precision Thai National ID Card OCR & portrait locator (supports tilted/rotated cards, photocopies, ThaiD).',
  'Rules:',
  '- idNumber: Exactly 13 digits (verify Mod-11 checksum; check 0/8, 1/7, 3/8, 5/6, 2/7).',
  '- fullNameTh: Thai title + first + last name after "ชื่อตัวและชื่อสกุล" (e.g. "น.ส. สกาวเดือน อินคง").',
  '- dateOfBirthIso: Birth date after "เกิดวันที่", convert BE (BE - 543) to YYYY-MM-DD (01 if day/month missing).',
  '- expiryDateIso & isLifetime: "ตลอดชีพ" -> isLifetime=true, expiryDateIso=""; else YYYY-MM-DD.',
  '- addressTh: Clean single-line Thai address after "ที่อยู่".',
  '- cardOrientationDeg: 0, 90, 180, or 270 clockwise deg to make card upright (0=upright, 90=top left, 180=upside down, 270=top right).',
  '- cardBox: Required 0-1000 {ymin,xmin,ymax,xmax} framing whole ID card rectangle in input orientation.',
  '- faceBox: Required 0-1000 {ymin,xmin,ymax,xmax} framing the ENTIRE solid bottom-right rectangular portrait photo block (from just above the 170 height line / hair down to shoulders/collar, strictly ABOVE the bottom laser serial digits and cleanly INSIDE left/right height-scale frame; NEVER overlap "เกิดวันที่"/"Date of Birth" text or center watermark face).',
  '- headBox: 0-1000 {ymin,xmin,ymax,xmax} tight head/hair-to-chin box inside faceBox.',
  '- isThaiNationalId=false ONLY when clearly not a Thai ID / photocopy / ThaiD.',
].join('\n');

const BOUNDING_BOX_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    ymin: { type: Type.NUMBER, description: '0-1000 top' },
    xmin: { type: Type.NUMBER, description: '0-1000 left' },
    ymax: { type: Type.NUMBER, description: '0-1000 bottom' },
    xmax: { type: Type.NUMBER, description: '0-1000 right' },
  },
  required: ['ymin', 'xmin', 'ymax', 'xmax'],
};

const ID_SCAN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isThaiNationalId: { type: Type.BOOLEAN },
    idNumber: { type: Type.STRING, description: '13 digits only' },
    fullNameTh: { type: Type.STRING, description: 'Thai title + first + last name' },
    dateOfBirthIso: { type: Type.STRING, description: 'YYYY-MM-DD (Gregorian)' },
    expiryDateIso: { type: Type.STRING, description: 'YYYY-MM-DD or empty if lifetime' },
    isLifetime: { type: Type.BOOLEAN },
    addressTh: { type: Type.STRING },
    cardOrientationDeg: {
      type: Type.INTEGER,
      description: '0, 90, 180, or 270 clockwise',
    },
    cardBox: BOUNDING_BOX_SCHEMA,
    faceBox: BOUNDING_BOX_SCHEMA,
    headBox: BOUNDING_BOX_SCHEMA,
    unreadableReason: { type: Type.STRING, description: 'Short Thai reason only if unreadable' },
  },
  required: [
    'isThaiNationalId',
    'idNumber',
    'fullNameTh',
    'dateOfBirthIso',
    'addressTh',
    'cardOrientationDeg',
    'cardBox',
    'faceBox',
  ],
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
  type: Type.OBJECT,
  properties: {
    isReadable: {
      type: Type.BOOLEAN,
      description: 'True if at least one barcode, engine number, or chassis/VIN number is readable.',
    },
    engineNumber: {
      type: Type.STRING,
      description: 'Extracted motorcycle engine number (เลขเครื่อง), uppercase without spaces, or empty string if not present.',
    },
    chassisNumber: {
      type: Type.STRING,
      description: 'Extracted motorcycle chassis / frame / VIN number (เลขถัง/เลขตัวถัง), uppercase without spaces, or empty string if not present.',
    },
    detectedBarcodeText: {
      type: Type.STRING,
      description: 'Raw decoded text from the clearest barcode in the image if unlabeled.',
    },
    confidenceNote: {
      type: Type.STRING,
      description: 'Brief Thai note describing what was detected (e.g. อ่านจากสติ๊กเกอร์บาร์โค้ดคู่).',
    },
    unreadableReason: {
      type: Type.STRING,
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

function parseThaiDateFallback(rawThaiDate?: string): string {
  const s = normalizeWhitespace(rawThaiDate, 80);
  if (!s) return '';
  const yearMatch = s.match(/(24\d{2}|25\d{2}|26\d{2})/);
  if (!yearMatch) return '';
  const beYear = Number(yearMatch[1]);
  const ceYear = beYear - 543;
  if (ceYear < 1900 || ceYear > 2150) return '';

  let month = '01';
  for (const [label, mm] of Object.entries(THAI_MONTH_MAP)) {
    if (s.includes(label)) {
      month = mm;
      break;
    }
  }

  const dayMatch = s.match(/(?:^|\s)(\d{1,2})(?=\s)/);
  const dayNum = dayMatch ? Math.min(31, Math.max(1, Number(dayMatch[1]))) : 1;
  return `${ceYear}-${month}-${String(dayNum).padStart(2, '0')}`;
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

function refineThaiIdGeometry(parsed: RawScanResult): {
  cardOrientationDeg: 0 | 90 | 180 | 270;
  cardBox?: NormalizedBox;
  faceBox?: NormalizedBox;
  headBox?: NormalizedBox;
} {
  const deg = normalizeCardOrientation(parsed.cardOrientationDeg);
  const invDeg = ((360 - deg) % 360) as 0 | 90 | 180 | 270;

  // Vertical mobile camera photos (3:4 or 9:16) holding a horizontal ID card can have
  // normalized cardHeight ~110..240, so keep minSize permissive while filtering tiny noise.
  const rawCardBox = sanitizeBox(parsed.cardBox, 80, true);
  const rawFaceBox = sanitizeBox(parsed.faceBox, 14, false);
  const rawHeadBox = sanitizeBox(parsed.headBox, 10, false);

  const uCard = rawCardBox ? rotateBoxClockwise(rawCardBox, deg) : undefined;
  let uFace = rawFaceBox ? rotateBoxClockwise(rawFaceBox, deg) : undefined;
  let uHead = rawHeadBox ? rotateBoxClockwise(rawHeadBox, deg) : undefined;

  // Cross-validate against physical Thai National ID bottom-right portrait rectangle
  // (Portrait photo block sits cleanly in 74.4%..97.8% width and 48.0%..91.6% height of the upright card)
  if (uCard) {
    const cardW = uCard.xmax - uCard.xmin;
    const cardH = uCard.ymax - uCard.ymin;
    if (cardW >= 80 && cardH >= 80 && Math.max(cardW, cardH) >= 140) {
      const tmpl: NormalizedBox = {
        xmin: Math.round(uCard.xmin + cardW * 0.744),
        xmax: Math.round(uCard.xmin + cardW * 0.978),
        ymin: Math.round(uCard.ymin + cardH * 0.48),
        ymax: Math.round(uCard.ymin + cardH * 0.916),
      };

      const isFaceInPortraitZone = (b: NormalizedBox): boolean => {
        const cx = (b.xmin + b.xmax) / 2;
        const cy = (b.ymin + b.ymax) / 2;
        const bw = b.xmax - b.xmin;
        const bh = b.ymax - b.ymin;
        // Reject ghost watermark face (center-left of card) or whole-card mistakes
        return (
          cx >= uCard.xmin + cardW * 0.68 &&
          cx <= uCard.xmax + cardW * 0.03 &&
          cy >= uCard.ymin + cardH * 0.36 &&
          cy <= uCard.ymax + cardH * 0.03 &&
          bw <= cardW * 0.36 &&
          bh <= cardH * 0.62
        );
      };

      if (!uFace || !isFaceInPortraitZone(uFace)) {
        uFace = tmpl;
        if (uHead && !isFaceInPortraitZone(uHead)) {
          uHead = undefined;
        }
      } else {
        // Strictly prevent leaking left into "Date of Birth", up into text, or down into laser digits
        const minLeft = Math.round(uCard.xmin + cardW * 0.728);
        const maxRight = Math.round(uCard.xmin + cardW * 0.988);
        const minTop = Math.round(uCard.ymin + cardH * 0.462);
        const maxBottom = Math.round(uCard.ymin + cardH * 0.928);

        const clamped: NormalizedBox = {
          xmin: Math.max(minLeft, Math.min(Math.round(uCard.xmin + cardW * 0.785), uFace.xmin)),
          xmax: Math.min(maxRight, Math.max(Math.round(uCard.xmin + cardW * 0.94), uFace.xmax)),
          ymin: Math.max(minTop, Math.min(Math.round(uCard.ymin + cardH * 0.535), uFace.ymin)),
          ymax: Math.min(maxBottom, Math.max(Math.round(uCard.ymin + cardH * 0.865), uFace.ymax)),
        };

        const cw = clamped.xmax - clamped.xmin;
        const ch = clamped.ymax - clamped.ymin;
        if (cw < Math.max(14, cardW * 0.14) || ch < Math.max(14, cardH * 0.28)) {
          uFace = tmpl;
          uHead = undefined;
        } else {
          // Gently stabilize toward physical slot proportions while keeping model's local card-perspective fit
          uFace = {
            xmin: Math.round(clamped.xmin * 0.65 + tmpl.xmin * 0.35),
            xmax: Math.round(clamped.xmax * 0.65 + tmpl.xmax * 0.35),
            ymin: Math.round(clamped.ymin * 0.65 + tmpl.ymin * 0.35),
            ymax: Math.round(clamped.ymax * 0.65 + tmpl.ymax * 0.35),
          };
        }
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
      hcx >= uFace.xmin - 12 &&
      hcx <= uFace.xmax + 12 &&
      hcy >= uFace.ymin - 12 &&
      hcy <= uFace.ymax + 12 &&
      hw <= fw * 0.95;
    if (!insideFace) {
      uHead = undefined;
    }
  }

  return {
    cardOrientationDeg: deg,
    cardBox: rawCardBox,
    faceBox: uFace ? sanitizeBox(rotateBoxClockwise(uFace, invDeg), 14, false) : undefined,
    headBox: uHead ? sanitizeBox(rotateBoxClockwise(uHead, invDeg), 10, false) : undefined,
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

  app.use(express.json({ limit: '10mb' }));

  registerLineApiRoutes(app);

  const scanRateLimiter = createSlidingRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 40,
    message: 'มีการสแกนภาพถี่เกินไปชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
  });

  app.post('/api/scan-id-card', scanRateLimiter, async (req, res) => {
    const reqStart = Date.now();
    try {
      const body = (req.body || {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
      };

      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({
          ok: false,
          error: 'ไม่พบข้อมูลรูปภาพสำหรับสแกน กรุณาเลือกรูปหรือถ่ายภาพใหม่อีกครั้ง',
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

      const ai = getGeminiClient();

      const invokeIdScanModel = (
        model: 'gemini-3.1-flash-lite' | 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel
      ) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
              {
                text: 'อ่านข้อมูลบัตรประชาชนไทยและตำแหน่ง cardOrientationDeg, cardBox, faceBox (รูปถ่ายมุมขวาล่าง), headBox เป็น JSON',
              },
            ],
          },
          config: {
            systemInstruction: ID_SCAN_SYSTEM_INSTRUCTION,
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: ID_SCAN_RESPONSE_SCHEMA,
          },
        });

      const parseScanResult = (rawText: string): RawScanResult | null => {
        if (!rawText) return null;
        try {
          return JSON.parse(extractJsonText(rawText)) as RawScanResult;
        } catch {
          return null;
        }
      };

      let usedModel: 'gemini-3.1-flash-lite' | 'gemini-4-hydrogen' = 'gemini-3.1-flash-lite';
      let parsed: RawScanResult | null = null;

      try {
        const fastResponse = await invokeIdScanModel(
          'gemini-3.1-flash-lite',
          ThinkingLevel.MINIMAL
        );
        parsed = parseScanResult((fastResponse.text || '').trim());
      } catch (firstErr) {
        if (!isTransientError(firstErr) || Date.now() - reqStart > 14000) {
          throw firstErr;
        }
        usedModel = 'gemini-4-hydrogen';
        const fallbackResponse = await invokeIdScanModel(
          'gemini-4-hydrogen',
          ThinkingLevel.LOW
        );
        parsed = parseScanResult((fallbackResponse.text || '').trim());
      }

      const scoreScanQuality = (candidate: RawScanResult | null): number => {
        if (!candidate) return -1;
        const d = cleanThaiIdDigits(candidate.idNumber);
        const n = normalizeWhitespace(candidate.fullNameTh, 200);
        const dob =
          isValidIsoDate(candidate.dateOfBirthIso) ||
          parseThaiDateFallback(candidate.dateOfBirthIso);
        const addr = normalizeWhitespace(candidate.addressTh, 500);
        const geo = refineThaiIdGeometry(candidate);

        let score = 0;
        if (d.length === 13 && isValidThaiMod11(d)) score += 60;
        else if (d.length === 13) score += 25;
        else if (d.length >= 10) score += 12;
        if (n) score += 15;
        if (dob) score += 10;
        if (addr) score += 10;
        if (geo.faceBox) score += 8;
        if (geo.cardBox) score += 4;
        return score;
      };

      const checkNeedsEscalation = (candidate: RawScanResult | null): boolean => {
        if (!candidate) return true;
        const d = cleanThaiIdDigits(candidate.idNumber);
        const n = normalizeWhitespace(candidate.fullNameTh, 200);
        const dob =
          isValidIsoDate(candidate.dateOfBirthIso) ||
          parseThaiDateFallback(candidate.dateOfBirthIso);
        const addr = normalizeWhitespace(candidate.addressTh, 500);
        const hasUseful = d.length >= 10 || (Boolean(n) && Boolean(addr || dob));

        if (candidate.isThaiNationalId === false && !hasUseful) {
          return false;
        }
        const geo = refineThaiIdGeometry(candidate);
        // Fast path succeeds in 1 call when all 13 digits pass Thai Mod-11, name, DOB & address exist, and portrait box exists
        return !(
          d.length === 13 &&
          isValidThaiMod11(d) &&
          Boolean(n) &&
          Boolean(dob) &&
          Boolean(addr) &&
          Boolean(geo.faceBox)
        );
      };

      // Escalate to gemini-4-hydrogen (LOW) ONLY when fast pass fails Mod-11 / key fields / portrait localization
      if (
        usedModel === 'gemini-3.1-flash-lite' &&
        Date.now() - reqStart < 8500 &&
        checkNeedsEscalation(parsed)
      ) {
        try {
          const accurateResponse = await invokeIdScanModel(
            'gemini-4-hydrogen',
            ThinkingLevel.LOW
          );
          const accurateParsed = parseScanResult((accurateResponse.text || '').trim());
          if (accurateParsed && scoreScanQuality(accurateParsed) >= scoreScanQuality(parsed)) {
            parsed = accurateParsed;
            usedModel = 'gemini-4-hydrogen';
          }
        } catch {
          // Keep initial fast-lite extraction if escalation errors
        }
      }

      if (!parsed) {
        res.status(502).json({
          ok: false,
          error: 'ไม่สามารถอ่านรูปแบบผลลัพธ์จากระบบวิเคราะห์ภาพได้ กรุณาลองใหม่อีกครั้ง',
        });
        return;
      }

      const idNumber = cleanThaiIdDigits(parsed.idNumber);
      const fullNameTh = normalizeWhitespace(parsed.fullNameTh, 200);
      const dateOfBirthIso =
        isValidIsoDate(parsed.dateOfBirthIso) ||
        parseThaiDateFallback(parsed.dateOfBirthIso);
      const expiryDateIso = parsed.isLifetime
        ? ''
        : isValidIsoDate(parsed.expiryDateIso) ||
          parseThaiDateFallback(parsed.expiryDateIso);
      const addressTh = normalizeWhitespace(parsed.addressTh, 500);

      // Only reject if neither classified as Thai ID NOR extracted useful ID/name fields
      const hasUsefulExtraction =
        idNumber.length >= 10 || (Boolean(fullNameTh) && Boolean(addressTh || dateOfBirthIso));

      if (!parsed.isThaiNationalId && !hasUsefulExtraction) {
        res.status(422).json({
          ok: false,
          error:
            normalizeWhitespace(parsed.unreadableReason, 240) ||
            'ภาพนี้ไม่ใช่บัตรประจำตัวประชาชนไทย หรือภาพไม่ชัดเจนพอ กรุณาถ่ายภาพใหม่ให้แสงสว่างเพียงพอและเห็นข้อความชัด',
        });
        return;
      }

      if (!idNumber && !fullNameTh && !addressTh) {
        res.status(422).json({
          ok: false,
          error:
            normalizeWhitespace(parsed.unreadableReason, 240) ||
            'ไม่สามารถอ่านข้อมูลสำคัญบนบัตรได้ กรุณาถ่ายภาพให้ชัดขึ้นและเห็นบัตรเต็มใบ',
        });
        return;
      }

      const geometry = refineThaiIdGeometry(parsed);

      console.log(
        `[scan-id-card] OK in ${Date.now() - reqStart}ms via ${usedModel} (${Math.round(approxBytes / 1024)}KB, rot=${geometry.cardOrientationDeg}${geometry.cardBox ? ', cardBox' : ''}${geometry.faceBox ? ', faceBox' : ''}${geometry.headBox ? ', headBox' : ''})`
      );

      res.json({
        ok: true,
        data: {
          idNumber,
          fullNameTh,
          dateOfBirthIso,
          expiryDateIso,
          isLifetime: Boolean(parsed.isLifetime),
          addressTh,
          cardOrientationDeg: geometry.cardOrientationDeg,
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
      let msg = 'เกิดข้อผิดพลาดในการสแกนบัตรประชาชน กรุณาลองใหม่อีกครั้ง';

      if (rawMessage.includes('GEMINI_API_KEY') || status === 401 || status === 403) {
        httpStatus = 503;
        msg = 'ระบบวิเคราะห์ภาพยังไม่ได้ตั้งค่าคีย์บริการในเซิร์ฟเวอร์ กรุณาติดต่อผู้ดูแลระบบ';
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
        (error instanceof Error && error.name === 'AbortError') ||
        rawMessage.toLowerCase().includes('timeout') ||
        rawMessage.toLowerCase().includes('timed out') ||
        rawMessage.toLowerCase().includes('aborted')
      ) {
        httpStatus = 504;
        msg = 'การประมวลผลใช้เวลานานเกินกำหนด กรุณาลองถ่ายใหม่หรือเช็กสัญญาณอินเทอร์เน็ต';
      }

      res.status(httpStatus).json({ ok: false, error: msg });
    }
  });

  const FACE_POINT_SCHEMA = {
    type: Type.OBJECT,
    properties: {
      x: { type: Type.NUMBER, description: '0-1000 horizontal point' },
      y: { type: Type.NUMBER, description: '0-1000 vertical point' },
    },
    required: ['x', 'y'],
  };

  const ID_FACE_REFINE_SCHEMA = {
    type: Type.OBJECT,
    properties: {
      hasFace: { type: Type.BOOLEAN },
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

  app.post('/api/refine-id-face', scanRateLimiter, async (req, res) => {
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

      const refineResponse = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
            {
              text: 'Locate exact portraitBox, headBox (hair crown to chin), leftEye, and rightEye of the solid ID photo face in 0-1000 JSON.',
            },
          ],
        },
        config: {
          systemInstruction: [
            'You are a precision portrait-crop localizer for Thai National ID card photos.',
            'This cropped image focuses on the upright portrait region of a Thai ID card.',
            'Rules:',
            '- hasFace: true if a clear human portrait photo face is present (ignore translucent ghost watermarks or background digits).',
            '- headBox: Tight 0-1000 {ymin,xmin,ymax,xmax} enclosing ONLY the person head from top edge of hair/crown to bottom of chin, and outer ear/hair left-to-right.',
            '- portraitBox: Exact 0-1000 {ymin,xmin,ymax,xmax} framing the full solid rectangular ID portrait block (from just above the 170 height line/hair down to shoulders/collar, keeping the 170/160/150/140 height scale lines neatly inside left/right boundaries, strictly excluding "เกิดวันที่"/"Date of Birth" text, card border, or laser serial text below).',
            '- leftEye: 0-1000 {x,y} center of eye on the viewer left side.',
            '- rightEye: 0-1000 {x,y} center of eye on the viewer right side.',
          ].join('\n'),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: ID_FACE_REFINE_SCHEMA,
        },
      });

      const rawText = (refineResponse.text || '').trim();
      let parsed: RawRefineFaceResult | null = null;
      if (rawText) {
        try {
          parsed = JSON.parse(extractJsonText(rawText)) as RawRefineFaceResult;
        } catch {
          parsed = null;
        }
      }

      if (!parsed || parsed.hasFace === false) {
        res.json({ ok: true, data: { hasFace: false } });
        return;
      }

      const portraitBox = sanitizeBox(parsed.portraitBox, 40, true);
      const headBox = sanitizeBox(parsed.headBox, 25, false);
      if (!portraitBox && !headBox) {
        res.json({ ok: true, data: { hasFace: false } });
        return;
      }

      let rollDeg = 0;
      const lx = Number(parsed.leftEye?.x);
      const ly = Number(parsed.leftEye?.y);
      const rx = Number(parsed.rightEye?.x);
      const ry = Number(parsed.rightEye?.y);
      if (
        Number.isFinite(lx) &&
        Number.isFinite(ly) &&
        Number.isFinite(rx) &&
        Number.isFinite(ry) &&
        rx - lx >= 40 &&
        lx >= 0 &&
        rx <= 1000 &&
        ly >= 0 &&
        ly <= 1000 &&
        ry >= 0 &&
        ry <= 1000
      ) {
        const angle = -Math.atan2(ry - ly, rx - lx) * (180 / Math.PI);
        if (Math.abs(angle) >= 1.2 && Math.abs(angle) <= 18) {
          rollDeg = Math.round(angle * 10) / 10;
        }
      }

      console.log(
        `[refine-id-face] OK in ${Date.now() - reqStart}ms (roll=${rollDeg}deg${portraitBox ? ', portraitBox' : ''}${headBox ? ', headBox' : ''})`
      );

      res.json({
        ok: true,
        data: {
          hasFace: true,
          ...(portraitBox ? { portraitBox } : {}),
          ...(headBox ? { headBox } : {}),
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

  app.post('/api/scan-vehicle-barcode', scanRateLimiter, async (req, res) => {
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

      const callModel = () =>
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
              {
                text: `${targetHint} แล้วส่งกลับเป็น JSON ตามสคีมา`,
              },
            ],
          },
          config: {
            systemInstruction: VEHICLE_BARCODE_SYSTEM_INSTRUCTION,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: VEHICLE_BARCODE_RESPONSE_SCHEMA,
          },
        });

      let response;
      try {
        response = await callModel();
      } catch (firstErr) {
        if (!isTransientError(firstErr) || Date.now() - reqStart > 12000) {
          throw firstErr;
        }
        await new Promise((r) => setTimeout(r, 350));
        response = await callModel();
      }

      const rawText = (response.text || '').trim();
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
        msg = 'ระบบวิเคราะห์ภาพยังไม่ได้ตั้งค่าคีย์บริการในเซิร์ฟเวอร์ กรุณาติดต่อผู้ดูแลระบบ';
      } else if (status === 429) {
        httpStatus = 429;
        msg = 'ขณะนี้มีผู้ใช้งานจำนวนมาก (Quota เต็มชั่วคราว) กรุณารอสักครู่แล้วลองใหม่อีกครั้ง';
      } else if (status === 404) {
        httpStatus = 502;
        msg = 'ไม่พบบริการโมเดลวิเคราะห์ภาพ กรุณาลองใหม่อีกครั้ง';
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
