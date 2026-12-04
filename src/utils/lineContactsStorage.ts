import type { LineOaContactRecord } from './lineOaClient';

const CONTACTS_STORAGE_KEY = 'ncap_line_oa_contacts_v1';
const DELETED_STORAGE_KEY = 'ncap_line_oa_deleted_v1';
const MAX_STORED_CONTACTS = 400;

export const LINE_CONTACTS_UPDATED_EVENT = 'ncap-line-contacts-updated';

export type LineDeletedMap = Record<string, number>;

export function isValidLineUid(raw: unknown): raw is string {
  return typeof raw === 'string' && /^U[0-9a-fA-F]{32}$/.test(raw.trim());
}

const LINE_PIC_URL_FAST_RE = /^https:\/\/(?:profile|sprofile|obs|[a-z0-9-]+)\.line-scdn\.net(?:\/|$)/i;

export function sanitizeLinePicUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  if (LINE_PIC_URL_FAST_RE.test(trimmed) && !/[\s<>"'`\\]/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'profile.line-scdn.net' ||
      host === 'sprofile.line-scdn.net' ||
      host === 'obs.line-scdn.net' ||
      host.endsWith('.line-scdn.net')
    ) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function cleanSingleLine(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function sanitizeLineContactRecord(raw: unknown): LineOaContactRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (!isValidLineUid(item.userId)) return null;

  const userId = item.userId.trim();
  const displayName = cleanSingleLine(item.displayName, 120) || 'ลูกค้า LINE OA';
  const pictureUrl = sanitizeLinePicUrl(item.pictureUrl);
  const statusMessage = cleanSingleLine(item.statusMessage, 200) || undefined;
  const lastMessageText = cleanSingleLine(item.lastMessageText, 240) || undefined;
  const lastEventType: LineOaContactRecord['lastEventType'] =
    item.lastEventType === 'follow' ||
    item.lastEventType === 'unfollow' ||
    item.lastEventType === 'manual'
      ? item.lastEventType
      : 'message';
  const lastInteractionAt =
    typeof item.lastInteractionAt === 'number' &&
    Number.isFinite(item.lastInteractionAt) &&
    item.lastInteractionAt > 0
      ? Math.round(item.lastInteractionAt)
      : Date.now();
  const isFollowing = item.isFollowing !== false;

  return {
    userId,
    displayName,
    ...(pictureUrl ? { pictureUrl } : {}),
    ...(statusMessage ? { statusMessage } : {}),
    ...(lastMessageText ? { lastMessageText } : {}),
    lastEventType,
    lastInteractionAt,
    isFollowing,
  };
}

export function sanitizeLineDeletedMap(raw: unknown): LineDeletedMap {
  const out: LineDeletedMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([uid, ts]) => isValidLineUid(uid) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, MAX_STORED_CONTACTS);

  for (const [uid, ts] of entries) {
    out[uid.trim()] = Math.round(Number(ts));
  }
  return out;
}

export function getLocalLineContacts(): LineOaContactRecord[] {
  try {
    const raw = localStorage.getItem(CONTACTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeLineContactRecord)
      .filter((c): c is LineOaContactRecord => c !== null)
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, MAX_STORED_CONTACTS);
  } catch {
    return [];
  }
}

export function persistLocalLineContacts(contacts: LineOaContactRecord[]): LineOaContactRecord[] {
  const clean = contacts
    .map(sanitizeLineContactRecord)
    .filter((c): c is LineOaContactRecord => c !== null)
    .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
    .slice(0, MAX_STORED_CONTACTS);
  try {
    localStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function getLocalDeletedLineContacts(): LineDeletedMap {
  try {
    const raw = localStorage.getItem(DELETED_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeLineDeletedMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function persistLocalDeletedLineContacts(map: LineDeletedMap): LineDeletedMap {
  const clean = sanitizeLineDeletedMap(map);
  try {
    localStorage.setItem(DELETED_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function markLocalLineContactDeleted(userId: string, deletedAt = Date.now()): LineDeletedMap {
  const cleanId = userId.trim();
  if (!isValidLineUid(cleanId)) return getLocalDeletedLineContacts();

  const currentDeleted = getLocalDeletedLineContacts();
  const nextDeleted: LineDeletedMap = {
    ...currentDeleted,
    [cleanId]: Math.max(currentDeleted[cleanId] || 0, Math.round(deletedAt)),
  };
  persistLocalDeletedLineContacts(nextDeleted);

  const currentContacts = getLocalLineContacts();
  const nextContacts = currentContacts.filter((c) => c.userId !== cleanId);
  persistLocalLineContacts(nextContacts);
  emitLineContactsUpdated(nextContacts);
  return nextDeleted;
}

export function mergeDeletedMaps(...maps: Array<LineDeletedMap | undefined | null>): LineDeletedMap {
  const merged: LineDeletedMap = {};
  for (const m of maps) {
    if (!m) continue;
    for (const [uid, ts] of Object.entries(m)) {
      if (!isValidLineUid(uid) || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
      const cleanId = uid.trim();
      merged[cleanId] = Math.max(merged[cleanId] || 0, Math.round(ts));
    }
  }
  return sanitizeLineDeletedMap(merged);
}

function pickBetterContact(a: LineOaContactRecord, b: LineOaContactRecord): LineOaContactRecord {
  const newer = a.lastInteractionAt >= b.lastInteractionAt ? a : b;
  const older = newer === a ? b : a;
  return {
    userId: newer.userId,
    displayName:
      newer.displayName && newer.displayName !== 'ลูกค้า LINE OA'
        ? newer.displayName
        : older.displayName || 'ลูกค้า LINE OA',
    ...(newer.pictureUrl || older.pictureUrl
      ? { pictureUrl: newer.pictureUrl || older.pictureUrl }
      : {}),
    ...(newer.statusMessage ?? older.statusMessage
      ? { statusMessage: newer.statusMessage ?? older.statusMessage }
      : {}),
    ...(newer.lastMessageText ?? older.lastMessageText
      ? { lastMessageText: newer.lastMessageText ?? older.lastMessageText }
      : {}),
    lastEventType: newer.lastEventType,
    lastInteractionAt: Math.max(newer.lastInteractionAt, older.lastInteractionAt),
    isFollowing: newer.isFollowing,
  };
}

export function mergeLineContactLists(
  lists: Array<LineOaContactRecord[] | undefined | null>,
  deletedMap?: LineDeletedMap
): LineOaContactRecord[] {
  const byId = new Map<string, LineOaContactRecord>();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const c = sanitizeLineContactRecord(raw);
      if (!c) continue;
      const existing = byId.get(c.userId);
      byId.set(c.userId, existing ? pickBetterContact(existing, c) : c);
    }
  }

  const out: LineOaContactRecord[] = [];
  for (const c of byId.values()) {
    const deletedAt = deletedMap?.[c.userId] || 0;
    // Respect deletion unless a NEWER interaction occurred after the deletion timestamp
    if (deletedAt > 0 && c.lastInteractionAt <= deletedAt) {
      continue;
    }
    out.push(c);
  }

  return out
    .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
    .slice(0, MAX_STORED_CONTACTS);
}

export function areLineContactListsEqual(a: LineOaContactRecord[], b: LineOaContactRecord[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i];
    const cb = b[i];
    if (
      ca.userId !== cb.userId ||
      ca.displayName !== cb.displayName ||
      ca.pictureUrl !== cb.pictureUrl ||
      ca.lastMessageText !== cb.lastMessageText ||
      ca.lastEventType !== cb.lastEventType ||
      ca.lastInteractionAt !== cb.lastInteractionAt ||
      ca.isFollowing !== cb.isFollowing
    ) {
      return false;
    }
  }
  return true;
}

export function emitLineContactsUpdated(contacts: LineOaContactRecord[]): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LINE_CONTACTS_UPDATED_EVENT, { detail: contacts }));
  }
}
