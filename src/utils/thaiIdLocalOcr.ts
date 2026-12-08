import {
  FaceBoundingBox,
  ThaiIdScanData,
  detectFaceBoxViaBrowser,
  normalizeThaiIdDigits,
  validateThaiNationalId,
} from './thaiIdUtils';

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
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const THAI_MONTHS: Array<[string, number]> = [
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
  kindHint: 'dob' | 'issue' | 'expiry' | 'unknown';
}

function extractDateCandidates(lines: string[]): ParsedDateCandidate[] {
  const candidates: ParsedDateCandidate[] = [];
  const currentYear = new Date().getFullYear();

  lines.forEach((rawLine, idx) => {
    const line = normalizeThaiNumerals(rawLine);
    const lower = line.toLowerCase();
    const kindHint: ParsedDateCandidate['kindHint'] =
      /birth|เกิด|dob/.test(lower)
        ? 'dob'
        : /expir|หมดอายุ/.test(lower)
        ? 'expiry'
        : /issue|ออกบัตร/.test(lower)
        ? 'issue'
        : 'unknown';

    // English date: e.g. "8 Mar. 1982", "22 Feb 2022"
    const engMatches = line.matchAll(
      /\b(\d{1,2})\s+([A-Za-z]{3,9})\.?\s*,?\s*((?:19|20)\d{2})\b/g
    );
    for (const m of engMatches) {
      const day = Number(m[1]);
      const mon = ENG_MONTHS[m[2].toLowerCase()];
      const year = Number(m[3]);
      if (mon) {
        const iso = toIsoDate(year, mon, day);
        if (iso) {
          candidates.push({ iso, year, lineIndex: idx, kindHint });
        }
      }
    }

    // Thai BE date: e.g. "8 มี.ค. 2525", "7 ม.ค. 2573"
    const beMatch = line.match(/(?:(\d{1,2})\s+)?([^\d\s]{2,12})\s+(24\d{2}|25\d{2}|26\d{2})/);
    if (beMatch) {
      const day = beMatch[1] ? Number(beMatch[1]) : 1;
      const monToken = beMatch[2].trim();
      const beYear = Number(beMatch[3]);
      const ceYear = beYear - 543;
      let mon = 1;
      for (const [label, num] of THAI_MONTHS) {
        if (monToken.includes(label) || line.includes(label)) {
          mon = num;
          break;
        }
      }
      if (ceYear >= 1900 && ceYear <= currentYear + 40) {
        const iso = toIsoDate(ceYear, mon, day);
        if (iso) {
          candidates.push({ iso, year: ceYear, lineIndex: idx, kindHint });
        }
      }
    }
  });

  return candidates;
}

function cleanThaiTitleGlitches(raw: string): string {
  return raw
    .replace(/^[|\[\]{}()\-_=.,:;'"\s]+/, '')
    .replace(/นํายี?|นําย/g, 'นาย')
    .replace(/นางส่าว|นาวสาว|นางลาว/g, 'นางสาว')
    .replace(/น\.ส\s+(?=[ก-ฮ])/g, 'น.ส. ')
    .replace(/น\.?ส\.?\s*/g, 'น.ส. ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractThaiIdNumber(text: string): string {
  const normalized = normalizeThaiNumerals(text);
  const candidates: Array<{ digits: string; valid: boolean; score: number }> = [];

  // Look for typical 13-digit formatted or spaced patterns across lines
  const regex = /\d[\d\s\-._]{10,20}\d/g;
  for (const match of normalized.matchAll(regex)) {
    const digits = normalizeThaiIdDigits(match[0]);
    if (digits.length === 13) {
      const check = validateThaiNationalId(digits);
      candidates.push({
        digits,
        valid: check.isValid,
        score: (check.isValid ? 100 : 20) + (match[0].includes(' ') ? 5 : 0),
      });
    }
  }

  // Fallback: check individual lines with all digits joined
  for (const line of normalized.split(/\r?\n/)) {
    const digits = line.replace(/\D/g, '');
    if (digits.length === 13) {
      const check = validateThaiNationalId(digits);
      candidates.push({
        digits,
        valid: check.isValid,
        score: check.isValid ? 95 : 15,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.digits || '';
}

function extractFullName(lines: string[]): string {
  const titleRegex =
    /(นาย|นางสาว|น\.ส\.?|นาง|เด็กชาย|ด\.ช\.?|เด็กหญิง|ด\.ญ\.?|นํายี?|นําย)/;

  for (const rawLine of lines) {
    const cleaned = cleanThaiTitleGlitches(rawLine);
    const match = cleaned.match(titleRegex);
    if (!match || match.index === undefined) continue;

    // Ignore the registrar signature at the bottom of the card (e.g. "(นายอาคม จงจิระ)")
    if (/เจ้าพนักงาน|ออกบัตร|\(/.test(cleaned) && /\)/.test(cleaned)) {
      continue;
    }

    let candidate = cleaned.slice(match.index);
    // Cut off trailing English/noise tokens on the right side of the card
    candidate = candidate
      .split(/\s+(?:Name|Mr\.|Mrs\.|Miss|Ms\.|[|\[{])/i)[0]
      .replace(/[^ก-๙.\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    candidate = cleanThaiTitleGlitches(candidate);
    const words = candidate.split(' ').filter(Boolean);
    if (words.length >= 2 && candidate.length >= 6) {
      return candidate;
    }
  }

  // Fallback to English name if Thai text was unreadable
  let engFirst = '';
  let engLast = '';
  for (const rawLine of lines) {
    const nameMatch = rawLine.match(/\b(?:Mr\.|Mrs\.|Miss|Ms\.)\s+([A-Za-z\-']+)/i);
    if (nameMatch) {
      engFirst = `${nameMatch[0]}`;
    }
    const lastMatch = rawLine.match(/Last\s*name\s+([A-Za-z\-']+)/i);
    if (lastMatch) {
      engLast = lastMatch[1];
    }
  }
  return [engFirst, engLast].filter(Boolean).join(' ').trim();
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

    // Stop when reaching Thai/English date lines, issue/expiry dates, or registrar signature
    if (
      /วันออกบัตร|วันบัตรหมดอายุ|Date of Issue|Date of Expiry|เจ้าพนักงาน/i.test(line) ||
      /(?:^|\s)\d{1,2}\s+(?:ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?)\s*(?:24|25|26)\d{2}/.test(
        line
      )
    ) {
      if (collecting) break;
      continue;
    }

    const startsWithLabel = /ที่อยู่/.test(line);
    const looksLikeThaiAddress =
      /\d{1,5}(?:\/\d{1,4})?\s*(?:หมู่|ม\.|ซ\.|ซอย|ถ\.|ถนน|ต\.|แขวง|อ\.|เขต)/.test(line) ||
      /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|กรุงเทพ)/.test(line);

    if (startsWithLabel || (!collecting && looksLikeThaiAddress)) {
      collecting = true;
      const stripped = line
        .replace(/^.*ที่อยู่\s*/, '')
        .replace(/[A-Za-z]{1,4}(?:\s|$)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped) addrParts.push(stripped);
      continue;
    }

    if (collecting && addrParts.length < 3) {
      if (/^[0-9\s./-]{6,}$/.test(line)) break;
      const thaiOnly = line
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
  const fullNameTh = extractFullName(lines);
  const addressTh = extractAddress(lines);

  const dateCandidates = extractDateCandidates(lines);
  const currentYear = new Date().getFullYear();

  const dobCandidate =
    dateCandidates.find((c) => c.kindHint === 'dob') ||
    dateCandidates.find((c) => c.year <= currentYear - 12 && c.kindHint !== 'issue');

  const isLifetime = /ตลอดชีพ/.test(rawText);
  const expiryCandidate = isLifetime
    ? undefined
    : dateCandidates.find((c) => c.kindHint === 'expiry') ||
      dateCandidates.find((c) => c.year >= currentYear && c.kindHint !== 'issue');

  return {
    idNumber,
    fullNameTh,
    dateOfBirthIso: dobCandidate?.iso || '',
    expiryDateIso: expiryCandidate?.iso || '',
    isLifetime,
    addressTh,
    cardOrientationDeg: 0,
  };
}

async function buildEnhancedGrayscaleDataUrl(
  sourceDataUrl: string,
  rotateDeg: 0 | 90 | 180 | 270
): Promise<{ dataUrl: string; aspectRatio: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image load failed'));
    el.src = sourceDataUrl;
  });

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const swap = rotateDeg === 90 || rotateDeg === 270;
  const rotW = swap ? natH : natW;
  const rotH = swap ? natW : natH;

  const targetMax = Math.min(1800, Math.max(1400, Math.max(rotW, rotH)));
  const scale = targetMax / Math.max(rotW, rotH);
  const outW = Math.max(1, Math.round(rotW * scale));
  const outH = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: sourceDataUrl, aspectRatio: rotW / Math.max(1, rotH) };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Grayscale + contrast makes black Thai ID text pop over blue security patterns
  ctx.filter = 'grayscale(1) contrast(1.38) brightness(1.06)';
  ctx.translate(outW / 2, outH / 2);
  if (rotateDeg !== 0) {
    ctx.rotate((rotateDeg * Math.PI) / 180);
  }
  const drawW = Math.round(natW * scale);
  const drawH = Math.round(natH * scale);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.filter = 'none';

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    aspectRatio: outW / Math.max(1, outH),
  };
}

function scoreParsedCard(d: ThaiIdScanData): number {
  let score = 0;
  if (d.idNumber.length === 13 && validateThaiNationalId(d.idNumber).isValid) score += 60;
  else if (d.idNumber.length === 13) score += 30;
  if (d.fullNameTh) score += 25;
  if (d.dateOfBirthIso) score += 15;
  if (d.addressTh) score += 15;
  return score;
}

export async function runLocalThaiIdOcrFallback(
  sourceDataUrl: string,
  onProgress?: (msg: string) => void
): Promise<LocalOcrResult> {
  onProgress?.('กำลังโหลดชุดอ่านภาษาไทยออฟไลน์ (ครั้งแรกใช้เวลาสักครู่)...');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(['tha', 'eng'], 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        const pct = Math.round(m.progress * 100);
        onProgress?.(`กำลังอ่านข้อมูลบัตรในเครื่อง... ${pct}%`);
      }
    },
  });

  try {
    const pass0 = await buildEnhancedGrayscaleDataUrl(sourceDataUrl, 0);
    const res0 = await worker.recognize(pass0.dataUrl);
    let bestText = res0.data?.text || '';
    let bestParsed = parseThaiIdOcrText(bestText);
    let bestOrientation: 0 | 90 | 180 | 270 = 0;
    let bestAspect = pass0.aspectRatio;
    let bestScore = scoreParsedCard(bestParsed);

    // If the image wasn't clearly readable upright (e.g. rotated phone photo), test 90° and 270°
    if (bestScore < 55) {
      for (const deg of [90, 270] as const) {
        onProgress?.('กำลังตรวจแนวภาพบัตรเพิ่มเติม...');
        const passRot = await buildEnhancedGrayscaleDataUrl(sourceDataUrl, deg);
        const resRot = await worker.recognize(passRot.dataUrl);
        const txtRot = resRot.data?.text || '';
        const parsedRot = parseThaiIdOcrText(txtRot);
        const scoreRot = scoreParsedCard(parsedRot);
        if (scoreRot > bestScore) {
          bestScore = scoreRot;
          bestText = txtRot;
          bestParsed = parsedRot;
          bestOrientation = deg;
          bestAspect = passRot.aspectRatio;
          if (bestScore >= 80) break;
        }
      }
    }

    let faceBox: FaceBoundingBox | undefined =
      (await detectFaceBoxViaBrowser(sourceDataUrl, bestOrientation)) || undefined;

    // When framed tightly around an ID card (aspect ~1.35..1.85), use the physical bottom-right portrait slot
    if (!faceBox && bestAspect >= 1.32 && bestAspect <= 1.92) {
      const uprightSlot: FaceBoundingBox = {
        xmin: 736,
        xmax: 976,
        ymin: 468,
        ymax: 916,
      };
      if (bestOrientation === 0) {
        faceBox = uprightSlot;
      }
    }

    return {
      rawText: bestText,
      data: {
        ...bestParsed,
        cardOrientationDeg: bestOrientation,
        ...(faceBox ? { faceBox } : {}),
      },
    };
  } finally {
    await worker.terminate().catch(() => {});
  }
}
