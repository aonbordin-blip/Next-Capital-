import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';

import { getApp, getApps, initializeApp, type App as FirebaseAdminApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

function resolveFirebaseConfigIds(): { projectId: string; firestoreDatabaseId?: string } {
  const envProject = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const envDb = (process.env.FIRESTORE_DATABASE_ID || process.env.FIREBASE_DATABASE_ID || '').trim();
  let fileProject = '';
  let fileDb = '';
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown; firestoreDatabaseId?: unknown };
    if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
      fileProject = parsed.projectId.trim();
    }
    if (typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
      fileDb = parsed.firestoreDatabaseId.trim();
    }
  } catch {
    // fallback below
  }
  return {
    projectId: envProject || fileProject || 'next-capital-28320',
    firestoreDatabaseId: envDb || fileDb || undefined,
  };
}

const { projectId: FIREBASE_PROJECT_ID, firestoreDatabaseId: FIRESTORE_DATABASE_ID } =
  resolveFirebaseConfigIds();
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const LINE_API_BASE = 'https://api.line.me/v2/bot';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CONTACTS_FILE_PATH = path.resolve(DATA_DIR, 'line-contacts.json');
const DELETED_FILE_PATH = path.resolve(DATA_DIR, 'line-deleted.json');
const DOCS_DIR = path.resolve(DATA_DIR, 'line-docs');
const DOC_IMAGE_TTL_MS = 24 * 60 * 60 * 1000;
const LINE_FOLLOWER_SYNC_CAP = 150;

export interface LineOaContactRecord {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  statusMessage?: string;
  lastMessageText?: string;
  lastEventType: 'follow' | 'unfollow' | 'message' | 'manual';
  lastInteractionAt: number;
  isFollowing: boolean;
}

export type LineNotifyType =
  | 'payment_reminder'
  | 'overdue_notice'
  | 'approval'
  | 'rejection'
  | 'delivery'
  | 'installment_quote'
  | 'custom';

export type LineDocumentType = 'approval_cert' | 'quotation' | 'insurance';

export interface LineNotifyDetails {
  customerName?: string;
  customerPhone?: string;
  bikeModel?: string;
  bikeModelCode?: string;
  bikeColor?: string;
  dealerName?: string;
  installmentNo?: number;
  totalTerms?: number;
  dueDateText?: string;
  monthlyInstallment?: number;
  vehiclePrice?: number;
  downAmount?: number;
  downPercent?: number;
  vehicleFinanceAmount?: number;
  financeAmount?: number;
  insurancePlanName?: string;
  insuranceBasePremium?: number;
  insuranceVat?: number;
  insuranceTotalWithVat?: number;
  monthlyInterest?: number;
  totalInterest?: number;
  totalBeforeVat?: number;
  vatAmount?: number;
  totalWithVat?: number;
  registrationFee?: number;
  theftInsuranceFee?: number;
  totalDriveAwayCost?: number;
  rateDisplayText?: string;
  proposalCode?: string;
  approvalDateText?: string;
  deliveryDateText?: string;
  firstDueDateText?: string;
  isOverdue?: boolean;
  overdueDays?: number;
  officerName?: string;
  officerPhone?: string;
  docNumber?: string;
  docDateText?: string;
  insuranceYears?: number;
  rejectionReason?: string;
  rejectionOutcome?: 'pending' | 'rejected';
}

function resolveRejectionOutcome(details: LineNotifyDetails): 'pending' | 'rejected' {
  if (details.rejectionOutcome === 'pending' || details.rejectionOutcome === 'rejected') {
    return details.rejectionOutcome;
  }
  const reason = cleanText(details.rejectionReason, 600);
  if (
    /(เพิ่มเงินดาวน์|ผู้ค้ำ|ผู้กู้ร่วม|เอกสารแสดงรายได้|สลิปเงินเดือน|Statement|อายุงาน|ปรับเงินดาวน์|เลือกรุ่นที่เหมาะสม|ไม่สามารถติดต่อผู้สมัคร|ยืนยันข้อมูล)/.test(
      reason
    )
  ) {
    return 'pending';
  }
  return 'rejected';
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
}

interface AuthedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

function getLineSecrets(): { token: string; secret: string } {
  return {
    token: (process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim(),
    secret: (process.env.LINE_CHANNEL_SECRET || '').trim(),
  };
}

export function isValidLineUserId(raw?: unknown): raw is string {
  return typeof raw === 'string' && /^U[0-9a-fA-F]{32}$/.test(raw.trim());
}

function cleanText(raw: unknown, maxLen = 300): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function cleanSingleLine(raw: unknown, maxLen = 160): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeLinePictureUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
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

function formatBahtNumber(val?: unknown): string {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '0';
  return Math.round(num).toLocaleString('th-TH');
}

function formatBahtDecimal(val?: unknown): string {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '0.00';
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

// ============================================================================
// Persistent Store: Firebase Admin Firestore + Confined Local Cache (.data)
// ============================================================================

export type CloudDbStatus = 'unknown' | 'connected' | 'permission_denied' | 'error' | 'unavailable';

const FIRESTORE_CONTACTS_COLLECTION = 'line_oa_contacts';
const FIRESTORE_DELETED_COLLECTION = 'line_oa_deleted';

let contactsLoaded = false;
let contactsCache: LineOaContactRecord[] = [];
let deletedLoaded = false;
let deletedMapCache: Record<string, number> = {};
let followersApiSupportedCache: boolean | null = null;
let followersAutoSyncedOnBoot = false;
let lastWebhookReceivedAt: number | null = null;
let webhookReceivedCount = 0;
let lastWebhookError: string | null = null;
let writeQueue: Promise<void> = Promise.resolve();

let adminFirestoreInstance: Firestore | null = null;
let adminFirestoreInitAttempted = false;
let cloudDbStatus: CloudDbStatus = 'unknown';
let cloudDbProbeAt = 0;
let loggedPermissionWarning = false;

function getAdminFirestore(): Firestore | null {
  if (adminFirestoreInstance) return adminFirestoreInstance;
  if (adminFirestoreInitAttempted) return null;
  adminFirestoreInitAttempted = true;
  try {
    const app: FirebaseAdminApp = getApps().length
      ? getApp()
      : initializeApp({ projectId: FIREBASE_PROJECT_ID });
    adminFirestoreInstance =
      FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== '(default)'
        ? getFirestore(app, FIRESTORE_DATABASE_ID)
        : getFirestore(app);
    return adminFirestoreInstance;
  } catch (err) {
    cloudDbStatus = 'unavailable';
    console.warn(
      '[line-firestore] Admin SDK init unavailable:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

function isFirestorePermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 7 ||
    code === '7' ||
    code === 'permission-denied' ||
    code === 'PERMISSION_DENIED' ||
    /PERMISSION_DENIED|Missing or insufficient permissions/i.test(msg)
  );
}

function markFirestoreSuccess(): void {
  cloudDbStatus = 'connected';
  cloudDbProbeAt = Date.now();
  loggedPermissionWarning = false;
}

function markFirestoreFailure(err: unknown, context: string): void {
  cloudDbProbeAt = Date.now();
  if (isFirestorePermissionDenied(err)) {
    cloudDbStatus = 'permission_denied';
    if (!loggedPermissionWarning) {
      loggedPermissionWarning = true;
      console.warn(
        `[line-firestore] Permission denied during ${context}; grant roles/datastore.user to enable persistent cloud webhook storage.`
      );
    }
    return;
  }
  cloudDbStatus = 'error';
  console.warn(
    `[line-firestore] Error during ${context}:`,
    err instanceof Error ? err.message : err
  );
}

async function probeCloudDbStatusIfNeeded(): Promise<CloudDbStatus> {
  const db = getAdminFirestore();
  if (!db) return cloudDbStatus;
  const now = Date.now();
  if (cloudDbStatus === 'connected') return cloudDbStatus;
  if (cloudDbStatus !== 'unknown' && now - cloudDbProbeAt < 10000) {
    return cloudDbStatus;
  }
  try {
    await db.collection(FIRESTORE_CONTACTS_COLLECTION).limit(1).get();
    markFirestoreSuccess();
  } catch (err) {
    markFirestoreFailure(err, 'status probe');
  }
  return cloudDbStatus;
}

function toFirestoreContactDoc(record: LineOaContactRecord): Record<string, unknown> {
  return {
    userId: record.userId,
    displayName: record.displayName,
    ...(record.pictureUrl ? { pictureUrl: record.pictureUrl } : {}),
    ...(record.statusMessage ? { statusMessage: record.statusMessage } : {}),
    ...(record.lastMessageText ? { lastMessageText: record.lastMessageText } : {}),
    lastEventType: record.lastEventType,
    lastInteractionAt: record.lastInteractionAt,
    isFollowing: record.isFollowing,
    updatedAt: Date.now(),
  };
}

function ensureConfinedDataPath(targetFile: string): string {
  const resolved = path.resolve(targetFile);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Unsafe storage path');
  }
  return resolved;
}

function ensureConfinedDocPath(targetFile: string): string {
  const resolved = path.resolve(targetFile);
  if (!resolved.startsWith(DOCS_DIR + path.sep)) {
    throw new Error('Unsafe document storage path');
  }
  return resolved;
}

function detectImageFormatFromBuffer(buf: Buffer): 'png' | 'jpg' | null {
  if (buf.length < 16) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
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
    return 'png';
  }
  // JPEG signature: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  return null;
}

function decodeBase64ImageBuffer(raw: unknown, maxBytes: number): {
  buffer: Buffer;
  ext: 'png' | 'jpg';
} | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:image\/(?:png|jpeg|jpg);base64,(.+)$/i);
  const b64 = (match ? match[1] : trimmed).replace(/\s+/g, '');
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return null;
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes < 100 || approxBytes > maxBytes) return null;
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 100 || buf.length > maxBytes) return null;
  const ext = detectImageFormatFromBuffer(buf);
  if (!ext) return null;
  return { buffer: buf, ext };
}

async function cleanupExpiredDocImages(): Promise<void> {
  try {
    const entries = await fs.promises.readdir(DOCS_DIR, { withFileTypes: true });
    const now = Date.now();
    let removed = 0;
    for (const entry of entries) {
      if (!entry.isFile() || removed >= 30) continue;
      if (!/^[a-f0-9]{32}(?:_preview)?\.(png|jpg)$/.test(entry.name)) continue;
      const fullPath = ensureConfinedDocPath(path.join(DOCS_DIR, entry.name));
      try {
        const stat = await fs.promises.stat(fullPath);
        if (now - stat.mtimeMs > DOC_IMAGE_TTL_MS) {
          await fs.promises.unlink(fullPath);
          removed += 1;
        }
      } catch {
        // ignore individual file stat/unlink errors
      }
    }
  } catch {
    // ignore if directory does not exist yet
  }
}

function isBlockedHostOrIp(hostOnly: string): boolean {
  if (!hostOnly || hostOnly.includes('..')) return true;
  if (
    hostOnly === 'localhost' ||
    hostOnly === '127.0.0.1' ||
    hostOnly === '0.0.0.0' ||
    hostOnly === '::1' ||
    hostOnly.endsWith('.local') ||
    hostOnly.endsWith('.internal') ||
    hostOnly.endsWith('.localhost')
  ) {
    return true;
  }
  // Reject bare IPv4/IPv6 literals to prevent metadata/private IP spoofing
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostOnly) || hostOnly.includes(':')) {
    return true;
  }
  return false;
}

function resolvePublicHttpsOrigin(req: Request): string | null {
  const configuredPublicUrl = (process.env.PUBLIC_BASE_URL || '').trim();
  if (configuredPublicUrl) {
    try {
      const parsed = new URL(configuredPublicUrl);
      if (parsed.protocol === 'https:' && !isBlockedHostOrIp(parsed.hostname.toLowerCase())) {
        return parsed.origin;
      }
    } catch {
      // ignore invalid PUBLIC_BASE_URL and fall through to request header checks
    }
  }

  const rawHostHeader = cleanSingleLine(req.get('x-forwarded-host') || req.get('host') || '', 200);
  const rawHost = rawHostHeader.split(',')[0]?.trim() || '';
  if (!rawHost || !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost)) return null;
  const hostOnly = rawHost.split(':')[0].toLowerCase();
  if (isBlockedHostOrIp(hostOnly) || !hostOnly.includes('.')) {
    return null;
  }

  const allowedHostsRaw = (process.env.ALLOWED_PUBLIC_HOSTS || '').trim();
  if (allowedHostsRaw) {
    const allowedSet = new Set(
      allowedHostsRaw
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean)
    );
    if (allowedSet.size > 0 && !allowedSet.has(hostOnly)) {
      return null;
    }
  }

  const protoHeader = (req.get('x-forwarded-proto') || req.protocol || 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  // Cloud Run internal hops may pass http internally behind TLS proxy, but *.run.app is always https externally
  const isCloudRunHost = hostOnly.endsWith('.run.app');
  if (protoHeader !== 'https' && !isCloudRunHost) {
    return null;
  }
  return `https://${rawHost}`;
}

function createLineRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message: string;
}): express.RequestHandler {
  const buckets = new Map<string, number[]>();
  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);

    if (buckets.size > 2000) {
      for (const [k, stamps] of buckets.entries()) {
        if (stamps.length === 0 || stamps[stamps.length - 1] <= cutoff) {
          buckets.delete(k);
        }
      }
    }

    const recent = (buckets.get(ip) || []).filter((t) => t > cutoff);
    if (recent.length >= options.maxRequests) {
      res.status(429).json({ ok: false, error: options.message });
      return;
    }
    recent.push(now);
    buckets.set(ip, recent);
    next();
  };
}

function sanitizeContactInput(raw: unknown): LineOaContactRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (!isValidLineUserId(item.userId)) return null;
  const userId = item.userId.trim();
  const displayName = cleanSingleLine(item.displayName, 120) || 'ลูกค้า LINE OA';
  const pictureUrl = sanitizeLinePictureUrl(item.pictureUrl);
  const statusMessage = cleanSingleLine(item.statusMessage, 200);
  const lastMessageText = cleanSingleLine(item.lastMessageText, 240);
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
  return {
    userId,
    displayName,
    ...(pictureUrl ? { pictureUrl } : {}),
    ...(statusMessage ? { statusMessage } : {}),
    ...(lastMessageText ? { lastMessageText } : {}),
    lastEventType,
    lastInteractionAt,
    isFollowing: item.isFollowing !== false,
  };
}

function sanitizeDeletedMapInput(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([uid, ts]) => isValidLineUserId(uid) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 500);
  for (const [uid, ts] of entries) {
    out[uid.trim()] = Math.round(Number(ts));
  }
  return out;
}

async function loadDeletedOnce(): Promise<Record<string, number>> {
  if (deletedLoaded) return deletedMapCache;
  try {
    const safePath = ensureConfinedDataPath(DELETED_FILE_PATH);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    deletedMapCache = sanitizeDeletedMapInput(JSON.parse(raw));
  } catch {
    deletedMapCache = {};
  }
  deletedLoaded = true;
  return deletedMapCache;
}

async function saveDeletedAtomic(nextMap: Record<string, number>): Promise<void> {
  const safePath = ensureConfinedDataPath(DELETED_FILE_PATH);
  const tmpPath = ensureConfinedDataPath(path.join(DATA_DIR, `line-deleted.${process.pid}.tmp`));
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  await fs.promises.writeFile(tmpPath, JSON.stringify(nextMap, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, safePath);
}

async function loadContactsOnce(): Promise<LineOaContactRecord[]> {
  if (contactsLoaded) return contactsCache;
  try {
    const safePath = ensureConfinedDataPath(CONTACTS_FILE_PATH);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      contactsCache = parsed
        .map(sanitizeContactInput)
        .filter((item): item is LineOaContactRecord => item !== null)
        .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
        .slice(0, 500);
    }
  } catch {
    contactsCache = [];
  }
  contactsLoaded = true;
  return contactsCache;
}

async function saveContactsAtomic(nextList: LineOaContactRecord[]): Promise<void> {
  const safePath = ensureConfinedDataPath(CONTACTS_FILE_PATH);
  const tmpPath = ensureConfinedDataPath(path.join(DATA_DIR, `line-contacts.${process.pid}.tmp`));
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  await fs.promises.writeFile(tmpPath, JSON.stringify(nextList, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, safePath);
}

function mergeTwoContacts(a: LineOaContactRecord, b: LineOaContactRecord): LineOaContactRecord {
  const newer = a.lastInteractionAt >= b.lastInteractionAt ? a : b;
  const older = newer === a ? b : a;
  return {
    userId: newer.userId,
    displayName:
      newer.displayName && newer.displayName !== 'ลูกค้า LINE OA'
        ? newer.displayName
        : older.displayName || 'ลูกค้า LINE OA',
    pictureUrl: newer.pictureUrl || older.pictureUrl,
    statusMessage: newer.statusMessage ?? older.statusMessage,
    lastMessageText: newer.lastMessageText ?? older.lastMessageText,
    lastEventType: newer.lastEventType,
    lastInteractionAt: Math.max(newer.lastInteractionAt, older.lastInteractionAt),
    isFollowing: newer.isFollowing,
  };
}

async function saveContactToFirestore(
  record: LineOaContactRecord,
  clearDeleted = false
): Promise<void> {
  const db = getAdminFirestore();
  if (!db) return;
  try {
    const ops: Promise<unknown>[] = [
      db
        .collection(FIRESTORE_CONTACTS_COLLECTION)
        .doc(record.userId)
        .set(toFirestoreContactDoc(record)),
    ];
    if (clearDeleted) {
      ops.push(
        db
          .collection(FIRESTORE_DELETED_COLLECTION)
          .doc(record.userId)
          .delete()
          .catch(() => {})
      );
    }
    await Promise.all(ops);
    markFirestoreSuccess();
  } catch (err) {
    markFirestoreFailure(err, 'saveContactToFirestore');
  }
}

async function readSingleContactStateFromFirestore(
  userId: string
): Promise<{ contact: LineOaContactRecord | null; deletedAt: number }> {
  const db = getAdminFirestore();
  if (!db) return { contact: null, deletedAt: 0 };
  try {
    const [contactSnap, deletedSnap] = await Promise.all([
      db.collection(FIRESTORE_CONTACTS_COLLECTION).doc(userId).get(),
      db.collection(FIRESTORE_DELETED_COLLECTION).doc(userId).get(),
    ]);
    markFirestoreSuccess();
    const contact = contactSnap.exists
      ? sanitizeContactInput({ ...(contactSnap.data() || {}), userId })
      : null;
    const rawDel = deletedSnap.exists ? deletedSnap.data()?.deletedAt : 0;
    const deletedAt =
      typeof rawDel === 'number' && Number.isFinite(rawDel) && rawDel > 0
        ? Math.round(rawDel)
        : 0;
    return { contact, deletedAt };
  } catch (err) {
    markFirestoreFailure(err, 'readSingleContactStateFromFirestore');
    return { contact: null, deletedAt: 0 };
  }
}

async function syncAllFromFirestore(): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db) return false;
  try {
    const [contactsSnap, deletedSnap] = await Promise.all([
      db.collection(FIRESTORE_CONTACTS_COLLECTION).limit(500).get(),
      db.collection(FIRESTORE_DELETED_COLLECTION).limit(500).get(),
    ]);
    markFirestoreSuccess();

    const localContacts = await loadContactsOnce();
    const localDeleted = await loadDeletedOnce();

    const cloudDeleted: Record<string, number> = {};
    for (const docSnap of deletedSnap.docs) {
      const uid = docSnap.id;
      const ts = docSnap.data()?.deletedAt;
      if (isValidLineUserId(uid) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        cloudDeleted[uid.trim()] = Math.round(ts);
      }
    }

    const mergedDeleted: Record<string, number> = { ...localDeleted };
    for (const [uid, ts] of Object.entries(cloudDeleted)) {
      mergedDeleted[uid] = Math.max(mergedDeleted[uid] || 0, ts);
    }

    const byId = new Map<string, LineOaContactRecord>();
    for (const c of localContacts) {
      byId.set(c.userId, c);
    }
    for (const docSnap of contactsSnap.docs) {
      const parsed = sanitizeContactInput({ ...(docSnap.data() || {}), userId: docSnap.id });
      if (!parsed) continue;
      const prev = byId.get(parsed.userId);
      byId.set(parsed.userId, prev ? mergeTwoContacts(prev, parsed) : parsed);
    }

    const nextList: LineOaContactRecord[] = [];
    for (const c of byId.values()) {
      const deletedAt = mergedDeleted[c.userId] || 0;
      if (deletedAt > 0 && c.lastInteractionAt <= deletedAt) {
        continue;
      }
      if (deletedAt > 0 && c.lastInteractionAt > deletedAt) {
        delete mergedDeleted[c.userId];
      }
      nextList.push(c);
    }

    contactsCache = nextList
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    deletedMapCache = sanitizeDeletedMapInput(mergedDeleted);

    await Promise.all([
      saveContactsAtomic(contactsCache).catch(() => {}),
      saveDeletedAtomic(deletedMapCache).catch(() => {}),
    ]);
    return true;
  } catch (err) {
    markFirestoreFailure(err, 'syncAllFromFirestore');
    return false;
  }
}

async function persistBatchToFirestore(params: {
  upsertContacts: LineOaContactRecord[];
  upsertDeleted: Array<[string, number]>;
  deleteContactIds: string[];
  clearDeletedIds: string[];
}): Promise<void> {
  const db = getAdminFirestore();
  if (!db) return;

  type BatchOp = (batch: FirebaseFirestore.WriteBatch) => void;
  const ops: BatchOp[] = [];
  const now = Date.now();

  for (const contact of params.upsertContacts) {
    const ref = db.collection(FIRESTORE_CONTACTS_COLLECTION).doc(contact.userId);
    ops.push((batch) => batch.set(ref, toFirestoreContactDoc(contact)));
  }
  for (const [uid, deletedAt] of params.upsertDeleted) {
    const ref = db.collection(FIRESTORE_DELETED_COLLECTION).doc(uid);
    ops.push((batch) => batch.set(ref, { userId: uid, deletedAt, updatedAt: now }));
  }
  for (const uid of params.deleteContactIds) {
    const ref = db.collection(FIRESTORE_CONTACTS_COLLECTION).doc(uid);
    ops.push((batch) => batch.delete(ref));
  }
  for (const uid of params.clearDeletedIds) {
    const ref = db.collection(FIRESTORE_DELETED_COLLECTION).doc(uid);
    ops.push((batch) => batch.delete(ref));
  }

  if (ops.length === 0) return;

  try {
    const CHUNK = 400;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = db.batch();
      for (const apply of ops.slice(i, i + CHUNK)) {
        apply(batch);
      }
      await batch.commit();
    }
    markFirestoreSuccess();
  } catch (err) {
    markFirestoreFailure(err, 'persistBatchToFirestore');
  }
}

async function upsertContact(record: LineOaContactRecord): Promise<LineOaContactRecord[]> {
  writeQueue = writeQueue.then(async () => {
    const existing = await loadContactsOnce();
    const deletedMap = await loadDeletedOnce();
    let prev = existing.find((c) => c.userId === record.userId);
    let knownDeletedAt = deletedMap[record.userId] || 0;

    if (!prev) {
      const cloudState = await readSingleContactStateFromFirestore(record.userId);
      if (cloudState.contact) {
        prev = cloudState.contact;
      }
      if (cloudState.deletedAt > knownDeletedAt) {
        knownDeletedAt = cloudState.deletedAt;
      }
    }

    const merged: LineOaContactRecord = prev ? mergeTwoContacts(prev, record) : record;
    let clearedDeletion = false;
    // If customer interacted again after being deleted, clear deletion flag
    if (knownDeletedAt > 0 && merged.lastInteractionAt > knownDeletedAt) {
      delete deletedMap[record.userId];
      deletedMapCache = deletedMap;
      clearedDeletion = true;
      await saveDeletedAtomic(deletedMapCache).catch(() => {});
    }
    const filtered = existing.filter((c) => c.userId !== record.userId);
    contactsCache = [merged, ...filtered]
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    await saveContactsAtomic(contactsCache).catch(() => {});
    await saveContactToFirestore(merged, clearedDeletion);
  });
  await writeQueue;
  return contactsCache;
}

async function mergeContactsBatch(
  incomingContacts: LineOaContactRecord[],
  incomingDeleted?: Record<string, number>
): Promise<{ contacts: LineOaContactRecord[]; deletedIds: Record<string, number> }> {
  writeQueue = writeQueue.then(async () => {
    await syncAllFromFirestore();
    const existing = await loadContactsOnce();
    const existingDeleted = await loadDeletedOnce();

    const prevById = new Map<string, LineOaContactRecord>(existing.map((c) => [c.userId, c]));
    const nextDeleted: Record<string, number> = { ...existingDeleted };
    if (incomingDeleted) {
      for (const [uid, ts] of Object.entries(incomingDeleted)) {
        if (!isValidLineUserId(uid) || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
        const cleanId = uid.trim();
        nextDeleted[cleanId] = Math.max(nextDeleted[cleanId] || 0, Math.round(ts));
      }
    }

    const byId = new Map<string, LineOaContactRecord>();
    for (const c of existing) {
      byId.set(c.userId, c);
    }
    for (const c of incomingContacts) {
      const prev = byId.get(c.userId);
      byId.set(c.userId, prev ? mergeTwoContacts(prev, c) : c);
    }

    const nextList: LineOaContactRecord[] = [];
    const upsertContacts: LineOaContactRecord[] = [];
    const deleteContactIds: string[] = [];
    const clearDeletedIds: string[] = [];

    for (const c of byId.values()) {
      const deletedAt = nextDeleted[c.userId] || 0;
      if (deletedAt > 0 && c.lastInteractionAt <= deletedAt) {
        if (prevById.has(c.userId)) {
          deleteContactIds.push(c.userId);
        }
        continue;
      }
      if (deletedAt > 0 && c.lastInteractionAt > deletedAt) {
        delete nextDeleted[c.userId];
        clearDeletedIds.push(c.userId);
      }
      nextList.push(c);
      const prev = prevById.get(c.userId);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(c)) {
        upsertContacts.push(c);
      }
    }

    const sanitizedDeleted = sanitizeDeletedMapInput(nextDeleted);
    const upsertDeleted: Array<[string, number]> = [];
    for (const [uid, ts] of Object.entries(sanitizedDeleted)) {
      if ((existingDeleted[uid] || 0) !== ts) {
        upsertDeleted.push([uid, ts]);
      }
    }

    contactsCache = nextList
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    deletedMapCache = sanitizedDeleted;

    await Promise.all([
      saveContactsAtomic(contactsCache).catch(() => {}),
      saveDeletedAtomic(deletedMapCache).catch(() => {}),
      persistBatchToFirestore({
        upsertContacts,
        upsertDeleted,
        deleteContactIds,
        clearDeletedIds,
      }),
    ]);
  });
  await writeQueue;
  return { contacts: contactsCache, deletedIds: deletedMapCache };
}

async function deleteContactById(userId: string): Promise<LineOaContactRecord[]> {
  writeQueue = writeQueue.then(async () => {
    const existing = await loadContactsOnce();
    const deletedMap = await loadDeletedOnce();
    const deletedAt = Date.now();
    deletedMap[userId] = deletedAt;
    deletedMapCache = sanitizeDeletedMapInput(deletedMap);
    contactsCache = existing.filter((c) => c.userId !== userId);
    await Promise.all([
      saveContactsAtomic(contactsCache).catch(() => {}),
      saveDeletedAtomic(deletedMapCache).catch(() => {}),
      persistBatchToFirestore({
        upsertContacts: [],
        upsertDeleted: [[userId, deletedAt]],
        deleteContactIds: [userId],
        clearDeletedIds: [],
      }),
    ]);
  });
  await writeQueue;
  return contactsCache;
}

// ============================================================================
// Firebase ID Token Verification (Google Public Certs + Node Crypto RS256)
// ============================================================================

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certsExpiresAt > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(GOOGLE_CERTS_URL, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch Google certs (${res.status})`);
    }
    const cacheHeader = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheHeader.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
    const data = (await res.json()) as Record<string, string>;
    cachedCerts = data;
    certsExpiresAt = Date.now() + maxAgeSec * 1000;
    return cachedCerts;
  } finally {
    clearTimeout(timeout);
  }
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const jsonStr = Buffer.from(normalized + pad, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) return null;

  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload) return null;

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (payload.email_verified !== true) return null;

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email) return null;

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = Buffer.from(signatureB64, 'base64url');
  const isValid = verifier.verify(certPem, sigBuf);
  if (!isValid) return null;

  return {
    uid: payload.sub,
    email,
  };
}

const DEFAULT_LINE_ADMIN_EMAILS = ['aon.bordin@gmail.com'];

function getAllowedLineAdminEmails(): string[] {
  const allowedListRaw = (process.env.LINE_ALLOWED_ADMIN_EMAILS || '').trim();
  if (allowedListRaw) {
    const allowedEmails = allowedListRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowedEmails.length > 0) {
      return allowedEmails;
    }
  }
  return DEFAULT_LINE_ADMIN_EMAILS;
}

function isAllowedLineAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return getAllowedLineAdminEmails().includes(normalized);
}

async function requireVerifiedFirebaseUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.get('authorization') || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1]) {
      res.status(401).json({
        ok: false,
        error: 'กรุณาเข้าสู่ระบบ Google (Cloud Sync) ก่อนเชื่อมต่อและส่งข้อความ LINE OA',
      });
      return;
    }

    const verified = await verifyFirebaseIdToken(match[1].trim());
    if (!verified) {
      res.status(401).json({
        ok: false,
        error: 'สิทธิ์การเข้าใช้งานหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบ Google ใหม่อีกครั้ง',
      });
      return;
    }

    if (!isAllowedLineAdminEmail(verified.email)) {
      res.status(403).json({
        ok: false,
        error: `บัญชี ${verified.email} ไม่มีสิทธิ์เข้าใช้งาน LINE OA (สงวนสิทธิ์เฉพาะแอดมินของระบบเท่านั้น)`,
      });
      return;
    }

    req.firebaseUser = verified;
    next();
  } catch (err) {
    console.error('[line-auth] Verification error:', err instanceof Error ? err.message : err);
    res.status(401).json({
      ok: false,
      error: 'ไม่สามารถยืนยันตัวตนผู้ใช้งานได้ กรุณาลองใหม่อีกครั้ง',
    });
  }
}

// ============================================================================
// LINE Messaging API Helpers
// ============================================================================

interface LineProfileResponse {
  userId?: string;
  displayName?: string;
  pictureUrl?: string;
  statusMessage?: string;
}

async function fetchLineUserProfile(
  userId: string,
  token: string
): Promise<LineProfileResponse | null> {
  if (!token || !isValidLineUserId(userId)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${LINE_API_BASE}/profile/${encodeURIComponent(userId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as LineProfileResponse;
    return json;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function buildLineFlexRow(
  label: string,
  value: string,
  valueColor = '#0F172A',
  bold = false,
  opts?: {
    labelFlex?: number;
    valueFlex?: number;
    labelColor?: string;
    size?: 'xxs' | 'xs';
  }
) {
  const size = opts?.size || 'xs';
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    contents: [
      {
        type: 'text',
        text: label,
        color: opts?.labelColor || '#64748B',
        size,
        flex: opts?.labelFlex ?? 4,
        wrap: true,
      },
      {
        type: 'text',
        text: value || '-',
        color: valueColor,
        size,
        weight: bold ? 'bold' : 'regular',
        flex: opts?.valueFlex ?? 6,
        wrap: true,
        align: 'end',
      },
    ],
  };
}

function buildLineMessagesPayload(params: {
  messageType: LineNotifyType;
  customText: string;
  sendAsFlex: boolean;
  details: LineNotifyDetails;
}): Array<Record<string, unknown>> {
  const { messageType, customText, sendAsFlex, details } = params;
  const customerName = cleanSingleLine(details.customerName, 120) || 'คุณลูกค้า';
  const bikeModel = cleanSingleLine(details.bikeModel, 140) || 'รถจักรยานยนต์';
  const bikeModelCode = cleanSingleLine(details.bikeModelCode, 60);
  const bikeColor = cleanSingleLine(details.bikeColor, 60);
  const bikeDisplay = `${bikeModel}${bikeColor ? ` สี${bikeColor}` : ''}${bikeModelCode ? ` (${bikeModelCode})` : ''}`;
  const dealerName = cleanSingleLine(details.dealerName, 140);
  const officerName = cleanSingleLine(details.officerName, 100);
  const officerPhone = cleanSingleLine(details.officerPhone, 40);
  const monthlyStr = formatBahtNumber(details.monthlyInstallment);

  if (!sendAsFlex || messageType === 'custom') {
    const reasonText = cleanText(details.rejectionReason, 600);
    const isPendingRejection =
      messageType === 'rejection' && resolveRejectionOutcome(details) === 'pending';
    const instNoFallback =
      typeof details.installmentNo === 'number' && Number.isFinite(details.installmentNo)
        ? Math.max(1, Math.round(details.installmentNo))
        : 1;
    const totalTermsFallback =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const dueDateFallback =
      cleanSingleLine(details.dueDateText, 80) ||
      cleanSingleLine(details.firstDueDateText, 80) ||
      'วันที่ 2 ของเดือน';
    const overdueDaysFallback =
      typeof details.overdueDays === 'number' && Number.isFinite(details.overdueDays) && details.overdueDays > 0
        ? Math.round(details.overdueDays)
        : 0;
    const defaultFallback =
      messageType === 'overdue_notice'
        ? [
            `เรียนคุณ${customerName} ขอแจ้งเตือนค่างวดรถจักรยานยนต์เกินกำหนดชำระครับ`,
            `• รุ่นรถ: ${bikeDisplay}`,
            `• งวดที่ค้างชำระ: งวดที่ ${instNoFallback}/${totalTermsFallback}`,
            `• กำหนดชำระเดิม: ${dueDateFallback}`,
            ...(overdueDaysFallback > 0 ? [`• เกินกำหนดชำระ: ${overdueDaysFallback} วัน`] : []),
            `• ยอดชำระค่างวด: ${monthlyStr} บาท`,
            `รบกวนดำเนินการชำระยอดค่างวดดังกล่าวโดยเร็ว และส่งสลิปยืนยันการชำระกลับทางแชทนี้ได้เลยครับ ขอบคุณครับ`,
          ].join('\n')
        : messageType === 'rejection'
        ? isPendingRejection
          ? `เรียนคุณ${customerName} ขอแจ้งผลการพิจารณาสินเชื่อรถจักรยานยนต์ ${bikeDisplay} ขณะนี้อยู่ระหว่างรอการพิจารณาเพิ่มเติมครับ${
              reasonText ? `\nเงื่อนไข/แนวทาง: ${reasonText}` : ''
            }\nหากต้องการปรึกษาหรือส่งเอกสารเพิ่มเติมสามารถทักแชทสอบถามเจ้าหน้าที่ได้ตลอดครับ`
          : `เรียนคุณ${customerName} ขอแจ้งผลการพิจารณาสินเชื่อรถจักรยานยนต์ ${bikeDisplay} ยังไม่ผ่านการอนุมัติครับ${
              reasonText ? `\nเหตุผล/แนวทาง: ${reasonText}` : ''
            }\nขอขอบคุณที่ไว้วางใจ Next Capital หากต้องการปรึกษาแนวทางเพิ่มเติมสามารถทักแชทสอบถามเจ้าหน้าที่ได้ตลอดครับ`
        : `สวัสดีคุณ ${customerName} แจ้งข้อมูลสัญญาเช่าซื้อรถจักรยานยนต์ ${bikeDisplay} จาก Next Capital`;
    const fallbackText = customText || defaultFallback;
    return [
      {
        type: 'text',
        text: fallbackText.slice(0, 4500),
      },
    ];
  }

  if (messageType === 'overdue_notice') {
    const instNo =
      typeof details.installmentNo === 'number' && Number.isFinite(details.installmentNo)
        ? Math.max(1, Math.round(details.installmentNo))
        : 1;
    const totalTerms =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const dueDateText =
      cleanSingleLine(details.dueDateText, 80) ||
      cleanSingleLine(details.firstDueDateText, 80) ||
      'วันที่ 2 ของเดือน';
    const overdueDaysVal =
      typeof details.overdueDays === 'number' && Number.isFinite(details.overdueDays) && details.overdueDays > 0
        ? Math.round(details.overdueDays)
        : 0;
    const altText = `⚠️ แจ้งเกินกำหนดชำระ: คุณ${customerName} (${bikeDisplay}) งวดที่ ${instNo}/${totalTerms} กำหนด ${dueDateText}${overdueDaysVal > 0 ? ` เกินกำหนด ${overdueDaysVal} วัน` : ''} ยอด ${monthlyStr} บาท`;

    const rows: Array<Record<string, unknown>> = [
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFF1F2',
        borderColor: '#FECDD3',
        borderWidth: '1px',
        cornerRadius: '12px',
        paddingAll: '12px',
        contents: [
          {
            type: 'text',
            text: `ค่างวดเกินกำหนดชำระ · งวดที่ ${instNo} / ${totalTerms}`,
            size: 'xs',
            weight: 'bold',
            color: '#9F1239',
            align: 'center',
          },
          {
            type: 'text',
            text: `฿${monthlyStr} บาท`,
            size: 'xl',
            weight: 'bold',
            color: '#BE123C',
            align: 'center',
            margin: 'xs',
          },
          {
            type: 'text',
            text: `กำหนดชำระ: ${dueDateText}`,
            size: 'xs',
            weight: 'bold',
            color: '#9F1239',
            align: 'center',
            wrap: true,
            margin: 'xs',
          },
          ...(overdueDaysVal > 0
            ? [
                {
                  type: 'text',
                  text: `เกินกำหนดชำระ: ${overdueDaysVal} วัน`,
                  size: 'xs',
                  weight: 'bold',
                  color: '#BE123C',
                  align: 'center',
                  wrap: true,
                  margin: 'xs',
                },
              ]
            : []),
        ],
      },
      {
        type: 'separator',
        margin: 'md',
      },
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
      ...(bikeModelCode ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)] : []),
      ...(bikeColor ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)] : []),
      ...(dealerName ? [buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155')] : []),
      buildLineFlexRow('งวดที่ค้างชำระ', `งวดที่ ${instNo} / ${totalTerms}`, '#BE123C', true),
      buildLineFlexRow('กำหนดชำระเดิม', dueDateText, '#1E293B', true),
      ...(overdueDaysVal > 0
        ? [buildLineFlexRow('เกินกำหนดชำระ', `${overdueDaysVal} วัน`, '#BE123C', true)]
        : []),
      buildLineFlexRow('ยอดค่างวดต่อเดือน', `${monthlyStr} บาท`, '#0F172A', true),
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#F8FAFC',
        borderColor: '#E2E8F0',
        borderWidth: '1px',
        cornerRadius: '10px',
        paddingAll: '10px',
        margin: 'md',
        contents: [
          {
            type: 'text',
            text: 'รบกวนดำเนินการชำระยอดค่างวดโดยเร็ว และส่งสลิปการโอนกลับทางแชทนี้ได้เลยครับ หากชำระแล้วต้องขออภัยมา ณ ที่นี้',
            size: 'xs',
            color: '#334155',
            wrap: true,
          },
        ],
      },
    ];

    if (customText) {
      rows.push({
        type: 'separator',
        margin: 'md',
      });
      rows.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'md',
      });
    }

    const footerLine = officerName
      ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
      : 'สอบถามยอดหรือส่งสลิปการโอน ติดต่อทางแชทนี้ได้ทันทีครับ';

    return [
      {
        type: 'flex',
        altText: altText.slice(0, 390),
        contents: {
          type: 'bubble',
          size: 'mega',
          header: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#BE123C',
            paddingAll: '16px',
            contents: [
              {
                type: 'text',
                text: 'NEXT CAPITAL · แจ้งเกินกำหนดชำระ',
                color: '#FFE4E6',
                size: 'xxs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: 'แจ้งเตือนค่างวดเกินกำหนดชำระ',
                color: '#FFFFFF',
                size: 'md',
                weight: 'bold',
                margin: 'xs',
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            paddingAll: '16px',
            contents: rows,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            backgroundColor: '#FFF1F2',
            contents: [
              {
                type: 'text',
                text: footerLine,
                size: 'xxs',
                color: '#9F1239',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  if (messageType === 'payment_reminder') {
    const instNo =
      typeof details.installmentNo === 'number' && Number.isFinite(details.installmentNo)
        ? Math.max(1, Math.round(details.installmentNo))
        : 1;
    const totalTerms =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const dueDateText = cleanSingleLine(details.dueDateText, 80) || 'วันที่ 2 ของเดือน';
    const isOverdue = Boolean(details.isOverdue);

    const headerColor = isOverdue ? '#E11D48' : '#0284C7';
    const headerBadge = isOverdue ? 'แจ้งเตือนค่างวดค้างชำระ' : 'แจ้งเตือนกำหนดชำระค่างวด';
    const altText = `${headerBadge}: คุณ${customerName} (${bikeDisplay}) งวดที่ ${instNo}/${totalTerms} ยอด ${monthlyStr} บาท (กำหนด ${dueDateText})`;

    const rows: Array<Record<string, unknown>> = [
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B'),
      ...(bikeModelCode ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)] : []),
      ...(bikeColor ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)] : []),
      buildLineFlexRow('งวดที่ชำระ', `งวดที่ ${instNo} / ${totalTerms}`, '#0369A1', true),
      buildLineFlexRow(
        'วันครบกำหนด',
        dueDateText,
        isOverdue ? '#BE123C' : '#0F172A',
        true
      ),
      buildLineFlexRow('ค่างวดต่อเดือน', `${monthlyStr} บาท`, '#047857', true),
    ];

    if (customText) {
      rows.push({
        type: 'separator',
        margin: 'md',
      });
      rows.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'md',
      });
    }

    const footerLine = officerName
      ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
      : 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)';

    return [
      {
        type: 'flex',
        altText: altText.slice(0, 390),
        contents: {
          type: 'bubble',
          size: 'mega',
          header: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: headerColor,
            paddingAll: '16px',
            contents: [
              {
                type: 'text',
                text: 'NEXT CAPITAL · MOTOLEASE',
                color: '#E0F2FE',
                size: 'xxs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: headerBadge,
                color: '#FFFFFF',
                size: 'md',
                weight: 'bold',
                margin: 'xs',
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            paddingAll: '16px',
            contents: rows,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            backgroundColor: '#F8FAFC',
            contents: [
              {
                type: 'text',
                text: footerLine,
                size: 'xxs',
                color: '#64748B',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  if (messageType === 'approval') {
    const downStr = formatBahtNumber(details.downAmount);
    const approvalFinanceNum = details.vehicleFinanceAmount ?? details.financeAmount;
    const financeStr = formatBahtNumber(approvalFinanceNum);
    const totalTerms =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const approvalDateText = cleanSingleLine(details.approvalDateText, 80);
    const altText = `🎉 ยินดีด้วย! สินเชื่อรถจักรยานยนต์ของ คุณ${customerName} (${bikeDisplay}) ผ่านการอนุมัติแล้ว ค่างวด ${monthlyStr} บาท x ${totalTerms} งวด`;

    const rows: Array<Record<string, unknown>> = [
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      buildLineFlexRow('ผลการพิจารณา', 'อนุมัติสินเชื่อแล้ว ✓', '#059669', true),
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
      ...(bikeModelCode ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)] : []),
      ...(bikeColor ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)] : []),
      ...(dealerName ? [buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155')] : []),
      ...(details.downAmount !== undefined
        ? [buildLineFlexRow('เงินดาวน์', `${downStr} บาท`, '#334155')]
        : []),
      ...(approvalFinanceNum && Number(approvalFinanceNum) > 0
        ? [buildLineFlexRow('ยอดจัดไฟแนนซ์', `${financeStr} บาท`, '#0369A1', true)]
        : []),
      buildLineFlexRow('ค่างวดต่อเดือน', `${monthlyStr} บาท (${totalTerms} งวด)`, '#047857', true),
      ...(approvalDateText ? [buildLineFlexRow('วันที่อนุมัติ', approvalDateText, '#475569')] : []),
    ];

    if (customText) {
      rows.push({ type: 'separator', margin: 'md' });
      rows.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'md',
      });
    }

    const footerLine = officerName
      ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
      : 'สามารถติดต่อร้านตัวแทนเพื่อนัดวันรับรถได้เลยครับ';

    return [
      {
        type: 'flex',
        altText: altText.slice(0, 390),
        contents: {
          type: 'bubble',
          size: 'mega',
          header: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#059669',
            paddingAll: '16px',
            contents: [
              {
                type: 'text',
                text: 'NEXT CAPITAL · แจ้งผลอนุมัติ',
                color: '#D1FAE5',
                size: 'xxs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: 'ผ่านการอนุมัติสินเชื่อแล้ว',
                color: '#FFFFFF',
                size: 'md',
                weight: 'bold',
                margin: 'xs',
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            paddingAll: '16px',
            contents: rows,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            backgroundColor: '#F0FDF4',
            contents: [
              {
                type: 'text',
                text: footerLine,
                size: 'xxs',
                color: '#166534',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  if (messageType === 'rejection') {
    const isPendingOutcome = resolveRejectionOutcome(details) === 'pending';
    const statusLabel = isPendingOutcome ? 'รอการพิจารณา' : 'ยังไม่ผ่านการอนุมัติ';
    const statusColor = isPendingOutcome ? '#D97706' : '#BE123C';
    const rejectionReason =
      cleanText(details.rejectionReason, 600) ||
      'ผลการตรวจสอบข้อมูลเครดิตยังไม่ผ่านเกณฑ์การพิจารณาของบริษัทในขณะนี้';
    const totalTerms =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const altText = `แจ้งผลการพิจารณาสินเชื่อ คุณ${customerName} (${bikeDisplay}) — ${statusLabel}`;

    const rows: Array<Record<string, unknown>> = [
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      buildLineFlexRow('ผลการพิจารณา', statusLabel, statusColor, true),
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
      ...(bikeModelCode ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)] : []),
      ...(bikeColor ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)] : []),
      ...(dealerName ? [buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155')] : []),
      ...(details.downAmount !== undefined
        ? [
            buildLineFlexRow(
              'เงื่อนไขที่ยื่น',
              `ดาวน์ ${formatBahtNumber(details.downAmount)} บ. (${totalTerms} งวด)`,
              '#475569'
            ),
          ]
        : []),
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: isPendingOutcome ? '#FFFBEB' : '#FFF1F2',
        borderColor: isPendingOutcome ? '#FDE68A' : '#FECDD3',
        borderWidth: '1px',
        cornerRadius: '12px',
        paddingAll: '12px',
        margin: 'md',
        contents: [
          {
            type: 'text',
            text: 'เหตุผลประกอบการพิจารณา / แนวทางเพิ่มเติม',
            size: 'xxs',
            weight: 'bold',
            color: isPendingOutcome ? '#B45309' : '#9F1239',
          },
          {
            type: 'text',
            text: rejectionReason,
            size: 'xs',
            color: '#334155',
            wrap: true,
            margin: 'xs',
          },
        ],
      },
    ];

    if (customText) {
      rows.push({ type: 'separator', margin: 'md' });
      rows.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'md',
      });
    }

    const footerLine = officerName
      ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
      : 'ขอขอบคุณที่ไว้วางใจ Next Capital หากต้องการปรึกษาแนวทางเพิ่มเติมทักแชทได้เลยครับ';

    return [
      {
        type: 'flex',
        altText: altText.slice(0, 390),
        contents: {
          type: 'bubble',
          size: 'mega',
          header: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#475569',
            paddingAll: '16px',
            contents: [
              {
                type: 'text',
                text: 'NEXT CAPITAL · แจ้งผลการพิจารณา',
                color: '#E2E8F0',
                size: 'xxs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: 'แจ้งผลการพิจารณาสินเชื่อ',
                color: '#FFFFFF',
                size: 'md',
                weight: 'bold',
                margin: 'xs',
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            paddingAll: '16px',
            contents: rows,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            backgroundColor: '#F8FAFC',
            contents: [
              {
                type: 'text',
                text: footerLine,
                size: 'xxs',
                color: '#475569',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  if (messageType === 'installment_quote') {
    const totalTerms =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const years = Math.floor(totalTerms / 12);
    const remMonths = totalTerms % 12;
    const termDurationLabel =
      years > 0 && remMonths > 0
        ? `${years} ปี ${remMonths} เดือน`
        : years > 0
        ? `${years} ปี`
        : `${totalTerms} เดือน`;

    const vehiclePriceNum = Number(details.vehiclePrice || 0);
    const downNum = Number(details.downAmount || 0);
    const vehicleFinanceNum = Number(
      details.vehicleFinanceAmount ?? Math.max(0, vehiclePriceNum - downNum)
    );
    const insuranceNum = Number(details.insuranceTotalWithVat || 0);
    const proposalCode = cleanSingleLine(details.proposalCode, 40);
    const insurancePlanName = cleanSingleLine(details.insurancePlanName, 120);
    const downPctText =
      typeof details.downPercent === 'number' && Number.isFinite(details.downPercent)
        ? ` (${details.downPercent.toFixed(1)}%)`
        : '';

    const altText = `🛵 สรุปค่างวด ${bikeModel}${bikeColor ? ` สี${bikeColor}` : ''}${bikeModelCode ? ` (${bikeModelCode})` : ''} ค่างวด ${monthlyStr} บาท/เดือน × ${totalTerms} งวด (Next Capital)`;

    const detailRows: Array<Record<string, unknown>> = [
      ...(details.customerName
        ? [buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true)]
        : []),
      ...(bikeModelCode
        ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)]
        : []),
      ...(bikeColor
        ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)]
        : []),
      ...(dealerName ? [buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155')] : []),
      ...(vehiclePriceNum > 0
        ? [buildLineFlexRow('ราคารถเงินสด', `${formatBahtNumber(vehiclePriceNum)} บาท`, '#1E293B')]
        : []),
      buildLineFlexRow(
        `เงินดาวน์${downPctText}`,
        `${formatBahtNumber(downNum)} บาท`,
        '#0F172A',
        true
      ),
      buildLineFlexRow(
        'ยอดจัดไฟแนนซ์',
        `${formatBahtNumber(vehicleFinanceNum)} บาท`,
        '#0369A1',
        true
      ),
      buildLineFlexRow(
        'ข้อมูลประกัน',
        insuranceNum > 0
          ? insurancePlanName || 'ประกันภัย PA'
          : insurancePlanName || 'ไม่รับประกันภัย',
        insuranceNum > 0 ? '#0F766E' : '#64748B',
        insuranceNum > 0
      ),
    ];

    const bodyContents: Array<Record<string, unknown>> = [
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#F0F9FF',
        cornerRadius: '14px',
        paddingAll: '14px',
        borderWidth: '1px',
        borderColor: '#BAE6FD',
        contents: [
          {
            type: 'text',
            text: 'ค่างวดต่อเดือน (รวม VAT 7%)',
            size: 'xxs',
            color: '#0369A1',
            weight: 'bold',
            align: 'center',
          },
          {
            type: 'text',
            text: `฿${monthlyStr} / เดือน`,
            size: 'xxl',
            color: '#0C4A6E',
            weight: 'bold',
            align: 'center',
            margin: 'xs',
          },
          {
            type: 'text',
            text: `ผ่อนชำระ ${totalTerms} งวด (${termDurationLabel})`,
            size: 'xs',
            color: '#0284C7',
            weight: 'bold',
            align: 'center',
            margin: 'xs',
          },
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        margin: 'lg',
        contents: detailRows,
      },
    ];

    if (customText) {
      bodyContents.push({ type: 'separator', margin: 'md' });
      bodyContents.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'md',
      });
    }

    const footerLine = officerName
      ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
      : 'สอบถามข้อมูลเพิ่มเติมติดต่อเจ้าหน้าที่ได้ทันทีครับ';

    return [
      {
        type: 'flex',
        altText: altText.slice(0, 390),
        contents: {
          type: 'bubble',
          size: 'mega',
          header: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#0284C7',
            paddingAll: '16px',
            contents: [
              {
                type: 'text',
                text: proposalCode
                  ? `NEXT CAPITAL · สรุปค่างวด (${proposalCode})`
                  : 'NEXT CAPITAL · ใบสรุปค่างวด',
                color: '#E0F2FE',
                size: 'xxs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: bikeModel,
                color: '#FFFFFF',
                size: 'md',
                weight: 'bold',
                margin: 'xs',
                wrap: true,
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '16px',
            contents: bodyContents,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            backgroundColor: '#F8FAFC',
            contents: [
              {
                type: 'text',
                text: footerLine,
                size: 'xxs',
                color: '#475569',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  // delivery notification
  const deliveryDateText = cleanSingleLine(details.deliveryDateText, 80) || '-';
  const firstDueDateText = cleanSingleLine(details.firstDueDateText, 80) || 'วันที่ 2 ของเดือน';
  const totalTerms =
    typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
      ? Math.max(1, Math.round(details.totalTerms))
      : 36;
  const altText = `🏍️ ข้อมูลการรับรถของ คุณ${customerName} (${bikeDisplay}) ชำระงวดแรก ${firstDueDateText} ค่างวด ${monthlyStr} บาท/เดือน`;

  const rows: Array<Record<string, unknown>> = [
    buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
    buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
    ...(bikeModelCode ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)] : []),
    ...(bikeColor ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)] : []),
    buildLineFlexRow('วันที่รับรถ', deliveryDateText, '#0F766E', true),
    buildLineFlexRow('ชำระงวดแรก', firstDueDateText, '#0369A1', true),
    buildLineFlexRow('ค่างวดต่อเดือน', `${monthlyStr} บาท (${totalTerms} งวด)`, '#047857', true),
  ];

  if (customText) {
    rows.push({ type: 'separator', margin: 'md' });
    rows.push({
      type: 'text',
      text: customText.slice(0, 1200),
      size: 'xs',
      color: '#334155',
      wrap: true,
      margin: 'md',
    });
  }

  return [
    {
      type: 'flex',
      altText: altText.slice(0, 390),
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0D9488',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: 'NEXT CAPITAL · ข้อมูลรับรถ',
              color: '#CCFBF1',
              size: 'xxs',
              weight: 'bold',
            },
            {
              type: 'text',
              text: 'สรุปวันรับรถและกำหนดชำระ',
              color: '#FFFFFF',
              size: 'md',
              weight: 'bold',
              margin: 'xs',
            },
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          paddingAll: '16px',
          contents: rows,
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '12px',
          backgroundColor: '#F0FDFA',
          contents: [
            {
              type: 'text',
              text: officerName
                ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
                : 'ขอบคุณที่ไว้วางใจ Next Capital ครับ',
              size: 'xxs',
              color: '#115E59',
              align: 'center',
              wrap: true,
            },
          ],
        },
      },
    },
  ];
}

function buildDocumentFlexMessage(params: {
  docType: LineDocumentType;
  customText: string;
  details: LineNotifyDetails;
}): Record<string, unknown> {
  const { docType, customText, details } = params;
  const customerName = cleanSingleLine(details.customerName, 120) || 'คุณลูกค้า';
  const bikeModel = cleanSingleLine(details.bikeModel, 140) || 'รถจักรยานยนต์';
  const bikeModelCode = cleanSingleLine(details.bikeModelCode, 60);
  const bikeColor = cleanSingleLine(details.bikeColor, 60);
  const dealerName = cleanSingleLine(details.dealerName, 140);
  const docNumber = cleanSingleLine(details.docNumber, 60);
  const officerName = cleanSingleLine(details.officerName, 100);
  const officerPhone = cleanSingleLine(details.officerPhone, 40);
  const monthlyStr = formatBahtNumber(details.monthlyInstallment);
  const totalTerms =
    typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
      ? Math.max(1, Math.round(details.totalTerms))
      : 36;
  const insurancePlanName = cleanSingleLine(details.insurancePlanName, 120);
  const insuranceNum = Number(details.insuranceTotalWithVat || 0);
  const vehiclePriceNum = Number(details.vehiclePrice || 0);
  const downNum = Number(details.downAmount || 0);
  const netFinanceNum = Number(
    details.vehicleFinanceAmount ??
      (vehiclePriceNum > 0 ? Math.max(0, vehiclePriceNum - downNum) : details.financeAmount || 0)
  );
  const downPctText =
    typeof details.downPercent === 'number' && Number.isFinite(details.downPercent)
      ? ` (${details.downPercent.toFixed(1)}%)`
      : '';

  let headerBg = '#059669';
  let headerEyebrow = 'NEXT CAPITAL · ใบแจ้งผลอนุมัติ (เบื้องต้น)';
  let headerTitle = 'หนังสือแจ้งผลการอนุมัติสินเชื่อ';
  let footerBg = '#F0FDF4';
  let footerColor = '#166534';
  let altText = `📄 ส่งเอกสารใบแจ้งผลอนุมัติ (เบื้องต้น) คุณ${customerName} (${bikeModel})`;
  const rows: Array<Record<string, unknown>> = [];

  if (docType === 'approval_cert') {
    const approvalDateText = cleanSingleLine(details.approvalDateText, 80);
    const firstDueDateText = cleanSingleLine(details.firstDueDateText, 80);
    rows.push(buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true));
    if (docNumber) rows.push(buildLineFlexRow('เลขที่อนุมัติ', docNumber, '#047857', true));
    rows.push(buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true));
    if (bikeModelCode) rows.push(buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#334155'));
    if (bikeColor) rows.push(buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true));
    if (dealerName) rows.push(buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155'));
    if (downNum > 0) {
      rows.push(buildLineFlexRow(`เงินดาวน์${downPctText}`, `${formatBahtNumber(downNum)} บาท`, '#0F172A'));
    }
    if (netFinanceNum > 0) {
      rows.push(buildLineFlexRow('ยอดจัดไฟแนนซ์', `${formatBahtNumber(netFinanceNum)} บาท`, '#0369A1', true));
    }
    if (Number(details.monthlyInstallment || 0) > 0) {
      rows.push(
        buildLineFlexRow('ค่างวดต่อเดือน', `${monthlyStr} บาท (${totalTerms} งวด)`, '#047857', true)
      );
    }
    if (insurancePlanName) {
      rows.push(buildLineFlexRow('ประกันภัยคุ้มครอง', insurancePlanName, '#0F766E'));
    }
    if (approvalDateText) {
      rows.push(buildLineFlexRow('วันที่อนุมัติ', approvalDateText, '#475569'));
    }
    if (firstDueDateText) {
      rows.push(buildLineFlexRow('ชำระงวดแรก', firstDueDateText, '#0369A1', true));
    }
  } else if (docType === 'quotation') {
    const years = Math.floor(totalTerms / 12);
    const remMonths = totalTerms % 12;
    const termDurationLabel =
      years > 0 && remMonths > 0
        ? `${years} ปี ${remMonths} เดือน`
        : years > 0
        ? `${years} ปี`
        : `${totalTerms} เดือน`;

    const customerPhone = cleanSingleLine(details.customerPhone, 40);
    const docDateText = cleanSingleLine(details.docDateText, 80);
    const proposalCode = cleanSingleLine(details.proposalCode, 40);
    const rateDisplayText = cleanSingleLine(details.rateDisplayText, 80);
    const rateMatch = rateDisplayText.match(/^([^\(\[]+?)\s*([\(\[].*)$/);
    const ratePrimaryText = rateMatch ? rateMatch[1].trim() : rateDisplayText;
    const rateNoteText = rateMatch ? rateMatch[2].trim() : '';
    const compactPaPlan = (insurancePlanName && insurancePlanName !== 'ไม่รับประกันภัย'
      ? insurancePlanName
          .replace(/\(\s*คุ้มครอง\s*(\d+\s*ปี)\s*\)/g, '($1)')
          .replace(/\s+/g, ' ')
          .trim()
      : '');
    const totalFinanceNum = Number(details.financeAmount || netFinanceNum || 0);
    const insuranceBaseNum = Number(details.insuranceBasePremium || 0);
    const insuranceVatNum = Number(details.insuranceVat || 0);
    const monthlyInterestNum = Number(details.monthlyInterest || 0);
    const totalInterestNum = Number(details.totalInterest || 0);
    const totalBeforeVatNum = Number(details.totalBeforeVat || 0);
    const vatAmountNum = Number(details.vatAmount || 0);
    const totalWithVatNum = Number(details.totalWithVat || 0);

    const quotationAltText = `📄 ใบเสนอราคาเช่าซื้อ คุณ${customerName} (${bikeModel}${bikeColor ? ` สี${bikeColor}` : ''}${bikeModelCode ? ` · ${bikeModelCode}` : ''}) ค่างวด ${monthlyStr} บาท/เดือน × ${totalTerms} งวด`;

    const quotationBreakdownRows: Array<Record<string, unknown>> = [
      {
        type: 'box',
        layout: 'baseline',
        spacing: 'sm',
        contents: [
          { type: 'text', text: 'รายการ', size: 'xxs', weight: 'bold', color: '#475569', flex: 7 },
          {
            type: 'text',
            text: 'จำนวนเงิน (บาท)',
            size: 'xxs',
            weight: 'bold',
            color: '#475569',
            flex: 5,
            align: 'end',
          },
        ],
      },
      { type: 'separator', color: '#E2E8F0' },
      buildLineFlexRow(
        '1. ราคาตัวรถ',
        `${formatBahtNumber(vehiclePriceNum)} บ.`,
        '#0F172A',
        true,
        { labelFlex: 7, valueFlex: 5, labelColor: '#334155' }
      ),
      buildLineFlexRow(
        `2. เงินดาวน์${downPctText}`,
        `- ${formatBahtNumber(downNum)} บ.`,
        '#047857',
        true,
        { labelFlex: 7, valueFlex: 5, labelColor: '#334155' }
      ),
      buildLineFlexRow(
        '3. ยอดจัดเฉพาะตัวรถ',
        `${formatBahtNumber(netFinanceNum)} บ.`,
        '#0F172A',
        true,
        { labelFlex: 7, valueFlex: 5, labelColor: '#1E293B' }
      ),
    ];

    if (insuranceNum > 0) {
      const paLabel = compactPaPlan
        ? `• ประกัน PA ${compactPaPlan}`
        : '• เบี้ยประกัน PA';
      if (insuranceBaseNum > 0) {
        quotationBreakdownRows.push(
          buildLineFlexRow(
            paLabel,
            `+${formatBahtNumber(insuranceBaseNum)} บ.`,
            '#1D4ED8',
            false,
            { labelFlex: 7, valueFlex: 5, labelColor: '#1D4ED8', size: 'xxs' }
          )
        );
      }
      if (insuranceVatNum > 0) {
        quotationBreakdownRows.push(
          buildLineFlexRow(
            '• VAT 7% ประกันภัย',
            `+${formatBahtDecimal(insuranceVatNum)} บ.`,
            '#1D4ED8',
            false,
            { labelFlex: 7, valueFlex: 5, labelColor: '#1D4ED8', size: 'xxs' }
          )
        );
      }
      quotationBreakdownRows.push(
        buildLineFlexRow(
          insuranceBaseNum > 0
            ? '+ เบี้ยประกันรวม VAT 7%'
            : `+ ประกัน PA ${compactPaPlan || ''}`.trim(),
          `+${formatBahtDecimal(insuranceNum)} บ.`,
          '#1D4ED8',
          true,
          { labelFlex: 7, valueFlex: 5, labelColor: '#1D4ED8', size: 'xxs' }
        )
      );
    } else {
      quotationBreakdownRows.push(
        buildLineFlexRow('• ประกันภัย PA', 'ไม่รับประกันภัย', '#64748B', false, {
          labelFlex: 6,
          valueFlex: 5,
          size: 'xxs',
        })
      );
    }

    quotationBreakdownRows.push(
      buildLineFlexRow(
        '4. ยอดจัดไฟแนนซ์รวม',
        `${formatBahtDecimal(totalFinanceNum)} บ.`,
        '#1E40AF',
        true,
        { labelFlex: 7, valueFlex: 5, labelColor: '#1E40AF' }
      )
    );

    if (ratePrimaryText) {
      quotationBreakdownRows.push(
        buildLineFlexRow('5. อัตราดอกเบี้ย', ratePrimaryText, '#1D4ED8', true, {
          labelFlex: 6,
          valueFlex: 6,
          labelColor: '#334155',
        })
      );
      if (rateNoteText) {
        quotationBreakdownRows.push({
          type: 'text',
          text: rateNoteText,
          size: 'xxs',
          color: '#64748B',
          align: 'end',
          wrap: true,
        });
      }
    }
    if (monthlyInterestNum > 0) {
      quotationBreakdownRows.push(
        buildLineFlexRow(
          '6. ดอกเบี้ยรายเดือน',
          `${formatBahtDecimal(monthlyInterestNum)} บ.`,
          '#0F172A',
          false,
          { labelFlex: 7, valueFlex: 5, labelColor: '#334155' }
        )
      );
    }
    if (totalInterestNum > 0) {
      quotationBreakdownRows.push(
        buildLineFlexRow(
          `7. ดอกเบี้ยรวม (${totalTerms} งวด)`,
          `${formatBahtDecimal(totalInterestNum)} บ.`,
          '#0F172A',
          false,
          { labelFlex: 7, valueFlex: 5, labelColor: '#334155' }
        )
      );
    }
    if (totalWithVatNum > 0) {
      quotationBreakdownRows.push(
        buildLineFlexRow(
          '8. ยอดรวมทั้งสัญญา',
          `${formatBahtDecimal(totalWithVatNum)} บ.`,
          '#0F172A',
          true,
          { labelFlex: 7, valueFlex: 5, labelColor: '#1E293B' }
        )
      );
      if (totalBeforeVatNum > 0) {
        quotationBreakdownRows.push(
          buildLineFlexRow(
            '• ยอดรวมก่อน VAT',
            `${formatBahtDecimal(totalBeforeVatNum)} บ.`,
            '#64748B',
            false,
            { labelFlex: 7, valueFlex: 5, size: 'xxs' }
          )
        );
      }
      if (vatAmountNum > 0) {
        quotationBreakdownRows.push(
          buildLineFlexRow(
            '• ภาษีมูลค่าเพิ่ม 7%',
            `${formatBahtDecimal(vatAmountNum)} บ.`,
            '#64748B',
            false,
            { labelFlex: 7, valueFlex: 5, size: 'xxs' }
          )
        );
      }
    }

    quotationBreakdownRows.push({ type: 'separator', color: '#BFDBFE', margin: 'xs' });
    quotationBreakdownRows.push(
      buildLineFlexRow(
        'ค่างวด/เดือน (รวม VAT 7%)',
        `${monthlyStr} บ./เดือน`,
        '#1D4ED8',
        true,
        { labelFlex: 7, valueFlex: 5, labelColor: '#1E40AF' }
      )
    );

    const quotationBodyContents: Array<Record<string, unknown>> = [
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#EFF6FF',
        cornerRadius: '14px',
        paddingAll: '12px',
        borderWidth: '1px',
        borderColor: '#BFDBFE',
        contents: [
          {
            type: 'text',
            text: 'ค่างวดผ่อนชำระต่อเดือน (รวม VAT 7%)',
            size: 'xxs',
            color: '#1D4ED8',
            weight: 'bold',
            align: 'center',
          },
          {
            type: 'text',
            text: `฿${monthlyStr} / เดือน`,
            size: 'xxl',
            color: '#1E3A8A',
            weight: 'bold',
            align: 'center',
            margin: 'xs',
          },
          {
            type: 'text',
            text: `ระยะเวลาผ่อน ${totalTerms} งวด (${termDurationLabel})`,
            size: 'xs',
            color: '#2563EB',
            weight: 'bold',
            align: 'center',
            margin: 'xs',
          },
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#F8FAFC',
        cornerRadius: '12px',
        paddingAll: '10px',
        borderWidth: '1px',
        borderColor: '#E2E8F0',
        spacing: 'xs',
        margin: 'md',
        contents: [
          buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true, {
            labelFlex: 4,
            valueFlex: 7,
          }),
          ...(customerPhone
            ? [buildLineFlexRow('เบอร์โทร', customerPhone, '#334155', false, { labelFlex: 4, valueFlex: 7 })]
            : []),
          buildLineFlexRow('รุ่นรถ', bikeModel, '#1D4ED8', true, { labelFlex: 4, valueFlex: 7 }),
          ...(bikeModelCode
            ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true, { labelFlex: 4, valueFlex: 7 })]
            : []),
          ...(bikeColor
            ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true, { labelFlex: 4, valueFlex: 7 })]
            : []),
          ...(proposalCode
            ? [buildLineFlexRow('รหัสข้อเสนอ', proposalCode, '#0F172A', true, { labelFlex: 4, valueFlex: 7 })]
            : []),
          ...(dealerName
            ? [buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155', false, { labelFlex: 4, valueFlex: 7 })]
            : []),
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        margin: 'md',
        contents: quotationBreakdownRows,
      },
    ];

    if (customText) {
      quotationBodyContents.push({ type: 'separator', margin: 'md' });
      quotationBodyContents.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'md',
      });
    }

    const quotationOfficerText = officerName
      ? `ผู้เสนอราคา: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
      : 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)';

    return {
      type: 'flex',
      altText: quotationAltText.slice(0, 390),
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#1D4ED8',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: 'Next Capital',
              color: '#DBEAFE',
              size: 'xxs',
              weight: 'bold',
              wrap: true,
            },
            {
              type: 'text',
              text: 'ใบเสนอราคาเช่าซื้อรถจักรยานยนต์',
              color: '#FFFFFF',
              size: 'md',
              weight: 'bold',
              margin: 'xs',
              wrap: true,
            },
            ...(docNumber || docDateText
              ? [
                  {
                    type: 'text',
                    text: `${docNumber ? `เลขที่ ${docNumber}` : ''}${
                      docNumber && docDateText ? ' · ' : ''
                    }${docDateText || ''}`,
                    color: '#BFDBFE',
                    size: 'xxs',
                    margin: 'xs',
                    wrap: true,
                  },
                ]
              : []),
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '14px',
          contents: quotationBodyContents,
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '12px',
          backgroundColor: '#EFF6FF',
          spacing: 'xs',
          contents: [
            {
              type: 'text',
              text: quotationOfficerText,
              size: 'xxs',
              weight: 'bold',
              color: '#1E40AF',
              align: 'center',
              wrap: true,
            },
            {
              type: 'text',
              text: '* ยอดจริงอาจเปลี่ยนแปลงตามผลการอนุมัติสินเชื่อ Next Capital',
              size: 'xxs',
              color: '#475569',
              align: 'center',
              wrap: true,
            },
          ],
        },
      },
    };
  } else {
    headerBg = '#4338CA';
    headerEyebrow = 'NEXT CAPITAL × LOCKTON · ประกันภัย PA';
    headerTitle = insurancePlanName || 'เอกสารแผนความคุ้มครอง PA';
    footerBg = '#EEF2FF';
    footerColor = '#3730A3';
    altText = `🛡️ ส่งเอกสารแผนความคุ้มครองประกันภัย PA คุณ${customerName}`;

    const years =
      typeof details.insuranceYears === 'number' && Number.isFinite(details.insuranceYears)
        ? Math.max(1, Math.round(details.insuranceYears))
        : 1;
    rows.push(buildLineFlexRow('ผู้เอาประกันภัย', `คุณ${customerName}`, '#0F172A', true));
    if (docNumber) rows.push(buildLineFlexRow('เลขที่เอกสาร', docNumber, '#4338CA', true));
    if (details.bikeModel) rows.push(buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B'));
    if (bikeModelCode) rows.push(buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true));
    if (bikeColor) rows.push(buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true));
    rows.push(buildLineFlexRow('แผนความคุ้มครอง', insurancePlanName || 'แผน PA คุ้มครองอุบัติเหตุ', '#4338CA', true));
    rows.push(buildLineFlexRow('ระยะเวลาคุ้มครอง', `${years} ปี`, '#0F172A', true));
    if (insuranceNum > 0) {
      rows.push(buildLineFlexRow('เบี้ยประกันสุทธิ', `${formatBahtNumber(insuranceNum)} บาท`, '#047857', true));
    }
  }

  if (customText) {
    rows.push({ type: 'separator', margin: 'md' });
    rows.push({
      type: 'text',
      text: customText.slice(0, 1200),
      size: 'xs',
      color: '#334155',
      wrap: true,
      margin: 'md',
    });
  }

  const footerLine = officerName
    ? `เจ้าหน้าที่ผู้ดูแล: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
    : 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)';

  return {
    type: 'flex',
    altText: altText.slice(0, 390),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: headerBg,
        paddingAll: '16px',
        contents: [
          {
            type: 'text',
            text: headerEyebrow,
            color: '#E0F2FE',
            size: 'xxs',
            weight: 'bold',
          },
          {
            type: 'text',
            text: headerTitle,
            color: '#FFFFFF',
            size: 'md',
            weight: 'bold',
            margin: 'xs',
            wrap: true,
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '16px',
        contents: rows,
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '12px',
        backgroundColor: footerBg,
        contents: [
          {
            type: 'text',
            text: footerLine,
            size: 'xxs',
            color: footerColor,
            align: 'center',
            wrap: true,
          },
        ],
      },
    },
  };
}

// ============================================================================
// Route Registration
// ============================================================================

export function registerLineWebhookRoute(app: Express): void {
  // Health check for manual browser checks
  app.get('/api/line/webhook', (_req, res) => {
    const { secret, token } = getLineSecrets();
    res.json({
      ok: true,
      endpoint: '/api/line/webhook',
      configured: Boolean(secret && token),
    });
  });

  // Must run BEFORE global express.json() so HMAC verifies exact raw request bytes
  app.post(
    '/api/line/webhook',
    express.raw({ type: ['application/json', 'application/*+json', 'text/plain'], limit: '2mb' }),
    async (req: Request, res: Response) => {
      try {
        const { secret, token } = getLineSecrets();
        if (!secret) {
          res.status(503).json({
            ok: false,
            error: 'LINE_CHANNEL_SECRET is not configured on server',
          });
          return;
        }

        const signature = req.get('x-line-signature') || '';
        const rawBuf = Buffer.isBuffer(req.body)
          ? req.body
          : typeof req.body === 'string'
          ? Buffer.from(req.body, 'utf8')
          : Buffer.alloc(0);

        const expectedSig = crypto
          .createHmac('sha256', secret)
          .update(rawBuf)
          .digest('base64');

        const sigBuf = Buffer.from(signature, 'utf8');
        const expectedBuf = Buffer.from(expectedSig, 'utf8');
        if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
          lastWebhookError = 'ลายเซ็น LINE Signature ไม่ตรงกับ LINE_CHANNEL_SECRET';
          res.status(401).json({ ok: false, error: 'Invalid LINE signature' });
          return;
        }

        let payload: { events?: unknown[] } = {};
        if (rawBuf.length > 0) {
          try {
            payload = JSON.parse(rawBuf.toString('utf8')) as { events?: unknown[] };
          } catch {
            lastWebhookError = 'ข้อมูล JSON จาก LINE Webhook ไม่ถูกต้อง';
            res.status(400).json({ ok: false, error: 'Invalid JSON payload' });
            return;
          }
        }

        const events = Array.isArray(payload.events) ? payload.events : [];
        let processed = 0;
        lastWebhookReceivedAt = Date.now();
        lastWebhookError = null;

        for (const rawEvent of events) {
          if (!rawEvent || typeof rawEvent !== 'object') continue;
          const ev = rawEvent as {
            type?: unknown;
            timestamp?: unknown;
            source?: { type?: unknown; userId?: unknown };
            message?: { type?: unknown; text?: unknown };
          };

          const userId = ev.source?.userId;
          if (ev.source?.type !== 'user' || !isValidLineUserId(userId)) continue;

          const eventTimestamp =
            typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp)
              ? ev.timestamp
              : Date.now();

          if (ev.type === 'unfollow') {
            await upsertContact({
              userId,
              displayName: 'ลูกค้า LINE OA',
              lastEventType: 'unfollow',
              lastMessageText: 'ยกเลิกการติดตาม / บล็อกแชท',
              lastInteractionAt: eventTimestamp,
              isFollowing: false,
            });
            processed += 1;
            continue;
          }

          if (ev.type === 'follow' || ev.type === 'message' || ev.type === 'postback') {
            const profile = await fetchLineUserProfile(userId, token);
            let msgSummary = 'เพิ่มเพื่อน LINE OA';
            if (ev.type === 'postback') {
              msgSummary = '[กดเมนู / ปุ่มโต้ตอบ LINE OA]';
            } else if (ev.type === 'message') {
              const mType = typeof ev.message?.type === 'string' ? ev.message.type : 'message';
              if (mType === 'text') {
                msgSummary = cleanSingleLine(ev.message?.text, 240) || '[ข้อความ]';
              } else if (mType === 'image') {
                msgSummary = '[ส่งรูปภาพ]';
              } else if (mType === 'sticker') {
                msgSummary = '[ส่งสติกเกอร์]';
              } else if (mType === 'file') {
                msgSummary = '[ส่งไฟล์]';
              } else if (mType === 'location') {
                msgSummary = '[ส่งตำแหน่งที่ตั้ง]';
              } else {
                msgSummary = `[ส่ง ${mType}]`;
              }
            }

            await upsertContact({
              userId,
              displayName: cleanSingleLine(profile?.displayName, 120) || 'ลูกค้า LINE OA',
              pictureUrl: sanitizeLinePictureUrl(profile?.pictureUrl),
              statusMessage: cleanSingleLine(profile?.statusMessage, 200) || undefined,
              lastEventType: ev.type === 'follow' ? 'follow' : 'message',
              lastMessageText: msgSummary,
              lastInteractionAt: eventTimestamp,
              isFollowing: true,
            });
            processed += 1;
          }
        }

        if (processed > 0) {
          webhookReceivedCount += processed;
        }
        console.log(`[line-webhook] Received ${events.length} event(s), processed=${processed}`);
        res.json({ ok: true, processed });
      } catch (err) {
        lastWebhookError = 'เกิดข้อผิดพลาดในการประมวลผล Webhook';
        console.error('[line-webhook] Error:', err instanceof Error ? err.message : err);
        res.status(500).json({ ok: false, error: 'Webhook processing error' });
      }
    }
  );
}

export function registerLineApiRoutes(app: Express): void {
  const lineAdminRateLimit = createLineRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    message: 'ส่งคำขอ LINE API ถี่เกินไปชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
  });
  const lineAssetRateLimit = createLineRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 240,
    message: 'Too many requests',
  });

  // Public boolean status + optional authenticated admin check (zero secrets, zero PII)
  app.get('/api/line/status', lineAdminRateLimit, async (req, res) => {
    const { token, secret } = getLineSecrets();
    let isAdmin: boolean | undefined = undefined;
    let authChecked = false;

    const authHeader = req.get('authorization') || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      try {
        const verified = await verifyFirebaseIdToken(match[1].trim());
        if (verified) {
          authChecked = true;
          isAdmin = isAllowedLineAdminEmail(verified.email);
        }
      } catch {
        // leave isAdmin undefined when token cannot be verified
      }
    }

    let dbStatus: CloudDbStatus | undefined = undefined;
    if (authChecked && isAdmin) {
      dbStatus = await probeCloudDbStatusIfNeeded();
    }

    res.json({
      ok: true,
      hasToken: Boolean(token),
      hasSecret: Boolean(secret),
      configured: Boolean(token && secret),
      webhookPath: '/api/line/webhook',
      ...(authChecked ? { authChecked: true, isAdmin } : {}),
      ...(authChecked && isAdmin
        ? {
            lastWebhookReceivedAt,
            webhookReceivedCount,
            lastWebhookError,
            cloudDbStatus: dbStatus,
          }
        : {}),
    });
  });

  // Protected: List contacts captured by Webhook (+ auto-recover Verified/Premium followers on cold start)
  async function syncLineFollowersFromApi(token: string): Promise<{
    followersApiSupported: boolean;
    addedCount: number;
    totalFollowers: number;
    contacts: LineOaContactRecord[];
    error?: string;
  }> {
    const existing = await loadContactsOnce();
    const deletedMap = await loadDeletedOnce();

    if (!token) {
      return {
        followersApiSupported: false,
        addedCount: 0,
        totalFollowers: 0,
        contacts: existing,
        error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN',
      };
    }

    const followerIds: string[] = [];
    let nextCursor: string | undefined = undefined;
    let pages = 0;

    while (followerIds.length < LINE_FOLLOWER_SYNC_CAP && pages < 3) {
      pages += 1;
      const url = new URL(`${LINE_API_BASE}/followers/ids`);
      url.searchParams.set('limit', '100');
      if (nextCursor) {
        url.searchParams.set('start', nextCursor);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      let res: globalThis.Response;
      try {
        res = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });
      } catch {
        clearTimeout(timeout);
        return {
          followersApiSupported: followersApiSupportedCache ?? true,
          addedCount: 0,
          totalFollowers: followerIds.length,
          contacts: existing,
          error: 'หมดเวลาการเชื่อมต่อ LINE API เพื่อดึงรายชื่อผู้ติดตาม',
        };
      }
      clearTimeout(timeout);

      if (res.status === 403) {
        followersApiSupportedCache = false;
        return {
          followersApiSupported: false,
          addedCount: 0,
          totalFollowers: 0,
          contacts: existing,
        };
      }

      if (!res.ok) {
        return {
          followersApiSupported: followersApiSupportedCache ?? true,
          addedCount: 0,
          totalFollowers: followerIds.length,
          contacts: existing,
          error:
            res.status === 401
              ? 'LINE Channel Access Token ไม่ถูกต้องหรือหมดอายุ'
              : `ไม่สามารถดึงรายชื่อผู้ติดตามจาก LINE ได้ (${res.status})`,
        };
      }

      followersApiSupportedCache = true;
      const json = (await res.json()) as { userIds?: unknown; next?: unknown };
      if (Array.isArray(json.userIds)) {
        for (const rawUid of json.userIds) {
          if (isValidLineUserId(rawUid)) {
            followerIds.push(rawUid.trim());
          }
          if (followerIds.length >= LINE_FOLLOWER_SYNC_CAP) break;
        }
      }
      nextCursor = typeof json.next === 'string' && json.next.trim() ? json.next.trim() : undefined;
      if (!nextCursor) break;
    }

    const existingSet = new Set(existing.map((c) => c.userId));
    const missingIds = followerIds.filter((uid) => !existingSet.has(uid) && !deletedMap[uid]);

    const fetchedContacts: LineOaContactRecord[] = [];
    const nowBase = Date.now();
    const CONCURRENCY = 5;
    for (let i = 0; i < missingIds.length; i += CONCURRENCY) {
      const chunk = missingIds.slice(i, i + CONCURRENCY);
      const profiles = await Promise.all(chunk.map((uid) => fetchLineUserProfile(uid, token)));
      for (let j = 0; j < chunk.length; j += 1) {
        const uid = chunk[j];
        const profile = profiles[j];
        if (!profile) continue;
        fetchedContacts.push({
          userId: uid,
          displayName: cleanSingleLine(profile.displayName, 120) || 'ลูกค้า LINE OA',
          pictureUrl: sanitizeLinePictureUrl(profile.pictureUrl),
          statusMessage: cleanSingleLine(profile.statusMessage, 200) || undefined,
          lastEventType: 'follow',
          lastMessageText: 'ผู้ติดตาม LINE OA (ซิงค์อัตโนมัติ)',
          lastInteractionAt: nowBase - (i + j),
          isFollowing: true,
        });
      }
    }

    if (fetchedContacts.length > 0) {
      const mergedRes = await mergeContactsBatch(fetchedContacts);
      return {
        followersApiSupported: true,
        addedCount: fetchedContacts.length,
        totalFollowers: followerIds.length,
        contacts: mergedRes.contacts,
      };
    }

    return {
      followersApiSupported: true,
      addedCount: 0,
      totalFollowers: followerIds.length,
      contacts: existing,
    };
  }

  app.get('/api/line/contacts', lineAdminRateLimit, requireVerifiedFirebaseUser, async (_req, res) => {
    try {
      await (writeQueue = writeQueue.then(async () => {
        await syncAllFromFirestore();
      }));
      let contacts = await loadContactsOnce();
      const deletedIds = await loadDeletedOnce();
      const { token } = getLineSecrets();

      if (contacts.length === 0 && !followersAutoSyncedOnBoot && token) {
        followersAutoSyncedOnBoot = true;
        const syncRes = await syncLineFollowersFromApi(token);
        contacts = syncRes.contacts;
      }

      res.json({
        ok: true,
        contacts: [...contacts].sort((a, b) => b.lastInteractionAt - a.lastInteractionAt),
        deletedIds,
        followersApiSupported: followersApiSupportedCache,
        cloudDbStatus,
      });
    } catch (err) {
      console.error('[line-contacts] Read error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้' });
    }
  });

  // Protected: Merge contacts & deletions synced from authenticated Firebase/local backup back onto server
  app.post('/api/line/contacts/sync', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const body = (req.body || {}) as { contacts?: unknown; deletedIds?: unknown };
      const rawList = Array.isArray(body.contacts) ? body.contacts.slice(0, 400) : [];
      const sanitizedContacts = rawList
        .map(sanitizeContactInput)
        .filter((item): item is LineOaContactRecord => item !== null);
      const sanitizedDeleted = sanitizeDeletedMapInput(body.deletedIds);

      const merged = await mergeContactsBatch(sanitizedContacts, sanitizedDeleted);
      res.json({
        ok: true,
        contacts: merged.contacts,
        deletedIds: merged.deletedIds,
        followersApiSupported: followersApiSupportedCache,
      });
    } catch (err) {
      console.error('[line-contacts-sync] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถซิงค์รายชื่อผู้ติดต่อ LINE OA ได้' });
    }
  });

  // Protected: Sync existing followers directly from LINE Messaging API (Verified / Premium OA)
  app.post('/api/line/sync-followers', lineAdminRateLimit, requireVerifiedFirebaseUser, async (_req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่าระบบเชื่อมต่อ LINE OA ในเซิร์ฟเวอร์',
        });
        return;
      }

      const result = await syncLineFollowersFromApi(token);
      if (result.error && result.addedCount === 0) {
        res.status(502).json({
          ok: false,
          followersApiSupported: result.followersApiSupported,
          error: result.error,
        });
        return;
      }

      res.json({
        ok: true,
        followersApiSupported: result.followersApiSupported,
        addedCount: result.addedCount,
        totalFollowers: result.totalFollowers,
        contacts: result.contacts,
      });
    } catch (err) {
      console.error('[line-sync-followers] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถดึงรายชื่อผู้ติดตามจาก LINE ได้' });
    }
  });

  // Protected: Lookup & add a LINE contact manually by userId
  app.post('/api/line/profile', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่าระบบเชื่อมต่อ LINE OA ในเซิร์ฟเวอร์',
        });
        return;
      }

      const body = (req.body || {}) as { lineUserId?: unknown };
      if (!isValidLineUserId(body.lineUserId)) {
        res.status(400).json({
          ok: false,
          error: 'รูปแบบ LINE User ID ไม่ถูกต้อง (ต้องขึ้นต้นด้วย U และตามด้วยตัวอักษร/ตัวเลข 32 หลัก)',
        });
        return;
      }

      const userId = body.lineUserId.trim();
      const profile = await fetchLineUserProfile(userId, token);
      if (!profile) {
        res.status(404).json({
          ok: false,
          error: 'ไม่พบข้อมูลผู้ใช้ LINE นี้ หรือลูกค้ายังไม่ได้เพิ่มเพื่อนกับ LINE OA ของคุณ',
        });
        return;
      }

      const contact: LineOaContactRecord = {
        userId,
        displayName: cleanSingleLine(profile.displayName, 120) || 'ลูกค้า LINE OA',
        pictureUrl: sanitizeLinePictureUrl(profile.pictureUrl),
        statusMessage: cleanSingleLine(profile.statusMessage, 200) || undefined,
        lastEventType: 'manual',
        lastMessageText: 'ดึงข้อมูลโปรไฟล์ด้วย User ID',
        lastInteractionAt: Date.now(),
        isFollowing: true,
      };
      await upsertContact(contact);
      res.json({ ok: true, contact });
    } catch (err) {
      console.error('[line-profile] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถดึงข้อมูลโปรไฟล์ LINE ได้' });
    }
  });

  // Protected: Delete a contact from the stored webhook list
  app.delete('/api/line/contacts/:userId', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req, res) => {
    const userId = req.params.userId;
    if (!isValidLineUserId(userId)) {
      res.status(400).json({ ok: false, error: 'รูปแบบ LINE User ID ไม่ถูกต้อง' });
      return;
    }
    try {
      const contacts = await deleteContactById(userId.trim());
      res.json({ ok: true, contacts });
    } catch {
      res.status(500).json({ ok: false, error: 'ไม่สามารถลบรายชื่อได้' });
    }
  });

async function pushLineMessagesToUser(
  token: string,
  userId: string,
  messages: Array<Record<string, unknown>>
): Promise<{ ok: true } | { ok: false; status: number; error: string; abortBatch?: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let lineRes: globalThis.Response;
  try {
    lineRes = await fetch(`${LINE_API_BASE}/message/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        to: userId,
        messages,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'หมดเวลาการเชื่อมต่อ LINE Messaging API'
          : 'เกิดข้อผิดพลาดในการเชื่อมต่อ LINE Messaging API',
    };
  } finally {
    clearTimeout(timeout);
  }

  if (!lineRes.ok) {
    let lineErrMsg = `LINE API error (${lineRes.status})`;
    try {
      const errJson = (await lineRes.json()) as { message?: string };
      if (errJson?.message) lineErrMsg = errJson.message;
    } catch {
      // ignore
    }

    let readableThai = 'ไม่สามารถส่งข้อความเข้า LINE OA ได้ กรุณาตรวจสอบการตั้งค่า';
    let abortBatch = false;
    if (lineRes.status === 401) {
      readableThai =
        'การเชื่อมต่อ LINE Channel Token ไม่ถูกต้องหรือหมดอายุ กรุณาตรวจสอบการตั้งค่าเซิร์ฟเวอร์';
      abortBatch = true;
    } else if (lineRes.status === 403) {
      readableThai =
        'ไม่สามารถส่งถึงลูกค้ารายนี้ได้ (ลูกค้าอาจบล็อก LINE OA หรือแพ็กเกจไม่รองรับ Push API)';
    } else if (lineRes.status === 429) {
      readableThai =
        'จำนวนข้อความฟรีรายเดือนของ LINE OA เต็มโควต้าแล้ว (Monthly Limit)';
      abortBatch = true;
    } else if (lineRes.status === 400) {
      console.warn('[line-push] Upstream 400 validation error:', lineErrMsg);
      readableThai = 'รูปแบบข้อมูลส่ง LINE ไม่ถูกต้อง กรุณาตรวจสอบข้อความหรือเอกสารที่แนบ';
    }

    return {
      ok: false,
      status: lineRes.status >= 400 && lineRes.status < 500 ? lineRes.status : 502,
      error: readableThai,
      abortBatch,
    };
  }

  return { ok: true };
}

  // Protected: Send LINE Push Message to linked customer
  app.post('/api/line/send', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่าระบบเชื่อมต่อ LINE OA ในเซิร์ฟเวอร์',
        });
        return;
      }

      const body = (req.body || {}) as {
        lineUserId?: unknown;
        messageType?: unknown;
        customText?: unknown;
        sendAsFlex?: unknown;
        details?: LineNotifyDetails;
      };

      if (!isValidLineUserId(body.lineUserId)) {
        res.status(400).json({
          ok: false,
          error: 'ยังไม่ได้ผูก LINE User ID ของลูกค้ารายนี้ หรือรหัสไม่ถูกต้อง',
        });
        return;
      }

      const userId = body.lineUserId.trim();
      const messageType: LineNotifyType =
        body.messageType === 'payment_reminder' ||
        body.messageType === 'overdue_notice' ||
        body.messageType === 'approval' ||
        body.messageType === 'rejection' ||
        body.messageType === 'delivery' ||
        body.messageType === 'installment_quote'
          ? body.messageType
          : 'custom';

      const customText = cleanText(body.customText, 2500);
      const sendAsFlex = body.sendAsFlex !== false && messageType !== 'custom';
      const details =
        body.details && typeof body.details === 'object' && !Array.isArray(body.details)
          ? body.details
          : {};

      if (messageType === 'custom' && !customText) {
        res.status(400).json({
          ok: false,
          error: 'กรุณาพิมพ์ข้อความที่ต้องการส่งเข้า LINE OA',
        });
        return;
      }

      const messages = buildLineMessagesPayload({
        messageType,
        customText,
        sendAsFlex,
        details,
      });

      const pushResult = await pushLineMessagesToUser(token, userId, messages);
      if (!pushResult.ok) {
        res.status(pushResult.status).json({
          ok: false,
          error: pushResult.error,
        });
        return;
      }

      console.log(`[line-send] Sent ${messageType} push message to ${userId.slice(0, 6)}...`);
      res.json({ ok: true });
    } catch (err) {
      console.error('[line-send] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'เกิดข้อผิดพลาดในการเชื่อมต่อ LINE Messaging API',
      });
    }
  });

  // Protected: Batch Send LINE Push Messages to a group of linked customers (max 50 per request)
  app.post('/api/line/send-batch', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่าระบบเชื่อมต่อ LINE OA ในเซิร์ฟเวอร์',
        });
        return;
      }

      const body = (req.body || {}) as { items?: unknown };
      if (!Array.isArray(body.items) || body.items.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'กรุณาเลือกลูกค้าอย่างน้อย 1 รายก่อนส่งแจ้งเตือนกลุ่ม',
        });
        return;
      }

      if (body.items.length > 50) {
        res.status(400).json({
          ok: false,
          error: 'ส่งได้สูงสุด 50 รายต่อรอบ กรุณาแบ่งส่งทีละชุด',
        });
        return;
      }

      const results: Array<{
        caseId: string;
        lineUserId: string;
        ok: boolean;
        error?: string;
      }> = [];

      let fatalBatchError: string | null = null;

      for (let i = 0; i < body.items.length; i += 1) {
        const rawItem = body.items[i];
        const item =
          rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem)
            ? (rawItem as {
                caseId?: unknown;
                lineUserId?: unknown;
                messageType?: unknown;
                customText?: unknown;
                sendAsFlex?: unknown;
                details?: LineNotifyDetails;
              })
            : {};

        const caseId = cleanSingleLine(item.caseId, 80);
        const rawUid = typeof item.lineUserId === 'string' ? item.lineUserId.trim() : '';

        if (fatalBatchError) {
          results.push({
            caseId,
            lineUserId: rawUid,
            ok: false,
            error: fatalBatchError,
          });
          continue;
        }

        if (!isValidLineUserId(rawUid)) {
          results.push({
            caseId,
            lineUserId: rawUid,
            ok: false,
            error: 'LINE User ID ไม่ถูกต้อง',
          });
          continue;
        }

        const messageType: LineNotifyType =
          item.messageType === 'payment_reminder' ||
          item.messageType === 'overdue_notice' ||
          item.messageType === 'approval' ||
          item.messageType === 'rejection' ||
          item.messageType === 'delivery' ||
          item.messageType === 'installment_quote'
            ? item.messageType
            : 'custom';

        const customText = cleanText(item.customText, 2500);
        const sendAsFlex = item.sendAsFlex !== false && messageType !== 'custom';
        const details =
          item.details && typeof item.details === 'object' && !Array.isArray(item.details)
            ? item.details
            : {};

        if (messageType === 'custom' && !customText) {
          results.push({
            caseId,
            lineUserId: rawUid,
            ok: false,
            error: 'ไม่มีข้อความสำหรับส่ง',
          });
          continue;
        }

        const messages = buildLineMessagesPayload({
          messageType,
          customText,
          sendAsFlex,
          details,
        });

        const pushRes = await pushLineMessagesToUser(token, rawUid, messages);
        if (pushRes.ok) {
          results.push({ caseId, lineUserId: rawUid, ok: true });
        } else {
          results.push({
            caseId,
            lineUserId: rawUid,
            ok: false,
            error: pushRes.error,
          });
          if (pushRes.abortBatch) {
            fatalBatchError = pushRes.error;
          }
        }

        if (i < body.items.length - 1 && !fatalBatchError) {
          await new Promise((resolve) => setTimeout(resolve, 45));
        }
      }

      const sentCount = results.filter((r) => r.ok).length;
      const failedCount = results.length - sentCount;
      console.log(
        `[line-send-batch] Processed ${results.length} recipients (sent=${sentCount}, failed=${failedCount})`
      );

      res.json({
        ok: true,
        total: results.length,
        sentCount,
        failedCount,
        results,
      });
    } catch (err) {
      console.error('[line-send-batch] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'เกิดข้อผิดพลาดในการส่งข้อความแจ้งเตือนกลุ่ม LINE OA',
      });
    }
  });

  // Public HTTPS Asset Route: Serve rendered document images for LINE Messaging API fetcher
  app.get('/api/line/doc/:filename', lineAssetRateLimit, async (req, res) => {
    const rawName = String(req.params.filename || '').trim();
    if (!/^[a-f0-9]{32}(?:_preview)?\.(png|jpg)$/.test(rawName)) {
      res.status(400).json({ ok: false, error: 'Invalid document image identifier' });
      return;
    }

    try {
      const safePath = ensureConfinedDocPath(path.join(DOCS_DIR, rawName));
      const stat = await fs.promises.stat(safePath);
      if (Date.now() - stat.mtimeMs > DOC_IMAGE_TTL_MS) {
        await fs.promises.unlink(safePath).catch(() => {});
        res.status(404).json({ ok: false, error: 'Document image not found or expired' });
        return;
      }
      const fileBuf = await fs.promises.readFile(safePath);
      const ext = rawName.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
      res.setHeader('Content-Type', ext);
      res.setHeader('Content-Length', String(fileBuf.length));
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(fileBuf);
    } catch {
      res.status(404).json({ ok: false, error: 'Document image not found or expired' });
    }
  });

  // Protected: Upload generated document image & push image (+ optional Flex summary) to LINE OA
  app.post('/api/line/send-document', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่าระบบเชื่อมต่อ LINE OA ในเซิร์ฟเวอร์',
        });
        return;
      }

      const body = (req.body || {}) as {
        lineUserId?: unknown;
        docType?: unknown;
        imageBase64?: unknown;
        previewBase64?: unknown;
        customText?: unknown;
        attachSummaryCard?: unknown;
        sendSummaryOnly?: unknown;
        details?: LineNotifyDetails;
      };

      if (!isValidLineUserId(body.lineUserId)) {
        res.status(400).json({
          ok: false,
          error: 'ยังไม่ได้ผูก LINE User ID ของลูกค้ารายนี้ หรือรหัสไม่ถูกต้อง',
        });
        return;
      }

      const docType: LineDocumentType | null =
        body.docType === 'approval_cert' ||
        body.docType === 'quotation' ||
        body.docType === 'insurance'
          ? body.docType
          : null;

      if (!docType) {
        res.status(400).json({
          ok: false,
          error: 'ประเภทเอกสารไม่ถูกต้อง',
        });
        return;
      }

      const userId = body.lineUserId.trim();
      const customText = cleanText(body.customText, 1200);
      const attachSummaryCard = body.attachSummaryCard !== false;
      const sendSummaryOnly = body.sendSummaryOnly === true;
      const details =
        body.details && typeof body.details === 'object' && !Array.isArray(body.details)
          ? body.details
          : {};

      if (sendSummaryOnly) {
        const flexMsg = buildDocumentFlexMessage({
          docType,
          customText,
          details,
        });
        const pushResult = await pushLineMessagesToUser(token, userId, [flexMsg]);
        if (!pushResult.ok) {
          res.status(pushResult.status).json({
            ok: false,
            error: pushResult.error,
          });
          return;
        }
        console.log(`[line-send-document] Sent ${docType} Flex summary to ${userId.slice(0, 6)}...`);
        res.json({ ok: true });
        return;
      }

      const decodedMain = decodeBase64ImageBuffer(body.imageBase64, 8 * 1024 * 1024);
      if (!decodedMain) {
        res.status(400).json({
          ok: false,
          error: 'ไฟล์รูปภาพเอกสารไม่ถูกต้องหรือมีขนาดเกิน 8MB',
        });
        return;
      }

      const decodedPreview = body.previewBase64
        ? decodeBase64ImageBuffer(body.previewBase64, 1024 * 1024)
        : null;

      if (decodedMain.buffer.length > 1024 * 1024 && !decodedPreview) {
        res.status(400).json({
          ok: false,
          error: 'รูปภาพตัวอย่างมีขนาดเกิน 1MB กรุณาลองใหม่อีกครั้ง',
        });
        return;
      }

      const publicOrigin = resolvePublicHttpsOrigin(req);
      if (!publicOrigin) {
        res.status(400).json({
          ok: false,
          error:
            'การส่งรูปเอกสารเข้า LINE OA ต้องใช้งานผ่านลิงก์ HTTPS สาธารณะ (ไม่สามารถส่งจาก localhost ได้)',
        });
        return;
      }

      await fs.promises.mkdir(DOCS_DIR, { recursive: true });
      const fileToken = crypto.randomBytes(16).toString('hex');
      const mainFileName = `${fileToken}.${decodedMain.ext}`;
      const mainPath = ensureConfinedDocPath(path.join(DOCS_DIR, mainFileName));
      await fs.promises.writeFile(mainPath, decodedMain.buffer);

      let previewFileName = mainFileName;
      let previewPath: string | null = null;
      if (decodedPreview) {
        previewFileName = `${fileToken}_preview.${decodedPreview.ext}`;
        previewPath = ensureConfinedDocPath(path.join(DOCS_DIR, previewFileName));
        await fs.promises.writeFile(previewPath, decodedPreview.buffer);
      }

      void cleanupExpiredDocImages();

      const originalContentUrl = `${publicOrigin}/api/line/doc/${mainFileName}`;
      const previewImageUrl = `${publicOrigin}/api/line/doc/${previewFileName}`;

      const messages: Array<Record<string, unknown>> = [
        {
          type: 'image',
          originalContentUrl,
          previewImageUrl,
        },
      ];

      if (attachSummaryCard) {
        messages.push(
          buildDocumentFlexMessage({
            docType,
            customText,
            details,
          })
        );
      } else if (customText) {
        messages.push({
          type: 'text',
          text: customText,
        });
      }

      const pushResult = await pushLineMessagesToUser(token, userId, messages);
      if (!pushResult.ok) {
        await fs.promises.unlink(mainPath).catch(() => {});
        if (previewPath) {
          await fs.promises.unlink(previewPath).catch(() => {});
        }
        const isDevPreviewUrl = publicOrigin.includes('ais-dev-');
        const extraHint =
          isDevPreviewUrl && pushResult.status === 400
            ? ' (หมายเหตุ: โหมด Preview อาจปิดกั้นไม่ให้เซิร์ฟเวอร์ LINE ดึงรูปภาพภายนอกได้ ต้องใช้งานบนลิงก์หลัง Publish หรือกดส่งเป็นการ์ดสรุปแทน)'
            : '';
        res.status(pushResult.status).json({
          ok: false,
          error: `${pushResult.error}${extraHint}`,
        });
        return;
      }

      console.log(
        `[line-send-document] Sent ${docType} image (${Math.round(decodedMain.buffer.length / 1024)}KB) to ${userId.slice(0, 6)}...`
      );
      res.json({ ok: true });
    } catch (err) {
      console.error('[line-send-document] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'เกิดข้อผิดพลาดในการส่งรูปภาพเอกสารเข้า LINE OA',
      });
    }
  });
}
