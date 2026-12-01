import {
  ThaiIdScanData,
  normalizeThaiIdDigits,
  sanitizeCustomerPhotoDataUrl,
} from './thaiIdUtils';

export interface SmartCardReadResult extends ThaiIdScanData {
  photoDataUrl?: string;
  readerName?: string;
  sourceLabel: string;
}

export interface SmartCardAgentPreset {
  id: string;
  label: string;
  url: string;
  description: string;
}

export const SMART_CARD_STORAGE_KEY = 'ncap_smartcard_agent_url';

export const SMART_CARD_AGENT_PRESETS: SmartCardAgentPreset[] = [
  {
    id: 'auto',
    label: 'อัตโนมัติ',
    url: '',
    description: 'ตรวจหาตัวกลางอัตโนมัติ (พอร์ต 9898, 8182, 8089, 9000)',
  },
  {
    id: 'local_9898_http',
    label: 'PC Bridge (:9898)',
    url: 'http://127.0.0.1:9898/read',
    description: 'เชื่อมต่อสคริปต์ตัวกลาง Windows / HTTP Localhost',
  },
  {
    id: 'ws_9898',
    label: 'WS Agent (:9898)',
    url: 'ws://127.0.0.1:9898/ws',
    description: 'Smart Card WebSocket Agent มาตรฐาน',
  },
  {
    id: 'rd_8182',
    label: 'R&D / IDW (:8182)',
    url: 'ws://127.0.0.1:8182',
    description: 'ตัวกลาง IDW / Smart Card WebSocket พอร์ต 8182',
  },
];

const DEFAULT_CANDIDATE_ENDPOINTS = [
  'http://127.0.0.1:9898/read',
  'ws://127.0.0.1:9898/ws',
  'ws://127.0.0.1:8182',
  'http://127.0.0.1:8182/read',
  'ws://127.0.0.1:8089',
  'http://127.0.0.1:9000/read',
];

const THAI_MONTH_MAP: Record<string, string> = {
  'ม.ค.': '01',
  มกราคม: '01',
  'ก.พ.': '02',
  กุมภาพันธ์: '02',
  'มี.ค.': '03',
  มีนาคม: '03',
  'เม.ย.': '04',
  เมษายน: '04',
  'พ.ค.': '05',
  พฤษภาคม: '05',
  'มิ.ย.': '06',
  มิถุนายน: '06',
  'ก.ค.': '07',
  กรกฎาคม: '07',
  'ส.ค.': '08',
  สิงหาคม: '08',
  'ก.ย.': '09',
  กันยายน: '09',
  'ต.ค.': '10',
  ตุลาคม: '10',
  'พ.ย.': '11',
  พฤศจิกายน: '11',
  'ธ.ค.': '12',
  ธันวาคม: '12',
};

function cleanCardText(raw: unknown, maxLen = 400): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/#+/g, ' ')
    .replace(/\u0000+/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function toGregorianYear(y: number): number {
  if (y >= 2400) return y - 543;
  return y;
}

export function normalizeSmartCardDateToIso(raw?: unknown): {
  iso: string;
  isLifetime: boolean;
} {
  if (raw === null || raw === undefined) return { iso: '', isLifetime: false };
  const s = String(raw).trim();
  if (!s) return { iso: '', isLifetime: false };
  if (s.includes('ตลอดชีพ') || s === '99999999' || s === '9999-99-99') {
    return { iso: '', isLifetime: true };
  }

  // Compact 8-digit YYYYMMDD (either BE e.g. 25350415 or CE e.g. 19920415)
  const compact = s.replace(/\D/g, '');
  if (compact.length === 8) {
    const first4 = Number(compact.slice(0, 4));
    const last4 = Number(compact.slice(4, 8));
    if (first4 >= 1900 && first4 <= 2700) {
      const ceYear = toGregorianYear(first4);
      const mm = compact.slice(4, 6);
      const dd = compact.slice(6, 8);
      const mNum = Number(mm);
      const dNum = Number(dd);
      if (ceYear >= 1900 && ceYear <= 2150 && mNum >= 1 && mNum <= 12) {
        const safeDay = dNum >= 1 && dNum <= 31 ? dd : '01';
        return { iso: `${ceYear}-${mm}-${safeDay}`, isLifetime: false };
      }
    } else if (last4 >= 1900 && last4 <= 2700) {
      // DDMMYYYY
      const ceYear = toGregorianYear(last4);
      const dd = compact.slice(0, 2);
      const mm = compact.slice(2, 4);
      const mNum = Number(mm);
      const dNum = Number(dd);
      if (ceYear >= 1900 && ceYear <= 2150 && mNum >= 1 && mNum <= 12) {
        const safeDay = dNum >= 1 && dNum <= 31 ? dd : '01';
        return { iso: `${ceYear}-${mm}-${safeDay}`, isLifetime: false };
      }
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdMatch) {
    const ceYear = toGregorianYear(Number(ymdMatch[1]));
    const mNum = Number(ymdMatch[2]);
    const dNum = Math.max(1, Math.min(31, Number(ymdMatch[3]) || 1));
    if (ceYear >= 1900 && ceYear <= 2150 && mNum >= 1 && mNum <= 12) {
      return {
        iso: `${ceYear}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`,
        isLifetime: false,
      };
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const ceYear = toGregorianYear(Number(dmyMatch[3]));
    const mNum = Number(dmyMatch[2]);
    const dNum = Math.max(1, Math.min(31, Number(dmyMatch[1]) || 1));
    if (ceYear >= 1900 && ceYear <= 2150 && mNum >= 1 && mNum <= 12) {
      return {
        iso: `${ceYear}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`,
        isLifetime: false,
      };
    }
  }

  // Thai text date e.g. "15 เม.ย. 2535" or "15 เมษายน 2535"
  const yearMatch = s.match(/(19\d{2}|20\d{2}|24\d{2}|25\d{2}|26\d{2})/);
  if (yearMatch) {
    const ceYear = toGregorianYear(Number(yearMatch[1]));
    let mm = '01';
    for (const [label, code] of Object.entries(THAI_MONTH_MAP)) {
      if (s.includes(label)) {
        mm = code;
        break;
      }
    }
    const dayMatch = s.match(/(?:^|\s)(\d{1,2})(?=\s)/);
    const dd = dayMatch ? String(Math.max(1, Math.min(31, Number(dayMatch[1])))).padStart(2, '0') : '01';
    if (ceYear >= 1900 && ceYear <= 2150) {
      return { iso: `${ceYear}-${mm}-${dd}`, isLifetime: false };
    }
  }

  return { iso: '', isLifetime: false };
}

export async function normalizeSmartCardPhotoDataUrl(
  rawPhoto?: unknown
): Promise<string | undefined> {
  if (typeof rawPhoto !== 'string') return undefined;
  const trimmed = rawPhoto.trim();
  if (!trimmed || trimmed.length < 32) return undefined;

  const dataUrl = trimmed.startsWith('data:image/')
    ? trimmed
    : `data:image/jpeg;base64,${trimmed.replace(/\s+/g, '')}`;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid smart card photo'));
      el.src = dataUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return undefined;

    // Official Thai ID chip photo is portrait ~297x358; square-crop cleanly from top so head & shoulders stay crisp
    const size = 160;
    const cropSide = Math.min(natW, natH);
    const sx = Math.max(0, Math.round((natW - cropSide) / 2));
    const sy = 0;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return sanitizeCustomerPhotoDataUrl(dataUrl);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, size, size);

    let compressed = canvas.toDataURL('image/jpeg', 0.85);
    if (compressed.length > 32000) {
      compressed = canvas.toDataURL('image/jpeg', 0.72);
    }
    return sanitizeCustomerPhotoDataUrl(compressed);
  } catch {
    return sanitizeCustomerPhotoDataUrl(dataUrl);
  }
}

function pickFirstString(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return '';
}

function unwrapSmartCardObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (obj.ok === false && typeof obj.error === 'string' && obj.error.trim()) {
    throw new Error(obj.error.trim());
  }

  // Unwrap nested event envelopes e.g. { event: 'smc-data', payload: { personal: ... } } or { data: { ... } }
  const nested = obj.payload ?? obj.data ?? obj.result ?? obj.card ?? obj.personal;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const merged: Record<string, unknown> = { ...obj, ...(nested as Record<string, unknown>) };
    const innerPersonal = (nested as Record<string, unknown>).personal;
    if (innerPersonal && typeof innerPersonal === 'object') {
      Object.assign(merged, innerPersonal as Record<string, unknown>);
    }
    return merged;
  }
  return obj;
}

export async function parseSmartCardJsonPayload(
  raw: unknown,
  sourceLabel = 'เครื่องอ่านบัตร Smart Card'
): Promise<SmartCardReadResult | null> {
  const obj = unwrapSmartCardObject(raw);
  if (!obj) return null;

  // Handle nested name object e.g. { name: { full_name, prefix, firstname, lastname } }
  const nameObj =
    obj.name && typeof obj.name === 'object'
      ? (obj.name as Record<string, unknown>)
      : obj.thName && typeof obj.thName === 'object'
      ? (obj.thName as Record<string, unknown>)
      : null;

  const idNumber = normalizeThaiIdDigits(
    pickFirstString(obj, [
      'idNumber',
      'cid',
      'CID',
      'citizenId',
      'citizen_id',
      'pid',
      'PID',
      'nationalId',
      'NationalID',
      'cardNo',
      'CardNo',
      'idCard',
    ])
  );

  let fullNameTh = cleanCardText(
    pickFirstString(obj, [
      'fullNameTh',
      'fullnameTh',
      'th_fullname',
      'thFullname',
      'fullname',
      'fullName',
      'thaiName',
      'nameTH',
      'ThFullName',
      'THFullName',
    ]) ||
      (nameObj
        ? pickFirstString(nameObj, ['full_name', 'fullName', 'fullname', 'th'])
        : ''),
    200
  );

  if (!fullNameTh) {
    const title = cleanCardText(
      pickFirstString(obj, [
        'titleTh',
        'th_prefix',
        'prefixTh',
        'prefix',
        'TitleNameTh',
        'PrefixTH',
      ]) || (nameObj ? pickFirstString(nameObj, ['prefix', 'title']) : ''),
      40
    );
    const first = cleanCardText(
      pickFirstString(obj, [
        'firstNameTh',
        'th_firstname',
        'firstnameTh',
        'firstname',
        'FirstNameTh',
        'FirstNameTH',
      ]) || (nameObj ? pickFirstString(nameObj, ['firstname', 'firstName']) : ''),
      80
    );
    const last = cleanCardText(
      pickFirstString(obj, [
        'lastNameTh',
        'th_lastname',
        'lastnameTh',
        'lastname',
        'LastNameTh',
        'LastNameTH',
      ]) || (nameObj ? pickFirstString(nameObj, ['lastname', 'lastName']) : ''),
      80
    );
    fullNameTh = [title, first, last].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  const rawDob = pickFirstString(obj, [
    'dateOfBirthIso',
    'dob',
    'DOB',
    'dateOfBirth',
    'date_of_birth',
    'birthDate',
    'birth_date',
    'BirthDate',
    'DateOfBirth',
  ]);
  const dobParsed = normalizeSmartCardDateToIso(rawDob);

  const rawExpiry = pickFirstString(obj, [
    'expiryDateIso',
    'expireDate',
    'expire_date',
    'expiryDate',
    'ExpireDate',
    'ExpiryDate',
    'cardExpireDate',
  ]);
  const expiryParsed = normalizeSmartCardDateToIso(rawExpiry);
  const isLifetime = Boolean(obj.isLifetime) || expiryParsed.isLifetime;

  let addressTh = cleanCardText(
    pickFirstString(obj, [
      'addressTh',
      'address',
      'Address',
      'fullAddress',
      'thAddress',
      'AddressTH',
    ]),
    500
  );

  if (!addressTh && obj.address && typeof obj.address === 'object') {
    const addrObj = obj.address as Record<string, unknown>;
    addressTh = cleanCardText(
      [
        pickFirstString(addrObj, ['houseNo', 'house_no', 'no']),
        pickFirstString(addrObj, ['moo', 'Moo']) ? `หมู่ที่ ${pickFirstString(addrObj, ['moo', 'Moo'])}` : '',
        pickFirstString(addrObj, ['trok', 'soi']),
        pickFirstString(addrObj, ['road', 'thanon']),
        pickFirstString(addrObj, ['subdistrict', 'tambol', 'tumbol']),
        pickFirstString(addrObj, ['district', 'amphoe', 'amphur']),
        pickFirstString(addrObj, ['province', 'changwat']),
      ]
        .filter(Boolean)
        .join(' '),
      500
    );
  }

  const rawPhoto = pickFirstString(obj, [
    'photoDataUrl',
    'photo',
    'Photo',
    'photoBase64',
    'photo_base64',
    'image',
    'picture',
    'avatar',
  ]);
  const photoDataUrl = await normalizeSmartCardPhotoDataUrl(rawPhoto);
  const readerName = cleanCardText(
    pickFirstString(obj, ['readerName', 'reader', 'deviceName']),
    120
  );

  if (!idNumber && !fullNameTh && !addressTh) {
    return null;
  }

  return {
    idNumber,
    fullNameTh,
    dateOfBirthIso: dobParsed.iso,
    expiryDateIso: isLifetime ? '' : expiryParsed.iso,
    isLifetime,
    addressTh,
    ...(photoDataUrl ? { photoDataUrl } : {}),
    ...(readerName ? { readerName } : {}),
    sourceLabel,
  };
}

export async function parseSmartCardRawText(
  rawText: string
): Promise<SmartCardReadResult | null> {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Try JSON directly first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const item = Array.isArray(parsed) ? parsed[0] : parsed;
      const result = await parseSmartCardJsonPayload(item, 'วางข้อมูลจากเครื่องอ่านบัตร (JSON)');
      if (result) return result;
    } catch {
      // fall through to text parser
    }
  }

  // 2. Extract 13-digit Thai ID
  const idMatch = trimmed.match(/(\d[\d\s-]{11,16}\d)/);
  const idNumber = idMatch ? normalizeThaiIdDigits(idMatch[1]) : '';

  // 3. Extract line-based key/value or Thai prefix lines
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let fullNameTh = '';
  let birthRaw = '';
  let expiryRaw = '';
  let addressTh = '';

  for (const line of lines) {
    const cleanLine = line.replace(/#+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!fullNameTh) {
      const nameLabeled = cleanLine.match(
        /(?:ชื่อ(?:-?นามสกุล|-?สกุล)?|Full\s*Name|Name\s*TH)\s*[:：]\s*(.+)$/i
      );
      if (nameLabeled) {
        fullNameTh = cleanCardText(nameLabeled[1], 200);
        continue;
      }
      if (/^(?:นาย|นางสาว|นาง|น\.ส\.|เด็กชาย|เด็กหญิง|ด\.ช\.|ด\.ญ\.|Mr\.|Mrs\.|Miss)\s*/i.test(cleanLine) && !/[0-9]{5}/.test(cleanLine)) {
        fullNameTh = cleanCardText(cleanLine, 200);
        continue;
      }
    }

    if (!birthRaw) {
      const dobLabeled = cleanLine.match(
        /(?:วัน(?:เดือนปี)?เกิด|เกิดวันที่|DOB|Birth\s*Date)\s*[:：]\s*(.+)$/i
      );
      if (dobLabeled) {
        birthRaw = dobLabeled[1].trim();
        continue;
      }
    }

    if (!expiryRaw) {
      const expLabeled = cleanLine.match(
        /(?:วัน(?:บัตร)?หมดอายุ|หมดอายุ|Expire(?:\s*Date)?)\s*[:：]\s*(.+)$/i
      );
      if (expLabeled) {
        expiryRaw = expLabeled[1].trim();
        continue;
      }
    }

    if (!addressTh) {
      const addrLabeled = cleanLine.match(
        /(?:ที่อยู่(?:ตามบัตร)?|Address)\s*[:：]\s*(.+)$/i
      );
      if (addrLabeled) {
        addressTh = cleanCardText(addrLabeled[1], 500);
        continue;
      }
      if (/(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|หมู่|ม\.\d)/.test(cleanLine)) {
        addressTh = cleanCardText(cleanLine, 500);
      }
    }
  }

  const dobParsed = normalizeSmartCardDateToIso(birthRaw);
  const expParsed = normalizeSmartCardDateToIso(expiryRaw);

  if (!idNumber && !fullNameTh && !addressTh) {
    return null;
  }

  return {
    idNumber,
    fullNameTh,
    dateOfBirthIso: dobParsed.iso,
    expiryDateIso: expParsed.isLifetime ? '' : expParsed.iso,
    isLifetime: expParsed.isLifetime,
    addressTh,
    sourceLabel: 'นำเข้าข้อความจากเครื่องอ่านบัตร',
  };
}

async function tryReadViaHttp(
  url: string,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<SmartCardReadResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const errMsg =
        json && typeof json === 'object' && typeof (json as { error?: unknown }).error === 'string'
          ? (json as { error: string }).error
          : `ตัวกลางตอบกลับสถานะ ${res.status}`;
      throw new Error(errMsg);
    }
    const parsed = await parseSmartCardJsonPayload(json, 'เครื่องอ่านบัตร (Local HTTP Bridge)');
    if (!parsed) {
      throw new Error('ไม่ได้รับข้อมูลบัตรประชาชนจากเครื่องอ่านบัตร');
    }
    return parsed;
  } finally {
    window.clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

async function tryReadViaWebSocket(
  url: string,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<SmartCardReadResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let ws: WebSocket | null = null;
    let timer = 0;

    const cleanup = () => {
      window.clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onAbort);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };

    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    const onAbort = () => fail('ยกเลิกการเชื่อมต่อเครื่องอ่านบัตรแล้ว');
    outerSignal?.addEventListener('abort', onAbort, { once: true });

    timer = window.setTimeout(() => {
      fail('หมดเวลาเชื่อมต่อตัวกลาง WebSocket (กรุณาตรวจสอบว่าเสียบบัตรแน่นและเปิดแอปตัวกลางแล้ว)');
    }, timeoutMs);

    try {
      ws = new WebSocket(url);
    } catch (err) {
      fail(
        err instanceof Error
          ? err.message
          : 'เบราว์เซอร์บล็อกการเชื่อมต่อ Local WebSocket (แนะนำเปิดแอปใน Chrome โดยตรง)'
      );
      return;
    }

    ws.onopen = () => {
      // Send gentle read requests compatible with common Thai ID / R&D WebSocket agents
      try {
        ws?.send(JSON.stringify({ command: 'read', action: 'read', readPhoto: true }));
      } catch {
        // ignore
      }
    };

    ws.onmessage = (event) => {
      if (settled) return;
      void (async () => {
        try {
          const rawData = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
          if (rawData && typeof rawData === 'object') {
            const evName = String(
              (rawData as { event?: unknown; type?: unknown }).event ??
                (rawData as { event?: unknown; type?: unknown }).type ??
                ''
            ).toLowerCase();
            if (evName.includes('error') || (rawData as { ok?: unknown }).ok === false) {
              const errMsg =
                typeof (rawData as { message?: unknown; error?: unknown }).message === 'string'
                  ? (rawData as { message: string }).message
                  : typeof (rawData as { error?: unknown }).error === 'string'
                  ? (rawData as { error: string }).error
                  : 'เครื่องอ่านบัตรรายงานข้อผิดพลาด';
              fail(errMsg);
              return;
            }
            if (evName === 'smc-removed' || evName === 'card_removed') {
              fail('กรุณาเสียบบัตรประชาชนเข้ากับเครื่องอ่านบัตรแล้วลองใหม่อีกครั้ง');
              return;
            }
          }

          const parsed = await parseSmartCardJsonPayload(
            rawData,
            'เครื่องอ่านบัตร (Local WebSocket)'
          );
          if (parsed) {
            settled = true;
            cleanup();
            resolve(parsed);
          }
        } catch (err) {
          if (err instanceof Error && err.message && !err.message.includes('JSON')) {
            fail(err.message);
          }
        }
      })();
    };

    ws.onerror = () => {
      fail(`ไม่สามารถเชื่อมต่อ ${url} ได้`);
    };

    ws.onclose = () => {
      if (!settled) {
        fail(`การเชื่อมต่อกับ ${url} ถูกปิดก่อนได้รับข้อมูลบัตร`);
      }
    };
  });
}

export async function readFromLocalSmartCardAgent(
  customEndpoint?: string,
  signal?: AbortSignal
): Promise<SmartCardReadResult> {
  const trimmed = (customEndpoint || '').trim();
  const candidates = trimmed ? [trimmed] : DEFAULT_CANDIDATE_ENDPOINTS;

  let lastCardSpecificError = '';

  for (const endpoint of candidates) {
    if (signal?.aborted) {
      throw new Error('ยกเลิกการอ่านบัตรแล้ว');
    }
    const lower = endpoint.toLowerCase();
    try {
      if (lower.startsWith('ws://') || lower.startsWith('wss://')) {
        return await tryReadViaWebSocket(endpoint, trimmed ? 7500 : 2200, signal);
      }
      const httpUrl = lower.startsWith('http://') || lower.startsWith('https://')
        ? endpoint
        : `http://${endpoint}`;
      return await tryReadViaHttp(httpUrl, trimmed ? 8000 : 2200, signal);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // If an agent ACTUALLY responded with a card/reader error (e.g. "ไม่พบบัตร"), surface that immediately!
      if (
        msg &&
        !msg.includes('Failed to fetch') &&
        !msg.includes('NetworkError') &&
        !msg.includes('ไม่สามารถเชื่อมต่อ') &&
        !msg.includes('ถูกปิดก่อน') &&
        !msg.includes('หมดเวลาเชื่อมต่อ') &&
        !msg.includes('aborted')
      ) {
        lastCardSpecificError = msg;
        if (trimmed) break;
      }
    }
  }

  if (lastCardSpecificError) {
    throw new Error(lastCardSpecificError);
  }

  throw new Error(
    trimmed
      ? `ไม่พบตัวกลางอ่านบัตรที่ ${trimmed} — กรุณาตรวจสอบว่าเสียบเครื่องอ่านบัตรและเปิดแอป/สคริปต์ตัวกลางไว้บนเครื่องนี้แล้ว`
      : 'ยังไม่พบโปรแกรมหรือแอปตัวกลางเครื่องอ่านบัตร (Local Agent) กำลังทำงานบนเครื่องนี้ — กรุณาเปิดแอปตัวกลางบน Android (เช่น R&D IDW Agent) หรือรันสคริปต์ตัวกลางบน Windows แล้วกดลองใหม่อีกครั้ง'
  );
}

const WINDOWS_BRIDGE_PS1 = `# Next Capital - Thai National ID Card Local Bridge (SCR3310 v2.0 / TDA3310C2)
# Run on Windows 10/11: Right-click -> Run with PowerShell
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class ThaiIdPcsc {
    [StructLayout(LayoutKind.Sequential)]
    public struct SCARD_IO_REQUEST {
        public uint dwProtocol;
        public uint cbPciLength;
    }

    [DllImport("winscard.dll", CharSet = CharSet.Unicode)]
    public static extern int SCardEstablishContext(uint dwScope, IntPtr pvReserved1, IntPtr pvReserved2, out IntPtr phContext);

    [DllImport("winscard.dll", CharSet = CharSet.Unicode)]
    public static extern int SCardReleaseContext(IntPtr hContext);

    [DllImport("winscard.dll", CharSet = CharSet.Unicode)]
    public static extern int SCardListReaders(IntPtr hContext, string mszGroups, byte[] mszReaders, ref int pcchReaders);

    [DllImport("winscard.dll", CharSet = CharSet.Unicode)]
    public static extern int SCardConnect(IntPtr hContext, string szReader, uint dwShareMode, uint dwPreferredProtocols, out IntPtr phCard, out uint pdwActiveProtocol);

    [DllImport("winscard.dll")]
    public static extern int SCardDisconnect(IntPtr hCard, uint dwDisposition);

    [DllImport("winscard.dll")]
    public static extern int SCardTransmit(IntPtr hCard, ref SCARD_IO_REQUEST pioSendPci, byte[] pbSendBuffer, int cbSendLength, IntPtr pioRecvPci, byte[] pbRecvBuffer, ref int pcbRecvLength);

    private static byte[] SendApdu(IntPtr hCard, uint protocol, byte[] apdu, out byte sw1, out byte sw2) {
        SCARD_IO_REQUEST pci = new SCARD_IO_REQUEST { dwProtocol = protocol, cbPciLength = 8 };
        byte[] recv = new byte[512];
        int recvLen = recv.Length;
        int rc = SCardTransmit(hCard, ref pci, apdu, apdu.Length, IntPtr.Zero, recv, ref recvLen);
        if (rc != 0 || recvLen < 2) {
            throw new Exception("SCardTransmit failed: 0x" + rc.ToString("X8"));
        }
        sw1 = recv[recvLen - 2];
        sw2 = recv[recvLen - 1];
        int dataLen = recvLen - 2;

        if (sw1 == 0x61) {
            byte[] getResp = new byte[] { 0x00, 0xC0, 0x00, 0x00, sw2 };
            byte[] respBuf = new byte[512];
            int respBufLen = respBuf.Length;
            rc = SCardTransmit(hCard, ref pci, getResp, getResp.Length, IntPtr.Zero, respBuf, ref respBufLen);
            if (rc != 0 || respBufLen < 2) {
                throw new Exception("GET RESPONSE failed: 0x" + rc.ToString("X8"));
            }
            sw1 = respBuf[respBufLen - 2];
            sw2 = respBuf[respBufLen - 1];
            byte[] outBytes = new byte[respBufLen - 2];
            Array.Copy(respBuf, outBytes, outBytes.Length);
            return outBytes;
        }

        byte[] res = new byte[dataLen];
        Array.Copy(recv, res, dataLen);
        return res;
    }

    private static string ReadText(IntPtr hCard, uint protocol, byte p1, byte p2, byte len) {
        byte sw1, sw2;
        byte[] cmd = new byte[] { 0x80, 0xB0, p1, p2, 0x02, 0x00, len };
        byte[] data = SendApdu(hCard, protocol, cmd, out sw1, out sw2);
        Encoding tis620 = Encoding.GetEncoding(874);
        return tis620.GetString(data).Replace("\\0", "").Trim();
    }

    public static Dictionary<string, string> ReadCard(bool includePhoto) {
        IntPtr ctx = IntPtr.Zero;
        IntPtr card = IntPtr.Zero;
        try {
            int rc = SCardEstablishContext(2, IntPtr.Zero, IntPtr.Zero, out ctx);
            if (rc != 0) rc = SCardEstablishContext(0, IntPtr.Zero, IntPtr.Zero, out ctx);
            if (rc != 0) throw new Exception("ไม่สามารถเปิด Smart Card Service ได้ (0x" + rc.ToString("X8") + ")");

            int chars = 0;
            rc = SCardListReaders(ctx, null, null, ref chars);
            if (rc != 0 || chars <= 2) throw new Exception("ไม่พบเครื่องอ่านบัตร (กรุณาเสียบสาย USB เครื่องอ่านบัตร SCR3310 / TDA3310C2)");

            byte[] buf = new byte[chars * 2];
            rc = SCardListReaders(ctx, null, buf, ref chars);
            if (rc != 0) throw new Exception("อ่านรายชื่อเครื่องอ่านบัตรไม่สำเร็จ");

            string allReaders = Encoding.Unicode.GetString(buf).TrimEnd('\\0');
            string[] readers = allReaders.Split(new char[] { '\\0' }, StringSplitOptions.RemoveEmptyEntries);
            if (readers.Length == 0) throw new Exception("ไม่พบเครื่องอ่านบัตรที่เชื่อมต่ออยู่");

            string chosenReader = readers[0];
            uint activeProto = 0;
            rc = SCardConnect(ctx, chosenReader, 2, 3, out card, out activeProto);
            if (rc != 0) throw new Exception("กรุณาเสียบบัตรประชาชนเข้ากับเครื่องอ่านบัตร (" + chosenReader + ")");

            byte sw1, sw2;
            byte[] selectCmd = new byte[] { 0x00, 0xA4, 0x04, 0x00, 0x08, 0xA0, 0x00, 0x00, 0x00, 0x54, 0x48, 0x00, 0x01 };
            SendApdu(card, activeProto, selectCmd, out sw1, out sw2);
            if (sw1 != 0x90) throw new Exception("บัตรนี้ไม่ใช่บัตรประชาชนไทย หรือหน้าสัมผัสชิปไม่สะอาด");

            var dict = new Dictionary<string, string>();
            dict["readerName"] = chosenReader;
            dict["cid"] = ReadText(card, activeProto, 0x00, 0x04, 0x0D);
            dict["th_fullname"] = ReadText(card, activeProto, 0x00, 0x11, 0x64);
            dict["dob"] = ReadText(card, activeProto, 0x00, 0xD9, 0x08);
            dict["expireDate"] = ReadText(card, activeProto, 0x01, 0x6F, 0x08);
            dict["address"] = ReadText(card, activeProto, 0x15, 0x79, 0x64);

            if (includePhoto) {
                var jpg = new List<byte>();
                int offset = 0x017B;
                for (int i = 0; i < 20; i++) {
                    byte p1 = (byte)((offset >> 8) & 0xFF);
                    byte p2 = (byte)(offset & 0xFF);
                    byte[] pCmd = new byte[] { 0x80, 0xB0, p1, p2, 0x02, 0x00, 0xFF };
                    byte[] chunk = SendApdu(card, activeProto, pCmd, out sw1, out sw2);
                    if (chunk.Length == 0) break;
                    jpg.AddRange(chunk);
                    offset += 255;
                }
                dict["photo"] = Convert.ToBase64String(jpg.ToArray());
            }
            return dict;
        } finally {
            if (card != IntPtr.Zero) SCardDisconnect(card, 0);
            if (ctx != IntPtr.Zero) SCardReleaseContext(ctx);
        }
    }
}
"@

function Escape-Json([string]$s) {
    if ($null -eq $s) { return "" }
    return $s.Replace("\\", "\\\\").Replace('"', '\\"').Replace("\`r", "").Replace("\`n", " ")
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:9898/")
$listener.Start()

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host " Next Capital - Thai ID Card Bridge (Port 9898)" -ForegroundColor Green
Write-Host " Ready for SCR3310 v2.0 / R&D TDA3310C2" -ForegroundColor White
Write-Host " Keep this window open while reading ID cards." -ForegroundColor Gray
Write-Host "=====================================================" -ForegroundColor Cyan

while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response

    $res.Headers.Add("Access-Control-Allow-Origin", "*")
    $res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    $res.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
    $res.Headers.Add("Access-Control-Allow-Private-Network", "true")

    if ($req.HttpMethod -eq "OPTIONS") {
        $res.StatusCode = 204
        $res.Close()
        continue
    }

    $jsonBody = ""
    try {
        if ($req.Url.AbsolutePath -eq "/status") {
            $jsonBody = '{"ok":true,"service":"nextcap-thaiid-bridge"}'
            $res.StatusCode = 200
        } else {
            $card = [ThaiIdPcsc]::ReadCard($true)
            $jsonBody = '{"ok":true,"readerName":"' + (Escape-Json $card["readerName"]) + '","cid":"' + (Escape-Json $card["cid"]) + '","th_fullname":"' + (Escape-Json $card["th_fullname"]) + '","dob":"' + (Escape-Json $card["dob"]) + '","expireDate":"' + (Escape-Json $card["expireDate"]) + '","address":"' + (Escape-Json $card["address"]) + '","photo":"' + (Escape-Json $card["photo"]) + '"}'
            $res.StatusCode = 200
            Write-Host ("[" + (Get-Date -Format "HH:mm:ss") + "] Read Thai ID OK (" + $card["cid"] + ")") -ForegroundColor Green
        }
    } catch {
        $errMsg = Escape-Json $_.Exception.Message
        $jsonBody = '{"ok":false,"error":"' + $errMsg + '"}'
        $res.StatusCode = 400
        Write-Host ("[" + (Get-Date -Format "HH:mm:ss") + "] Error: " + $errMsg) -ForegroundColor Yellow
    }

    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
    $res.ContentType = "application/json; charset=utf-8"
    $res.ContentLength64 = $bytes.Length
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
    $res.Close()
}
`;

export function downloadWindowsSmartCardBridgeScript(): void {
  const utf8Bom = '\uFEFF';
  const blob = new Blob([utf8Bom + WINDOWS_BRIDGE_PS1], {
    type: 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'NextCapital-ThaiID-Bridge.ps1';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
