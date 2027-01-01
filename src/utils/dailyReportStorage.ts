export interface DailyReportFinanceEntry {
  id: string;
  name: string;
  count: string;
  manualCount?: boolean;
}

export interface DailyReportDealerEntry {
  id: string;
  dealerName: string;
  finances: DailyReportFinanceEntry[];
  autoAdded?: boolean;
}

export interface DailyReportDateRecord {
  updatedAt: number;
  dealers: DailyReportDealerEntry[];
}

export type DailyReportsByDateMap = Record<string, DailyReportDateRecord>;

export const DAILY_REPORT_LEGACY_KEY = 'ncap_daily_dealer_report_v1';
export const DAILY_REPORT_BY_DATE_KEY = 'ncap_daily_dealer_report_by_date_v2';
export const DAILY_REPORT_OWNER_UID_KEY = 'ncap_daily_dealer_report_owner_uid_v2';
export const DAILY_REPORTS_SYNCED_EVENT = 'ncap-daily-reports-synced';

const MAX_STORED_DATES = 120;
const MAX_DEALERS_PER_DATE = 60;
const MAX_FINANCES_PER_DEALER = 40;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDailyReportDateKey(key: unknown): key is string {
  return typeof key === 'string' && DATE_KEY_RE.test(key);
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').slice(0, maxLen);
}

function cleanSingleId(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, 64);
  return trimmed || fallback;
}

export function sanitizeDailyReportDealerEntry(
  raw: unknown,
  idx: number
): DailyReportDealerEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = cleanSingleId(obj.id, `d-${idx}`);
  const dealerName = cleanText(obj.dealerName, 120);

  const rawFinances = Array.isArray(obj.finances) ? obj.finances : [];
  const finances: DailyReportFinanceEntry[] = [];
  for (let i = 0; i < Math.min(rawFinances.length, MAX_FINANCES_PER_DEALER); i++) {
    const f = rawFinances[i];
    if (!f || typeof f !== 'object' || Array.isArray(f)) continue;
    const fObj = f as Record<string, unknown>;
    const entry: DailyReportFinanceEntry = {
      id: cleanSingleId(fObj.id, `f-${idx}-${i}`),
      name: cleanText(fObj.name, 80).trim(),
      count: cleanText(fObj.count, 40),
    };
    if (fObj.manualCount === true) {
      entry.manualCount = true;
    }
    finances.push(entry);
  }

  const sanitized: DailyReportDealerEntry = {
    id,
    dealerName,
    finances:
      finances.length > 0
        ? finances
        : [{ id: `f-ncap-${idx}`, name: 'NCAP', count: '0' }],
  };

  if (obj.autoAdded === true) {
    sanitized.autoAdded = true;
  }

  return sanitized;
}

export function sanitizeDailyReportDealersArray(raw: unknown): DailyReportDealerEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: DailyReportDealerEntry[] = [];
  for (let i = 0; i < Math.min(raw.length, MAX_DEALERS_PER_DATE); i++) {
    const item = sanitizeDailyReportDealerEntry(raw[i], i);
    if (item) out.push(item);
  }
  return out;
}

export function sanitizeDailyReportsByDateMap(raw: unknown): DailyReportsByDateMap {
  const out: DailyReportsByDateMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;

  const validEntries: Array<[string, DailyReportDateRecord]> = [];
  for (const [dateKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!isValidDailyReportDateKey(dateKey)) continue;

    // Support both new `{ updatedAt, dealers }` format and legacy bare `DealerReport[]` array format
    if (Array.isArray(rawVal)) {
      const dealers = sanitizeDailyReportDealersArray(rawVal);
      if (dealers.length > 0) {
        validEntries.push([dateKey, { updatedAt: 1, dealers }]);
      }
      continue;
    }

    if (rawVal && typeof rawVal === 'object') {
      const obj = rawVal as Record<string, unknown>;
      const rawDealers = obj.dealers;
      if (!Array.isArray(rawDealers)) continue;
      const dealers = sanitizeDailyReportDealersArray(rawDealers);
      const rawUpdated = Number(obj.updatedAt);
      const updatedAt =
        Number.isFinite(rawUpdated) && rawUpdated > 0 ? Math.round(rawUpdated) : 1;
      validEntries.push([dateKey, { updatedAt, dealers }]);
    }
  }

  // Keep the most recent dates bounded so RTDB payload remains compact
  validEntries.sort((a, b) => b[0].localeCompare(a[0]));
  for (const [dateKey, record] of validEntries.slice(0, MAX_STORED_DATES)) {
    out[dateKey] = record;
  }

  return out;
}

export function getDailyReportStorageKey(uid?: string | null): string {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  return cleanUid ? `${DAILY_REPORT_BY_DATE_KEY}:${cleanUid}` : DAILY_REPORT_BY_DATE_KEY;
}

export function readDailyReportsMap(uid?: string | null): DailyReportsByDateMap {
  try {
    const raw = localStorage.getItem(getDailyReportStorageKey(uid));
    if (!raw) return {};
    return sanitizeDailyReportsByDateMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeDailyReportsMap(map: DailyReportsByDateMap, uid?: string | null): void {
  try {
    const clean = sanitizeDailyReportsByDateMap(map);
    localStorage.setItem(getDailyReportStorageKey(uid), JSON.stringify(clean));
  } catch {
    // ignore quota or private-mode errors
  }
}

/**
 * On the very first sign-in on a browser that previously stored anonymous local daily reports
 * (no owner UID recorded yet), migrate those reports strictly to the signing-in user's scoped key.
 * Subsequent account switches on the same device will NEVER copy another user's cached reports.
 */
export function migrateLegacyDailyReportsToUserIfUnclaimed(uid: string): void {
  const cleanUid = uid.trim();
  if (!cleanUid) return;
  try {
    const userKey = getDailyReportStorageKey(cleanUid);
    const existingOwner = localStorage.getItem(DAILY_REPORT_OWNER_UID_KEY);
    if (existingOwner) return;

    const existingUserRaw = localStorage.getItem(userKey);
    const legacyRaw = localStorage.getItem(DAILY_REPORT_BY_DATE_KEY);
    if (!existingUserRaw && legacyRaw) {
      const sanitized = sanitizeDailyReportsByDateMap(JSON.parse(legacyRaw));
      if (Object.keys(sanitized).length > 0) {
        localStorage.setItem(userKey, JSON.stringify(sanitized));
      }
    }
    localStorage.setItem(DAILY_REPORT_OWNER_UID_KEY, cleanUid);
  } catch {
    // ignore storage errors
  }
}

function canonicalDateRecordJson(rec: DailyReportDateRecord | undefined): string {
  if (!rec) return '';
  return JSON.stringify({
    updatedAt: rec.updatedAt,
    dealers: rec.dealers.map((d) => ({
      id: d.id,
      dealerName: d.dealerName,
      autoAdded: d.autoAdded === true,
      finances: d.finances.map((f) => ({
        id: f.id,
        name: f.name,
        count: f.count,
        manualCount: f.manualCount === true,
      })),
    })),
  });
}

export function mergeDailyReportsMaps(
  localRaw: DailyReportsByDateMap,
  cloudRaw: DailyReportsByDateMap
): {
  merged: DailyReportsByDateMap;
  localDiffersFromMerged: boolean;
  cloudDiffersFromMerged: boolean;
} {
  const localMap = sanitizeDailyReportsByDateMap(localRaw);
  const cloudMap = sanitizeDailyReportsByDateMap(cloudRaw);
  const allDates = Array.from(new Set([...Object.keys(localMap), ...Object.keys(cloudMap)])).sort(
    (a, b) => b.localeCompare(a)
  );

  const merged: DailyReportsByDateMap = {};
  let localDiffersFromMerged = false;
  let cloudDiffersFromMerged = false;

  for (const dateKey of allDates.slice(0, MAX_STORED_DATES)) {
    const localRec = localMap[dateKey];
    const cloudRec = cloudMap[dateKey];

    let chosen: DailyReportDateRecord;
    if (localRec && !cloudRec) {
      chosen = localRec;
    } else if (!localRec && cloudRec) {
      chosen = cloudRec;
    } else if (localRec && cloudRec) {
      if (cloudRec.updatedAt >= localRec.updatedAt) {
        chosen = cloudRec;
      } else {
        chosen = localRec;
      }
    } else {
      continue;
    }

    merged[dateKey] = chosen;

    if (canonicalDateRecordJson(localRec) !== canonicalDateRecordJson(chosen)) {
      localDiffersFromMerged = true;
    }
    if (canonicalDateRecordJson(cloudRec) !== canonicalDateRecordJson(chosen)) {
      cloudDiffersFromMerged = true;
    }
  }

  return { merged, localDiffersFromMerged, cloudDiffersFromMerged };
}

export interface DailyReportsSyncedEventDetail {
  uid: string | null;
  map: DailyReportsByDateMap;
  source: 'cloud' | 'local';
}

export function emitDailyReportsSynced(
  map: DailyReportsByDateMap,
  uid: string | null,
  source: 'cloud' | 'local' = 'cloud'
): void {
  if (typeof window === 'undefined') return;
  const detail: DailyReportsSyncedEventDetail = { uid, map, source };
  window.dispatchEvent(new CustomEvent(DAILY_REPORTS_SYNCED_EVENT, { detail }));
}
