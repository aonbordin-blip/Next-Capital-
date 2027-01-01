import {
  FaceBoundingBox,
  FacePoint,
  ThaiIdScanData,
  deriveFaceBoxFromCardBox,
  detectFaceBoxViaBrowser,
  normalizeThaiIdDigits,
  validateThaiNationalId,
} from './thaiIdUtils';

export interface LocalOcrOptions {
  /** Hint that the image was captured tightly inside the card guide overlay */
  hintIsCardFramed?: boolean;
  /** Apply stronger contrast/binarization enhancement right from Pass 1 */
  enhanceContrast?: boolean;
  /** Force a specific rotation angle instead of auto-detecting orientation */
  forceRotateDeg?: 0 | 90 | 180 | 270;
}

export interface LocalOcrResult {
  data: ThaiIdScanData;
  rawText: string;
}

const THAI_DIGIT_MAP: Record<string, string> = {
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

function normalizeThaiNumerals(text: string): string {
  return text.replace(/[๐-๙]/g, (ch) => THAI_DIGIT_MAP[ch] ?? ch);
}

const ENG_MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  nar: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  '5ep': 9,
  oct: 10,
  october: 10,
  '0ct': 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const THAI_MONTHS: Array<[string | RegExp, number]> = [
  ['มกราคม', 1],
  [/ม\.?\s*[คศด]\.?/, 1],
  ['กุมภาพันธ์', 2],
  [/ก\.?\s*[พบน]\.?/, 2],
  ['มีนาคม', 3],
  [/มี\.?\s*[คศ]\.?/, 3],
  ['เมษายน', 4],
  [/เม\.?\s*[ยบ]\.?/, 4],
  ['พฤษภาคม', 5],
  [/พ\.?\s*[คศ]\.?/, 5],
  ['มิถุนายน', 6],
  [/มิ\.?\s*[ยบ]\.?/, 6],
  ['กรกฎาคม', 7],
  [/ก\.?\s*[คศ]\.?/, 7],
  ['สิงหาคม', 8],
  [/ส\.?\s*[คศ]\.?/, 8],
  ['กันยายน', 9],
  [/ก\.?\s*[ยบป]\.?/, 9],
  ['ตุลาคม', 10],
  [/ต\.?\s*[คศ]\.?/, 10],
  ['พฤศจิกายน', 11],
  [/พ\.?\s*[ยบ]\.?/, 11],
  ['ธันวาคม', 12],
  [/ธ\.?\s*[คศ]\.?/, 12],
];

// Carefully ordered Thai months for exact string match before looser regex fallback
const THAI_MONTH_EXACT: Array<[string, number]> = [
  ['มกราคม', 1],
  ['ม.ค.', 1],
  ['ม.ค', 1],
  ['กุมภาพันธ์', 2],
  ['ก.พ.', 2],
  ['ก.พ', 2],
  ['มีนาคม', 3],
  ['มี.ค.', 3],
  ['มี.ค', 3],
  ['เมษายน', 4],
  ['เม.ย.', 4],
  ['เม.ย', 4],
  ['พฤษภาคม', 5],
  ['พ.ค.', 5],
  ['พ.ค', 5],
  ['มิถุนายน', 6],
  ['มิ.ย.', 6],
  ['มิ.ย', 6],
  ['กรกฎาคม', 7],
  ['ก.ค.', 7],
  ['ก.ค', 7],
  ['สิงหาคม', 8],
  ['ส.ค.', 8],
  ['ส.ค', 8],
  ['กันยายน', 9],
  ['ก.ย.', 9],
  ['ก.ย', 9],
  ['ตุลาคม', 10],
  ['ต.ค.', 10],
  ['ต.ค', 10],
  ['พฤศจิกายน', 11],
  ['พ.ย.', 11],
  ['พ.ย', 11],
  ['ธันวาคม', 12],
  ['ธ.ค.', 12],
  ['ธ.ค', 12],
];

function matchThaiMonth(token: string, fullLine: string): number {
  for (const [label, num] of THAI_MONTH_EXACT) {
    if (token.includes(label)) return num;
  }
  for (const [label, num] of THAI_MONTH_EXACT) {
    if (fullLine.includes(label)) return num;
  }
  for (const [pattern, num] of THAI_MONTHS) {
    if (typeof pattern === 'string') {
      if (token.includes(pattern)) return num;
    } else if (pattern.test(token)) {
      return num;
    }
  }
  return 0;
}

function toIsoDate(year: number, month: number, day: number): string {
  if (year < 1900 || year > 2150 || month < 1 || month > 12 || day < 1 || day > 31) {
    return '';
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface ParsedDateCandidate {
  iso: string;
  year: number;
  lineIndex: number;
  hasDobHint: boolean;
  hasExpiryHint: boolean;
  hasIssueHint: boolean;
  kindHint: 'dob' | 'issue' | 'expiry' | 'both_dob_expiry' | 'unknown';
  lang: 'en' | 'th' | 'num';
  confidence: number;
}

function getDateLineFlags(line: string): {
  hasDob: boolean;
  hasExpiry: boolean;
  hasIssue: boolean;
} {
  const lower = line.toLowerCase();
  return {
    hasDob: /birth|เกิด|dob|เกิดวันที่|วันเดือนปี\s*เกิด|ว\.?\s*ด\.?\s*ป\.?\s*เกิด/.test(lower),
    hasExpiry: /expir|หมดอายุ|วันบัตรหมดอายุ|วันหมดอายุ/.test(lower),
    hasIssue: /issue|ออกบัตร|วันออกบัตร/.test(lower),
  };
}

function extractDateCandidates(lines: string[]): ParsedDateCandidate[] {
  const candidates: ParsedDateCandidate[] = [];
  const currentYear = new Date().getFullYear();

  for (let idx = 0; idx < lines.length; idx++) {
    const line = normalizeThaiNumerals(lines[idx]);
    const own = getDateLineFlags(line);
    const prev = idx > 0 ? getDateLineFlags(lines[idx - 1]) : { hasDob: false, hasExpiry: false, hasIssue: false };
    const next = idx + 1 < lines.length ? getDateLineFlags(lines[idx + 1]) : { hasDob: false, hasExpiry: false, hasIssue: false };

    const hasDobHint = own.hasDob || prev.hasDob || next.hasDob;
    const hasExpiryHint = own.hasExpiry || prev.hasExpiry || next.hasExpiry;
    const hasIssueHint = own.hasIssue || prev.hasIssue || next.hasIssue;

    const kindHint: ParsedDateCandidate['kindHint'] =
      hasDobHint && hasExpiryHint
        ? 'both_dob_expiry'
        : hasDobHint
        ? 'dob'
        : hasExpiryHint
        ? 'expiry'
        : hasIssueHint
        ? 'issue'
        : 'unknown';

    const hintBonus =
      own.hasDob || own.hasExpiry ? 10 : prev.hasDob || prev.hasExpiry ? 8 : next.hasDob || next.hasExpiry ? 6 : 4;

    const pushIfValid = (
      year: number,
      month: number,
      day: number,
      lang: ParsedDateCandidate['lang'],
      extraBonus = 0
    ) => {
      if (month < 1 || month > 12 || day < 1 || day > 31) return;
      if (year < 1900 || year > currentYear + 40) return;
      const iso = toIsoDate(year, month, day);
      if (!iso) return;
      candidates.push({
        iso,
        year,
        lineIndex: idx,
        hasDobHint,
        hasExpiryHint,
        hasIssueHint,
        kindHint,
        lang,
        confidence: hintBonus + extraBonus,
      });
    };

    // 1. English month + CE year: e.g. "15 Sep. 2002", "8 Mar 1982", "14 Sep. 2027"
    const engMatches = line.matchAll(
      /\b(\d{1,2})\s*([A-Za-z05]{3,9})\.?\s*,?\s*((?:19|20|21)\d{2})\b/g
    );
    for (const m of engMatches) {
      const day = Number(m[1]);
      const mon = ENG_MONTHS[m[2].toLowerCase()];
      const year = Number(m[3]);
      if (mon) pushIfValid(year, mon, day, 'en', 2);
    }

    // 2. Thai month (full/abbr) + BE (24xx-26xx) OR CE (19xx-21xx) year:
    //    e.g. "15 ก.ย. 2545", "13 ก.ย. 2005", "12 ก.ย. 2029"
    const thMonthYearRegex =
      /(?:(\d{1,2})\s+)?([^\d\s]{1,14})\s+((?:19|20|21|24|25|26)\d{2})\b/g;
    for (const m of line.matchAll(thMonthYearRegex)) {
      const day = m[1] ? Number(m[1]) : 1;
      const monToken = (m[2] || '').trim();
      const rawYear = Number(m[3]);
      const mon = matchThaiMonth(monToken, monToken);
      if (mon > 0) {
        const ceYear = rawYear >= 2300 ? rawYear - 543 : rawYear;
        pushIfValid(ceYear, mon, day, 'th', m[1] ? 2 : 0);
      }
    }

    // 3. Numeric DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (BE or CE)
    const dmyRegex = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-]((?:19|20|21|24|25|26)\d{2})\b/g;
    for (const m of line.matchAll(dmyRegex)) {
      const day = Number(m[1]);
      const mon = Number(m[2]);
      const rawYear = Number(m[3]);
      const ceYear = rawYear >= 2300 ? rawYear - 543 : rawYear;
      pushIfValid(ceYear, mon, day, 'num', 1);
    }

    // 4. Numeric ISO YYYY-MM-DD or YYYY/MM/DD (BE or CE)
    const ymdRegex = /\b((?:19|20|21|24|25|26)\d{2})[\/.\-](\d{1,2})[\/.\-](\d{1,2})\b/g;
    for (const m of line.matchAll(ymdRegex)) {
      const rawYear = Number(m[1]);
      const mon = Number(m[2]);
      const day = Number(m[3]);
      const ceYear = rawYear >= 2300 ? rawYear - 543 : rawYear;
      pushIfValid(ceYear, mon, day, 'num', 1);
    }
  }

  return candidates;
}

function pickBestDateForKind(
  candidates: ParsedDateCandidate[],
  kind: 'dob' | 'expiry',
  currentYear: number
): string {
  const direct = candidates.filter((c) =>
    kind === 'dob'
      ? c.hasDobHint && c.year <= currentYear - 5
      : c.hasExpiryHint && c.year >= currentYear - 5
  );
  const pool =
    direct.length > 0
      ? direct
      : kind === 'dob'
      ? candidates.filter((c) => c.year <= currentYear - 10 && c.kindHint !== 'issue')
      : candidates.filter((c) => c.year >= currentYear - 2 && c.kindHint !== 'issue');

  if (pool.length === 0) return '';

  // Count consensus across Thai BE & English CE prints (big bonus when both agree!)
  const counts = new Map<string, number>();
  for (const c of pool) {
    counts.set(c.iso, (counts.get(c.iso) || 0) + 1);
  }

  pool.sort((a, b) => {
    const aVotes = counts.get(a.iso) || 0;
    const bVotes = counts.get(b.iso) || 0;
    if (kind === 'expiry' && a.year !== b.year) {
      // Expiry date on a Thai ID card / form is always later than issue/birth dates
      return b.year - a.year;
    }
    if (kind === 'dob' && a.year !== b.year) {
      // Birth date is the earliest plausible date before issue/expiry dates
      return a.year - b.year;
    }
    if (aVotes !== bVotes) return bVotes - aVotes;
    // English dates printed cleanly on Thai ID cards are typically less noisy for Tesseract than Thai vowel dots
    const aLangBonus = a.lang === 'en' ? 1.5 : a.lang === 'num' ? 1 : 0;
    const bLangBonus = b.lang === 'en' ? 1.5 : b.lang === 'num' ? 1 : 0;
    return b.confidence + bLangBonus - (a.confidence + aLangBonus);
  });

  return pool[0]?.iso || '';
}

function cleanThaiTitleGlitches(raw: string): string {
  return raw
    .replace(/^[|\[\]{}()\-_=.,:;'"`~\s]+/, '')
    .replace(/นํายี?|นําย|นายี|นาบ|หําย/g, 'นาย')
    .replace(/นางส่าว|นาวสาว|นางลาว|หางสาว|นางล่าว/g, 'นางสาว')
    .replace(/น\.?\s*ส\.?\s*/g, 'น.ส. ')
    .replace(/ด\.?\s*ช\.?\s*/g, 'ด.ช. ')
    .replace(/ด\.?\s*ญ\.?\s*/g, 'ด.ญ. ')
    .replace(/\s+/g, ' ')
    .trim();
}

const OCR_DIGIT_LOOKALIKES: Record<string, string[]> = {
  '0': ['8', '6', '9'],
  '1': ['7', '4'],
  '2': ['7'],
  '3': ['8', '5'],
  '4': ['1', '9'],
  '5': ['6', '8', '3'],
  '6': ['5', '8', '0'],
  '7': ['1', '2'],
  '8': ['0', '3', '6', '5'],
  '9': ['4', '0', '8'],
};

function normalizeDigitLookalikesInIdChunk(raw: string): string {
  return normalizeThaiNumerals(raw)
    .replace(/[OoQq]/g, '0')
    .replace(/[Il|!]/g, '1')
    .replace(/[Zz]/g, '2')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
}

function tryUniqueSingleDigitRepair(digits13: string): string | null {
  if (digits13.length !== 13) return null;
  if (validateThaiNationalId(digits13).isValid) return digits13;

  const validRepairs = new Set<string>();
  const chars = digits13.split('');
  for (let i = 0; i < 13; i++) {
    const alts = OCR_DIGIT_LOOKALIKES[chars[i]];
    if (!alts) continue;
    for (const alt of alts) {
      // Thai citizen ID first digit is normally 1..8
      if (i === 0 && (alt === '0' || alt === '9')) continue;
      const copy = chars.slice();
      copy[i] = alt;
      const candidate = copy.join('');
      if (validateThaiNationalId(candidate).isValid) {
        validRepairs.add(candidate);
      }
    }
  }
  if (validRepairs.size === 1) {
    return Array.from(validRepairs)[0];
  }
  return null;
}

function extractThaiIdNumber(text: string): string {
  const candidates: Array<{ digits: string; valid: boolean; score: number }> = [];
  const seen = new Set<string>();

  const pushCandidate = (rawDigits: string, bonus: number) => {
    const digits = normalizeThaiIdDigits(rawDigits);
    if (digits.length !== 13) return;
    if (digits[0] === '0') return;
    const isValid = validateThaiNationalId(digits).isValid;
    const score = (isValid ? 120 : 25) + bonus;
    if (!seen.has(`${digits}:${score}`)) {
      seen.add(`${digits}:${score}`);
      candidates.push({ digits, valid: isValid, score });
    }
  };

  // Scan line by line with context bonus for "Identification" / "ประจำตัวประชาชน" lines
  const rawLines = text.split(/\r?\n/);
  for (const rawLine of rawLines) {
    const isIdLine = /ประจำตัว|ประชาชน|identification|number|id\s*card/i.test(rawLine);
    const cleanedLine = normalizeDigitLookalikesInIdChunk(rawLine);

    // Classic Thai ID format: 1 4799 00537 44 5
    const groupedMatches = cleanedLine.matchAll(
      /\b([1-8])[\s\-._]*(\d{4})[\s\-._]*(\d{5})[\s\-._]*(\d{2})[\s\-._]*(\d)\b/g
    );
    for (const m of groupedMatches) {
      pushCandidate(`${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}`, isIdLine ? 20 : 12);
    }

    // Loose 13-digit run across spaces/punctuation
    const looseMatches = cleanedLine.matchAll(/\d[\d\s\-._]{10,22}\d/g);
    for (const m of looseMatches) {
      pushCandidate(m[0], isIdLine ? 12 : 4);
    }

    // Entire line stripped to digits (for clean ROI strip)
    const stripped = cleanedLine.replace(/\D/g, '');
    if (stripped.length === 13) {
      pushCandidate(stripped, isIdLine ? 14 : 6);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates[0]?.valid) {
    return candidates[0].digits;
  }

  // Conservative unique single-digit OCR repair only if no candidate passed Mod-11 directly
  for (const cand of candidates.slice(0, 4)) {
    const repaired = tryUniqueSingleDigitRepair(cand.digits);
    if (repaired) return repaired;
  }

  return candidates[0]?.digits || '';
}

const REGISTRAR_BLACKLIST =
  /เจ้าพนักงาน|ออกบัตร|ว่าที่|ร้อยตรี|ร้อยโท|ร้อยเอก|พันตำรวจ|ดาบตำรวจ|จ่าสิบ|ปลัด|นายอำเภอ|ผู้ว่า|\(.*\)|ลงชื่อ/;

const THAI_NAME_PREFIX_STRIP =
  /^(?:นางสาว|น\.ส\.?|นาง|นาย|เด็กชาย|ด\.ช\.?|เด็กหญิง|ด\.ญ\.?)\s*/;

export function stripThaiNamePrefix(raw: string): string {
  let out = cleanThaiTitleGlitches(raw);
  out = out.replace(THAI_NAME_PREFIX_STRIP, '').trim();
  // Remove any remaining English letters, digits, or dots so name is strictly Thai
  return out
    .replace(/[^ก-๙\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFullName(lines: string[]): string {
  const titleRegex =
    /(นาย|นางสาว|น\.ส\.?|นาง|เด็กชาย|ด\.ช\.?|เด็กหญิง|ด\.ญ\.?|นํายี?|นําย|นายี|นาบ|หําย|นางส่าว|นาวสาว|นางลาว|หางสาว)/;

  // Prefer lines appearing before DOB / Address / Religion to avoid registrar signature near bottom
  const cutoffIdx = lines.findIndex((l) =>
    /เกิดวันที่|date\s*of\s*birth|ที่อยู่|ศาสนา|วันออกบัตร/i.test(l)
  );
  const searchPool = cutoffIdx >= 2 ? lines.slice(0, cutoffIdx) : lines;

  const tryExtractFromLines = (pool: string[]): string => {
    for (const rawLine of pool) {
      if (REGISTRAR_BLACKLIST.test(rawLine)) continue;
      // Ignore lines wrapped with parentheses (registrar name)
      if (/^\s*\(/.test(rawLine) || /\)\s*$/.test(rawLine)) continue;

      const cleaned = cleanThaiTitleGlitches(rawLine);
      const match = cleaned.match(titleRegex);
      if (!match || match.index === undefined) continue;

      let candidate = cleaned.slice(match.index);
      candidate = candidate
        .split(/\s+(?:Name|Mr\.|Mrs\.|Miss|Ms\.|Last|[|\[{])/i)[0]
        .replace(/[^ก-๙.\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      candidate = stripThaiNamePrefix(candidate);
      const words = candidate.split(' ').filter(Boolean);
      // Require first name + last name (at least 2 Thai words)
      if (words.length >= 2 && candidate.length >= 4) {
        // Guard against stray single-letter OCR garbage at the end
        while (words.length > 2 && words[words.length - 1].length === 1) {
          words.pop();
        }
        const joined = words.join(' ').trim();
        if (joined.length >= 4 && !REGISTRAR_BLACKLIST.test(joined)) {
          return joined;
        }
      }
    }
    return '';
  };

  const primary = tryExtractFromLines(searchPool);
  if (primary) return primary;

  if (searchPool !== lines) {
    const secondary = tryExtractFromLines(lines);
    if (secondary) return secondary;
  }

  // Fallback for columnar digital forms where "คำนำหน้าชื่อ" and "ชื่อ นามสกุล" are separated from the value line
  const HEADER_BLACKLIST =
    /คำนำหน้า|ชื่อ\s*นามสกุล|ชื่อ-สกุล|ชื่อตัว|วันเดือนปี|เกิด|หมดอายุ|ออกบัตร|ที่อยู่|ศาสนา|เลขที่บัตร|เลขประจำตัว/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/(?:ชื่อตัวและชื่อสกุล|ชื่อ\s*[-–]?\s*นามสกุล|ชื่อ\s*[-–]\s*สกุล|ชื่อสกุล)/.test(line)) {
      continue;
    }
    // Check inline value after the label first
    const inlineRaw = line
      .replace(/^.*?(?:ชื่อตัวและชื่อสกุล|ชื่อ\s*[-–]?\s*นามสกุล|ชื่อ\s*[-–]\s*สกุล|ชื่อสกุล)\s*/, '')
      .trim();
    const inlineCandidates = [inlineRaw];
    if (i + 1 < lines.length) inlineCandidates.push(lines[i + 1]);
    if (i + 2 < lines.length) inlineCandidates.push(lines[i + 2]);

    for (const rawVal of inlineCandidates) {
      if (!rawVal || REGISTRAR_BLACKLIST.test(rawVal) || HEADER_BLACKLIST.test(rawVal)) continue;
      const cleaned = stripThaiNamePrefix(rawVal);
      const words = cleaned.split(' ').filter(Boolean);
      if (words.length >= 2 && cleaned.length >= 4) {
        while (words.length > 2 && words[words.length - 1].length === 1) {
          words.pop();
        }
        const joined = words.join(' ').trim();
        if (joined.length >= 4 && !REGISTRAR_BLACKLIST.test(joined) && !HEADER_BLACKLIST.test(joined)) {
          return joined;
        }
      }
    }
  }

  // Strictly Thai-only: never fall back to English name
  return '';
}

function isDigitalIdFormText(text: string): boolean {
  let hits = 0;
  if (/เลขที่บัตรประชาชน/.test(text)) hits++;
  if (/คำนำหน้าชื่อ/.test(text)) hits++;
  if (/ชื่อ\s*[-–]?\s*(?:นาม)?สกุล/.test(text)) hits++;
  if (/วันเดือนปี\s*เกิด|ว\.?\s*ด\.?\s*ป\.?\s*เกิด/.test(text)) hits++;
  if (/วันบัตรหมดอายุ|วันหมดอายุ/.test(text)) hits++;
  const looksLikePhysicalCard =
    /thai\s*national\s*id|identification\s*number|date\s*of\s*birth|date\s*of\s*expiry/i.test(text);
  return hits >= 2 && !looksLikePhysicalCard;
}

function extractAddress(lines: string[]): string {
  const addrParts: string[] = [];
  let collecting = false;

  for (let i = 0; i < lines.length; i++) {
    const line = normalizeThaiNumerals(lines[i])
      .replace(/[|\[\]{}_=~"'`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!line) continue;

    // Stop when reaching issue/expiry dates, registrar signature, or standalone dates
    if (
      /วันออกบัตร|วันบัตรหมดอายุ|ออกบัตร|หมดอายุ|Date of Issue|Date of Expiry|เจ้าพนักงาน|ว่าที่ร้อย/i.test(
        line
      ) ||
      /(?:^|\s)\d{1,2}\s+(?:ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?)\s*(?:19|20|21|24|25|26)\d{2}/.test(
        line
      ) ||
      /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(line)
    ) {
      if (collecting) break;
      continue;
    }

    // Skip religion / DOB lines that sit above address
    if (!collecting && /ศาสนา|เกิดวันที่|Date of Birth|Name|Last name/i.test(line)) {
      continue;
    }

    const startsWithLabel = /ที่อยู่/.test(line);
    const looksLikeThaiAddress =
      /\d{1,5}(?:\/\d{1,4})?\s*(?:หมู่ที่|หมู่|ม\.|ซ\.|ซอย|ถ\.|ถนน|ต\.|แขวง|อ\.|เขต)/.test(line) ||
      /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|กรุงเทพ)/.test(line);

    if (startsWithLabel || (!collecting && looksLikeThaiAddress)) {
      collecting = true;
      const stripped = line
        .replace(/^.*ที่อยู่\s*/, '')
        // Drop right-side height scale artifacts (140/150/160/170/180) or stray English words
        .replace(/\b(?:140|150|160|170|180)\b/g, ' ')
        .replace(/[A-Za-z]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped && /[ก-๙]/.test(stripped)) addrParts.push(stripped);
      continue;
    }

    if (collecting && addrParts.length < 3) {
      if (/^[0-9\s./-]{6,}$/.test(line)) break;
      if (REGISTRAR_BLACKLIST.test(line)) break;
      const thaiOnly = line
        .replace(/\b(?:140|150|160|170|180)\b/g, ' ')
        .replace(/[A-Za-z]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (thaiOnly && /[ก-๙]/.test(thaiOnly)) {
        addrParts.push(thaiOnly);
      }
    }
  }

  return addrParts.join(' ').replace(/\s+/g, ' ').trim();
}

export function parseThaiIdOcrText(rawText: string): ThaiIdScanData {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const idNumber = extractThaiIdNumber(rawText);
  const idValid = idNumber ? validateThaiNationalId(idNumber).isValid : false;
  const fullNameTh = extractFullName(lines);
  const addressTh = extractAddress(lines);

  const dateCandidates = extractDateCandidates(lines);
  const currentYear = new Date().getFullYear();

  const dateOfBirthIso = pickBestDateForKind(dateCandidates, 'dob', currentYear);
  const isLifetime = /ตลอดชีพ/.test(rawText);
  const expiryDateIso = isLifetime
    ? ''
    : pickBestDateForKind(dateCandidates, 'expiry', currentYear);

  const isDigitalForm = isDigitalIdFormText(rawText);

  return {
    sourceType: isDigitalForm ? 'document' : 'thai_id_card',
    sourceLabelTh: isDigitalForm
      ? 'ข้อมูลบัตรประชาชน (ไฟล์ภาพ/เอกสาร)'
      : 'บัตรประชาชน (สแกนในเครื่อง)',
    idNumber,
    idNumberValid: idValid,
    fullNameTh,
    dateOfBirthIso,
    expiryDateIso,
    isLifetime,
    addressTh,
    cardOrientationDeg: 0,
  };
}

function mergeParsedCards(base: ThaiIdScanData, patch: Partial<ThaiIdScanData>): ThaiIdScanData {
  const baseIdValid = base.idNumber.length === 13 && validateThaiNationalId(base.idNumber).isValid;
  const patchId = patch.idNumber || '';
  const patchIdValid = patchId.length === 13 && validateThaiNationalId(patchId).isValid;

  const idNumber = patchIdValid
    ? patchId
    : baseIdValid
    ? base.idNumber
    : patchId.length > base.idNumber.length
    ? patchId
    : base.idNumber;

  const hasThai = (s?: string) => Boolean(s && /[ก-๙]{2,}/.test(s));
  const fullNameTh =
    !base.fullNameTh && patch.fullNameTh
      ? patch.fullNameTh
      : !hasThai(base.fullNameTh) && hasThai(patch.fullNameTh)
      ? patch.fullNameTh!
      : hasThai(patch.fullNameTh) && (patch.fullNameTh!.length > (base.fullNameTh?.length || 0) + 2)
      ? patch.fullNameTh!
      : base.fullNameTh;

  const addressTh =
    !base.addressTh && patch.addressTh
      ? patch.addressTh
      : patch.addressTh && patch.addressTh.length > (base.addressTh?.length || 0) + 4
      ? patch.addressTh
      : base.addressTh;

  return {
    ...base,
    idNumber,
    idNumberValid: idNumber.length === 13 && validateThaiNationalId(idNumber).isValid,
    fullNameTh,
    dateOfBirthIso: base.dateOfBirthIso || patch.dateOfBirthIso || '',
    expiryDateIso: base.expiryDateIso || patch.expiryDateIso || '',
    isLifetime: Boolean(base.isLifetime || patch.isLifetime),
    addressTh,
  };
}

function scoreParsedCard(d: ThaiIdScanData): number {
  let score = 0;
  if (d.idNumber.length === 13 && validateThaiNationalId(d.idNumber).isValid) score += 65;
  else if (d.idNumber.length === 13) score += 28;
  else if (d.idNumber.length >= 6) score += 8;

  if (d.fullNameTh && /[ก-๙]{3,}/.test(d.fullNameTh)) score += 25;
  else if (d.fullNameTh) score += 12;

  if (d.dateOfBirthIso) score += 16;
  if (d.addressTh && d.addressTh.length >= 10) score += 16;
  else if (d.addressTh) score += 8;
  if (d.expiryDateIso || d.isLifetime) score += 6;
  return score;
}

// ---------------------------------------------------------------------------
// Image & Geometry Helpers (Pure Canvas — Zero network API calls)
// ---------------------------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image load failed'));
    el.src = src;
  });
}

function renderRotatedCanvas(
  img: HTMLImageElement,
  rotateDeg: 0 | 90 | 180 | 270,
  maxSide: number
): HTMLCanvasElement {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const swap = rotateDeg === 90 || rotateDeg === 270;
  const rotW = swap ? natH : natW;
  const rotH = swap ? natW : natH;

  const scale = Math.min(1, maxSide / Math.max(1, rotW, rotH));
  const outW = Math.max(1, Math.round(rotW * scale));
  const outH = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(outW / 2, outH / 2);
  if (rotateDeg !== 0) {
    ctx.rotate((rotateDeg * Math.PI) / 180);
  }
  const drawW = Math.round(natW * scale);
  const drawH = Math.round(natH * scale);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  return canvas;
}

function rotateNormBoxClockwise(
  box: FaceBoundingBox,
  deg: 0 | 90 | 180 | 270
): FaceBoundingBox {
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
  return {
    ymin: 1000 - box.xmax,
    xmin: box.ymin,
    ymax: 1000 - box.xmin,
    xmax: box.ymax,
  };
}

function rotateNormPointClockwise(pt: FacePoint, deg: 0 | 90 | 180 | 270): FacePoint {
  if (deg === 0) return { ...pt };
  if (deg === 90) return { x: 1000 - pt.y, y: pt.x };
  if (deg === 180) return { x: 1000 - pt.x, y: 1000 - pt.y };
  return { x: pt.y, y: 1000 - pt.x };
}

/**
 * Detect the physical Thai ID card rectangle sitting on a desk/table/hand background.
 * Returns normalized 0..1000 bounding box in the upright canvas coordinate space.
 */
function detectThaiIdCardBox(uprightCanvas: HTMLCanvasElement): {
  box: FaceBoundingBox;
  isFullFrame: boolean;
  isLikelyWhiteDocument?: boolean;
} | null {
  const w = uprightCanvas.width;
  const h = uprightCanvas.height;
  if (w < 60 || h < 60) return null;

  const sampleMax = 220;
  const sScale = Math.min(1, sampleMax / Math.max(w, h));
  const sw = Math.max(40, Math.round(w * sScale));
  const sh = Math.max(40, Math.round(h * sScale));

  const sCanvas = document.createElement('canvas');
  sCanvas.width = sw;
  sCanvas.height = sh;
  const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;
  sCtx.drawImage(uprightCanvas, 0, 0, sw, sh);

  const imgData = sCtx.getImageData(0, 0, sw, sh).data;

  // Estimate background color from outer 6% ring
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgLum = 0;
  let bgCount = 0;
  const bandX = Math.max(2, Math.round(sw * 0.06));
  const bandY = Math.max(2, Math.round(sh * 0.06));

  for (let y = 0; y < sh; y++) {
    const isYBorder = y < bandY || y >= sh - bandY;
    for (let x = 0; x < sw; x++) {
      if (!isYBorder && x >= bandX && x < sw - bandX) continue;
      const idx = (y * sw + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      bgR += r;
      bgG += g;
      bgB += b;
      bgLum += 0.299 * r + 0.587 * g + 0.114 * b;
      bgCount++;
    }
  }
  if (bgCount === 0) return null;
  bgR /= bgCount;
  bgG /= bgCount;
  bgB /= bgCount;
  bgLum /= bgCount;

  // Build binary mask of likely Thai ID card pixels (bright neutral/cool cyan-white surface)
  const mask = new Uint8Array(sw * sh);
  const rowCounts = new Float32Array(sh);
  const colCounts = new Float32Array(sw);

  let borderCardLike = 0;
  let centerCardLike = 0;
  let centerTotal = 0;

  for (let y = 0; y < sh; y++) {
    const isYBorder = y < bandY || y >= sh - bandY;
    for (let x = 0; x < sw; x++) {
      const idx = (y * sw + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      // Distance from background border color
      const distBg = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      // Thai ID cards are predominantly light white/cyan (cool-to-neutral, moderately high luminance)
      const isCoolOrNeutralLight =
        lum >= 115 && sat <= 0.45 && b >= r - 22 && g >= r - 18;
      // Strong foreground contrast vs darker/warmer desk background
      const distinctFromBg = distBg > 48 || lum - bgLum > 22;

      // Also include dark card features (portrait/chip/crest/text) slightly differently via smooth projection later
      const isCard = isCoolOrNeutralLight && (distinctFromBg || bgLum < 125);
      if (isCard) {
        mask[y * sw + x] = 1;
        rowCounts[y]++;
        colCounts[x]++;
      }

      if (isYBorder || x < bandX || x >= sw - bandX) {
        if (isCoolOrNeutralLight) borderCardLike++;
      } else if (x > sw * 0.25 && x < sw * 0.75 && y > sh * 0.25 && y < sh * 0.75) {
        centerTotal++;
        if (isCoolOrNeutralLight) centerCardLike++;
      }
    }
  }

  const borderRatio = borderCardLike / Math.max(1, bgCount);
  const centerRatio = centerCardLike / Math.max(1, centerTotal);
  const aspect = w / Math.max(1, h);

  // Pure white borders strongly indicate a digital form / document screenshot (NOT a physical cyan ID card)
  const isPureWhiteBg =
    bgR >= 235 && bgG >= 235 && bgB >= 235 && Math.abs(bgB - bgR) <= 10 && Math.abs(bgG - bgR) <= 10;
  if (borderRatio > 0.72 && isPureWhiteBg) {
    return {
      box: { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000 },
      isFullFrame: true,
      isLikelyWhiteDocument: true,
    };
  }

  // If borders themselves already look like card surface and aspect matches ISO card, treat as full-frame
  if (borderRatio > 0.55 && aspect >= 1.28 && aspect <= 1.92) {
    return {
      box: { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000 },
      isFullFrame: true,
      isLikelyWhiteDocument: false,
    };
  }

  if (centerRatio < 0.22) {
    return null;
  }

  // Smooth histograms with 3-tap box filter to bridge thin black text lines inside card
  const smooth = (arr: Float32Array): Float32Array => {
    const out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const a = arr[Math.max(0, i - 1)];
      const b = arr[i];
      const c = arr[Math.min(arr.length - 1, i + 1)];
      out[i] = (a + b * 2 + c) / 4;
    }
    return out;
  };

  const sRow = smooth(rowCounts);
  const sCol = smooth(colCounts);
  const maxRow = Math.max(...sRow);
  const maxCol = Math.max(...sCol);
  if (maxRow < sw * 0.25 || maxCol < sh * 0.18) return null;

  const findLongestSpan = (arr: Float32Array, threshold: number): [number, number] | null => {
    let bestStart = -1;
    let bestEnd = -1;
    let curStart = -1;
    let gap = 0;
    const maxGap = Math.max(2, Math.round(arr.length * 0.03));

    for (let i = 0; i < arr.length; i++) {
      if (arr[i] >= threshold) {
        if (curStart === -1) curStart = i;
        gap = 0;
        if (i - curStart > bestEnd - bestStart) {
          bestStart = curStart;
          bestEnd = i;
        }
      } else if (curStart !== -1) {
        gap++;
        if (gap > maxGap) {
          curStart = -1;
          gap = 0;
        }
      }
    }
    if (bestStart === -1 || bestEnd <= bestStart) return null;
    return [bestStart, bestEnd];
  };

  const ySpan = findLongestSpan(sRow, maxRow * 0.42);
  const xSpan = findLongestSpan(sCol, maxCol * 0.42);
  if (!xSpan || !ySpan) return null;

  // Refine horizontal/vertical edges inside the opposing span to remove glare streaks outside card
  let rx1 = xSpan[0];
  let rx2 = xSpan[1];
  let ry1 = ySpan[0];
  let ry2 = ySpan[1];

  const innerRowCounts = new Float32Array(sh);
  for (let y = 0; y < sh; y++) {
    let sum = 0;
    for (let x = rx1; x <= rx2; x++) sum += mask[y * sw + x];
    innerRowCounts[y] = sum;
  }
  const innerColCounts = new Float32Array(sw);
  for (let x = 0; x < sw; x++) {
    let sum = 0;
    for (let y = ry1; y <= ry2; y++) sum += mask[y * sw + x];
    innerColCounts[x] = sum;
  }

  const maxIR = Math.max(...innerRowCounts);
  const maxIC = Math.max(...innerColCounts);
  const refY = findLongestSpan(smooth(innerRowCounts), maxIR * 0.44);
  const refX = findLongestSpan(smooth(innerColCounts), maxIC * 0.44);
  if (refY) {
    ry1 = refY[0];
    ry2 = refY[1];
  }
  if (refX) {
    rx1 = refX[0];
    rx2 = refX[1];
  }

  const bwPx = rx2 - rx1;
  const bhPx = ry2 - ry1;
  const widthRatio = bwPx / sw;
  const heightRatio = bhPx / sh;
  const cardAspect = (bwPx / sScale) / Math.max(1, bhPx / sScale);

  // Reject noisy detections that don't resemble a rectangular ID card
  if (widthRatio < 0.28 || heightRatio < 0.18 || widthRatio * heightRatio < 0.1) {
    return null;
  }
  const isLandscapeCard = cardAspect >= 1.24 && cardAspect <= 1.98;
  const isPortraitCard = cardAspect >= 0.5 && cardAspect <= 0.8;
  if (!isLandscapeCard && !isPortraitCard) {
    return null;
  }

  // Slight margin to ensure rounded card borders / bottom-right photo edge aren't trimmed
  const padX = Math.max(1, Math.round(bwPx * 0.015));
  const padY = Math.max(1, Math.round(bhPx * 0.018));

  const xmin = Math.max(0, Math.round(((rx1 - padX) / sw) * 1000));
  const ymin = Math.max(0, Math.round(((ry1 - padY) / sh) * 1000));
  const xmax = Math.min(1000, Math.round(((rx2 + padX) / sw) * 1000));
  const ymax = Math.min(1000, Math.round(((ry2 + padY) / sh) * 1000));

  const isFullFrame = xmin <= 35 && ymin <= 35 && xmax >= 965 && ymax >= 965;
  return {
    box: { xmin, ymin, xmax, ymax },
    isFullFrame,
  };
}

/**
 * Red-channel weighted grayscale + percentile contrast stretch.
 * Suppresses cyan/blue Thai ID card security ink waves so black printed text pops cleanly.
 */
function buildRedChannelEnhancedCanvas(
  sourceCanvas: HTMLCanvasElement,
  cropNorm?: FaceBoundingBox | null,
  options?: { upscaleToWidth?: number; adaptiveBinary?: boolean; strongContrast?: boolean }
): HTMLCanvasElement {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const sx = cropNorm ? Math.max(0, Math.floor((cropNorm.xmin / 1000) * sw)) : 0;
  const sy = cropNorm ? Math.max(0, Math.floor((cropNorm.ymin / 1000) * sh)) : 0;
  const ex = cropNorm ? Math.min(sw, Math.ceil((cropNorm.xmax / 1000) * sw)) : sw;
  const ey = cropNorm ? Math.min(sh, Math.ceil((cropNorm.ymax / 1000) * sh)) : sh;
  const cw = Math.max(10, ex - sx);
  const ch = Math.max(10, ey - sy);

  let outW = cw;
  let outH = ch;
  if (options?.upscaleToWidth && cw < options.upscaleToWidth) {
    const up = Math.min(3, options.upscaleToWidth / cw);
    outW = Math.round(cw * up);
    outH = Math.round(ch * up);
  } else if (Math.max(cw, ch) > 1900) {
    const down = 1900 / Math.max(cw, ch);
    outW = Math.round(cw * down);
    outH = Math.round(ch * down);
  }

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, outW, outH);

  const imgData = ctx.getImageData(0, 0, outW, outH);
  const data = imgData.data;
  const total = outW * outH;
  const gray = new Uint8Array(total);
  const hist = new Uint32Array(256);

  // Heavy Red weight cancels cyan/blue background graphics while keeping black ink dark
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const g = Math.min(255, Math.round(0.72 * data[p] + 0.22 * data[p + 1] + 0.06 * data[p + 2]));
    gray[i] = g;
    hist[g]++;
  }

  // Percentile contrast stretch (2nd..94th percentile)
  const lowCut = Math.floor(total * (options?.strongContrast ? 0.04 : 0.02));
  const highCut = Math.floor(total * (options?.strongContrast ? 0.9 : 0.95));
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowCut) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= total - highCut) {
      hi = v;
      break;
    }
  }
  const span = Math.max(24, hi - lo);
  const stretched = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    let val = ((gray[i] - lo) * 255) / span;
    if (val < 0) val = 0;
    else if (val > 255) val = 255;
    if (options?.strongContrast) {
      // Mild S-curve to darken ink and bleach card background
      const n = val / 255;
      val = (n < 0.5 ? 2 * n * n : 1 - Math.pow(-2 * n + 2, 2) / 2) * 255;
    }
    stretched[i] = Math.round(val);
  }

  if (options?.adaptiveBinary) {
    // Fast integral-image adaptive threshold (eliminates uneven shadows & metallic glare)
    const integral = new Uint32Array((outW + 1) * (outH + 1));
    const stride = outW + 1;
    for (let y = 0; y < outH; y++) {
      let rowSum = 0;
      const yOff = (y + 1) * stride;
      const prevOff = y * stride;
      const gOff = y * outW;
      for (let x = 0; x < outW; x++) {
        rowSum += stretched[gOff + x];
        integral[yOff + x + 1] = integral[prevOff + x + 1] + rowSum;
      }
    }

    const winHalf = Math.max(10, Math.round(Math.min(outW, outH) * 0.032));
    const bias = options.strongContrast ? 16 : 14;

    for (let y = 0; y < outH; y++) {
      const y1 = Math.max(0, y - winHalf);
      const y2 = Math.min(outH - 1, y + winHalf);
      const gOff = y * outW;
      for (let x = 0; x < outW; x++) {
        const x1 = Math.max(0, x - winHalf);
        const x2 = Math.min(outW - 1, x + winHalf);
        const area = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          integral[(y2 + 1) * stride + (x2 + 1)] -
          integral[y1 * stride + (x2 + 1)] -
          integral[(y2 + 1) * stride + x1] +
          integral[y1 * stride + x1];
        const mean = sum / area;
        const bin = stretched[gOff + x] < mean - bias ? 0 : 255;
        const p = (gOff + x) * 4;
        data[p] = bin;
        data[p + 1] = bin;
        data[p + 2] = bin;
        data[p + 3] = 255;
      }
    }
  } else {
    for (let i = 0; i < total; i++) {
      const v = stretched[i];
      const p = i * 4;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// 3-Layer Local Face & Portrait Refinement (Works on iOS Safari too!)
// ---------------------------------------------------------------------------

/**
 * Pure-Canvas skin-tone (YCbCr) + dark-hair centroid refiner inside the portrait slot.
 * Trims off white card borders and left/right height-scale numbers (150/160/170).
 */
function refinePortraitBoxViaSkinAndHair(
  uprightCanvas: HTMLCanvasElement,
  slotBox: FaceBoundingBox
): {
  faceBox: FaceBoundingBox;
  headBox?: FaceBoundingBox;
  eyeMidpoint?: FacePoint;
} {
  const uW = uprightCanvas.width;
  const uH = uprightCanvas.height;
  const sx = Math.max(0, Math.floor((slotBox.xmin / 1000) * uW));
  const sy = Math.max(0, Math.floor((slotBox.ymin / 1000) * uH));
  const ex = Math.min(uW, Math.ceil((slotBox.xmax / 1000) * uW));
  const ey = Math.min(uH, Math.ceil((slotBox.ymax / 1000) * uH));
  const bw = ex - sx;
  const bh = ey - sy;
  if (bw < 24 || bh < 24) {
    return { faceBox: slotBox };
  }

  const pW = 96;
  const pH = Math.max(64, Math.round((bh / bw) * pW));
  const pCanvas = document.createElement('canvas');
  pCanvas.width = pW;
  pCanvas.height = pH;
  const pCtx = pCanvas.getContext('2d', { willReadFrequently: true });
  if (!pCtx) return { faceBox: slotBox };
  pCtx.drawImage(uprightCanvas, sx, sy, bw, bh, 0, 0, pW, pH);

  const data = pCtx.getImageData(0, 0, pW, pH).data;
  const skinMask = new Uint8Array(pW * pH);

  // Exclude outer 8% horizontal strips to ignore height scale text (150/160/170) & card edge
  const xMinScan = Math.round(pW * 0.08);
  const xMaxScan = Math.round(pW * 0.92);
  const yMinScan = Math.round(pH * 0.08);
  const yMaxScan = Math.round(pH * 0.78);

  let skinCount = 0;
  let skinSumX = 0;
  let skinSumY = 0;
  const skinXs: number[] = [];
  const skinYs: number[] = [];

  for (let y = yMinScan; y < yMaxScan; y++) {
    for (let x = xMinScan; x < xMaxScan; x++) {
      const idx = (y * pW + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Standard YCbCr skin-tone detector (reliable across Thai/Asian skin tones under cool/warm light)
      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      const isSkin =
        Y >= 52 &&
        Y <= 238 &&
        Cb >= 78 &&
        Cb <= 129 &&
        Cr >= 131 &&
        Cr <= 176 &&
        r > b + 6;

      if (isSkin) {
        skinMask[y * pW + x] = 1;
        skinCount++;
        skinSumX += x;
        skinSumY += y;
        skinXs.push(x);
        skinYs.push(y);
      }
    }
  }

  // Require sufficient coherent skin pixels before shifting away from physical card portrait slot
  if (skinCount < (pW * pH) * 0.05) {
    return { faceBox: slotBox };
  }

  // Use robust percentiles (10th..90th) to eliminate isolated glare/wood pixels
  skinXs.sort((a, b) => a - b);
  skinYs.sort((a, b) => a - b);
  const fX1 = skinXs[Math.floor(skinXs.length * 0.1)];
  const fX2 = skinXs[Math.floor(skinXs.length * 0.9)];
  const fY1 = skinYs[Math.floor(skinYs.length * 0.08)];
  const fY2 = skinYs[Math.floor(skinYs.length * 0.92)];

  const faceW = fX2 - fX1;
  const faceH = fY2 - fY1;
  if (faceW < pW * 0.2 || faceH < pH * 0.16) {
    return { faceBox: slotBox };
  }

  const faceCx = skinSumX / skinCount;
  const medianX = (fX1 + fX2) / 2;
  const anchorX = faceCx * 0.55 + medianX * 0.45;

  // Scan upward directly above face skin blob to locate dark hair crown
  let hairTopY = Math.max(0, fY1 - faceH * 0.35);
  const hairX1 = Math.max(xMinScan, Math.floor(anchorX - faceW * 0.48));
  const hairX2 = Math.min(xMaxScan, Math.ceil(anchorX + faceW * 0.48));
  const hairRowMinCount = Math.max(4, Math.round((hairX2 - hairX1) * 0.16));

  for (let y = Math.max(2, Math.floor(fY1)); y >= Math.max(2, Math.floor(pH * 0.02)); y--) {
    let darkCount = 0;
    for (let x = hairX1; x < hairX2; x++) {
      const idx = (y * pW + x) * 4;
      const Y = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (Y < 98) darkCount++;
    }
    if (darkCount >= hairRowMinCount) {
      hairTopY = y;
    } else if (y < fY1 - faceH * 0.12) {
      break;
    }
  }

  // Build headBox & eyeMidpoint in normalized 0..1000 coordinates of uprightCanvas
  const slotW = slotBox.xmax - slotBox.xmin;
  const slotH = slotBox.ymax - slotBox.ymin;

  const toNormX = (px: number) => Math.max(0, Math.min(1000, Math.round(slotBox.xmin + (px / pW) * slotW)));
  const toNormY = (py: number) => Math.max(0, Math.min(1000, Math.round(slotBox.ymin + (py / pH) * slotH)));

  const headPadX = faceW * 0.18;
  const headBox: FaceBoundingBox = {
    xmin: toNormX(Math.max(0, anchorX - faceW / 2 - headPadX)),
    xmax: toNormX(Math.min(pW, anchorX + faceW / 2 + headPadX)),
    ymin: toNormY(Math.max(0, hairTopY)),
    ymax: toNormY(Math.min(pH, fY2 + faceH * 0.08)),
  };

  // Eyes sit roughly ~38% down between top of forehead/skin and chin (or ~52% down from hair crown)
  const eyeYpx = fY1 + faceH * 0.34;
  const eyeMidpoint: FacePoint = {
    x: toNormX(anchorX),
    y: toNormY(Math.max(hairTopY + 4, Math.min(pH - 4, eyeYpx))),
  };

  // Balanced passport/avatar square portrait box around face + hair + upper shoulders
  const halfCropW = Math.max(faceW * 0.92, (fY2 - hairTopY) * 0.56);
  const refinedFaceBox: FaceBoundingBox = {
    xmin: toNormX(Math.max(0, anchorX - halfCropW)),
    xmax: toNormX(Math.min(pW, anchorX + halfCropW)),
    ymin: toNormY(Math.max(0, hairTopY - (fY2 - hairTopY) * 0.1)),
    ymax: toNormY(Math.min(pH, fY2 + faceH * 0.45)),
  };

  // Ensure the refined box isn't wildly smaller than expected
  if (
    refinedFaceBox.xmax - refinedFaceBox.xmin < slotW * 0.42 ||
    refinedFaceBox.ymax - refinedFaceBox.ymin < slotH * 0.42
  ) {
    return { faceBox: slotBox, headBox, eyeMidpoint };
  }

  return { faceBox: refinedFaceBox, headBox, eyeMidpoint };
}

export interface LocalFaceDetectionResult {
  faceBox?: FaceBoundingBox;
  headBox?: FaceBoundingBox;
  eyeMidpoint?: FacePoint;
  faceBoxSource: 'local' | 'template' | 'none';
}

/**
 * Locate the portrait photo inside a white digital ID readout/form screenshot.
 * Uses connected/dense non-white skin-tone (YCbCr) cluster + upward dark-hair crown detection.
 */
function detectPortraitOnDocumentCanvas(
  uprightCanvas: HTMLCanvasElement
): {
  faceBox: FaceBoundingBox;
  headBox?: FaceBoundingBox;
  eyeMidpoint?: FacePoint;
} | null {
  const uW = uprightCanvas.width;
  const uH = uprightCanvas.height;
  if (uW < 80 || uH < 80) return null;

  const sMax = 240;
  const scale = Math.min(1, sMax / Math.max(uW, uH));
  const sw = Math.max(60, Math.round(uW * scale));
  const sh = Math.max(60, Math.round(uH * scale));

  const sCanvas = document.createElement('canvas');
  sCanvas.width = sw;
  sCanvas.height = sh;
  const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;
  sCtx.drawImage(uprightCanvas, 0, 0, sw, sh);
  const data = sCtx.getImageData(0, 0, sw, sh).data;

  // Build coarse grid of skin-tone density to ignore tiny colored icons/text noise
  const cell = 6;
  const gw = Math.ceil(sw / cell);
  const gh = Math.ceil(sh / cell);
  const gridSkin = new Float32Array(gw * gh);
  const skinMask = new Uint8Array(sw * sh);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = (y * sw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Skip near-white page background
      if (r > 238 && g > 238 && b > 238) continue;

      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      const isSkin =
        Y >= 52 &&
        Y <= 236 &&
        Cb >= 78 &&
        Cb <= 129 &&
        Cr >= 131 &&
        Cr <= 176 &&
        r > b + 8;

      if (isSkin) {
        skinMask[y * sw + x] = 1;
        gridSkin[Math.floor(y / cell) * gw + Math.floor(x / cell)]++;
      }
    }
  }

  // Keep only dense skin cells (part of a real face/portrait)
  const minCellHits = cell * cell * 0.28;
  const visited = new Uint8Array(gw * gh);
  let bestPixels = 0;
  let bestBox: { gx1: number; gy1: number; gx2: number; gy2: number } | null = null;

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const gi = gy * gw + gx;
      if (visited[gi] || gridSkin[gi] < minCellHits) continue;
      // BFS to find connected face-skin blob
      const queue: number[] = [gi];
      visited[gi] = 1;
      let totalHits = 0;
      let minX = gx;
      let maxX = gx;
      let minY = gy;
      let maxY = gy;
      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cy = Math.floor(cur / gw);
        const cx = cur % gw;
        totalHits += gridSkin[cur];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
            const ni = ny * gw + nx;
            if (!visited[ni] && gridSkin[ni] >= minCellHits * 0.7) {
              visited[ni] = 1;
              queue.push(ni);
            }
          }
        }
      }
      if (totalHits > bestPixels) {
        bestPixels = totalHits;
        bestBox = { gx1: minX, gy1: minY, gx2: maxX, gy2: maxY };
      }
    }
  }

  if (!bestBox || bestPixels < sw * sh * 0.008) {
    return null;
  }

  // Refine pixel bounds strictly inside the dominant skin blob
  const px1 = Math.max(0, bestBox.gx1 * cell - cell);
  const px2 = Math.min(sw - 1, (bestBox.gx2 + 1) * cell + cell);
  const py1 = Math.max(0, bestBox.gy1 * cell - cell);
  const py2 = Math.min(sh - 1, (bestBox.gy2 + 1) * cell + cell);

  const skinXs: number[] = [];
  const skinYs: number[] = [];
  let sumX = 0;
  for (let y = py1; y <= py2; y++) {
    for (let x = px1; x <= px2; x++) {
      if (skinMask[y * sw + x]) {
        skinXs.push(x);
        skinYs.push(y);
        sumX += x;
      }
    }
  }
  if (skinXs.length < 20) return null;
  skinXs.sort((a, b) => a - b);
  skinYs.sort((a, b) => a - b);

  const fX1 = skinXs[Math.floor(skinXs.length * 0.08)];
  const fX2 = skinXs[Math.floor(skinXs.length * 0.92)];
  const fY1 = skinYs[Math.floor(skinYs.length * 0.06)];
  const fY2 = skinYs[Math.floor(skinYs.length * 0.94)];
  const faceW = Math.max(12, fX2 - fX1);
  const faceH = Math.max(12, fY2 - fY1);
  const anchorX = (sumX / skinXs.length) * 0.55 + ((fX1 + fX2) / 2) * 0.45;

  // Scan upward directly above face to find top of hair
  let hairTopY = Math.max(0, fY1 - faceH * 0.42);
  const hx1 = Math.max(0, Math.floor(anchorX - faceW * 0.55));
  const hx2 = Math.min(sw, Math.ceil(anchorX + faceW * 0.55));
  const minDark = Math.max(3, Math.round((hx2 - hx1) * 0.2));
  for (let y = Math.floor(fY1); y >= Math.max(0, Math.floor(fY1 - faceH * 1.1)); y--) {
    let dark = 0;
    for (let x = hx1; x < hx2; x++) {
      const idx = (y * sw + x) * 4;
      const Y = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (Y < 96) dark++;
    }
    if (dark >= minDark) {
      hairTopY = y;
    } else if (y < fY1 - faceH * 0.15) {
      break;
    }
  }

  const headH = Math.max(faceH, fY2 - hairTopY);
  const headBox: FaceBoundingBox = {
    xmin: Math.max(0, Math.round(((anchorX - faceW * 0.68) / sw) * 1000)),
    xmax: Math.min(1000, Math.round(((anchorX + faceW * 0.68) / sw) * 1000)),
    ymin: Math.max(0, Math.round((hairTopY / sh) * 1000)),
    ymax: Math.min(1000, Math.round(((fY2 + faceH * 0.08) / sh) * 1000)),
  };

  const eyeMidpoint: FacePoint = {
    x: Math.max(0, Math.min(1000, Math.round((anchorX / sw) * 1000))),
    y: Math.max(0, Math.min(1000, Math.round(((fY1 + faceH * 0.34) / sh) * 1000))),
  };

  // Balanced square portrait crop around hair, face, and upper shoulders
  const halfSide = Math.max(faceW * 1.05, headH * 0.72);
  const centerY = hairTopY + headH * 0.54;
  const faceBox: FaceBoundingBox = {
    xmin: Math.max(0, Math.round(((anchorX - halfSide) / sw) * 1000)),
    xmax: Math.min(1000, Math.round(((anchorX + halfSide) / sw) * 1000)),
    ymin: Math.max(0, Math.round(((centerY - halfSide) / sh) * 1000)),
    ymax: Math.min(1000, Math.round(((centerY + halfSide * 1.06) / sh) * 1000)),
  };

  return { faceBox, headBox, eyeMidpoint };
}

/**
 * 3-Layer Local Face Locator:
 *  1) Browser FaceDetector API (Chrome Android / Chromium), preferring solid right-side portrait on physical cards
 *  2) Detected physical Thai ID card bottom-right portrait slot (OR full-document portrait blob on digital readout forms!)
 *  3) YCbCr skin-tone & dark-hair centroid refinement inside the portrait slot
 */
export async function detectLocalFaceAndPortrait(
  sourceDataUrl: string,
  orientationDeg: 0 | 90 | 180 | 270,
  cardBox?: FaceBoundingBox | null,
  options?: {
    isCardFramed?: boolean;
    isDigitalDocument?: boolean;
    overrideSlotHint?: FaceBoundingBox | null;
  }
): Promise<LocalFaceDetectionResult> {
  const invDeg = ((360 - orientationDeg) % 360) as 0 | 90 | 180 | 270;

  try {
    const img = await loadImage(sourceDataUrl);
    const uprightCanvas = renderRotatedCanvas(img, orientationDeg, 1400);
    const aspect = uprightCanvas.width / Math.max(1, uprightCanvas.height);

    // Layer 1: Browser FaceDetector (ignore cardBox filter for digital documents so centered portraits are found!)
    const browserFace = await detectFaceBoxViaBrowser(
      sourceDataUrl,
      orientationDeg,
      options?.isDigitalDocument ? null : cardBox || null
    );

    if (browserFace) {
      const uBrowser = rotateNormBoxClockwise(browserFace, orientationDeg);
      const refined = refinePortraitBoxViaSkinAndHair(uprightCanvas, uBrowser);
      return {
        faceBox: rotateNormBoxClockwise(uBrowser, invDeg),
        headBox: refined.headBox ? rotateNormBoxClockwise(refined.headBox, invDeg) : undefined,
        eyeMidpoint: refined.eyeMidpoint
          ? rotateNormPointClockwise(refined.eyeMidpoint, invDeg)
          : undefined,
        faceBoxSource: 'local',
      };
    }

    // For digital readout forms / clean white documents: locate the portrait blob anywhere on the page!
    if (options?.isDigitalDocument && !options?.overrideSlotHint) {
      const docPortrait = detectPortraitOnDocumentCanvas(uprightCanvas);
      if (docPortrait) {
        return {
          faceBox: rotateNormBoxClockwise(docPortrait.faceBox, invDeg),
          headBox: docPortrait.headBox
            ? rotateNormBoxClockwise(docPortrait.headBox, invDeg)
            : undefined,
          eyeMidpoint: docPortrait.eyeMidpoint
            ? rotateNormPointClockwise(docPortrait.eyeMidpoint, invDeg)
            : undefined,
          faceBoxSource: 'local',
        };
      }
      return { faceBoxSource: 'none' };
    }

    // Layer 2: Physical card portrait slot
    let uSlot: FaceBoundingBox | null = null;
    if (options?.overrideSlotHint) {
      uSlot = rotateNormBoxClockwise(options.overrideSlotHint, orientationDeg);
    } else if (cardBox) {
      const derived = deriveFaceBoxFromCardBox(cardBox, orientationDeg);
      if (derived) {
        uSlot = rotateNormBoxClockwise(derived, orientationDeg);
      }
    } else if (options?.isCardFramed || (aspect >= 1.32 && aspect <= 1.92)) {
      uSlot = {
        xmin: 742,
        xmax: 978,
        ymin: 468,
        ymax: 918,
      };
    }

    if (!uSlot) {
      return { faceBoxSource: 'none' };
    }

    // Layer 3: Pure-Canvas skin-tone & hair centroid refinement inside the portrait slot
    const refined = refinePortraitBoxViaSkinAndHair(uprightCanvas, uSlot);
    return {
      faceBox: rotateNormBoxClockwise(refined.faceBox, invDeg),
      headBox: refined.headBox ? rotateNormBoxClockwise(refined.headBox, invDeg) : undefined,
      eyeMidpoint: refined.eyeMidpoint
        ? rotateNormPointClockwise(refined.eyeMidpoint, invDeg)
        : undefined,
      faceBoxSource: refined.headBox || refined.eyeMidpoint ? 'local' : 'template',
    };
  } catch {
    return { faceBoxSource: 'none' };
  }
}

// ---------------------------------------------------------------------------
// Persistent Singleton Tesseract Worker (Fast Repeat Scans!)
// ---------------------------------------------------------------------------

type TesseractWorkerLike = Awaited<
  ReturnType<(typeof import('tesseract.js'))['createWorker']>
>;

let singletonWorkerPromise: Promise<TesseractWorkerLike> | null = null;
let cachedPsmEnum: Record<string, string> | null = null;
let activeProgressListener: ((msg: string) => void) | null = null;

async function getReusableOcrWorker(
  onProgress?: (msg: string) => void
): Promise<{ worker: TesseractWorkerLike; PSM: Record<string, string> }> {
  activeProgressListener = onProgress || null;

  if (!singletonWorkerPromise) {
    onProgress?.('กำลังโหลดชุดอ่านภาษาไทยในเครื่อง (ครั้งแรกอาจใช้เวลาสักครู่)...');
    singletonWorkerPromise = (async () => {
      const mod = await import('tesseract.js');
      cachedPsmEnum = mod.PSM as unknown as Record<string, string>;
      const worker = await mod.createWorker(['tha', 'eng'], 1, {
        logger: (m) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') {
            const pct = Math.round(m.progress * 100);
            activeProgressListener?.(`กำลังอ่านข้อมูลบัตรในเครื่อง... ${pct}%`);
          } else if (m.status === 'loading language traineddata') {
            activeProgressListener?.('กำลังเตรียมคลังอักษรไทย-อังกฤษ...');
          }
        },
      });
      return worker;
    })().catch((err) => {
      singletonWorkerPromise = null;
      throw err;
    });
  } else {
    onProgress?.('กำลังประมวลผลบัตรในเครื่อง...');
  }

  const worker = await singletonWorkerPromise;
  return {
    worker,
    PSM: cachedPsmEnum || { AUTO: '3', SINGLE_BLOCK: '6', SINGLE_LINE: '7', SPARSE_TEXT: '11' },
  };
}

async function resetWorkerParameters(
  worker: TesseractWorkerLike,
  psmValue: string,
  whitelist = ''
): Promise<void> {
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: psmValue as unknown as import('tesseract.js').PSM,
      tessedit_char_whitelist: whitelist,
    });
  } catch {
    // Non-fatal fallback
  }
}

function cropNormSubBox(
  parent: FaceBoundingBox | null,
  sub: FaceBoundingBox
): FaceBoundingBox {
  if (!parent) return sub;
  const pw = parent.xmax - parent.xmin;
  const ph = parent.ymax - parent.ymin;
  return {
    xmin: Math.max(0, Math.min(1000, Math.round(parent.xmin + (sub.xmin / 1000) * pw))),
    xmax: Math.max(0, Math.min(1000, Math.round(parent.xmin + (sub.xmax / 1000) * pw))),
    ymin: Math.max(0, Math.min(1000, Math.round(parent.ymin + (sub.ymin / 1000) * ph))),
    ymax: Math.max(0, Math.min(1000, Math.round(parent.ymin + (sub.ymax / 1000) * ph))),
  };
}

export async function runLocalThaiIdOcrFallback(
  sourceDataUrl: string,
  onProgress?: (msg: string) => void,
  options?: LocalOcrOptions
): Promise<LocalOcrResult> {
  const { worker, PSM } = await getReusableOcrWorker(onProgress);
  const img = await loadImage(sourceDataUrl);

  const orientationsToTry: Array<0 | 90 | 180 | 270> =
    options?.forceRotateDeg !== undefined ? [options.forceRotateDeg] : [0];

  let bestOrientation: 0 | 90 | 180 | 270 = orientationsToTry[0];
  let bestCardBoxUpright: FaceBoundingBox | null = null;
  let bestCardIsFullFrame = Boolean(options?.hintIsCardFramed);
  let bestIsWhiteDoc = false;
  let bestParsed: ThaiIdScanData = {
    sourceType: 'thai_id_card',
    sourceLabelTh: 'บัตรประชาชน (สแกนในเครื่อง)',
    idNumber: '',
    fullNameTh: '',
    dateOfBirthIso: '',
    expiryDateIso: '',
    isLifetime: false,
    addressTh: '',
    cardOrientationDeg: bestOrientation,
  };
  let bestText = '';
  let bestScore = -1;
  let bestUprightCanvas: HTMLCanvasElement | null = null;

  const evaluateOrientation = async (
    deg: 0 | 90 | 180 | 270
  ): Promise<{
    parsed: ThaiIdScanData;
    text: string;
    score: number;
    cardBoxUpright: FaceBoundingBox | null;
    isFullFrame: boolean;
    isLikelyWhiteDocument: boolean;
    uprightCanvas: HTMLCanvasElement;
  }> => {
    const uprightCanvas = renderRotatedCanvas(img, deg, 1800);
    const detected = options?.hintIsCardFramed
      ? {
          box: { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000 },
          isFullFrame: true,
          isLikelyWhiteDocument: false,
        }
      : detectThaiIdCardBox(uprightCanvas);

    // Only crop to detected card box if it's genuinely a landscape horizontal card inside a larger photo
    let cropForOcr: FaceBoundingBox | null = null;
    if (detected && !detected.isFullFrame) {
      const boxW = ((detected.box.xmax - detected.box.xmin) / 1000) * uprightCanvas.width;
      const boxH = ((detected.box.ymax - detected.box.ymin) / 1000) * uprightCanvas.height;
      const boxAspect = boxW / Math.max(1, boxH);
      if (boxAspect >= 1.24 && boxAspect <= 1.98) {
        cropForOcr = detected.box;
      }
    }

    // Pass 1: Red-channel enhanced grayscale (erases cyan/blue security wave background!)
    await resetWorkerParameters(worker, PSM.AUTO, '');
    const pass1Canvas = buildRedChannelEnhancedCanvas(uprightCanvas, cropForOcr, {
      upscaleToWidth: 1500,
      adaptiveBinary: false,
      strongContrast: Boolean(options?.enhanceContrast),
    });
    const res1 = await worker.recognize(pass1Canvas);
    let combinedText = res1.data?.text || '';
    let parsed = parseThaiIdOcrText(combinedText);

    // Pass 2: Adaptive binarization if ID invalid or key fields still missing
    const needsPass2 =
      scoreParsedCard(parsed) < 88 ||
      !(parsed.idNumber.length === 13 && validateThaiNationalId(parsed.idNumber).isValid);

    if (needsPass2) {
      onProgress?.('กำลังเร่งความชัดและตรวจสอบตัวอักษรซ้ำ...');
      const pass2Canvas = buildRedChannelEnhancedCanvas(uprightCanvas, cropForOcr, {
        upscaleToWidth: 1550,
        adaptiveBinary: true,
        strongContrast: true,
      });
      await resetWorkerParameters(worker, PSM.AUTO, '');
      const res2 = await worker.recognize(pass2Canvas);
      const txt2 = res2.data?.text || '';
      if (txt2.trim()) {
        combinedText = `${combinedText}\n${txt2}`;
        parsed = mergeParsedCards(parsed, parseThaiIdOcrText(txt2));
      }
    }

    return {
      parsed,
      text: combinedText,
      score: scoreParsedCard(parsed),
      cardBoxUpright: detected && !detected.isFullFrame ? detected.box : null,
      isFullFrame: Boolean(detected?.isFullFrame),
      isLikelyWhiteDocument: Boolean(detected?.isLikelyWhiteDocument),
      uprightCanvas,
    };
  };

  try {
    // Evaluate primary orientation (0° or forced angle)
    const first = await evaluateOrientation(bestOrientation);
    bestParsed = first.parsed;
    bestText = first.text;
    bestScore = first.score;
    bestCardBoxUpright = first.cardBoxUpright;
    bestCardIsFullFrame = first.isFullFrame;
    bestIsWhiteDoc = first.isLikelyWhiteDocument;
    bestUprightCanvas = first.uprightCanvas;

    // Test 90°, 270°, 180° only if initial read scored poorly and angle wasn't forced
    if (options?.forceRotateDeg === undefined && bestScore < 55) {
      for (const deg of [90, 270, 180] as const) {
        onProgress?.(`กำลังตรวจแนวภาพบัตร (${deg}°)...`);
        const attempt = await evaluateOrientation(deg);
        if (attempt.score > bestScore) {
          bestScore = attempt.score;
          bestParsed = attempt.parsed;
          bestText = attempt.text;
          bestOrientation = deg;
          bestCardBoxUpright = attempt.cardBoxUpright;
          bestCardIsFullFrame = attempt.isFullFrame;
          bestIsWhiteDoc = attempt.isLikelyWhiteDocument;
          bestUprightCanvas = attempt.uprightCanvas;
          if (bestScore >= 90) break;
        }
      }
    }

    const isDigitalDocument =
      bestParsed.sourceType === 'document' ||
      bestIsWhiteDoc ||
      isDigitalIdFormText(bestText);

    // Targeted ROI Strip OCR ONLY on physical horizontal ID card layouts (skip for white digital forms)
    if (bestUprightCanvas && !isDigitalDocument) {
      const cardRect = bestCardBoxUpright || (
        bestCardIsFullFrame ||
        (bestUprightCanvas.width / Math.max(1, bestUprightCanvas.height) >= 1.32 &&
          bestUprightCanvas.width / Math.max(1, bestUprightCanvas.height) <= 1.92)
          ? { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000 }
          : null
      );

      if (cardRect) {
        const cardWpx = ((cardRect.xmax - cardRect.xmin) / 1000) * bestUprightCanvas.width;
        const cardHpx = ((cardRect.ymax - cardRect.ymin) / 1000) * bestUprightCanvas.height;
        const cardAspect = cardWpx / Math.max(1, cardHpx);

        if (cardAspect >= 1.24 && cardAspect <= 1.98) {
          // ROI 1: 13-digit National ID strip with strict digit whitelist
          const idValidNow =
            bestParsed.idNumber.length === 13 &&
            validateThaiNationalId(bestParsed.idNumber).isValid;

          if (!idValidNow) {
            onProgress?.('กำลังเน้นอ่านเลขบัตร 13 หลัก...');
            const idZone = cropNormSubBox(cardRect, {
              xmin: 320,
              xmax: 985,
              ymin: 95,
              ymax: 300,
            });
            await resetWorkerParameters(worker, PSM.SPARSE_TEXT, '0123456789 -');
            const idCanvasGray = buildRedChannelEnhancedCanvas(bestUprightCanvas, idZone, {
              upscaleToWidth: 1100,
              adaptiveBinary: false,
              strongContrast: true,
            });
            const idRes1 = await worker.recognize(idCanvasGray);
            const idTxt1 = idRes1.data?.text || '';
            const idCandidate1 = extractThaiIdNumber(idTxt1);
            if (idCandidate1) {
              bestParsed = mergeParsedCards(bestParsed, { idNumber: idCandidate1 });
              bestText = `${bestText}\n[ID-ROI] ${idTxt1}`;
            }

            if (
              !(
                bestParsed.idNumber.length === 13 &&
                validateThaiNationalId(bestParsed.idNumber).isValid
              )
            ) {
              const idCanvasBin = buildRedChannelEnhancedCanvas(bestUprightCanvas, idZone, {
                upscaleToWidth: 1100,
                adaptiveBinary: true,
                strongContrast: true,
              });
              const idRes2 = await worker.recognize(idCanvasBin);
              const idTxt2 = idRes2.data?.text || '';
              const idCandidate2 = extractThaiIdNumber(idTxt2);
              if (idCandidate2) {
                bestParsed = mergeParsedCards(bestParsed, { idNumber: idCandidate2 });
                bestText = `${bestText}\n[ID-ROI-BIN] ${idTxt2}`;
              }
            }
          }

          // ROI 2: Thai Name strip
          if (!bestParsed.fullNameTh || !/[ก-๙]{3,}/.test(bestParsed.fullNameTh)) {
            onProgress?.('กำลังเน้นอ่านชื่อ-นามสกุล...');
            const nameZone = cropNormSubBox(cardRect, {
              xmin: 150,
              xmax: 920,
              ymin: 225,
              ymax: 425,
            });
            await resetWorkerParameters(worker, PSM.SINGLE_BLOCK, '');
            const nameCanvas = buildRedChannelEnhancedCanvas(bestUprightCanvas, nameZone, {
              upscaleToWidth: 1100,
              adaptiveBinary: false,
              strongContrast: true,
            });
            const nameRes = await worker.recognize(nameCanvas);
            const nameTxt = nameRes.data?.text || '';
            if (nameTxt.trim()) {
              bestParsed = mergeParsedCards(bestParsed, parseThaiIdOcrText(nameTxt));
              bestText = `${bestText}\n[NAME-ROI] ${nameTxt}`;
            }
          }

          // ROI 3: DOB / Expiry block
          if (!bestParsed.dateOfBirthIso || (!bestParsed.expiryDateIso && !bestParsed.isLifetime)) {
            onProgress?.('กำลังเน้นอ่านวันเกิดและวันหมดอายุ...');
            const dobZone = cropNormSubBox(cardRect, {
              xmin: 260,
              xmax: 780,
              ymin: 380,
              ymax: 625,
            });
            await resetWorkerParameters(worker, PSM.SINGLE_BLOCK, '');
            const dobCanvas = buildRedChannelEnhancedCanvas(bestUprightCanvas, dobZone, {
              upscaleToWidth: 1000,
              adaptiveBinary: false,
              strongContrast: true,
            });
            const dobRes = await worker.recognize(dobCanvas);
            const dobTxt = dobRes.data?.text || '';
            if (dobTxt.trim()) {
              bestParsed = mergeParsedCards(bestParsed, parseThaiIdOcrText(dobTxt));
              bestText = `${bestText}\n[DOB-ROI] ${dobTxt}`;
            }
          }

          // ROI 4: Address block
          if (!bestParsed.addressTh || bestParsed.addressTh.length < 12) {
            onProgress?.('กำลังเน้นอ่านที่อยู่...');
            const addrZone = cropNormSubBox(cardRect, {
              xmin: 25,
              xmax: 715,
              ymin: 540,
              ymax: 830,
            });
            await resetWorkerParameters(worker, PSM.SINGLE_BLOCK, '');
            const addrCanvas = buildRedChannelEnhancedCanvas(bestUprightCanvas, addrZone, {
              upscaleToWidth: 1100,
              adaptiveBinary: false,
              strongContrast: true,
            });
            const addrRes = await worker.recognize(addrCanvas);
            const addrTxt = addrRes.data?.text || '';
            if (addrTxt.trim()) {
              bestParsed = mergeParsedCards(bestParsed, parseThaiIdOcrText(addrTxt));
              bestText = `${bestText}\n[ADDR-ROI] ${addrTxt}`;
            }
          }
        }
      }
    }

    // Map detected cardBox back into original image coordinates (0..1000)
    const invDeg = ((360 - bestOrientation) % 360) as 0 | 90 | 180 | 270;
    const cardBoxOrig = bestCardBoxUpright
      ? rotateNormBoxClockwise(bestCardBoxUpright, invDeg)
      : undefined;

    onProgress?.('กำลังตรวจจับใบหน้าและจัดกรอบรูปโปรไฟล์...');
    const faceResult = await detectLocalFaceAndPortrait(
      sourceDataUrl,
      bestOrientation,
      isDigitalDocument ? null : cardBoxOrig || null,
      {
        isCardFramed: !isDigitalDocument && bestCardIsFullFrame,
        isDigitalDocument,
      }
    );

    const idOk =
      bestParsed.idNumber.length === 13 &&
      validateThaiNationalId(bestParsed.idNumber).isValid;

    const noteParts: string[] = [];
    if (isDigitalDocument) noteParts.push('ตรวจพบไฟล์เอกสาร/ภาพข้อมูลบัตร');
    else if (bestCardBoxUpright) noteParts.push('ตรวจพบขอบบัตรอัตโนมัติ');
    if (idOk) noteParts.push('เลข 13 หลักผ่านสูตรตรวจสอบ');
    else if (bestParsed.idNumber.length === 13) noteParts.push('กรุณาตรวจทานเลขบัตร 13 หลัก');
    if (faceResult.faceBoxSource === 'local') noteParts.push('จัดกึ่งกลางใบหน้าอัตโนมัติแล้ว');

    return {
      rawText: bestText,
      data: {
        ...bestParsed,
        idNumberValid: idOk,
        cardOrientationDeg: bestOrientation,
        confidenceNoteTh: noteParts.join(' • ') || 'ประมวลผลในเครื่องเรียบร้อย',
        ...(cardBoxOrig ? { cardBox: cardBoxOrig } : {}),
        ...(faceResult.faceBox ? { faceBox: faceResult.faceBox } : {}),
        ...(faceResult.headBox ? { headBox: faceResult.headBox } : {}),
        ...(faceResult.eyeMidpoint ? { eyeMidpoint: faceResult.eyeMidpoint } : {}),
        faceBoxSource: faceResult.faceBoxSource,
      },
    };
  } finally {
    activeProgressListener = null;
    // Reset parameters so singleton worker is clean for the next scan
    await resetWorkerParameters(worker, PSM.AUTO, '');
  }
}
