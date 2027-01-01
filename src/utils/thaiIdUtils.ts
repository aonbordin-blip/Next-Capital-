export interface FaceBoundingBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export type ScanSourceType =
  | 'thai_id_card'
  | 'driver_license'
  | 'passport'
  | 'other_id'
  | 'document'
  | 'chat_or_text'
  | 'portrait_photo';

export interface FacePoint {
  x: number;
  y: number;
}

export interface ThaiIdScanData {
  sourceType?: ScanSourceType;
  sourceLabelTh?: string;
  idNumber: string;
  idNumberValid?: boolean;
  titleTh?: string;
  firstNameTh?: string;
  lastNameTh?: string;
  fullNameTh: string;
  dateOfBirthIso: string;
  dateOfBirthTh?: string;
  expiryDateIso?: string;
  isLifetime?: boolean;
  addressTh: string;
  phone?: string;
  occupation?: string;
  income?: string;
  confidenceNoteTh?: string;
  cardOrientationDeg?: number;
  faceBoxSource?: 'ai' | 'local' | 'template' | 'none';
  cardBox?: FaceBoundingBox;
  faceBox?: FaceBoundingBox;
  headBox?: FaceBoundingBox;
  eyeMidpoint?: FacePoint;
}

export interface PortraitCropOptions {
  headBox?: FaceBoundingBox | null;
  eyeMidpoint?: FacePoint | null;
  cardOrientationDeg?: number;
  fineRollDeg?: number;
  innerInsetRatio?: number;
  offsetXRatio?: number;
  offsetYRatio?: number;
  zoom?: number;
}

const MAX_CUSTOMER_PHOTO_DATA_URL_LEN = 45000;

export function sanitizeCustomerPhotoDataUrl(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CUSTOMER_PHOTO_DATA_URL_LEN) {
    return undefined;
  }
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function normalizeThaiIdDigits(raw?: string | null): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 13);
}

export function formatThaiIdDisplay(raw?: string | null): string {
  const digits = normalizeThaiIdDigits(raw);
  if (!digits) return '';
  const p1 = digits.slice(0, 1);
  const p2 = digits.slice(1, 5);
  const p3 = digits.slice(5, 10);
  const p4 = digits.slice(10, 12);
  const p5 = digits.slice(12, 13);
  return [p1, p2, p3, p4, p5].filter(Boolean).join('-');
}

export function maskThaiIdDisplay(raw?: string | null): string {
  const digits = normalizeThaiIdDigits(raw);
  if (digits.length !== 13) return formatThaiIdDisplay(digits);
  return `${digits[0]}-${digits.slice(1, 5)}-XXXXX-${digits.slice(10, 12)}-${digits[12]}`;
}

export function validateThaiNationalId(raw?: string | null): {
  isValid: boolean;
  digits: string;
  reason?: string;
} {
  const digits = normalizeThaiIdDigits(raw);
  if (!digits) {
    return { isValid: false, digits, reason: 'ยังไม่ได้ระบุเลขประจำตัวประชาชน' };
  }
  if (digits.length !== 13) {
    return {
      isValid: false,
      digits,
      reason: `ตัวเลขยังไม่ครบ 13 หลัก (มี ${digits.length} หลัก)`,
    };
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * (13 - i);
  }
  const checkDigit = (11 - (sum % 11)) % 10;
  if (checkDigit !== Number(digits[12])) {
    return {
      isValid: false,
      digits,
      reason: 'เลขหลักที่ 13 ไม่ตรงตามสูตรตรวจสอบ กรุณาตรวจทานตัวเลขกับบัตรจริงอีกครั้ง',
    };
  }
  return { isValid: true, digits };
}

export function calculateAgeFromIsoDate(isoDate?: string | null): number | null {
  const s = String(isoDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  const now = new Date();
  const currentYear = now.getFullYear();
  if (y < 1900 || y > currentYear) return null;
  let age = currentYear - y;
  const monthDiff = now.getMonth() + 1 - m;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < d)) {
    age--;
  }
  if (age < 0 || age > 120) return null;
  return age;
}

const THAI_MONTH_SHORTS = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

export function formatThaiDateFromIso(isoDate?: string | null): string {
  const s = String(isoDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  return `${d} ${THAI_MONTH_SHORTS[m - 1]} ${y + 543}`;
}

export function isThaiIdExpired(
  expiryIso?: string | null,
  isLifetime?: boolean
): boolean {
  if (isLifetime) return false;
  const s = String(expiryIso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  return s < todayIso;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้'));
      }
    };
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้'));
    reader.readAsDataURL(file);
  });
}

export interface PreparedIdScanImage {
  base64: string;
  mimeType: string;
  previewDataUrl: string;
  portraitSourceDataUrl: string;
}

export async function compressImageForIdScan(
  file: File,
  options?: { enhanceContrast?: boolean }
): Promise<PreparedIdScanImage> {
  if (!file) {
    throw new Error('ไม่พบไฟล์ภาพ');
  }

  // 2048px preserves fine Thai vowels, laser text, house numbers & chat screenshots clearly,
  // while 2200px keeps extracted face portraits razor sharp.
  const MAX_DIMENSION = 2048;
  const MAX_PORTRAIT_DIMENSION = 2200;
  const JPEG_QUALITY = 0.91;

  let objectUrl: string | null = null;
  try {
    let source: CanvasImageSource | null = null;
    let naturalW = 0;
    let naturalH = 0;
    let bitmap: ImageBitmap | null = null;

    if (typeof createImageBitmap === 'function') {
      try {
        try {
          bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        } catch {
          bitmap = await createImageBitmap(file);
        }
        naturalW = bitmap.width;
        naturalH = bitmap.height;
        source = bitmap;
      } catch {
        bitmap = null;
      }
    }

    if (!source) {
      objectUrl = URL.createObjectURL(file);
      const srcUrl = objectUrl;
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () =>
          reject(new Error('ไม่สามารถเปิดอ่านไฟล์ภาพนี้ได้ (รองรับ JPG, PNG, WebP, HEIC)'));
        el.src = srcUrl;
      });
      naturalW = img.naturalWidth || img.width || 0;
      naturalH = img.naturalHeight || img.height || 0;
      source = img;
    }

    if (!naturalW || !naturalH) {
      if (bitmap) bitmap.close();
      throw new Error('ขนาดภาพไม่ถูกต้อง');
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalW, naturalH));
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (bitmap) bitmap.close();
      throw new Error('เบราว์เซอร์ไม่รองรับการประมวลผลภาพ');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (options?.enhanceContrast) {
      ctx.filter = 'contrast(1.22) brightness(1.05) saturate(0.95)';
    }
    ctx.drawImage(source, 0, 0, targetW, targetH);
    ctx.filter = 'none';

    let previewDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    if (previewDataUrl.length > 2_200_000) {
      previewDataUrl = canvas.toDataURL('image/jpeg', 0.82);
    }

    let portraitSourceDataUrl = previewDataUrl;
    if (Math.max(naturalW, naturalH) > MAX_DIMENSION + 120) {
      const pScale = Math.min(1, MAX_PORTRAIT_DIMENSION / Math.max(naturalW, naturalH));
      const pW = Math.max(1, Math.round(naturalW * pScale));
      const pH = Math.max(1, Math.round(naturalH * pScale));
      const pCanvas = document.createElement('canvas');
      pCanvas.width = pW;
      pCanvas.height = pH;
      const pCtx = pCanvas.getContext('2d');
      if (pCtx) {
        pCtx.fillStyle = '#ffffff';
        pCtx.fillRect(0, 0, pW, pH);
        pCtx.imageSmoothingEnabled = true;
        pCtx.imageSmoothingQuality = 'high';
        pCtx.drawImage(source, 0, 0, pW, pH);
        const hiRes = pCanvas.toDataURL('image/jpeg', 0.86);
        if (hiRes.length > 0 && hiRes.length <= 3_500_000) {
          portraitSourceDataUrl = hiRes;
        }
      }
    }

    if (bitmap) bitmap.close();

    const commaIdx = previewDataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? previewDataUrl.slice(commaIdx + 1) : previewDataUrl;

    return {
      base64,
      mimeType: 'image/jpeg',
      previewDataUrl,
      portraitSourceDataUrl,
    };
  } catch (decodeErr) {
    // Fallback for HEIC/HEIF or formats browser <img> cannot decode directly:
    // send original image bytes up to 5.5MB directly to Gemini.
    if (file.size > 0 && file.size <= 5.5 * 1024 * 1024) {
      const dataUrl = await readFileAsDataUrl(file);
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/i);
      if (match) {
        const detectedMime =
          file.type && file.type.startsWith('image/')
            ? file.type.toLowerCase()
            : match[1].toLowerCase();
        return {
          base64: match[2],
          mimeType: detectedMime || 'image/jpeg',
          previewDataUrl: dataUrl,
          portraitSourceDataUrl: dataUrl,
        };
      }
    }
    throw decodeErr;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export function captureIdCardFrameFromVideo(
  videoEl: HTMLVideoElement,
  guideEl?: HTMLElement | null,
  mode: 'card' | 'full' = 'card'
): PreparedIdScanImage {
  const vw = videoEl.videoWidth || 1280;
  const vh = videoEl.videoHeight || 720;

  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (mode === 'card' && guideEl) {
    const vRect = videoEl.getBoundingClientRect();
    const gRect = guideEl.getBoundingClientRect();
    if (vRect.width > 20 && vRect.height > 20 && gRect.width > 20 && gRect.height > 20) {
      // Account for CSS object-cover scaling between intrinsic video dimensions and rendered element
      const coverScale = Math.max(vRect.width / vw, vRect.height / vh);
      const renderedW = vw * coverScale;
      const renderedH = vh * coverScale;
      const offsetX = (renderedW - vRect.width) / 2;
      const offsetY = (renderedH - vRect.height) / 2;

      const gx = gRect.left - vRect.left + offsetX;
      const gy = gRect.top - vRect.top + offsetY;
      // Add generous padding around the alignment guide so card edges & portrait corner are never clipped
      const padX = gRect.width * 0.18;
      const padY = gRect.height * 0.22;

      const rawSx = Math.floor((gx - padX) / coverScale);
      const rawSy = Math.floor((gy - padY) / coverScale);
      const rawEx = Math.ceil((gx + gRect.width + padX) / coverScale);
      const rawEy = Math.ceil((gy + gRect.height + padY) / coverScale);

      const clampedSx = Math.max(0, rawSx);
      const clampedSy = Math.max(0, rawSy);
      const clampedEx = Math.min(vw, rawEx);
      const clampedEy = Math.min(vh, rawEy);

      if (clampedEx - clampedSx >= 240 && clampedEy - clampedSy >= 150) {
        sx = clampedSx;
        sy = clampedSy;
        sw = clampedEx - clampedSx;
        sh = clampedEy - clampedSy;
      }
    }
  }

  const MAX_SIDE = 1920;
  const outScale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const outW = Math.max(1, Math.round(sw * outScale));
  const outH = Math.max(1, Math.round(sh * outScale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('เบราว์เซอร์ไม่รองรับการจับภาพจากกล้อง');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, outW, outH);

  let previewDataUrl = canvas.toDataURL('image/jpeg', 0.91);
  if (previewDataUrl.length > 1_800_000) {
    previewDataUrl = canvas.toDataURL('image/jpeg', 0.82);
  }
  const commaIdx = previewDataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? previewDataUrl.slice(commaIdx + 1) : previewDataUrl;

  return {
    base64,
    mimeType: 'image/jpeg',
    previewDataUrl,
    portraitSourceDataUrl: previewDataUrl,
  };
}

export async function prepareDataUrlForIdScan(
  sourceDataUrl: string,
  options?: { rotateDeg?: 0 | 90 | 180 | 270; enhanceContrast?: boolean }
): Promise<PreparedIdScanImage> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('ไม่สามารถประมวลผลภาพซ้ำได้'));
    el.src = sourceDataUrl;
  });

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) {
    throw new Error('ขนาดภาพไม่ถูกต้อง');
  }

  const deg = normalizeOrientationDeg(options?.rotateDeg ?? 0);
  const swapDims = deg === 90 || deg === 270;
  const rotW = swapDims ? natH : natW;
  const rotH = swapDims ? natW : natH;

  const MAX_SIDE = 1920;
  const scale = Math.min(1, MAX_SIDE / Math.max(rotW, rotH));
  const outW = Math.max(1, Math.round(rotW * scale));
  const outH = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('เบราว์เซอร์ไม่รองรับการหมุนภาพ');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (options?.enhanceContrast) {
    ctx.filter = 'contrast(1.24) brightness(1.06) saturate(0.96)';
  }
  ctx.translate(outW / 2, outH / 2);
  if (deg !== 0) {
    ctx.rotate((deg * Math.PI) / 180);
  }
  const drawW = Math.round(natW * scale);
  const drawH = Math.round(natH * scale);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.filter = 'none';

  let previewDataUrl = canvas.toDataURL('image/jpeg', 0.9);
  if (previewDataUrl.length > 1_800_000) {
    previewDataUrl = canvas.toDataURL('image/jpeg', 0.8);
  }
  const commaIdx = previewDataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? previewDataUrl.slice(commaIdx + 1) : previewDataUrl;

  return {
    base64,
    mimeType: 'image/jpeg',
    previewDataUrl,
    portraitSourceDataUrl: previewDataUrl,
  };
}

function normalizeOrientationDeg(deg?: number): 0 | 90 | 180 | 270 {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 0;
  const mod = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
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

export function deriveFaceBoxFromCardBox(
  cardBox?: FaceBoundingBox | null,
  cardOrientationDeg?: number
): FaceBoundingBox | null {
  if (!cardBox) return null;
  const { ymin, xmin, ymax, xmax } = cardBox;
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax) ||
    ymax <= ymin ||
    xmax <= xmin
  ) {
    return null;
  }

  const deg = normalizeOrientationDeg(cardOrientationDeg);
  const invDeg = ((360 - deg) % 360) as 0 | 90 | 180 | 270;
  const uCard = rotateNormBoxClockwise(
    {
      ymin: Math.max(0, Math.min(1000, ymin)),
      xmin: Math.max(0, Math.min(1000, xmin)),
      ymax: Math.max(0, Math.min(1000, ymax)),
      xmax: Math.max(0, Math.min(1000, xmax)),
    },
    deg
  );

  const cardW = uCard.xmax - uCard.xmin;
  const cardH = uCard.ymax - uCard.ymin;
  if (cardW < 60 || cardH < 60) return null;

  const uPortrait: FaceBoundingBox = {
    xmin: Math.round(uCard.xmin + cardW * 0.744),
    xmax: Math.round(uCard.xmin + cardW * 0.978),
    ymin: Math.round(uCard.ymin + cardH * 0.48),
    ymax: Math.round(uCard.ymin + cardH * 0.916),
  };

  return rotateNormBoxClockwise(uPortrait, invDeg);
}

interface BrowserDetectedFace {
  boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

interface BrowserFaceDetectorConstructor {
  new (options?: { fastMode?: boolean; maxDetectedFaces?: number }): {
    detect: (image: CanvasImageSource) => Promise<BrowserDetectedFace[]>;
  };
}

export async function detectFaceBoxViaBrowser(
  sourceDataUrl: string,
  cardOrientationDeg?: number,
  cardBox?: FaceBoundingBox | null
): Promise<FaceBoundingBox | null> {
  if (typeof window === 'undefined' || !sourceDataUrl) return null;
  const FaceDetectorCtor = (
    window as unknown as { FaceDetector?: BrowserFaceDetectorConstructor }
  ).FaceDetector;
  if (typeof FaceDetectorCtor !== 'function') return null;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = sourceDataUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return null;

    const deg = normalizeOrientationDeg(cardOrientationDeg);
    const invDeg = ((360 - deg) % 360) as 0 | 90 | 180 | 270;

    const canvas = document.createElement('canvas');
    const swapDims = deg === 90 || deg === 270;
    const uW = swapDims ? natH : natW;
    const uH = swapDims ? natW : natH;
    canvas.width = uW;
    canvas.height = uH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (deg !== 0) {
      ctx.translate(uW / 2, uH / 2);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
    } else {
      ctx.drawImage(img, 0, 0, uW, uH);
    }

    const detector = new FaceDetectorCtor({ fastMode: false, maxDetectedFaces: 4 });
    const faces = await detector.detect(canvas);
    if (!Array.isArray(faces) || faces.length === 0) return null;

    const uCard = cardBox ? rotateNormBoxClockwise(cardBox, deg) : null;

    // Normalize detected face boxes into 0..1000 upright coordinates
    const normFaces = faces
      .map((f) => f.boundingBox)
      .filter((b): b is NonNullable<BrowserDetectedFace['boundingBox']> =>
        Boolean(b && b.width > 8 && b.height > 8)
      )
      .map((b) => ({
        xmin: (b.x / uW) * 1000,
        ymin: (b.y / uH) * 1000,
        xmax: ((b.x + b.width) / uW) * 1000,
        ymax: ((b.y + b.height) / uH) * 1000,
      }))
      .filter((b) => {
        if (!uCard) return true;
        const cx = (b.xmin + b.xmax) / 2;
        const cy = (b.ymin + b.ymax) / 2;
        const cw = uCard.xmax - uCard.xmin;
        const ch = uCard.ymax - uCard.ymin;
        return (
          cx >= uCard.xmin + cw * 0.58 &&
          cx <= uCard.xmax &&
          cy >= uCard.ymin + ch * 0.28 &&
          cy <= uCard.ymax
        );
      });

    if (normFaces.length === 0) return null;

    // Prefer the right-most / bottom-right face (solid portrait vs center ghost watermark)
    normFaces.sort((a, b) => {
      const aScore = (a.xmin + a.xmax) / 2 + ((a.ymin + a.ymax) / 2) * 0.5;
      const bScore = (b.xmin + b.xmax) / 2 + ((b.ymin + b.ymax) / 2) * 0.5;
      return bScore - aScore;
    });

    const chosen = normFaces[0];
    const fw = chosen.xmax - chosen.xmin;
    const fh = chosen.ymax - chosen.ymin;
    const expandedUpright: FaceBoundingBox = {
      xmin: Math.max(0, Math.round(chosen.xmin - fw * 0.5)),
      xmax: Math.min(1000, Math.round(chosen.xmax + fw * 0.5)),
      ymin: Math.max(0, Math.round(chosen.ymin - fh * 0.5)),
      ymax: Math.min(1000, Math.round(chosen.ymax + fh * 0.76)),
    };

    return rotateNormBoxClockwise(expandedUpright, invDeg);
  } catch {
    return null;
  }
}

export interface PortraitSearchPatch {
  patchBase64: string;
  patchMimeType: string;
  uSearchBox: FaceBoundingBox;
}

export async function extractPortraitSearchPatch(
  sourceDataUrl: string,
  cardOrientationDeg?: number,
  cardBox?: FaceBoundingBox | null,
  faceBox?: FaceBoundingBox | null,
  sourceType?: ScanSourceType
): Promise<PortraitSearchPatch | null> {
  if (!sourceDataUrl) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = sourceDataUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return null;

    const deg = normalizeOrientationDeg(cardOrientationDeg);
    const swapDims = deg === 90 || deg === 270;
    const uW = swapDims ? natH : natW;
    const uH = swapDims ? natW : natH;

    const uCanvas = document.createElement('canvas');
    uCanvas.width = uW;
    uCanvas.height = uH;
    const uCtx = uCanvas.getContext('2d');
    if (!uCtx) return null;

    if (deg !== 0) {
      uCtx.translate(uW / 2, uH / 2);
      uCtx.rotate((deg * Math.PI) / 180);
      uCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
    } else {
      uCtx.drawImage(img, 0, 0, uW, uH);
    }

    const uCard = cardBox ? rotateNormBoxClockwise(cardBox, deg) : null;
    const uFace = faceBox ? rotateNormBoxClockwise(faceBox, deg) : null;
    const isThaiId = !sourceType || sourceType === 'thai_id_card';

    let searchBox: FaceBoundingBox | null = null;
    if (isThaiId && uCard && uCard.xmax - uCard.xmin >= 60 && uCard.ymax - uCard.ymin >= 60) {
      const cw = uCard.xmax - uCard.xmin;
      const ch = uCard.ymax - uCard.ymin;
      searchBox = {
        xmin: Math.max(0, Math.round(uCard.xmin + cw * 0.55)),
        xmax: Math.min(1000, Math.round(uCard.xmax + cw * 0.06)),
        ymin: Math.max(0, Math.round(uCard.ymin + ch * 0.22)),
        ymax: Math.min(1000, Math.round(uCard.ymax + ch * 0.06)),
      };
    }

    if (uFace && uFace.xmax - uFace.xmin >= 14 && uFace.ymax - uFace.ymin >= 14) {
      const fw = uFace.xmax - uFace.xmin;
      const fh = uFace.ymax - uFace.ymin;
      const paddedFace: FaceBoundingBox = {
        xmin: Math.max(0, Math.round(uFace.xmin - Math.max(42, fw * 0.6))),
        xmax: Math.min(1000, Math.round(uFace.xmax + Math.max(42, fw * 0.6))),
        ymin: Math.max(0, Math.round(uFace.ymin - Math.max(42, fh * 0.6))),
        ymax: Math.min(1000, Math.round(uFace.ymax + Math.max(42, fh * 0.55))),
      };
      searchBox = searchBox
        ? {
            xmin: Math.min(searchBox.xmin, paddedFace.xmin),
            xmax: Math.max(searchBox.xmax, paddedFace.xmax),
            ymin: Math.min(searchBox.ymin, paddedFace.ymin),
            ymax: Math.max(searchBox.ymax, paddedFace.ymax),
          }
        : paddedFace;
    }

    if (!searchBox) {
      searchBox = isThaiId
        ? { xmin: 460, ymin: 240, xmax: 1000, ymax: 1000 }
        : { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000 };
    }

    const sx = Math.max(0, Math.floor((searchBox.xmin / 1000) * uW));
    const sy = Math.max(0, Math.floor((searchBox.ymin / 1000) * uH));
    const ex = Math.min(uW, Math.ceil((searchBox.xmax / 1000) * uW));
    const ey = Math.min(uH, Math.ceil((searchBox.ymax / 1000) * uH));
    const sw = ex - sx;
    const sh = ey - sy;
    if (sw < 36 || sh < 36) return null;

    const MAX_PATCH_SIDE = 768;
    const scale = Math.min(1.8, MAX_PATCH_SIDE / Math.max(sw, sh));
    const outW = Math.max(96, Math.round(sw * scale));
    const outH = Math.max(96, Math.round(sh * scale));

    const patchCanvas = document.createElement('canvas');
    patchCanvas.width = outW;
    patchCanvas.height = outH;
    const pCtx = patchCanvas.getContext('2d');
    if (!pCtx) return null;

    pCtx.fillStyle = '#ffffff';
    pCtx.fillRect(0, 0, outW, outH);
    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = 'high';
    pCtx.drawImage(uCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

    const dataUrl = patchCanvas.toDataURL('image/jpeg', 0.92);
    const commaIdx = dataUrl.indexOf(',');
    const patchBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    if (!patchBase64) return null;

    return {
      patchBase64,
      patchMimeType: 'image/jpeg',
      uSearchBox: {
        xmin: (sx / uW) * 1000,
        ymin: (sy / uH) * 1000,
        xmax: (ex / uW) * 1000,
        ymax: (ey / uH) * 1000,
      },
    };
  } catch {
    return null;
  }
}

function rotateNormPointClockwise(
  pt: FacePoint,
  deg: 0 | 90 | 180 | 270
): FacePoint {
  if (deg === 0) return { ...pt };
  if (deg === 90) {
    return { x: 1000 - pt.y, y: pt.x };
  }
  if (deg === 180) {
    return { x: 1000 - pt.x, y: 1000 - pt.y };
  }
  return { x: pt.y, y: 1000 - pt.x };
}

export function mapRefinedFaceFromPatch(params: {
  patchPortraitBox?: FaceBoundingBox | null;
  patchHeadBox?: FaceBoundingBox | null;
  patchEyeMidpoint?: FacePoint | null;
  uSearchBox: FaceBoundingBox;
  cardOrientationDeg?: number;
}): {
  faceBox?: FaceBoundingBox;
  headBox?: FaceBoundingBox;
  eyeMidpoint?: FacePoint;
} {
  const { patchPortraitBox, patchHeadBox, patchEyeMidpoint, uSearchBox, cardOrientationDeg } = params;
  const deg = normalizeOrientationDeg(cardOrientationDeg);
  const invDeg = ((360 - deg) % 360) as 0 | 90 | 180 | 270;
  const sw = uSearchBox.xmax - uSearchBox.xmin;
  const sh = uSearchBox.ymax - uSearchBox.ymin;
  if (sw <= 0 || sh <= 0) return {};

  const mapBox = (b: FaceBoundingBox): FaceBoundingBox => ({
    xmin: Math.max(0, Math.min(1000, Math.round(uSearchBox.xmin + (b.xmin / 1000) * sw))),
    xmax: Math.max(0, Math.min(1000, Math.round(uSearchBox.xmin + (b.xmax / 1000) * sw))),
    ymin: Math.max(0, Math.min(1000, Math.round(uSearchBox.ymin + (b.ymin / 1000) * sh))),
    ymax: Math.max(0, Math.min(1000, Math.round(uSearchBox.ymin + (b.ymax / 1000) * sh))),
  });

  const uHead =
    patchHeadBox &&
    patchHeadBox.xmax > patchHeadBox.xmin &&
    patchHeadBox.ymax > patchHeadBox.ymin
      ? mapBox(patchHeadBox)
      : undefined;

  let uPortrait =
    patchPortraitBox &&
    patchPortraitBox.xmax > patchPortraitBox.xmin &&
    patchPortraitBox.ymax > patchPortraitBox.ymin
      ? mapBox(patchPortraitBox)
      : undefined;

  const uEye =
    patchEyeMidpoint &&
    Number.isFinite(patchEyeMidpoint.x) &&
    Number.isFinite(patchEyeMidpoint.y)
      ? {
          x: Math.max(0, Math.min(1000, Math.round(uSearchBox.xmin + (patchEyeMidpoint.x / 1000) * sw))),
          y: Math.max(0, Math.min(1000, Math.round(uSearchBox.ymin + (patchEyeMidpoint.y / 1000) * sh))),
        }
      : undefined;

  if (!uPortrait && uHead) {
    const hw = uHead.xmax - uHead.xmin;
    const hh = uHead.ymax - uHead.ymin;
    const hcx = uEye ? uEye.x : (uHead.xmin + uHead.xmax) / 2;
    const pw = hw * 1.95;
    const ph = hh * 2.15;
    uPortrait = {
      xmin: Math.max(0, Math.round(hcx - pw / 2)),
      xmax: Math.min(1000, Math.round(hcx + pw / 2)),
      ymin: Math.max(0, Math.round(uHead.ymin - ph * 0.14)),
      ymax: Math.min(1000, Math.round(uHead.ymin - ph * 0.14 + ph)),
    };
  }

  return {
    ...(uPortrait ? { faceBox: rotateNormBoxClockwise(uPortrait, invDeg) } : {}),
    ...(uHead ? { headBox: rotateNormBoxClockwise(uHead, invDeg) } : {}),
    ...(uEye ? { eyeMidpoint: rotateNormPointClockwise(uEye, invDeg) } : {}),
  };
}

export async function cropIdCardFacePortrait(
  sourceDataUrl: string,
  faceBox?: FaceBoundingBox | null,
  options?: PortraitCropOptions
): Promise<string | undefined> {
  if (!sourceDataUrl || !faceBox) return undefined;
  const { ymin, xmin, ymax, xmax } = faceBox;
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return undefined;
  }
  if (ymax <= ymin || xmax <= xmin) return undefined;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = sourceDataUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return undefined;

    const deg = normalizeOrientationDeg(options?.cardOrientationDeg);
    let drawSource: CanvasImageSource = img;
    let uW = natW;
    let uH = natH;
    let uFaceNorm: FaceBoundingBox = {
      ymin: Math.max(0, Math.min(1000, ymin)),
      xmin: Math.max(0, Math.min(1000, xmin)),
      ymax: Math.max(0, Math.min(1000, ymax)),
      xmax: Math.max(0, Math.min(1000, xmax)),
    };
    let uHeadNorm: FaceBoundingBox | undefined = options?.headBox
      ? {
          ymin: Math.max(0, Math.min(1000, options.headBox.ymin)),
          xmin: Math.max(0, Math.min(1000, options.headBox.xmin)),
          ymax: Math.max(0, Math.min(1000, options.headBox.ymax)),
          xmax: Math.max(0, Math.min(1000, options.headBox.xmax)),
        }
      : undefined;
    let uEyeNorm: FacePoint | undefined = options?.eyeMidpoint
      ? {
          x: Math.max(0, Math.min(1000, options.eyeMidpoint.x)),
          y: Math.max(0, Math.min(1000, options.eyeMidpoint.y)),
        }
      : undefined;

    if (deg !== 0) {
      const rotCanvas = document.createElement('canvas');
      const swapDims = deg === 90 || deg === 270;
      uW = swapDims ? natH : natW;
      uH = swapDims ? natW : natH;
      rotCanvas.width = uW;
      rotCanvas.height = uH;
      const rCtx = rotCanvas.getContext('2d');
      if (rCtx) {
        rCtx.translate(uW / 2, uH / 2);
        rCtx.rotate((deg * Math.PI) / 180);
        rCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
        drawSource = rotCanvas;
        uFaceNorm = rotateNormBoxClockwise(uFaceNorm, deg);
        if (uHeadNorm) {
          uHeadNorm = rotateNormBoxClockwise(uHeadNorm, deg);
        }
        if (uEyeNorm) {
          uEyeNorm = rotateNormPointClockwise(uEyeNorm, deg);
        }
      } else {
        uW = natW;
        uH = natH;
      }
    }

    const bx1 = (uFaceNorm.xmin / 1000) * uW;
    const by1 = (uFaceNorm.ymin / 1000) * uH;
    const bx2 = (uFaceNorm.xmax / 1000) * uW;
    const by2 = (uFaceNorm.ymax / 1000) * uH;

    const bw = bx2 - bx1;
    const bh = by2 - by1;
    if (bw < 12 || bh < 12) return undefined;

    // Trim slightly inside the detected portrait slot so card borders/text never leak into avatar
    const inset = Math.max(0, Math.min(0.12, options?.innerInsetRatio ?? 0.015));
    const ix1 = bx1 + bw * inset;
    const ix2 = bx2 - bw * inset;
    const iy1 = by1 + bh * inset;
    const iy2 = by2 - bh * inset;
    const ibw = Math.max(12, ix2 - ix1);
    const ibh = Math.max(12, iy2 - iy1);

    const zoom = Math.max(0.7, Math.min(1.45, options?.zoom ?? 1));
    const hasValidHead = Boolean(
      uHeadNorm && uHeadNorm.xmax > uHeadNorm.xmin && uHeadNorm.ymax > uHeadNorm.ymin
    );

    let side = Math.min(ibw, ibh);
    let centerX = (ix1 + ix2) / 2;
    let sy = iy1 + Math.max(0, (ibh - side) * 0.14);

    if (hasValidHead && uHeadNorm) {
      const hx1 = (uHeadNorm.xmin / 1000) * uW;
      const hx2 = (uHeadNorm.xmax / 1000) * uW;
      const hy1 = (uHeadNorm.ymin / 1000) * uH;
      const hy2 = (uHeadNorm.ymax / 1000) * uH;
      const hw = hx2 - hx1;
      const hh = hy2 - hy1;
      const headCx = (hx1 + hx2) / 2;
      const anchorX = uEyeNorm ? (uEyeNorm.x / 1000) * uW : headCx;

      if (hw >= 6 && hh >= 8) {
        // Balanced passport/avatar square framing without clipping hair or chin
        const idealSide = Math.max(hh * 1.9, hw * 1.85);
        const minReasonable = Math.min(ibw, ibh) * 0.8;
        side = Math.max(minReasonable, Math.min(Math.max(ibw, ibh) * 1.05, idealSide));
        side = Math.min(side, Math.min(uW, uH));
      }

      if (anchorX >= bx1 - bw * 0.18 && anchorX <= bx2 + bw * 0.18) {
        centerX = anchorX;
      }

      side = Math.max(20, Math.min(Math.min(uW, uH), side / zoom));

      // Place eyes around ~38% down from top of avatar (classic portrait rule) when eye midpoint is available
      if (uEyeNorm) {
        const eyeY = (uEyeNorm.y / 1000) * uH;
        const eyeBasedSy = eyeY - side * 0.38;
        // Also ensure top of hair has breathing room
        sy = Math.min(eyeBasedSy, hy1 - side * 0.08);
      } else {
        sy = hy1 - side * 0.13;
      }
    } else {
      if (uEyeNorm) {
        const eyeX = (uEyeNorm.x / 1000) * uW;
        const eyeY = (uEyeNorm.y / 1000) * uH;
        if (eyeX >= bx1 - bw * 0.15 && eyeX <= bx2 + bw * 0.15) {
          centerX = eyeX;
        }
        side = Math.max(20, Math.min(Math.min(uW, uH), side / zoom));
        sy = eyeY - side * 0.38;
      } else {
        side = Math.max(20, Math.min(Math.min(uW, uH), side / zoom));
        sy = iy1 + Math.max(0, (ibh - side) * 0.14);
      }
    }

    const offsetXRatio = options?.offsetXRatio ?? 0;
    const offsetYRatio = options?.offsetYRatio ?? 0;
    let sx = centerX - side / 2 + offsetXRatio * side;
    sy = sy + offsetYRatio * side;

    // Clamp cleanly to the image boundary so head-centered framing isn't pushed off-center by a tight box
    if (zoom >= 1 && !hasValidHead && !uEyeNorm && side <= ibw) {
      sx = Math.max(ix1, Math.min(ix2 - side, sx));
    } else {
      sx = Math.max(0, Math.min(uW - side, sx));
    }

    if (zoom >= 1 && !hasValidHead && !uEyeNorm && side <= ibh) {
      sy = Math.max(iy1, Math.min(iy2 - side, sy));
    } else {
      sy = Math.max(0, Math.min(uH - side, sy));
    }

    const sw = Math.max(1, Math.min(side, uW - sx));
    const sh = Math.max(1, Math.min(side, uH - sy));
    const cropCx = sx + sw / 2;
    const cropCy = sy + sh / 2;

    const rawRoll = Number(options?.fineRollDeg);
    const fineRoll =
      Number.isFinite(rawRoll) && Math.abs(rawRoll) >= 1.0 && Math.abs(rawRoll) <= 20
        ? rawRoll
        : 0;

    const renderAvatar = (targetPx: number, quality: number): string => {
      const canvas = document.createElement('canvas');
      canvas.width = targetPx;
      canvas.height = targetPx;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetPx, targetPx);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (fineRoll !== 0) {
        const rad = (fineRoll * Math.PI) / 180;
        const cornerPad = 1 + Math.min(0.18, Math.abs(Math.sin(rad)) * 0.55);
        const drawScale = (targetPx / sw) * cornerPad;
        ctx.save();
        ctx.translate(targetPx / 2, targetPx / 2);
        ctx.rotate(rad);
        ctx.scale(drawScale, drawScale);
        ctx.drawImage(drawSource, -cropCx, -cropCy);
        ctx.restore();
      } else {
        ctx.drawImage(
          drawSource,
          Math.max(0, Math.round(sx)),
          Math.max(0, Math.round(sy)),
          Math.max(1, Math.round(sw)),
          Math.max(1, Math.round(sh)),
          0,
          0,
          targetPx,
          targetPx
        );
      }
      return canvas.toDataURL('image/jpeg', quality);
    };

    let result = renderAvatar(256, 0.88);
    if (result.length > 34000) {
      result = renderAvatar(256, 0.78);
    }
    if (result.length > 42000) {
      result = renderAvatar(192, 0.74);
    }
    return sanitizeCustomerPhotoDataUrl(result);
  } catch {
    return undefined;
  }
}
