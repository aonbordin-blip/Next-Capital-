import type { LineOaContactRecord, LineOaGroupRecord } from './lineOaClient';

const CONTACTS_STORAGE_KEY = 'ncap_line_oa_contacts_v1';
const DELETED_STORAGE_KEY = 'ncap_line_oa_deleted_v1';
const GROUPS_STORAGE_KEY = 'ncap_line_oa_groups_v1';
const DELETED_GROUPS_STORAGE_KEY = 'ncap_line_oa_deleted_groups_v1';
const OWNER_UID_STORAGE_KEY = 'ncap_line_oa_owner_uid_v1';
const MAX_STORED_CONTACTS = 400;
const MAX_STORED_GROUPS = 250;

export const LINE_CONTACTS_UPDATED_EVENT = 'ncap-line-contacts-updated';
export const LINE_GROUPS_UPDATED_EVENT = 'ncap-line-groups-updated';

export type LineDeletedMap = Record<string, number>;

export function isValidLineUid(raw: unknown): raw is string {
  return typeof raw === 'string' && /^U[0-9a-fA-F]{32}$/.test(raw.trim());
}

export function isValidLineGroupId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^C[0-9a-fA-F]{32}$/.test(raw.trim());
}

export function isValidLineRoomId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^R[0-9a-fA-F]{32}$/.test(raw.trim());
}

export function isValidLineGroupOrRoomId(raw: unknown): raw is string {
  return isValidLineGroupId(raw) || isValidLineRoomId(raw);
}

export function isValidLineTargetId(raw: unknown): raw is string {
  return isValidLineUid(raw) || isValidLineGroupOrRoomId(raw);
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

function defaultGroupFallbackName(groupId: string, sourceType: 'group' | 'room'): string {
  const tail = groupId.slice(-4);
  return sourceType === 'room' ? `ห้องแชท LINE (${tail})` : `กลุ่มงาน LINE (${tail})`;
}

function isFallbackGroupName(name: string): boolean {
  return /^(กลุ่มงาน LINE|ห้องแชท LINE)\s*\([0-9a-fA-F]{4}\)$/.test(name.trim());
}

export function sanitizeLineGroupRecord(raw: unknown): LineOaGroupRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (!isValidLineGroupOrRoomId(item.groupId)) return null;

  const groupId = item.groupId.trim();
  const sourceType: 'group' | 'room' = isValidLineRoomId(groupId) ? 'room' : 'group';
  const groupName = cleanSingleLine(item.groupName, 160) || defaultGroupFallbackName(groupId, sourceType);
  const customAlias = cleanSingleLine(item.customAlias, 120) || undefined;
  const pictureUrl = sanitizeLinePicUrl(item.pictureUrl);
  const lastMessageText = cleanSingleLine(item.lastMessageText, 240) || undefined;
  const lastEventType: LineOaGroupRecord['lastEventType'] =
    item.lastEventType === 'join' ||
    item.lastEventType === 'leave' ||
    item.lastEventType === 'manual'
      ? item.lastEventType
      : 'message';
  const lastInteractionAt =
    typeof item.lastInteractionAt === 'number' &&
    Number.isFinite(item.lastInteractionAt) &&
    item.lastInteractionAt > 0
      ? Math.round(item.lastInteractionAt)
      : Date.now();
  const isJoined = item.isJoined !== false;
  const memberCount =
    typeof item.memberCount === 'number' &&
    Number.isFinite(item.memberCount) &&
    item.memberCount >= 0
      ? Math.round(item.memberCount)
      : undefined;
  const summarySyncedAt =
    typeof item.summarySyncedAt === 'number' &&
    Number.isFinite(item.summarySyncedAt) &&
    item.summarySyncedAt > 0
      ? Math.round(item.summarySyncedAt)
      : undefined;

  return {
    groupId,
    sourceType,
    groupName,
    ...(customAlias ? { customAlias } : {}),
    ...(pictureUrl ? { pictureUrl } : {}),
    lastEventType,
    ...(lastMessageText ? { lastMessageText } : {}),
    lastInteractionAt,
    isJoined,
    ...(memberCount !== undefined ? { memberCount } : {}),
    ...(summarySyncedAt !== undefined ? { summarySyncedAt } : {}),
  };
}

export function sanitizeLineGroupDeletedMap(raw: unknown): LineDeletedMap {
  const out: LineDeletedMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([gid, ts]) => isValidLineGroupOrRoomId(gid) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, MAX_STORED_GROUPS);

  for (const [gid, ts] of entries) {
    out[gid.trim()] = Math.round(Number(ts));
  }
  return out;
}

export function getLocalLineGroups(): LineOaGroupRecord[] {
  try {
    const raw = localStorage.getItem(GROUPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeLineGroupRecord)
      .filter((g): g is LineOaGroupRecord => g !== null)
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, MAX_STORED_GROUPS);
  } catch {
    return [];
  }
}

export function persistLocalLineGroups(groups: LineOaGroupRecord[]): LineOaGroupRecord[] {
  const clean = groups
    .map(sanitizeLineGroupRecord)
    .filter((g): g is LineOaGroupRecord => g !== null)
    .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
    .slice(0, MAX_STORED_GROUPS);
  try {
    localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function getLocalDeletedLineGroups(): LineDeletedMap {
  try {
    const raw = localStorage.getItem(DELETED_GROUPS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeLineGroupDeletedMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function persistLocalDeletedLineGroups(map: LineDeletedMap): LineDeletedMap {
  const clean = sanitizeLineGroupDeletedMap(map);
  try {
    localStorage.setItem(DELETED_GROUPS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function markLocalLineGroupDeleted(groupId: string, deletedAt = Date.now()): LineDeletedMap {
  const cleanId = groupId.trim();
  if (!isValidLineGroupOrRoomId(cleanId)) return getLocalDeletedLineGroups();

  const currentDeleted = getLocalDeletedLineGroups();
  const nextDeleted: LineDeletedMap = {
    ...currentDeleted,
    [cleanId]: Math.max(currentDeleted[cleanId] || 0, Math.round(deletedAt)),
  };
  persistLocalDeletedLineGroups(nextDeleted);

  const currentGroups = getLocalLineGroups();
  const nextGroups = currentGroups.filter((g) => g.groupId !== cleanId);
  persistLocalLineGroups(nextGroups);
  emitLineGroupsUpdated(nextGroups);
  return nextDeleted;
}

export function mergeDeletedGroupMaps(...maps: Array<LineDeletedMap | undefined | null>): LineDeletedMap {
  const merged: LineDeletedMap = {};
  for (const m of maps) {
    if (!m) continue;
    for (const [gid, ts] of Object.entries(m)) {
      if (!isValidLineGroupOrRoomId(gid) || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
        continue;
      }
      const cleanId = gid.trim();
      merged[cleanId] = Math.max(merged[cleanId] || 0, Math.round(ts));
    }
  }
  return sanitizeLineGroupDeletedMap(merged);
}

function pickBetterGroup(a: LineOaGroupRecord, b: LineOaGroupRecord): LineOaGroupRecord {
  const newer = a.lastInteractionAt >= b.lastInteractionAt ? a : b;
  const older = newer === a ? b : a;
  const groupName =
    newer.groupName && !isFallbackGroupName(newer.groupName)
      ? newer.groupName
      : older.groupName && !isFallbackGroupName(older.groupName)
      ? older.groupName
      : newer.groupName || older.groupName;
  const customAlias = newer.customAlias ?? older.customAlias;
  const pictureUrl = newer.pictureUrl || older.pictureUrl;
  const memberCount = newer.memberCount ?? older.memberCount;
  const summarySyncedAt = Math.max(newer.summarySyncedAt || 0, older.summarySyncedAt || 0) || undefined;

  return {
    groupId: newer.groupId,
    sourceType: newer.sourceType,
    groupName,
    ...(customAlias ? { customAlias } : {}),
    ...(pictureUrl ? { pictureUrl } : {}),
    lastEventType: newer.lastEventType,
    ...(newer.lastMessageText ?? older.lastMessageText
      ? { lastMessageText: newer.lastMessageText ?? older.lastMessageText }
      : {}),
    lastInteractionAt: Math.max(newer.lastInteractionAt, older.lastInteractionAt),
    isJoined: newer.isJoined,
    ...(memberCount !== undefined ? { memberCount } : {}),
    ...(summarySyncedAt !== undefined ? { summarySyncedAt } : {}),
  };
}

export function mergeLineGroupLists(
  lists: Array<LineOaGroupRecord[] | undefined | null>,
  deletedMap?: LineDeletedMap
): LineOaGroupRecord[] {
  const byId = new Map<string, LineOaGroupRecord>();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const g = sanitizeLineGroupRecord(raw);
      if (!g) continue;
      const existing = byId.get(g.groupId);
      byId.set(g.groupId, existing ? pickBetterGroup(existing, g) : g);
    }
  }

  const out: LineOaGroupRecord[] = [];
  for (const g of byId.values()) {
    const deletedAt = deletedMap?.[g.groupId] || 0;
    if (deletedAt > 0 && g.lastInteractionAt <= deletedAt) {
      continue;
    }
    out.push(g);
  }

  return out
    .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
    .slice(0, MAX_STORED_GROUPS);
}

export function areLineGroupListsEqual(a: LineOaGroupRecord[], b: LineOaGroupRecord[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ga = a[i];
    const gb = b[i];
    if (
      ga.groupId !== gb.groupId ||
      ga.sourceType !== gb.sourceType ||
      ga.groupName !== gb.groupName ||
      ga.customAlias !== gb.customAlias ||
      ga.pictureUrl !== gb.pictureUrl ||
      ga.lastMessageText !== gb.lastMessageText ||
      ga.lastEventType !== gb.lastEventType ||
      ga.lastInteractionAt !== gb.lastInteractionAt ||
      ga.isJoined !== gb.isJoined ||
      ga.memberCount !== gb.memberCount
    ) {
      return false;
    }
  }
  return true;
}

export function emitLineGroupsUpdated(groups: LineOaGroupRecord[]): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LINE_GROUPS_UPDATED_EVENT, { detail: groups }));
  }
}

export function clearLocalLineCaches(): void {
  try {
    localStorage.removeItem(CONTACTS_STORAGE_KEY);
    localStorage.removeItem(DELETED_STORAGE_KEY);
    localStorage.removeItem(GROUPS_STORAGE_KEY);
    localStorage.removeItem(DELETED_GROUPS_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  emitLineContactsUpdated([]);
  emitLineGroupsUpdated([]);
}

export function syncLocalLineCacheOwner(uid: string | null): void {
  try {
    if (!uid) {
      localStorage.removeItem(OWNER_UID_STORAGE_KEY);
      clearLocalLineCaches();
      return;
    }
    const cleanUid = uid.trim();
    const prevOwner = localStorage.getItem(OWNER_UID_STORAGE_KEY);
    if (prevOwner && prevOwner !== cleanUid) {
      clearLocalLineCaches();
    }
    localStorage.setItem(OWNER_UID_STORAGE_KEY, cleanUid);
  } catch {
    // ignore storage errors
  }
}

