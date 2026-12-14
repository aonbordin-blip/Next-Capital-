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
const GROUPS_FILE_PATH = path.resolve(DATA_DIR, 'line-groups.json');
const DELETED_GROUPS_FILE_PATH = path.resolve(DATA_DIR, 'line-deleted-groups.json');
const TENANTS_FILE_PATH = path.resolve(DATA_DIR, 'line-tenants.json');
const TENANTS_DIR = path.resolve(DATA_DIR, 'tenants');
const DOCS_DIR = path.resolve(DATA_DIR, 'line-docs');
const DOC_IMAGE_TTL_MS = 24 * 60 * 60 * 1000;
const LINE_FOLLOWER_SYNC_CAP = 150;
const GROUP_SUMMARY_STALE_MS = 6 * 60 * 60 * 1000;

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

export interface LineOaGroupRecord {
  groupId: string;
  sourceType: 'group' | 'room';
  groupName: string;
  customAlias?: string;
  pictureUrl?: string;
  lastEventType: 'join' | 'leave' | 'message' | 'manual';
  lastMessageText?: string;
  lastInteractionAt: number;
  isJoined: boolean;
  memberCount?: number;
  summarySyncedAt?: number;
}

export type LineNotifyType =
  | 'payment_reminder'
  | 'overdue_notice'
  | 'approval'
  | 'rejection'
  | 'delivery'
  | 'installment_quote'
  | 'dv_request'
  | 'daily_report'
  | 'period_closing'
  | 'custom';

export type LineDocumentType = 'approval_cert' | 'quotation' | 'insurance';

export interface LineNotifyDetails {
  customerName?: string;
  customerPhone?: string;
  hideCustomerPhone?: boolean;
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
  dvTopics?: string[];
  dvNcb?: string;
  dvOccupation?: string;
  dvIncome?: string;
  dvFinancialDocs?: string;
  dvDownPaymentText?: string;
  dvRemark?: string;
  dvCk?: string;
  dvYodRate?: string;
  dailyReportDateText?: string;
  dailyTotalCases?: number;
  dailyDealers?: Array<{
    dealerName: string;
    subtotal?: number;
    finances: Array<{ name: string; count: string }>;
  }>;
  closingPeriodLabel?: string;
  closingOfficerTag?: string;
  closingApproveCount?: number;
  closingDeliveredCount?: number;
  closingPendingCount?: number;
  closingPendingNames?: string[];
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
  isAdmin: boolean;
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

export function isValidLineGroupId(raw?: unknown): raw is string {
  return typeof raw === 'string' && /^C[0-9a-fA-F]{32}$/.test(raw.trim());
}

export function isValidLineRoomId(raw?: unknown): raw is string {
  return typeof raw === 'string' && /^R[0-9a-fA-F]{32}$/.test(raw.trim());
}

export function isValidLineGroupOrRoomId(raw?: unknown): raw is string {
  return isValidLineGroupId(raw) || isValidLineRoomId(raw);
}

export function isValidLineTargetId(raw?: unknown): raw is string {
  return isValidLineUserId(raw) || isValidLineGroupOrRoomId(raw);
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
// Multi-Tenant Credential Encryption & Per-User Isolated Persistence (.data)
// ============================================================================

export type CloudDbStatus = 'unknown' | 'connected' | 'permission_denied' | 'error' | 'unavailable';

const FIRESTORE_CONTACTS_COLLECTION = 'line_oa_contacts';
const FIRESTORE_DELETED_COLLECTION = 'line_oa_deleted';
const FIRESTORE_GROUPS_COLLECTION = 'line_oa_groups';
const FIRESTORE_DELETED_GROUPS_COLLECTION = 'line_oa_deleted_groups';

let defaultLastWebhookReceivedAt: number | null = null;
let defaultWebhookReceivedCount = 0;
let defaultLastWebhookError: string | null = null;

let adminFirestoreInstance: Firestore | null = null;
let adminFirestoreInitAttempted = false;
let cloudDbStatus: CloudDbStatus = 'unknown';
let cloudDbProbeAt = 0;
let loggedPermissionWarning = false;

const DEFAULT_SCOPE_KEY = '__default__';

interface LineTenantConfigRecord {
  uid: string;
  email: string;
  webhookKey: string;
  tokenEncrypted: string;
  secretEncrypted: string;
  tokenHint: string;
  botDisplayName?: string;
  botUserId?: string;
  botBasicId?: string;
  botPictureUrl?: string;
  lastWebhookReceivedAt: number | null;
  webhookReceivedCount: number;
  lastWebhookError: string | null;
  createdAt: number;
  updatedAt: number;
}

interface TenantDataStore {
  scopeKey: string;
  useFirestore: boolean;
  dirPath: string;
  contactsFilePath: string;
  deletedFilePath: string;
  groupsFilePath: string;
  deletedGroupsFilePath: string;
  contactsLoaded: boolean;
  contactsCache: LineOaContactRecord[];
  deletedLoaded: boolean;
  deletedMapCache: Record<string, number>;
  groupsLoaded: boolean;
  groupsCache: LineOaGroupRecord[];
  deletedGroupsLoaded: boolean;
  deletedGroupsMapCache: Record<string, number>;
  followersApiSupportedCache: boolean | null;
  followersAutoSyncedOnBoot: boolean;
  writeQueue: Promise<void>;
}

const tenantStores = new Map<string, TenantDataStore>();
let tenantsLoaded = false;
let tenantsCache = new Map<string, LineTenantConfigRecord>();
let tenantsByWebhookKey = new Map<string, LineTenantConfigRecord>();
let tenantsWriteQueue: Promise<void> = Promise.resolve();
let ephemeralEncryptionKey: Buffer | null = null;

function isValidTenantUid(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.trim());
}

function isValidTenantWebhookKey(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-f0-9]{24}$/.test(raw.trim());
}

function getTenantMasterKey(): Buffer {
  const configured = (process.env.LINE_TENANT_ENCRYPTION_KEY || '').trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  const derivedSeed = (
    process.env.LINE_CHANNEL_SECRET ||
    process.env.GEMINI_API_KEY ||
    ''
  ).trim();
  if (derivedSeed) {
    return crypto
      .createHmac('sha256', 'ncap-line-tenant-encryption-v1')
      .update(derivedSeed, 'utf8')
      .digest();
  }
  if (!ephemeralEncryptionKey) {
    ephemeralEncryptionKey = crypto.randomBytes(32);
    console.warn(
      '[line-tenant] LINE_TENANT_ENCRYPTION_KEY is not set; using ephemeral in-memory key for this process.'
    );
  }
  return ephemeralEncryptionKey;
}

function encryptTenantSecret(plainText: string): string {
  const key = getTenantMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptTenantSecret(payload: string): string | null {
  if (typeof payload !== 'string' || !payload.startsWith('v1:')) return null;
  const parts = payload.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const key = getTenantMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

function maskLineTokenHint(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••';
  return `••••${trimmed.slice(-6)}`;
}

function sanitizeTenantRecord(raw: unknown): LineTenantConfigRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (!isValidTenantUid(item.uid)) return null;
  if (!isValidTenantWebhookKey(item.webhookKey)) return null;
  if (typeof item.tokenEncrypted !== 'string' || !item.tokenEncrypted.startsWith('v1:')) return null;
  if (typeof item.secretEncrypted !== 'string' || !item.secretEncrypted.startsWith('v1:')) return null;

  const email = typeof item.email === 'string' ? item.email.trim().toLowerCase().slice(0, 160) : '';
  const botDisplayName = cleanSingleLine(item.botDisplayName, 120) || undefined;
  const botUserId = isValidLineUserId(item.botUserId) ? item.botUserId.trim() : undefined;
  const botBasicId = cleanSingleLine(item.botBasicId, 80) || undefined;
  const botPictureUrl = sanitizeLinePictureUrl(item.botPictureUrl);
  const tokenHint = cleanSingleLine(item.tokenHint, 24) || '••••';

  const lastWebhookReceivedAt =
    typeof item.lastWebhookReceivedAt === 'number' &&
    Number.isFinite(item.lastWebhookReceivedAt) &&
    item.lastWebhookReceivedAt > 0
      ? Math.round(item.lastWebhookReceivedAt)
      : null;
  const webhookReceivedCount =
    typeof item.webhookReceivedCount === 'number' &&
    Number.isFinite(item.webhookReceivedCount) &&
    item.webhookReceivedCount >= 0
      ? Math.round(item.webhookReceivedCount)
      : 0;
  const lastWebhookError =
    typeof item.lastWebhookError === 'string' && item.lastWebhookError.trim()
      ? cleanSingleLine(item.lastWebhookError, 240)
      : null;

  const now = Date.now();
  const createdAt =
    typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0
      ? Math.round(item.createdAt)
      : now;
  const updatedAt =
    typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) && item.updatedAt > 0
      ? Math.round(item.updatedAt)
      : now;

  return {
    uid: item.uid.trim(),
    email,
    webhookKey: item.webhookKey.trim(),
    tokenEncrypted: item.tokenEncrypted,
    secretEncrypted: item.secretEncrypted,
    tokenHint,
    ...(botDisplayName ? { botDisplayName } : {}),
    ...(botUserId ? { botUserId } : {}),
    ...(botBasicId ? { botBasicId } : {}),
    ...(botPictureUrl ? { botPictureUrl } : {}),
    lastWebhookReceivedAt,
    webhookReceivedCount,
    lastWebhookError,
    createdAt,
    updatedAt,
  };
}

function rebuildTenantWebhookIndex(): void {
  const nextByKey = new Map<string, LineTenantConfigRecord>();
  for (const rec of tenantsCache.values()) {
    nextByKey.set(rec.webhookKey, rec);
  }
  tenantsByWebhookKey = nextByKey;
}

async function loadTenantsOnce(): Promise<Map<string, LineTenantConfigRecord>> {
  if (tenantsLoaded) return tenantsCache;
  const nextMap = new Map<string, LineTenantConfigRecord>();
  try {
    const safePath = ensureConfinedDataPath(TENANTS_FILE_PATH);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        const clean = sanitizeTenantRecord(entry);
        if (clean) {
          nextMap.set(clean.uid, clean);
        }
      }
    }
  } catch {
    // file does not exist yet
  }
  tenantsCache = nextMap;
  rebuildTenantWebhookIndex();
  tenantsLoaded = true;
  return tenantsCache;
}

async function saveTenantsAtomic(): Promise<void> {
  const safePath = ensureConfinedDataPath(TENANTS_FILE_PATH);
  const tmpPath = ensureConfinedDataPath(path.join(DATA_DIR, `line-tenants.${process.pid}.tmp`));
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  const list = Array.from(tenantsCache.values());
  await fs.promises.writeFile(tmpPath, JSON.stringify(list, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, safePath);
}

async function getTenantConfigByUid(uid: string): Promise<LineTenantConfigRecord | null> {
  if (!isValidTenantUid(uid)) return null;
  const map = await loadTenantsOnce();
  return map.get(uid.trim()) || null;
}

async function getTenantConfigByWebhookKey(
  webhookKey: string
): Promise<LineTenantConfigRecord | null> {
  if (!isValidTenantWebhookKey(webhookKey)) return null;
  await loadTenantsOnce();
  return tenantsByWebhookKey.get(webhookKey.trim()) || null;
}

function generateUniqueWebhookKey(): string {
  for (let i = 0; i < 8; i += 1) {
    const candidate = crypto.randomBytes(12).toString('hex');
    if (!tenantsByWebhookKey.has(candidate)) {
      return candidate;
    }
  }
  return crypto.randomBytes(12).toString('hex');
}

async function upsertTenantConfig(
  record: LineTenantConfigRecord
): Promise<LineTenantConfigRecord> {
  tenantsWriteQueue = tenantsWriteQueue.then(async () => {
    await loadTenantsOnce();
    tenantsCache.set(record.uid, record);
    rebuildTenantWebhookIndex();
    await saveTenantsAtomic();
  });
  await tenantsWriteQueue;
  return record;
}

async function updateTenantTelemetry(
  uid: string,
  patch: Partial<
    Pick<
      LineTenantConfigRecord,
      'lastWebhookReceivedAt' | 'webhookReceivedCount' | 'lastWebhookError'
    >
  >
): Promise<void> {
  if (!isValidTenantUid(uid)) return;
  tenantsWriteQueue = tenantsWriteQueue.then(async () => {
    await loadTenantsOnce();
    const existing = tenantsCache.get(uid);
    if (!existing) return;
    const updated: LineTenantConfigRecord = {
      ...existing,
      ...patch,
    };
    tenantsCache.set(uid, updated);
    rebuildTenantWebhookIndex();
    await saveTenantsAtomic().catch(() => {});
  });
  await tenantsWriteQueue;
}

async function deleteTenantConfigByUid(uid: string): Promise<boolean> {
  if (!isValidTenantUid(uid)) return false;
  let removed = false;
  tenantsWriteQueue = tenantsWriteQueue.then(async () => {
    await loadTenantsOnce();
    removed = tenantsCache.delete(uid.trim());
    if (removed) {
      rebuildTenantWebhookIndex();
      await saveTenantsAtomic();
    }
  });
  await tenantsWriteQueue;
  return removed;
}

function getTenantStore(scopeKey: string): TenantDataStore {
  const effectiveKey =
    scopeKey === DEFAULT_SCOPE_KEY
      ? DEFAULT_SCOPE_KEY
      : isValidTenantUid(scopeKey)
      ? scopeKey.trim()
      : DEFAULT_SCOPE_KEY;

  const existing = tenantStores.get(effectiveKey);
  if (existing) return existing;

  const isDefault = effectiveKey === DEFAULT_SCOPE_KEY;
  const dirPath = isDefault ? DATA_DIR : path.resolve(TENANTS_DIR, effectiveKey);
  if (!isDefault) {
    ensureConfinedDataPath(path.join(dirPath, 'line-contacts.json'));
  }

  const store: TenantDataStore = {
    scopeKey: effectiveKey,
    useFirestore: isDefault,
    dirPath,
    contactsFilePath: isDefault
      ? CONTACTS_FILE_PATH
      : ensureConfinedDataPath(path.join(dirPath, 'line-contacts.json')),
    deletedFilePath: isDefault
      ? DELETED_FILE_PATH
      : ensureConfinedDataPath(path.join(dirPath, 'line-deleted.json')),
    groupsFilePath: isDefault
      ? GROUPS_FILE_PATH
      : ensureConfinedDataPath(path.join(dirPath, 'line-groups.json')),
    deletedGroupsFilePath: isDefault
      ? DELETED_GROUPS_FILE_PATH
      : ensureConfinedDataPath(path.join(dirPath, 'line-deleted-groups.json')),
    contactsLoaded: false,
    contactsCache: [],
    deletedLoaded: false,
    deletedMapCache: {},
    groupsLoaded: false,
    groupsCache: [],
    deletedGroupsLoaded: false,
    deletedGroupsMapCache: {},
    followersApiSupportedCache: null,
    followersAutoSyncedOnBoot: false,
    writeQueue: Promise.resolve(),
  };

  tenantStores.set(effectiveKey, store);
  return store;
}

async function resetTenantDataStore(uid: string): Promise<void> {
  if (!isValidTenantUid(uid)) return;
  const cleanUid = uid.trim();
  const store = getTenantStore(cleanUid);
  store.writeQueue = store.writeQueue.then(async () => {
    store.contactsCache = [];
    store.deletedMapCache = {};
    store.groupsCache = [];
    store.deletedGroupsMapCache = {};
    store.contactsLoaded = true;
    store.deletedLoaded = true;
    store.groupsLoaded = true;
    store.deletedGroupsLoaded = true;
    store.followersApiSupportedCache = null;
    store.followersAutoSyncedOnBoot = false;
    await Promise.all([
      fs.promises.unlink(store.contactsFilePath).catch(() => {}),
      fs.promises.unlink(store.deletedFilePath).catch(() => {}),
      fs.promises.unlink(store.groupsFilePath).catch(() => {}),
      fs.promises.unlink(store.deletedGroupsFilePath).catch(() => {}),
    ]);
  });
  await store.writeQueue;
}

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

async function loadDeletedOnce(store: TenantDataStore): Promise<Record<string, number>> {
  if (store.deletedLoaded) return store.deletedMapCache;
  try {
    const safePath = ensureConfinedDataPath(store.deletedFilePath);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    store.deletedMapCache = sanitizeDeletedMapInput(JSON.parse(raw));
  } catch {
    store.deletedMapCache = {};
  }
  store.deletedLoaded = true;
  return store.deletedMapCache;
}

async function saveDeletedAtomic(
  store: TenantDataStore,
  nextMap: Record<string, number>
): Promise<void> {
  const safePath = ensureConfinedDataPath(store.deletedFilePath);
  const tmpPath = ensureConfinedDataPath(
    path.join(store.dirPath, `line-deleted.${process.pid}.tmp`)
  );
  await fs.promises.mkdir(store.dirPath, { recursive: true });
  await fs.promises.writeFile(tmpPath, JSON.stringify(nextMap, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, safePath);
}

async function loadContactsOnce(store: TenantDataStore): Promise<LineOaContactRecord[]> {
  if (store.contactsLoaded) return store.contactsCache;
  try {
    const safePath = ensureConfinedDataPath(store.contactsFilePath);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      store.contactsCache = parsed
        .map(sanitizeContactInput)
        .filter((item): item is LineOaContactRecord => item !== null)
        .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
        .slice(0, 500);
    }
  } catch {
    store.contactsCache = [];
  }
  store.contactsLoaded = true;
  return store.contactsCache;
}

async function saveContactsAtomic(
  store: TenantDataStore,
  nextList: LineOaContactRecord[]
): Promise<void> {
  const safePath = ensureConfinedDataPath(store.contactsFilePath);
  const tmpPath = ensureConfinedDataPath(
    path.join(store.dirPath, `line-contacts.${process.pid}.tmp`)
  );
  await fs.promises.mkdir(store.dirPath, { recursive: true });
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
  store: TenantDataStore,
  record: LineOaContactRecord,
  clearDeleted = false
): Promise<void> {
  if (!store.useFirestore) return;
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
  store: TenantDataStore,
  userId: string
): Promise<{ contact: LineOaContactRecord | null; deletedAt: number }> {
  if (!store.useFirestore) return { contact: null, deletedAt: 0 };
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

async function syncAllFromFirestore(store: TenantDataStore): Promise<boolean> {
  if (!store.useFirestore) return false;
  const db = getAdminFirestore();
  if (!db) return false;
  try {
    const [contactsSnap, deletedSnap] = await Promise.all([
      db.collection(FIRESTORE_CONTACTS_COLLECTION).limit(500).get(),
      db.collection(FIRESTORE_DELETED_COLLECTION).limit(500).get(),
    ]);
    markFirestoreSuccess();

    const localContacts = await loadContactsOnce(store);
    const localDeleted = await loadDeletedOnce(store);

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

    store.contactsCache = nextList
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    store.deletedMapCache = sanitizeDeletedMapInput(mergedDeleted);

    await Promise.all([
      saveContactsAtomic(store, store.contactsCache).catch(() => {}),
      saveDeletedAtomic(store, store.deletedMapCache).catch(() => {}),
    ]);
    return true;
  } catch (err) {
    markFirestoreFailure(err, 'syncAllFromFirestore');
    return false;
  }
}

async function persistBatchToFirestore(
  store: TenantDataStore,
  params: {
    upsertContacts: LineOaContactRecord[];
    upsertDeleted: Array<[string, number]>;
    deleteContactIds: string[];
    clearDeletedIds: string[];
  }
): Promise<void> {
  if (!store.useFirestore) return;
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

async function upsertContact(
  store: TenantDataStore,
  record: LineOaContactRecord
): Promise<LineOaContactRecord[]> {
  store.writeQueue = store.writeQueue.then(async () => {
    const existing = await loadContactsOnce(store);
    const deletedMap = await loadDeletedOnce(store);
    let prev = existing.find((c) => c.userId === record.userId);
    let knownDeletedAt = deletedMap[record.userId] || 0;

    if (!prev && store.useFirestore) {
      const cloudState = await readSingleContactStateFromFirestore(store, record.userId);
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
      store.deletedMapCache = deletedMap;
      clearedDeletion = true;
      await saveDeletedAtomic(store, store.deletedMapCache).catch(() => {});
    }
    const filtered = existing.filter((c) => c.userId !== record.userId);
    store.contactsCache = [merged, ...filtered]
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    await saveContactsAtomic(store, store.contactsCache).catch(() => {});
    await saveContactToFirestore(store, merged, clearedDeletion);
  });
  await store.writeQueue;
  return store.contactsCache;
}

async function mergeContactsBatch(
  store: TenantDataStore,
  incomingContacts: LineOaContactRecord[],
  incomingDeleted?: Record<string, number>
): Promise<{ contacts: LineOaContactRecord[]; deletedIds: Record<string, number> }> {
  store.writeQueue = store.writeQueue.then(async () => {
    await syncAllFromFirestore(store);
    const existing = await loadContactsOnce(store);
    const existingDeleted = await loadDeletedOnce(store);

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

    store.contactsCache = nextList
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    store.deletedMapCache = sanitizedDeleted;

    await Promise.all([
      saveContactsAtomic(store, store.contactsCache).catch(() => {}),
      saveDeletedAtomic(store, store.deletedMapCache).catch(() => {}),
      persistBatchToFirestore(store, {
        upsertContacts,
        upsertDeleted,
        deleteContactIds,
        clearDeletedIds,
      }),
    ]);
  });
  await store.writeQueue;
  return { contacts: store.contactsCache, deletedIds: store.deletedMapCache };
}

async function deleteContactById(
  store: TenantDataStore,
  userId: string
): Promise<LineOaContactRecord[]> {
  store.writeQueue = store.writeQueue.then(async () => {
    const existing = await loadContactsOnce(store);
    const deletedMap = await loadDeletedOnce(store);
    const deletedAt = Date.now();
    deletedMap[userId] = deletedAt;
    store.deletedMapCache = sanitizeDeletedMapInput(deletedMap);
    store.contactsCache = existing.filter((c) => c.userId !== userId);
    await Promise.all([
      saveContactsAtomic(store, store.contactsCache).catch(() => {}),
      saveDeletedAtomic(store, store.deletedMapCache).catch(() => {}),
      persistBatchToFirestore(store, {
        upsertContacts: [],
        upsertDeleted: [[userId, deletedAt]],
        deleteContactIds: [userId],
        clearDeletedIds: [],
      }),
    ]);
  });
  await store.writeQueue;
  return store.contactsCache;
}

// ============================================================================
// Persistent Store: Work Groups (line_oa_groups & line_oa_deleted_groups)
// ============================================================================

function isPlaceholderGroupName(name?: string): boolean {
  if (!name) return true;
  const trimmed = name.trim();
  return !trimmed || trimmed === 'กลุ่มงาน LINE' || /^กลุ่ม(?:งาน|แชทหลายคน)/.test(trimmed);
}

function defaultGroupFallbackName(groupId: string, sourceType: 'group' | 'room'): string {
  const suffix = groupId.slice(-4).toUpperCase();
  return sourceType === 'room' ? `กลุ่มแชทหลายคน (${suffix})` : `กลุ่มงาน LINE (${suffix})`;
}

function toFirestoreGroupDoc(record: LineOaGroupRecord): Record<string, unknown> {
  return {
    groupId: record.groupId,
    sourceType: record.sourceType,
    groupName: record.groupName,
    ...(record.customAlias ? { customAlias: record.customAlias } : {}),
    ...(record.pictureUrl ? { pictureUrl: record.pictureUrl } : {}),
    lastEventType: record.lastEventType,
    ...(record.lastMessageText ? { lastMessageText: record.lastMessageText } : {}),
    lastInteractionAt: record.lastInteractionAt,
    isJoined: record.isJoined,
    ...(typeof record.memberCount === 'number' && Number.isFinite(record.memberCount)
      ? { memberCount: Math.max(0, Math.round(record.memberCount)) }
      : {}),
    ...(typeof record.summarySyncedAt === 'number' && Number.isFinite(record.summarySyncedAt)
      ? { summarySyncedAt: Math.round(record.summarySyncedAt) }
      : {}),
    updatedAt: Date.now(),
  };
}

function sanitizeGroupInput(raw: unknown): LineOaGroupRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (!isValidLineGroupOrRoomId(item.groupId)) return null;
  const groupId = item.groupId.trim();
  const sourceType: 'group' | 'room' =
    item.sourceType === 'room' || isValidLineRoomId(groupId) ? 'room' : 'group';
  const groupName =
    cleanSingleLine(item.groupName, 160) || defaultGroupFallbackName(groupId, sourceType);
  const customAlias = cleanSingleLine(item.customAlias, 120) || undefined;
  const pictureUrl = sanitizeLinePictureUrl(item.pictureUrl);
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
  const memberCount =
    typeof item.memberCount === 'number' && Number.isFinite(item.memberCount) && item.memberCount >= 0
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
    isJoined: item.isJoined !== false,
    ...(memberCount !== undefined ? { memberCount } : {}),
    ...(summarySyncedAt !== undefined ? { summarySyncedAt } : {}),
  };
}

function sanitizeDeletedGroupsMapInput(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(
      ([gid, ts]) =>
        isValidLineGroupOrRoomId(gid) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0
    )
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 500);
  for (const [gid, ts] of entries) {
    out[gid.trim()] = Math.round(Number(ts));
  }
  return out;
}

async function loadDeletedGroupsOnce(store: TenantDataStore): Promise<Record<string, number>> {
  if (store.deletedGroupsLoaded) return store.deletedGroupsMapCache;
  try {
    const safePath = ensureConfinedDataPath(store.deletedGroupsFilePath);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    store.deletedGroupsMapCache = sanitizeDeletedGroupsMapInput(JSON.parse(raw));
  } catch {
    store.deletedGroupsMapCache = {};
  }
  store.deletedGroupsLoaded = true;
  return store.deletedGroupsMapCache;
}

async function saveDeletedGroupsAtomic(
  store: TenantDataStore,
  nextMap: Record<string, number>
): Promise<void> {
  const safePath = ensureConfinedDataPath(store.deletedGroupsFilePath);
  const tmpPath = ensureConfinedDataPath(
    path.join(store.dirPath, `line-deleted-groups.${process.pid}.tmp`)
  );
  await fs.promises.mkdir(store.dirPath, { recursive: true });
  await fs.promises.writeFile(tmpPath, JSON.stringify(nextMap, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, safePath);
}

async function loadGroupsOnce(store: TenantDataStore): Promise<LineOaGroupRecord[]> {
  if (store.groupsLoaded) return store.groupsCache;
  try {
    const safePath = ensureConfinedDataPath(store.groupsFilePath);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      store.groupsCache = parsed
        .map(sanitizeGroupInput)
        .filter((item): item is LineOaGroupRecord => item !== null)
        .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
        .slice(0, 300);
    }
  } catch {
    store.groupsCache = [];
  }
  store.groupsLoaded = true;
  return store.groupsCache;
}

async function saveGroupsAtomic(
  store: TenantDataStore,
  nextList: LineOaGroupRecord[]
): Promise<void> {
  const safePath = ensureConfinedDataPath(store.groupsFilePath);
  const tmpPath = ensureConfinedDataPath(
    path.join(store.dirPath, `line-groups.${process.pid}.tmp`)
  );
  await fs.promises.mkdir(store.dirPath, { recursive: true });
  await fs.promises.writeFile(tmpPath, JSON.stringify(nextList, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, safePath);
}

function mergeTwoGroups(a: LineOaGroupRecord, b: LineOaGroupRecord): LineOaGroupRecord {
  const newer = a.lastInteractionAt >= b.lastInteractionAt ? a : b;
  const older = newer === a ? b : a;
  const groupName = !isPlaceholderGroupName(newer.groupName)
    ? newer.groupName
    : !isPlaceholderGroupName(older.groupName)
    ? older.groupName
    : newer.groupName || older.groupName;
  const customAlias = newer.customAlias || older.customAlias;
  const summarySyncedAt = Math.max(newer.summarySyncedAt || 0, older.summarySyncedAt || 0) || undefined;
  const memberCount =
    newer.memberCount !== undefined ? newer.memberCount : older.memberCount;

  return {
    groupId: newer.groupId,
    sourceType: newer.sourceType || older.sourceType,
    groupName,
    ...(customAlias ? { customAlias } : {}),
    ...(newer.pictureUrl || older.pictureUrl
      ? { pictureUrl: newer.pictureUrl || older.pictureUrl }
      : {}),
    lastEventType: newer.lastEventType,
    ...(newer.lastMessageText || older.lastMessageText
      ? { lastMessageText: newer.lastMessageText ?? older.lastMessageText }
      : {}),
    lastInteractionAt: Math.max(newer.lastInteractionAt, older.lastInteractionAt),
    isJoined: newer.isJoined,
    ...(memberCount !== undefined ? { memberCount } : {}),
    ...(summarySyncedAt !== undefined ? { summarySyncedAt } : {}),
  };
}

async function saveGroupToFirestore(
  store: TenantDataStore,
  record: LineOaGroupRecord,
  clearDeleted = false
): Promise<void> {
  if (!store.useFirestore) return;
  const db = getAdminFirestore();
  if (!db) return;
  try {
    const ops: Promise<unknown>[] = [
      db
        .collection(FIRESTORE_GROUPS_COLLECTION)
        .doc(record.groupId)
        .set(toFirestoreGroupDoc(record)),
    ];
    if (clearDeleted) {
      ops.push(
        db
          .collection(FIRESTORE_DELETED_GROUPS_COLLECTION)
          .doc(record.groupId)
          .delete()
          .catch(() => {})
      );
    }
    await Promise.all(ops);
    markFirestoreSuccess();
  } catch (err) {
    markFirestoreFailure(err, 'saveGroupToFirestore');
  }
}

async function readSingleGroupStateFromFirestore(
  store: TenantDataStore,
  groupId: string
): Promise<{ group: LineOaGroupRecord | null; deletedAt: number }> {
  if (!store.useFirestore) return { group: null, deletedAt: 0 };
  const db = getAdminFirestore();
  if (!db) return { group: null, deletedAt: 0 };
  try {
    const [groupSnap, deletedSnap] = await Promise.all([
      db.collection(FIRESTORE_GROUPS_COLLECTION).doc(groupId).get(),
      db.collection(FIRESTORE_DELETED_GROUPS_COLLECTION).doc(groupId).get(),
    ]);
    markFirestoreSuccess();
    const group = groupSnap.exists
      ? sanitizeGroupInput({ ...(groupSnap.data() || {}), groupId })
      : null;
    const rawDel = deletedSnap.exists ? deletedSnap.data()?.deletedAt : 0;
    const deletedAt =
      typeof rawDel === 'number' && Number.isFinite(rawDel) && rawDel > 0
        ? Math.round(rawDel)
        : 0;
    return { group, deletedAt };
  } catch (err) {
    markFirestoreFailure(err, 'readSingleGroupStateFromFirestore');
    return { group: null, deletedAt: 0 };
  }
}

async function syncAllGroupsFromFirestore(store: TenantDataStore): Promise<boolean> {
  if (!store.useFirestore) return false;
  const db = getAdminFirestore();
  if (!db) return false;
  try {
    const [groupsSnap, deletedSnap] = await Promise.all([
      db.collection(FIRESTORE_GROUPS_COLLECTION).limit(300).get(),
      db.collection(FIRESTORE_DELETED_GROUPS_COLLECTION).limit(500).get(),
    ]);
    markFirestoreSuccess();

    const localGroups = await loadGroupsOnce(store);
    const localDeleted = await loadDeletedGroupsOnce(store);

    const cloudDeleted: Record<string, number> = {};
    for (const docSnap of deletedSnap.docs) {
      const gid = docSnap.id;
      const ts = docSnap.data()?.deletedAt;
      if (isValidLineGroupOrRoomId(gid) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        cloudDeleted[gid.trim()] = Math.round(ts);
      }
    }

    const mergedDeleted: Record<string, number> = { ...localDeleted };
    for (const [gid, ts] of Object.entries(cloudDeleted)) {
      mergedDeleted[gid] = Math.max(mergedDeleted[gid] || 0, ts);
    }

    const byId = new Map<string, LineOaGroupRecord>();
    for (const g of localGroups) {
      byId.set(g.groupId, g);
    }
    for (const docSnap of groupsSnap.docs) {
      const parsed = sanitizeGroupInput({ ...(docSnap.data() || {}), groupId: docSnap.id });
      if (!parsed) continue;
      const prev = byId.get(parsed.groupId);
      byId.set(parsed.groupId, prev ? mergeTwoGroups(prev, parsed) : parsed);
    }

    const nextList: LineOaGroupRecord[] = [];
    for (const g of byId.values()) {
      const deletedAt = mergedDeleted[g.groupId] || 0;
      if (deletedAt > 0 && g.lastInteractionAt <= deletedAt) {
        continue;
      }
      if (deletedAt > 0 && g.lastInteractionAt > deletedAt) {
        delete mergedDeleted[g.groupId];
      }
      nextList.push(g);
    }

    store.groupsCache = nextList
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 300);
    store.deletedGroupsMapCache = sanitizeDeletedGroupsMapInput(mergedDeleted);

    await Promise.all([
      saveGroupsAtomic(store, store.groupsCache).catch(() => {}),
      saveDeletedGroupsAtomic(store, store.deletedGroupsMapCache).catch(() => {}),
    ]);
    return true;
  } catch (err) {
    markFirestoreFailure(err, 'syncAllGroupsFromFirestore');
    return false;
  }
}

async function persistGroupsBatchToFirestore(
  store: TenantDataStore,
  params: {
    upsertGroups: LineOaGroupRecord[];
    upsertDeleted: Array<[string, number]>;
    deleteGroupIds: string[];
    clearDeletedIds: string[];
  }
): Promise<void> {
  if (!store.useFirestore) return;
  const db = getAdminFirestore();
  if (!db) return;

  type BatchOp = (batch: FirebaseFirestore.WriteBatch) => void;
  const ops: BatchOp[] = [];
  const now = Date.now();

  for (const group of params.upsertGroups) {
    const ref = db.collection(FIRESTORE_GROUPS_COLLECTION).doc(group.groupId);
    ops.push((batch) => batch.set(ref, toFirestoreGroupDoc(group)));
  }
  for (const [gid, deletedAt] of params.upsertDeleted) {
    const ref = db.collection(FIRESTORE_DELETED_GROUPS_COLLECTION).doc(gid);
    ops.push((batch) => batch.set(ref, { groupId: gid, deletedAt, updatedAt: now }));
  }
  for (const gid of params.deleteGroupIds) {
    const ref = db.collection(FIRESTORE_GROUPS_COLLECTION).doc(gid);
    ops.push((batch) => batch.delete(ref));
  }
  for (const gid of params.clearDeletedIds) {
    const ref = db.collection(FIRESTORE_DELETED_GROUPS_COLLECTION).doc(gid);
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
    markFirestoreFailure(err, 'persistGroupsBatchToFirestore');
  }
}

async function upsertGroup(
  store: TenantDataStore,
  record: LineOaGroupRecord
): Promise<LineOaGroupRecord[]> {
  store.writeQueue = store.writeQueue.then(async () => {
    const existing = await loadGroupsOnce(store);
    const deletedMap = await loadDeletedGroupsOnce(store);
    let prev = existing.find((g) => g.groupId === record.groupId);
    let knownDeletedAt = deletedMap[record.groupId] || 0;

    if (!prev && store.useFirestore) {
      const cloudState = await readSingleGroupStateFromFirestore(store, record.groupId);
      if (cloudState.group) {
        prev = cloudState.group;
      }
      if (cloudState.deletedAt > knownDeletedAt) {
        knownDeletedAt = cloudState.deletedAt;
      }
    }

    const merged: LineOaGroupRecord = prev ? mergeTwoGroups(prev, record) : record;
    let clearedDeletion = false;
    if (knownDeletedAt > 0 && merged.lastInteractionAt > knownDeletedAt) {
      delete deletedMap[record.groupId];
      store.deletedGroupsMapCache = deletedMap;
      clearedDeletion = true;
      await saveDeletedGroupsAtomic(store, store.deletedGroupsMapCache).catch(() => {});
    }

    const filtered = existing.filter((g) => g.groupId !== record.groupId);
    store.groupsCache = [merged, ...filtered]
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 300);
    await saveGroupsAtomic(store, store.groupsCache).catch(() => {});
    await saveGroupToFirestore(store, merged, clearedDeletion);
  });
  await store.writeQueue;
  return store.groupsCache;
}

async function updateGroupRecordFields(
  store: TenantDataStore,
  groupId: string,
  updater: (prev: LineOaGroupRecord) => LineOaGroupRecord
): Promise<{ group: LineOaGroupRecord | null; groups: LineOaGroupRecord[] }> {
  let updatedGroup: LineOaGroupRecord | null = null;
  store.writeQueue = store.writeQueue.then(async () => {
    await syncAllGroupsFromFirestore(store);
    const existing = await loadGroupsOnce(store);
    const idx = existing.findIndex((g) => g.groupId === groupId);
    if (idx === -1) return;
    updatedGroup = updater(existing[idx]);
    store.groupsCache = [
      updatedGroup,
      ...existing.filter((g) => g.groupId !== groupId),
    ]
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 300);
    await saveGroupsAtomic(store, store.groupsCache).catch(() => {});
    await saveGroupToFirestore(store, updatedGroup, false);
  });
  await store.writeQueue;
  return { group: updatedGroup, groups: store.groupsCache };
}

async function mergeGroupsBatch(
  store: TenantDataStore,
  incomingGroups: LineOaGroupRecord[],
  incomingDeleted?: Record<string, number>
): Promise<{ groups: LineOaGroupRecord[]; deletedIds: Record<string, number> }> {
  store.writeQueue = store.writeQueue.then(async () => {
    await syncAllGroupsFromFirestore(store);
    const existing = await loadGroupsOnce(store);
    const existingDeleted = await loadDeletedGroupsOnce(store);

    const prevById = new Map<string, LineOaGroupRecord>(existing.map((g) => [g.groupId, g]));
    const nextDeleted: Record<string, number> = { ...existingDeleted };
    if (incomingDeleted) {
      for (const [gid, ts] of Object.entries(incomingDeleted)) {
        if (
          !isValidLineGroupOrRoomId(gid) ||
          typeof ts !== 'number' ||
          !Number.isFinite(ts) ||
          ts <= 0
        ) {
          continue;
        }
        const cleanId = gid.trim();
        nextDeleted[cleanId] = Math.max(nextDeleted[cleanId] || 0, Math.round(ts));
      }
    }

    const byId = new Map<string, LineOaGroupRecord>();
    for (const g of existing) {
      byId.set(g.groupId, g);
    }
    for (const g of incomingGroups) {
      const prev = byId.get(g.groupId);
      byId.set(g.groupId, prev ? mergeTwoGroups(prev, g) : g);
    }

    const nextList: LineOaGroupRecord[] = [];
    const upsertGroups: LineOaGroupRecord[] = [];
    const deleteGroupIds: string[] = [];
    const clearDeletedIds: string[] = [];

    for (const g of byId.values()) {
      const deletedAt = nextDeleted[g.groupId] || 0;
      if (deletedAt > 0 && g.lastInteractionAt <= deletedAt) {
        if (prevById.has(g.groupId)) {
          deleteGroupIds.push(g.groupId);
        }
        continue;
      }
      if (deletedAt > 0 && g.lastInteractionAt > deletedAt) {
        delete nextDeleted[g.groupId];
        clearDeletedIds.push(g.groupId);
      }
      nextList.push(g);
      const prev = prevById.get(g.groupId);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(g)) {
        upsertGroups.push(g);
      }
    }

    const sanitizedDeleted = sanitizeDeletedGroupsMapInput(nextDeleted);
    const upsertDeleted: Array<[string, number]> = [];
    for (const [gid, ts] of Object.entries(sanitizedDeleted)) {
      if ((existingDeleted[gid] || 0) !== ts) {
        upsertDeleted.push([gid, ts]);
      }
    }

    store.groupsCache = nextList
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 300);
    store.deletedGroupsMapCache = sanitizedDeleted;

    await Promise.all([
      saveGroupsAtomic(store, store.groupsCache).catch(() => {}),
      saveDeletedGroupsAtomic(store, store.deletedGroupsMapCache).catch(() => {}),
      persistGroupsBatchToFirestore(store, {
        upsertGroups,
        upsertDeleted,
        deleteGroupIds,
        clearDeletedIds,
      }),
    ]);
  });
  await store.writeQueue;
  return { groups: store.groupsCache, deletedIds: store.deletedGroupsMapCache };
}

async function deleteGroupById(
  store: TenantDataStore,
  groupId: string
): Promise<LineOaGroupRecord[]> {
  store.writeQueue = store.writeQueue.then(async () => {
    const existing = await loadGroupsOnce(store);
    const deletedMap = await loadDeletedGroupsOnce(store);
    const deletedAt = Date.now();
    deletedMap[groupId] = deletedAt;
    store.deletedGroupsMapCache = sanitizeDeletedGroupsMapInput(deletedMap);
    store.groupsCache = existing.filter((g) => g.groupId !== groupId);
    await Promise.all([
      saveGroupsAtomic(store, store.groupsCache).catch(() => {}),
      saveDeletedGroupsAtomic(store, store.deletedGroupsMapCache).catch(() => {}),
      persistGroupsBatchToFirestore(store, {
        upsertGroups: [],
        upsertDeleted: [[groupId, deletedAt]],
        deleteGroupIds: [groupId],
        clearDeletedIds: [],
      }),
    ]);
  });
  await store.writeQueue;
  return store.groupsCache;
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
    isAdmin: isAllowedLineAdminEmail(email),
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

interface LineBotInfoResponse {
  userId?: string;
  basicId?: string;
  displayName?: string;
  pictureUrl?: string;
}

async function fetchLineBotInfo(
  token: string
): Promise<{ ok: true; bot: LineBotInfoResponse } | { ok: false; status: number; error: string }> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { ok: false, status: 400, error: 'กรุณากรอก Channel Access Token' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${LINE_API_BASE}/info`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          res.status === 401
            ? 'Channel Access Token ไม่ถูกต้องหรือหมดอายุ กรุณาตรวจสอบและคัดลอก Long-lived Token จาก LINE Developers Console ใหม่'
            : `ไม่สามารถเชื่อมต่อ LINE Messaging API เพื่อตรวจสอบบอทได้ (${res.status})`,
      };
    }
    const json = (await res.json()) as LineBotInfoResponse;
    return { ok: true, bot: json };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'หมดเวลาเชื่อมต่อ LINE API กรุณาลองใหม่อีกครั้ง'
          : 'ไม่สามารถเชื่อมต่อ LINE Messaging API ได้ในขณะนี้',
    };
  } finally {
    clearTimeout(timeout);
  }
}

type LineResolutionMode = 'personal' | 'server_default' | 'unconfigured';

interface ResolvedLineContext {
  mode: LineResolutionMode;
  scopeKey: string;
  token: string;
  secret: string;
  webhookPath: string;
  hasPersonalConfig: boolean;
  canUseServerDefault: boolean;
  tokenHint?: string;
  botName?: string;
  botBasicId?: string;
  botPictureUrl?: string;
  lastWebhookReceivedAt: number | null;
  webhookReceivedCount: number;
  lastWebhookError: string | null;
}

async function resolveLineContextForUser(user: VerifiedFirebaseUser): Promise<ResolvedLineContext> {
  const envSecrets = getLineSecrets();
  const canUseServerDefault = Boolean(user.isAdmin && envSecrets.token && envSecrets.secret);
  const personal = await getTenantConfigByUid(user.uid);

  if (personal) {
    const token = decryptTenantSecret(personal.tokenEncrypted) || '';
    const secret = decryptTenantSecret(personal.secretEncrypted) || '';
    if (token && secret) {
      return {
        mode: 'personal',
        scopeKey: personal.uid,
        token,
        secret,
        webhookPath: `/api/line/webhook/${personal.webhookKey}`,
        hasPersonalConfig: true,
        canUseServerDefault,
        tokenHint: personal.tokenHint,
        botName: personal.botDisplayName,
        botBasicId: personal.botBasicId,
        botPictureUrl: personal.botPictureUrl,
        lastWebhookReceivedAt: personal.lastWebhookReceivedAt,
        webhookReceivedCount: personal.webhookReceivedCount,
        lastWebhookError: personal.lastWebhookError,
      };
    }
  }

  if (user.isAdmin) {
    return {
      mode: 'server_default',
      scopeKey: DEFAULT_SCOPE_KEY,
      token: envSecrets.token,
      secret: envSecrets.secret,
      webhookPath: '/api/line/webhook',
      hasPersonalConfig: false,
      canUseServerDefault: Boolean(envSecrets.token && envSecrets.secret),
      ...(envSecrets.token ? { tokenHint: maskLineTokenHint(envSecrets.token) } : {}),
      lastWebhookReceivedAt: defaultLastWebhookReceivedAt,
      webhookReceivedCount: defaultWebhookReceivedCount,
      lastWebhookError: defaultLastWebhookError,
    };
  }

  return {
    mode: 'unconfigured',
    scopeKey: user.uid,
    token: '',
    secret: '',
    webhookPath: '',
    hasPersonalConfig: false,
    canUseServerDefault: false,
    lastWebhookReceivedAt: null,
    webhookReceivedCount: 0,
    lastWebhookError: null,
  };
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

interface LineGroupSummaryResponse {
  groupId?: string;
  groupName?: string;
  pictureUrl?: string;
}

async function fetchLineGroupSummary(
  groupId: string,
  token: string
): Promise<LineGroupSummaryResponse | null> {
  if (!token || !isValidLineGroupId(groupId)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${LINE_API_BASE}/group/${encodeURIComponent(groupId)}/summary`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as LineGroupSummaryResponse;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLineGroupMemberCount(
  groupId: string,
  token: string
): Promise<number | undefined> {
  if (!token || !isValidLineGroupId(groupId)) return undefined;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `${LINE_API_BASE}/group/${encodeURIComponent(groupId)}/members/count`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
      }
    );
    if (!res.ok) return undefined;
    const json = (await res.json()) as { count?: unknown };
    if (typeof json.count === 'number' && Number.isFinite(json.count) && json.count >= 0) {
      return Math.round(json.count);
    }
    return undefined;
  } catch {
    return undefined;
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
    const dvTopicsList = Array.isArray(details.dvTopics)
      ? details.dvTopics.map((t) => cleanSingleLine(t, 120)).filter(Boolean)
      : [];
    const dvTopicsBlock =
      dvTopicsList.length <= 1
        ? `📌 หัวข้อ : ${dvTopicsList[0] || '-'}`
        : ['📌 หัวข้อ :', ...dvTopicsList.map((t) => `  • ${t}`)].join('\n');
    const dvRemarkText = cleanText(details.dvRemark, 600);
    const dvDownText =
      cleanSingleLine(details.dvDownPaymentText, 120) ||
      (details.downAmount !== undefined
        ? `${formatBahtNumber(details.downAmount)} บาท`
        : '-');

    const dailyDealersList = Array.isArray(details.dailyDealers)
      ? details.dailyDealers.slice(0, 12).map((d) => ({
          dealerName: cleanSingleLine(d?.dealerName, 120) || 'Dealer',
          subtotal:
            typeof d?.subtotal === 'number' && Number.isFinite(d.subtotal)
              ? Math.max(0, Math.round(d.subtotal))
              : 0,
          finances: Array.isArray(d?.finances)
            ? d.finances.slice(0, 15).map((f) => ({
                name: cleanSingleLine(f?.name, 60) || '-',
                count: cleanSingleLine(f?.count, 30) || '0',
              }))
            : [],
        }))
      : [];

    const dailyFallback = [
      `📊 รายงานประจำวันยอดเคสไฟแนนซ์ (${cleanSingleLine(details.dailyReportDateText, 40) || '-'})`,
      ...(officerName ? [`👤 ผู้รายงาน: ${officerName}`] : []),
      '────────────────────',
      ...dailyDealersList.flatMap((d) => [
        `📍 ${d.dealerName} (รวม ${d.subtotal} เคส)`,
        ...d.finances.map((f) => `• ${f.name} = ${f.count}`),
      ]),
      `📊 รวมทั้งหมด: ${
        typeof details.dailyTotalCases === 'number' && Number.isFinite(details.dailyTotalCases)
          ? Math.max(0, Math.round(details.dailyTotalCases))
          : dailyDealersList.reduce((sum, d) => sum + d.subtotal, 0)
      } เคส`,
    ].join('\n');

    const closingApproveNum =
      typeof details.closingApproveCount === 'number' && Number.isFinite(details.closingApproveCount)
        ? Math.max(0, Math.round(details.closingApproveCount))
        : 0;
    const closingDeliveredNum =
      typeof details.closingDeliveredCount === 'number' && Number.isFinite(details.closingDeliveredCount)
        ? Math.max(0, Math.round(details.closingDeliveredCount))
        : 0;
    const closingPendingNamesList = Array.isArray(details.closingPendingNames)
      ? details.closingPendingNames.map((n) => cleanSingleLine(n, 120)).filter(Boolean)
      : [];
    const closingPendingNum =
      typeof details.closingPendingCount === 'number' && Number.isFinite(details.closingPendingCount)
        ? Math.max(0, Math.round(details.closingPendingCount))
        : closingPendingNamesList.length;

    const closingFallback = [
      `📊 สรุปปิดยอด ${cleanSingleLine(details.closingPeriodLabel, 60) || '-'}`,
      `👨‍💼 เจ้าหน้าที่: ${cleanSingleLine(details.closingOfficerTag, 80) || officerName || '-'}`,
      `✅ Approve: ${closingApproveNum} เคส`,
      `🏍️ รับรถแล้ว: ${closingDeliveredNum} คัน`,
      `⏳ ยกยอด: ${closingPendingNum} คัน`,
      ...(closingPendingNamesList.length > 0
        ? [
            `📋 รายชื่อยกยอด (${closingPendingNamesList.length} ราย):`,
            ...closingPendingNamesList.slice(0, 40).map((n, idx) => `${idx + 1}. ${n}`),
          ]
        : ['🎉 รับรถครบแล้ว ไม่มีเคสยกยอด']),
    ].join('\n');

    const defaultFallback =
      messageType === 'daily_report'
        ? dailyFallback
        : messageType === 'period_closing'
        ? closingFallback
        : messageType === 'dv_request'
        ? [
            '📋 ขออนุมัติเคส DV',
            '━━━━━━━━━━━━━━━━━━━━',
            `👤 ชื่อลูกค้า : ${customerName}`,
            `🛡️ NCB : ${cleanSingleLine(details.dvNcb, 60) || 'Normal'}`,
            `🏪 Dealer : ${dealerName || '-'}`,
            dvTopicsBlock,
            '──────────────',
            '🏍️ ข้อมูลรถ & เงินดาวน์',
            `• รุ่นรถ : ${bikeModel}`,
            `• รหัสรุ่นรถ : ${bikeModelCode || '-'}`,
            `• สีรถ : ${bikeColor || '-'}`,
            `• เงินดาวน์ : ${dvDownText}`,
            '──────────────',
            '💼 ข้อมูลอาชีพ & การเงิน',
            `• อาชีพ : ${cleanSingleLine(details.dvOccupation, 120) || '-'}`,
            `• รายได้ : ${cleanSingleLine(details.dvIncome, 100) || '-'}`,
            `• เอกสารการเงิน : ${cleanSingleLine(details.dvFinancialDocs, 120) || '-'}`,
            '──────────────',
            dvRemarkText
              ? dvRemarkText.includes('\n')
                ? `📝 หมายเหตุ :\n${dvRemarkText}`
                : `📝 หมายเหตุ : ${dvRemarkText}`
              : '📝 หมายเหตุ : -',
            '━━━━━━━━━━━━━━━━━━━━',
            `👨‍💼 CK : ${cleanSingleLine(details.dvCk, 100) || officerName || '-'}`,
            `📊 YOD1-9% : ${cleanSingleLine(details.dvYodRate, 60) || '-'}`,
          ].join('\n')
        : messageType === 'overdue_notice'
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

  if (messageType === 'daily_report') {
    const dateText = cleanSingleLine(details.dailyReportDateText, 40) || '-';
    const rawDealers = Array.isArray(details.dailyDealers) ? details.dailyDealers : [];
    const totalDealersCount = rawDealers.length;
    const dealers = rawDealers.slice(0, 15).map((d, idx) => {
      const finances = Array.isArray(d?.finances)
        ? d.finances.slice(0, 16).map((f) => ({
            name: cleanSingleLine(f?.name, 60) || '-',
            count: cleanSingleLine(f?.count, 30) || '0',
          }))
        : [];
      const computedSub = finances.reduce((acc, f) => {
        const m = f.count.match(/\d+/);
        return acc + (m ? parseInt(m[0], 10) : 0);
      }, 0);
      const subtotal =
        typeof d?.subtotal === 'number' && Number.isFinite(d.subtotal)
          ? Math.max(0, Math.round(d.subtotal))
          : computedSub;
      return {
        dealerName: cleanSingleLine(d?.dealerName, 120) || `Dealer ${idx + 1}`,
        subtotal,
        finances,
      };
    });

    const totalCases =
      typeof details.dailyTotalCases === 'number' && Number.isFinite(details.dailyTotalCases)
        ? Math.max(0, Math.round(details.dailyTotalCases))
        : dealers.reduce((sum, d) => sum + d.subtotal, 0);

    const ncapTotalCases = rawDealers.reduce((sum, d) => {
      const list = Array.isArray(d?.finances) ? d.finances : [];
      const ncapSum = list.reduce((acc, f) => {
        if (!/ncap|next/i.test(String(f?.name || ''))) return acc;
        const m = String(f?.count || '0').match(/\d+/);
        return acc + (m ? parseInt(m[0], 10) : 0);
      }, 0);
      return sum + ncapSum;
    }, 0);
    const ncapSharePct = totalCases > 0 ? Math.round((ncapTotalCases / totalCases) * 100) : 0;

    const altText = `📊 รายงานยอดประจำวัน (${dateText}) รวม ${totalCases} เคส · NCAP ${ncapTotalCases} เคส · ${totalDealersCount} ดีลเลอร์`;

    const buildFinanceTile = (f: { name: string; count: string }) => {
      const isNcap = /ncap|next/i.test(f.name);
      const trimmedCount = f.count.trim();
      const isZero = trimmedCount === '0' || trimmedCount === '-' || trimmedCount === '0 เคส';
      const badgeText = isZero
        ? '0'
        : /^\d+$/.test(trimmedCount)
        ? `${trimmedCount} เคส`
        : trimmedCount;

      const bgColor = isNcap
        ? isZero
          ? '#F0F9FF'
          : '#E0F2FE'
        : isZero
        ? '#F8FAFC'
        : '#ECFDF5';
      const borderColor = isNcap
        ? isZero
          ? '#BAE6FD'
          : '#38BDF8'
        : isZero
        ? '#E2E8F0'
        : '#A7F3D0';
      const labelColor = isNcap ? '#0369A1' : isZero ? '#64748B' : '#0F172A';
      const badgeBg = isNcap
        ? isZero
          ? '#E0F2FE'
          : '#0369A1'
        : isZero
        ? '#E2E8F0'
        : '#047857';
      const badgeColor = isNcap
        ? isZero
          ? '#0284C7'
          : '#FFFFFF'
        : isZero
        ? '#475569'
        : '#FFFFFF';

      return {
        type: 'box',
        layout: 'horizontal',
        flex: 1,
        alignItems: 'center',
        backgroundColor: bgColor,
        borderColor,
        borderWidth: '1px',
        cornerRadius: '8px',
        paddingStart: '8px',
        paddingEnd: '6px',
        paddingTop: '5px',
        paddingBottom: '5px',
        spacing: 'xs',
        contents: [
          {
            type: 'text',
            text: isNcap ? `★ ${f.name}` : f.name,
            size: 'xs',
            weight: isNcap || !isZero ? 'bold' : 'regular',
            color: labelColor,
            flex: 1,
            wrap: true,
          },
          {
            type: 'box',
            layout: 'vertical',
            flex: 0,
            backgroundColor: badgeBg,
            cornerRadius: '12px',
            paddingStart: '7px',
            paddingEnd: '7px',
            paddingTop: '1px',
            paddingBottom: '1px',
            contents: [
              {
                type: 'text',
                text: badgeText,
                size: 'xxs',
                weight: 'bold',
                color: badgeColor,
                align: 'center',
              },
            ],
          },
        ],
      };
    };

    const dealerBoxes: Array<Record<string, unknown>> = dealers.map((dealer) => {
      const hasCases = dealer.subtotal > 0;
      const innerContents: Array<Record<string, unknown>> = [];

      for (let i = 0; i < dealer.finances.length; i += 2) {
        const leftItem = dealer.finances[i];
        const rightItem = dealer.finances[i + 1];
        innerContents.push({
          type: 'box',
          layout: 'horizontal',
          spacing: 'xs',
          contents: [
            buildFinanceTile(leftItem),
            rightItem
              ? buildFinanceTile(rightItem)
              : {
                  type: 'box',
                  layout: 'vertical',
                  flex: 1,
                  contents: [],
                },
          ],
        });
      }

      if (innerContents.length === 0) {
        innerContents.push({
          type: 'text',
          text: 'ยังไม่มีรายการไฟแนนซ์',
          size: 'xxs',
          color: '#94A3B8',
        });
      }

      return {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFFFFF',
        borderColor: hasCases ? '#99F6E4' : '#E2E8F0',
        borderWidth: '1px',
        cornerRadius: '12px',
        paddingAll: '0px',
        spacing: 'none',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',
            backgroundColor: hasCases ? '#F0FDFA' : '#F8FAFC',
            paddingStart: '10px',
            paddingEnd: '10px',
            paddingTop: '6px',
            paddingBottom: '6px',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'vertical',
                flex: 0,
                width: '4px',
                height: '14px',
                backgroundColor: hasCases ? '#0D9488' : '#94A3B8',
                cornerRadius: '4px',
                contents: [],
              },
              {
                type: 'text',
                text: dealer.dealerName,
                size: 'xs',
                weight: 'bold',
                color: '#0F172A',
                flex: 1,
                wrap: true,
              },
            ],
          },
          { type: 'separator', color: hasCases ? '#CCFBF1' : '#E2E8F0' },
          {
            type: 'box',
            layout: 'vertical',
            paddingStart: '8px',
            paddingEnd: '8px',
            paddingTop: '7px',
            paddingBottom: '7px',
            spacing: 'xs',
            contents: innerContents,
          },
        ],
      };
    });

    if (totalDealersCount > 15) {
      dealerBoxes.push({
        type: 'text',
        text: `...และอีก ${totalDealersCount - 15} ดีลเลอร์`,
        size: 'xxs',
        color: '#64748B',
        align: 'center',
      });
    }

    const bodyContents: Array<Record<string, unknown>> = [...dealerBoxes];

    if (customText) {
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFFBEB',
        borderColor: '#FDE68A',
        borderWidth: '1px',
        cornerRadius: '10px',
        paddingAll: '8px',
        contents: [
          {
            type: 'text',
            text: 'หมายเหตุ',
            size: 'xxs',
            weight: 'bold',
            color: '#B45309',
          },
          {
            type: 'text',
            text: customText.slice(0, 1200),
            size: 'xs',
            color: '#78350F',
            wrap: true,
            margin: 'xs',
          },
        ],
      });
    }

    const footerLine = officerName
      ? `ผู้รายงาน: ${officerName}`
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
            backgroundColor: '#E6F9F5',
            paddingStart: '14px',
            paddingEnd: '14px',
            paddingTop: '12px',
            paddingBottom: '12px',
            spacing: 'xs',
            contents: [
              {
                type: 'box',
                layout: 'horizontal',
                alignItems: 'center',
                spacing: 'sm',
                contents: [
                  {
                    type: 'text',
                    text: 'NEXT CAPITAL · DAILY REPORT',
                    color: '#0F766E',
                    size: 'xxs',
                    weight: 'bold',
                    flex: 1,
                  },
                  {
                    type: 'box',
                    layout: 'vertical',
                    flex: 0,
                    backgroundColor: '#0D9488',
                    cornerRadius: '20px',
                    paddingStart: '9px',
                    paddingEnd: '9px',
                    paddingTop: '2px',
                    paddingBottom: '2px',
                    contents: [
                      {
                        type: 'text',
                        text: `วันที่ ${dateText}`,
                        color: '#FFFFFF',
                        size: 'xxs',
                        weight: 'bold',
                        align: 'center',
                      },
                    ],
                  },
                ],
              },
              {
                type: 'text',
                text: 'รายงานยอดประจำวัน',
                color: '#0F172A',
                size: 'md',
                weight: 'bold',
                wrap: true,
              },
              {
                type: 'box',
                layout: 'horizontal',
                alignItems: 'center',
                spacing: 'sm',
                contents: [
                  {
                    type: 'box',
                    layout: 'vertical',
                    flex: 0,
                    backgroundColor: '#FFFFFF',
                    borderColor: '#99F6E4',
                    borderWidth: '1px',
                    cornerRadius: '20px',
                    paddingStart: '8px',
                    paddingEnd: '8px',
                    paddingTop: '2px',
                    paddingBottom: '2px',
                    contents: [
                      {
                        type: 'text',
                        text: `รวม ${totalCases} เคส`,
                        color: '#0F766E',
                        size: 'xxs',
                        weight: 'bold',
                      },
                    ],
                  },
                  {
                    type: 'box',
                    layout: 'vertical',
                    flex: 0,
                    backgroundColor: '#E0F2FE',
                    borderColor: '#BAE6FD',
                    borderWidth: '1px',
                    cornerRadius: '20px',
                    paddingStart: '8px',
                    paddingEnd: '8px',
                    paddingTop: '2px',
                    paddingBottom: '2px',
                    contents: [
                      {
                        type: 'text',
                        text: `NCAP ${ncapTotalCases} (${ncapSharePct}%)`,
                        color: '#0369A1',
                        size: 'xxs',
                        weight: 'bold',
                      },
                    ],
                  },
                  {
                    type: 'text',
                    text: `${totalDealersCount} ดีลเลอร์`,
                    color: '#475569',
                    size: 'xs',
                    weight: 'bold',
                    flex: 1,
                    wrap: true,
                  },
                ],
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#F8FAFC',
            spacing: 'sm',
            paddingAll: '10px',
            contents: bodyContents,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '10px',
            backgroundColor: '#F0FDFA',
            contents: [
              {
                type: 'text',
                text: footerLine,
                size: 'xxs',
                weight: 'bold',
                color: '#0F766E',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  if (messageType === 'period_closing') {
    const periodLabel = cleanSingleLine(details.closingPeriodLabel, 60) || '-';
    const officerTag = cleanSingleLine(details.closingOfficerTag, 80) || officerName || 'เจ้าหน้าที่';
    const approveCount =
      typeof details.closingApproveCount === 'number' && Number.isFinite(details.closingApproveCount)
        ? Math.max(0, Math.round(details.closingApproveCount))
        : 0;
    const deliveredCount =
      typeof details.closingDeliveredCount === 'number' && Number.isFinite(details.closingDeliveredCount)
        ? Math.max(0, Math.round(details.closingDeliveredCount))
        : 0;
    const rawPendingNames = Array.isArray(details.closingPendingNames)
      ? details.closingPendingNames.map((n) => cleanSingleLine(n, 120)).filter(Boolean)
      : [];
    const pendingCount =
      typeof details.closingPendingCount === 'number' && Number.isFinite(details.closingPendingCount)
        ? Math.max(0, Math.round(details.closingPendingCount))
        : rawPendingNames.length;
    const shownPending = rawPendingNames.slice(0, 40);

    const deliveryDenominator =
      approveCount > 0 ? approveCount : deliveredCount + pendingCount;
    const deliveryRatePct =
      deliveryDenominator > 0
        ? Math.min(100, Math.round((deliveredCount / deliveryDenominator) * 100))
        : 0;
    const deliveryBarWidth =
      deliveryRatePct > 0 ? Math.max(6, Math.min(100, deliveryRatePct)) : 0;

    const altText = `📊 สรุปปิดยอด ${periodLabel} (${officerTag}) · Approve ${approveCount} | รับรถแล้ว ${deliveredCount} | ยกยอด ${pendingCount}`;

    const bodyContents: Array<Record<string, unknown>> = [
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            flex: 1,
            backgroundColor: '#FFFFFF',
            borderColor: '#7DD3FC',
            borderWidth: '1px',
            cornerRadius: '12px',
            paddingAll: '10px',
            contents: [
              {
                type: 'text',
                text: 'Approve',
                size: 'xxs',
                weight: 'bold',
                color: '#0369A1',
                align: 'center',
              },
              {
                type: 'text',
                text: `${approveCount}`,
                size: 'xl',
                weight: 'bold',
                color: '#0C4A6E',
                align: 'center',
                margin: 'xs',
              },
              {
                type: 'text',
                text: 'เคส',
                size: 'xxs',
                color: '#0284C7',
                align: 'center',
              },
            ],
          },
          {
            type: 'box',
            layout: 'vertical',
            flex: 1,
            backgroundColor: '#ECFDF5',
            borderColor: '#6EE7B7',
            borderWidth: '1px',
            cornerRadius: '12px',
            paddingAll: '10px',
            contents: [
              {
                type: 'text',
                text: 'รับรถแล้ว',
                size: 'xxs',
                weight: 'bold',
                color: '#047857',
                align: 'center',
              },
              {
                type: 'text',
                text: `${deliveredCount}`,
                size: 'xl',
                weight: 'bold',
                color: '#064E3B',
                align: 'center',
                margin: 'xs',
              },
              {
                type: 'text',
                text: 'คัน',
                size: 'xxs',
                color: '#059669',
                align: 'center',
              },
            ],
          },
          {
            type: 'box',
            layout: 'vertical',
            flex: 1,
            backgroundColor: '#FFFBEB',
            borderColor: '#FCD34D',
            borderWidth: '1px',
            cornerRadius: '12px',
            paddingAll: '10px',
            contents: [
              {
                type: 'text',
                text: 'ยกยอด',
                size: 'xxs',
                weight: 'bold',
                color: '#B45309',
                align: 'center',
              },
              {
                type: 'text',
                text: `${pendingCount}`,
                size: 'xl',
                weight: 'bold',
                color: '#78350F',
                align: 'center',
                margin: 'xs',
              },
              {
                type: 'text',
                text: 'คัน',
                size: 'xxs',
                color: '#D97706',
                align: 'center',
              },
            ],
          },
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFFFFF',
        borderColor: '#E2E8F0',
        borderWidth: '1px',
        cornerRadius: '12px',
        paddingAll: '12px',
        spacing: 'xs',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',
            contents: [
              {
                type: 'text',
                text: 'อัตราการรับรถ (ปิดส่งมอบ)',
                size: 'xxs',
                weight: 'bold',
                color: '#334155',
                flex: 1,
              },
              {
                type: 'text',
                text: `${deliveryRatePct}% (${deliveredCount}/${deliveryDenominator})`,
                size: 'xs',
                weight: 'bold',
                color: '#047857',
                flex: 0,
              },
            ],
          },
          {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#E2E8F0',
            height: '8px',
            cornerRadius: '4px',
            margin: 'xs',
            contents:
              deliveryBarWidth > 0
                ? [
                    {
                      type: 'box',
                      layout: 'vertical',
                      backgroundColor: '#059669',
                      height: '8px',
                      width: `${deliveryBarWidth}%`,
                      cornerRadius: '4px',
                      contents: [],
                    },
                  ]
                : [],
          },
        ],
      },
    ];

    if (shownPending.length > 0) {
      const pendingItems: Array<Record<string, unknown>> = shownPending.map((cName, idx) => ({
        type: 'box',
        layout: 'horizontal',
        alignItems: 'center',
        spacing: 'sm',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            flex: 0,
            backgroundColor: '#FEF3C7',
            borderColor: '#FCD34D',
            borderWidth: '1px',
            cornerRadius: '20px',
            paddingStart: '7px',
            paddingEnd: '7px',
            paddingTop: '1px',
            paddingBottom: '1px',
            contents: [
              {
                type: 'text',
                text: `${idx + 1}`,
                size: 'xxs',
                weight: 'bold',
                color: '#B45309',
                align: 'center',
              },
            ],
          },
          {
            type: 'text',
            text: cName,
            size: 'xs',
            weight: 'bold',
            color: '#0F172A',
            flex: 1,
            wrap: true,
          },
        ],
      }));
      if (rawPendingNames.length > shownPending.length) {
        pendingItems.push({
          type: 'text',
          text: `...และอีก ${rawPendingNames.length - shownPending.length} ราย`,
          size: 'xxs',
          color: '#B45309',
          align: 'center',
        });
      }
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFFFFF',
        borderColor: '#FCD34D',
        borderWidth: '1px',
        cornerRadius: '14px',
        paddingAll: '0px',
        spacing: 'none',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',
            backgroundColor: '#FFFBEB',
            paddingStart: '12px',
            paddingEnd: '12px',
            paddingTop: '10px',
            paddingBottom: '10px',
            spacing: 'sm',
            contents: [
              {
                type: 'text',
                text: '⏳ รายชื่อยกยอด / รอรับรถ',
                size: 'xs',
                weight: 'bold',
                color: '#92400E',
                flex: 1,
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 0,
                backgroundColor: '#D97706',
                cornerRadius: '20px',
                paddingStart: '10px',
                paddingEnd: '10px',
                paddingTop: '2px',
                paddingBottom: '2px',
                contents: [
                  {
                    type: 'text',
                    text: `${pendingCount} ราย`,
                    size: 'xxs',
                    weight: 'bold',
                    color: '#FFFFFF',
                    align: 'center',
                  },
                ],
              },
            ],
          },
          { type: 'separator', color: '#FDE68A' },
          {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            spacing: 'sm',
            contents: pendingItems,
          },
        ],
      });
    } else if (pendingCount === 0) {
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#ECFDF5',
        borderColor: '#6EE7B7',
        borderWidth: '1px',
        cornerRadius: '12px',
        paddingAll: '12px',
        contents: [
          {
            type: 'text',
            text: '🎉 รับรถครบแล้ว ไม่มีเคสยกยอด',
            size: 'xs',
            weight: 'bold',
            color: '#065F46',
            align: 'center',
            wrap: true,
          },
        ],
      });
    }

    if (customText) {
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFFBEB',
        borderColor: '#FDE68A',
        borderWidth: '1px',
        cornerRadius: '10px',
        paddingAll: '10px',
        contents: [
          {
            type: 'text',
            text: 'หมายเหตุ',
            size: 'xxs',
            weight: 'bold',
            color: '#B45309',
          },
          {
            type: 'text',
            text: customText.slice(0, 1200),
            size: 'xs',
            color: '#78350F',
            wrap: true,
            margin: 'xs',
          },
        ],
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
            backgroundColor: '#EAF5FF',
            paddingAll: '16px',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'horizontal',
                alignItems: 'center',
                spacing: 'sm',
                contents: [
                  {
                    type: 'text',
                    text: 'NEXT CAPITAL · PERIOD CLOSING',
                    color: '#0369A1',
                    size: 'xxs',
                    weight: 'bold',
                    flex: 1,
                  },
                  {
                    type: 'box',
                    layout: 'vertical',
                    flex: 0,
                    backgroundColor: '#0284C7',
                    cornerRadius: '20px',
                    paddingStart: '10px',
                    paddingEnd: '10px',
                    paddingTop: '3px',
                    paddingBottom: '3px',
                    contents: [
                      {
                        type: 'text',
                        text: 'สรุปยอดปิด',
                        color: '#FFFFFF',
                        size: 'xxs',
                        weight: 'bold',
                        align: 'center',
                      },
                    ],
                  },
                ],
              },
              {
                type: 'text',
                text: `สรุปปิดยอด ${periodLabel}`,
                color: '#0F172A',
                size: 'lg',
                weight: 'bold',
                wrap: true,
              },
              {
                type: 'text',
                text: `เจ้าหน้าที่: ${officerTag}`,
                color: '#0369A1',
                size: 'xs',
                weight: 'bold',
                wrap: true,
              },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#F8FAFC',
            spacing: 'md',
            paddingAll: '14px',
            contents: bodyContents,
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '12px',
            backgroundColor: '#F0F9FF',
            contents: [
              {
                type: 'text',
                text: `เจ้าหน้าที่: ${officerTag} · Next Capital`,
                size: 'xxs',
                weight: 'bold',
                color: '#0369A1',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
      },
    ];
  }

  if (messageType === 'dv_request') {
    const dvTopics = Array.isArray(details.dvTopics)
      ? details.dvTopics.map((t) => cleanSingleLine(t, 120)).filter(Boolean)
      : [];
    const dvNcb = cleanSingleLine(details.dvNcb, 60) || 'Normal';
    const dvOccupation = cleanSingleLine(details.dvOccupation, 120) || '-';
    const dvIncome = cleanSingleLine(details.dvIncome, 100) || '-';
    const dvFinancialDocs = cleanSingleLine(details.dvFinancialDocs, 120) || '-';
    const dvDownPaymentText =
      cleanSingleLine(details.dvDownPaymentText, 120) ||
      (details.downAmount !== undefined
        ? `${formatBahtNumber(details.downAmount)} บาท`
        : '-');
    const dvRemark = cleanText(details.dvRemark, 600);
    const dvCk = cleanSingleLine(details.dvCk, 100) || officerName || '-';
    const dvYodRate = cleanSingleLine(details.dvYodRate, 60) || '-';
    const customerPhone = details.hideCustomerPhone
      ? ''
      : cleanSingleLine(details.customerPhone, 40);

    const altText = `📋 ขออนุมัติเคส DV: คุณ${customerName} (${bikeDisplay})${
      dvTopics.length > 0 ? ` · ${dvTopics.join(', ')}` : ''
    }`;

    const topicTextLines =
      dvTopics.length > 0
        ? dvTopics.map((t, i) => ({
            type: 'text',
            text: `${dvTopics.length > 1 ? `${i + 1}. ` : ''}${t}`,
            size: 'xs',
            color: '#065F46',
            weight: 'bold',
            wrap: true,
          }))
        : [
            {
              type: 'text',
              text: '-',
              size: 'xs',
              color: '#065F46',
            },
          ];

    const rows: Array<Record<string, unknown>> = [
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#ECFDF5',
        borderColor: '#A7F3D0',
        borderWidth: '1px',
        cornerRadius: '12px',
        paddingAll: '12px',
        spacing: 'xs',
        contents: [
          {
            type: 'text',
            text: 'หัวข้อขออนุมัติ DV',
            size: 'xxs',
            weight: 'bold',
            color: '#047857',
          },
          ...topicTextLines,
        ],
      },
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      ...(customerPhone ? [buildLineFlexRow('เบอร์โทร', customerPhone, '#334155')] : []),
      buildLineFlexRow('NCB', dvNcb, '#0369A1', true),
      ...(dealerName ? [buildLineFlexRow('Dealer', dealerName, '#334155')] : []),
      { type: 'separator', margin: 'xs' },
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
      ...(bikeModelCode ? [buildLineFlexRow('รหัสรุ่น', bikeModelCode, '#0F172A', true)] : []),
      ...(bikeColor ? [buildLineFlexRow('สีรถ', bikeColor, '#0F172A', true)] : []),
      buildLineFlexRow('เงินดาวน์', dvDownPaymentText, '#047857', true),
      { type: 'separator', margin: 'xs' },
      buildLineFlexRow('อาชีพ', dvOccupation, '#1E293B'),
      buildLineFlexRow('รายได้', dvIncome, '#0F172A', true),
      buildLineFlexRow('เอกสารการเงิน', dvFinancialDocs, '#1E293B'),
    ];

    if (dvRemark) {
      rows.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FFFBEB',
        borderColor: '#FDE68A',
        borderWidth: '1px',
        cornerRadius: '10px',
        paddingAll: '10px',
        margin: 'sm',
        contents: [
          {
            type: 'text',
            text: 'หมายเหตุ',
            size: 'xxs',
            weight: 'bold',
            color: '#B45309',
          },
          {
            type: 'text',
            text: dvRemark,
            size: 'xs',
            color: '#78350F',
            wrap: true,
            margin: 'xs',
          },
        ],
      });
    }

    rows.push({ type: 'separator', margin: 'sm' });
    rows.push(buildLineFlexRow('CK', dvCk, '#0F172A', true));
    rows.push(buildLineFlexRow('YOD1-9%', dvYodRate, '#B45309', true));

    if (customText) {
      rows.push({ type: 'separator', margin: 'sm' });
      rows.push({
        type: 'text',
        text: customText.slice(0, 1200),
        size: 'xs',
        color: '#334155',
        wrap: true,
        margin: 'sm',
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
            backgroundColor: '#047857',
            paddingAll: '16px',
            contents: [
              {
                type: 'text',
                text: 'NEXT CAPITAL · ขออนุมัติเคส DV',
                color: '#D1FAE5',
                size: 'xxs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: `คุณ${customerName}`,
                color: '#FFFFFF',
                size: 'md',
                weight: 'bold',
                margin: 'xs',
                wrap: true,
              },
              {
                type: 'text',
                text: bikeDisplay,
                color: '#A7F3D0',
                size: 'xs',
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
            backgroundColor: '#ECFDF5',
            contents: [
              {
                type: 'text',
                text: `ผู้ตรวจสอบ (CK): ${dvCk}`,
                size: 'xxs',
                weight: 'bold',
                color: '#065F46',
                align: 'center',
                wrap: true,
              },
            ],
          },
        },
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

    const customerPhone = details.hideCustomerPhone
      ? ''
      : cleanSingleLine(details.customerPhone, 40);
    const docDateText = cleanSingleLine(details.docDateText, 80);
    const proposalCode = cleanSingleLine(details.proposalCode, 40);
    const rateDisplayText = cleanSingleLine(details.rateDisplayText, 80)
      .replace(/\s*\[\s*กำหนดเอง\s*\]/gi, '')
      .replace(/\s*\(\s*กำหนดเอง\s*\)/gi, '')
      .trim();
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

async function handleLineWebhookRequest(params: {
  req: Request;
  res: Response;
  secret: string;
  token: string;
  scopeKey: string;
  secretErrorMessage: string;
  onErrorUpdate: (msg: string | null) => Promise<void>;
  onSuccessUpdate: (processed: number) => Promise<void>;
}): Promise<void> {
  const { req, res, secret, token, scopeKey, secretErrorMessage, onErrorUpdate, onSuccessUpdate } =
    params;

  try {
    if (!secret) {
      res.status(503).json({
        ok: false,
        error: secretErrorMessage,
      });
      return;
    }

    const signature = req.get('x-line-signature') || '';
    const rawBuf = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
      ? Buffer.from(req.body, 'utf8')
      : Buffer.alloc(0);

    const expectedSig = crypto.createHmac('sha256', secret).update(rawBuf).digest('base64');

    const sigBuf = Buffer.from(signature, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      await onErrorUpdate('ลายเซ็น LINE Signature ไม่ตรงกับ Channel Secret');
      res.status(401).json({ ok: false, error: 'Invalid LINE signature' });
      return;
    }

    let payload: { events?: unknown[] } = {};
    if (rawBuf.length > 0) {
      try {
        payload = JSON.parse(rawBuf.toString('utf8')) as { events?: unknown[] };
      } catch {
        await onErrorUpdate('ข้อมูล JSON จาก LINE Webhook ไม่ถูกต้อง');
        res.status(400).json({ ok: false, error: 'Invalid JSON payload' });
        return;
      }
    }

    const store = getTenantStore(scopeKey);
    const events = Array.isArray(payload.events) ? payload.events : [];
    let processed = 0;

    for (const rawEvent of events) {
      if (!rawEvent || typeof rawEvent !== 'object') continue;
      const ev = rawEvent as {
        type?: unknown;
        timestamp?: unknown;
        source?: { type?: unknown; userId?: unknown; groupId?: unknown; roomId?: unknown };
        message?: { type?: unknown; text?: unknown };
      };

      const eventTimestamp =
        typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp)
          ? ev.timestamp
          : Date.now();

      const sourceType = ev.source?.type;

      // Handle 1:1 customer events
      if (sourceType === 'user') {
        const userId = ev.source?.userId;
        if (!isValidLineUserId(userId)) continue;

        if (ev.type === 'unfollow') {
          await upsertContact(store, {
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

          await upsertContact(store, {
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
        continue;
      }

      // Handle Group & Room events (Work groups)
      if (sourceType === 'group' || sourceType === 'room') {
        const groupId = sourceType === 'group' ? ev.source?.groupId : ev.source?.roomId;
        if (!isValidLineGroupOrRoomId(groupId)) continue;
        const cleanGroupId = groupId.trim();

        if (ev.type === 'leave') {
          const existingGroups = await loadGroupsOnce(store);
          const prevGroup = existingGroups.find((g) => g.groupId === cleanGroupId);
          await upsertGroup(store, {
            groupId: cleanGroupId,
            sourceType,
            groupName:
              prevGroup?.groupName || defaultGroupFallbackName(cleanGroupId, sourceType),
            ...(prevGroup?.customAlias ? { customAlias: prevGroup.customAlias } : {}),
            ...(prevGroup?.pictureUrl ? { pictureUrl: prevGroup.pictureUrl } : {}),
            lastEventType: 'leave',
            lastMessageText: 'บอทถูกนำออกจากกลุ่มแล้ว',
            lastInteractionAt: eventTimestamp,
            isJoined: false,
            ...(prevGroup?.memberCount !== undefined
              ? { memberCount: prevGroup.memberCount }
              : {}),
            ...(prevGroup?.summarySyncedAt !== undefined
              ? { summarySyncedAt: prevGroup.summarySyncedAt }
              : {}),
          });
          processed += 1;
          continue;
        }

        if (
          ev.type === 'join' ||
          ev.type === 'memberJoined' ||
          ev.type === 'message' ||
          ev.type === 'postback'
        ) {
          const existingGroups = await loadGroupsOnce(store);
          const prevGroup = existingGroups.find((g) => g.groupId === cleanGroupId);
          const needsSummaryRefresh =
            sourceType === 'group' &&
            token &&
            (ev.type === 'join' ||
              !prevGroup ||
              isPlaceholderGroupName(prevGroup.groupName) ||
              !prevGroup.summarySyncedAt ||
              Date.now() - prevGroup.summarySyncedAt > GROUP_SUMMARY_STALE_MS);

          let groupName =
            prevGroup?.groupName || defaultGroupFallbackName(cleanGroupId, sourceType);
          let pictureUrl = prevGroup?.pictureUrl;
          let memberCount = prevGroup?.memberCount;
          let summarySyncedAt = prevGroup?.summarySyncedAt;

          if (needsSummaryRefresh) {
            const [summary, count] = await Promise.all([
              fetchLineGroupSummary(cleanGroupId, token),
              fetchLineGroupMemberCount(cleanGroupId, token),
            ]);
            if (summary?.groupName) {
              groupName = cleanSingleLine(summary.groupName, 160) || groupName;
            }
            const sanitizedPic = sanitizeLinePictureUrl(summary?.pictureUrl);
            if (sanitizedPic) {
              pictureUrl = sanitizedPic;
            }
            if (count !== undefined) {
              memberCount = count;
            }
            summarySyncedAt = Date.now();
          }

          let msgSummary = 'เชิญบอทเข้ากลุ่มแล้ว';
          let lastEventType: LineOaGroupRecord['lastEventType'] = 'join';
          if (ev.type === 'memberJoined') {
            msgSummary = 'มีสมาชิกเข้าร่วมกลุ่ม';
            lastEventType = 'join';
          } else if (ev.type === 'postback') {
            msgSummary = '[กดปุ่มโต้ตอบในกลุ่ม]';
            lastEventType = 'message';
          } else if (ev.type === 'message') {
            lastEventType = 'message';
            const mType = typeof ev.message?.type === 'string' ? ev.message.type : 'message';
            if (mType === 'text') {
              msgSummary = cleanSingleLine(ev.message?.text, 240) || '[ข้อความในกลุ่ม]';
            } else if (mType === 'image') {
              msgSummary = '[ส่งรูปภาพในกลุ่ม]';
            } else if (mType === 'sticker') {
              msgSummary = '[ส่งสติกเกอร์ในกลุ่ม]';
            } else if (mType === 'file') {
              msgSummary = '[ส่งไฟล์ในกลุ่ม]';
            } else if (mType === 'location') {
              msgSummary = '[ส่งตำแหน่งที่ตั้งในกลุ่ม]';
            } else {
              msgSummary = `[ส่ง ${mType} ในกลุ่ม]`;
            }
          }

          await upsertGroup(store, {
            groupId: cleanGroupId,
            sourceType,
            groupName,
            ...(prevGroup?.customAlias ? { customAlias: prevGroup.customAlias } : {}),
            ...(pictureUrl ? { pictureUrl } : {}),
            lastEventType,
            lastMessageText: msgSummary,
            lastInteractionAt: eventTimestamp,
            isJoined: true,
            ...(memberCount !== undefined ? { memberCount } : {}),
            ...(summarySyncedAt !== undefined ? { summarySyncedAt } : {}),
          });
          processed += 1;
        }
      }
    }

    await onSuccessUpdate(processed);
    console.log(
      `[line-webhook] (${scopeKey === DEFAULT_SCOPE_KEY ? 'default' : 'tenant'}) Received ${events.length} event(s), processed=${processed}`
    );
    res.json({ ok: true, processed });
  } catch (err) {
    await onErrorUpdate('เกิดข้อผิดพลาดในการประมวลผล Webhook').catch(() => {});
    console.error('[line-webhook] Error:', err instanceof Error ? err.message : err);
    res.status(500).json({ ok: false, error: 'Webhook processing error' });
  }
}

export function registerLineWebhookRoute(app: Express): void {
  const lineWebhookRateLimit = createLineRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 300,
    message: 'Too many webhook requests',
  });

  // Health check for server-default OA
  app.get('/api/line/webhook', (_req, res) => {
    const { secret, token } = getLineSecrets();
    res.json({
      ok: true,
      endpoint: '/api/line/webhook',
      configured: Boolean(secret && token),
    });
  });

  // Health check for per-user tenant Webhook
  app.get('/api/line/webhook/:tenantKey', lineWebhookRateLimit, async (req, res) => {
    const tenantKey = String(req.params.tenantKey || '').trim();
    if (!isValidTenantWebhookKey(tenantKey)) {
      res.status(404).json({ ok: false, error: 'Webhook endpoint not found' });
      return;
    }
    const tenant = await getTenantConfigByWebhookKey(tenantKey);
    if (!tenant) {
      res.status(404).json({ ok: false, error: 'Webhook endpoint not found' });
      return;
    }
    const token = decryptTenantSecret(tenant.tokenEncrypted);
    const secret = decryptTenantSecret(tenant.secretEncrypted);
    res.json({
      ok: true,
      endpoint: `/api/line/webhook/${tenantKey}`,
      configured: Boolean(token && secret),
      ...(tenant.botDisplayName ? { botName: tenant.botDisplayName } : {}),
    });
  });

  const rawJsonMiddleware = express.raw({
    type: ['application/json', 'application/*+json', 'text/plain'],
    limit: '2mb',
  });

  // Must run BEFORE global express.json() so HMAC verifies exact raw request bytes
  app.post('/api/line/webhook', lineWebhookRateLimit, rawJsonMiddleware, async (req: Request, res: Response) => {
    const { secret, token } = getLineSecrets();
    await handleLineWebhookRequest({
      req,
      res,
      secret,
      token,
      scopeKey: DEFAULT_SCOPE_KEY,
      secretErrorMessage: 'LINE_CHANNEL_SECRET is not configured on server',
      onErrorUpdate: async (msg) => {
        defaultLastWebhookError = msg;
      },
      onSuccessUpdate: async (processed) => {
        defaultLastWebhookReceivedAt = Date.now();
        defaultLastWebhookError = null;
        if (processed > 0) {
          defaultWebhookReceivedCount += processed;
        }
      },
    });
  });

  app.post(
    '/api/line/webhook/:tenantKey',
    lineWebhookRateLimit,
    rawJsonMiddleware,
    async (req: Request, res: Response) => {
      const tenantKey = String(req.params.tenantKey || '').trim();
      if (!isValidTenantWebhookKey(tenantKey)) {
        res.status(404).json({ ok: false, error: 'Webhook endpoint not found' });
        return;
      }
      const tenant = await getTenantConfigByWebhookKey(tenantKey);
      if (!tenant) {
        res.status(404).json({ ok: false, error: 'Webhook endpoint not found' });
        return;
      }
      const token = decryptTenantSecret(tenant.tokenEncrypted) || '';
      const secret = decryptTenantSecret(tenant.secretEncrypted) || '';
      await handleLineWebhookRequest({
        req,
        res,
        secret,
        token,
        scopeKey: tenant.uid,
        secretErrorMessage: 'Personal LINE Channel Secret is unavailable',
        onErrorUpdate: async (msg) => {
          await updateTenantTelemetry(tenant.uid, { lastWebhookError: msg });
        },
        onSuccessUpdate: async (processed) => {
          const latest = await getTenantConfigByUid(tenant.uid);
          const prevCount = latest?.webhookReceivedCount ?? tenant.webhookReceivedCount ?? 0;
          await updateTenantTelemetry(tenant.uid, {
            lastWebhookReceivedAt: Date.now(),
            lastWebhookError: null,
            webhookReceivedCount: prevCount + (processed > 0 ? processed : 0),
          });
        },
      });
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

  async function buildStatusResponseForUser(user: VerifiedFirebaseUser) {
    const ctx = await resolveLineContextForUser(user);
    const dbStatus =
      ctx.mode === 'server_default' ? await probeCloudDbStatusIfNeeded() : undefined;

    return {
      ok: true,
      authChecked: true,
      isAdmin: user.isAdmin,
      mode: ctx.mode,
      hasToken: Boolean(ctx.token),
      hasSecret: Boolean(ctx.secret),
      configured: Boolean(ctx.token && ctx.secret),
      hasPersonalConfig: ctx.hasPersonalConfig,
      canUseServerDefault: ctx.canUseServerDefault,
      webhookPath: ctx.webhookPath || '/api/line/webhook',
      ...(ctx.tokenHint ? { tokenHint: ctx.tokenHint } : {}),
      ...(ctx.botName ? { botName: ctx.botName } : {}),
      ...(ctx.botBasicId ? { botBasicId: ctx.botBasicId } : {}),
      ...(ctx.botPictureUrl ? { botPictureUrl: ctx.botPictureUrl } : {}),
      lastWebhookReceivedAt: ctx.lastWebhookReceivedAt,
      webhookReceivedCount: ctx.webhookReceivedCount,
      lastWebhookError: ctx.lastWebhookError,
      ...(dbStatus ? { cloudDbStatus: dbStatus } : {}),
    };
  }

  // Public boolean status OR authenticated per-user/admin resolved LINE OA status (zero raw secrets)
  app.get('/api/line/status', lineAdminRateLimit, async (req, res) => {
    const { token, secret } = getLineSecrets();
    let verifiedUser: VerifiedFirebaseUser | null = null;

    const authHeader = req.get('authorization') || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      try {
        verifiedUser = await verifyFirebaseIdToken(match[1].trim());
      } catch {
        verifiedUser = null;
      }
    }

    if (!verifiedUser) {
      res.json({
        ok: true,
        hasToken: Boolean(token),
        hasSecret: Boolean(secret),
        configured: Boolean(token && secret),
        webhookPath: '/api/line/webhook',
      });
      return;
    }

    const statusPayload = await buildStatusResponseForUser(verifiedUser);
    res.json(statusPayload);
  });

  // Protected: Save & verify caller's personal LINE OA Channel Access Token + Channel Secret
  app.post('/api/line/my-oa', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const user = req.firebaseUser!;
      const body = (req.body || {}) as {
        channelAccessToken?: unknown;
        channelSecret?: unknown;
      };

      const rawToken =
        typeof body.channelAccessToken === 'string' ? body.channelAccessToken.trim() : '';
      const rawSecret =
        typeof body.channelSecret === 'string' ? body.channelSecret.trim() : '';

      if (!rawToken || rawToken.length < 30 || rawToken.length > 512 || /\s/.test(rawToken)) {
        res.status(400).json({
          ok: false,
          error: 'รูปแบบ Channel Access Token ไม่ถูกต้อง กรุณาคัดลอก Token จาก LINE Developers Console ให้ครบถ้วน',
        });
        return;
      }

      if (!/^[a-zA-Z0-9_-]{16,128}$/.test(rawSecret)) {
        res.status(400).json({
          ok: false,
          error: 'รูปแบบ Channel Secret ไม่ถูกต้อง (ต้องเป็นตัวอักษรภาษาอังกฤษหรือตัวเลข 16–128 หลัก)',
        });
        return;
      }

      const botCheck = await fetchLineBotInfo(rawToken);
      if (!botCheck.ok) {
        res.status(botCheck.status === 401 ? 400 : botCheck.status).json({
          ok: false,
          error: botCheck.error,
        });
        return;
      }

      const existing = await getTenantConfigByUid(user.uid);
      const nextBotUserId = isValidLineUserId(botCheck.bot.userId)
        ? botCheck.bot.userId.trim()
        : undefined;

      // If connecting a different LINE bot to this user account, reset previous bot's contacts/groups
      if (existing?.botUserId && nextBotUserId && existing.botUserId !== nextBotUserId) {
        await resetTenantDataStore(user.uid);
      }

      const now = Date.now();
      const record: LineTenantConfigRecord = {
        uid: user.uid,
        email: user.email,
        webhookKey: existing?.webhookKey || generateUniqueWebhookKey(),
        tokenEncrypted: encryptTenantSecret(rawToken),
        secretEncrypted: encryptTenantSecret(rawSecret),
        tokenHint: maskLineTokenHint(rawToken),
        ...(cleanSingleLine(botCheck.bot.displayName, 120)
          ? { botDisplayName: cleanSingleLine(botCheck.bot.displayName, 120) }
          : {}),
        ...(nextBotUserId ? { botUserId: nextBotUserId } : {}),
        ...(cleanSingleLine(botCheck.bot.basicId, 80)
          ? { botBasicId: cleanSingleLine(botCheck.bot.basicId, 80) }
          : {}),
        ...(sanitizeLinePictureUrl(botCheck.bot.pictureUrl)
          ? { botPictureUrl: sanitizeLinePictureUrl(botCheck.bot.pictureUrl) }
          : {}),
        lastWebhookReceivedAt: existing?.lastWebhookReceivedAt ?? null,
        webhookReceivedCount: existing?.webhookReceivedCount ?? 0,
        lastWebhookError: null,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      await upsertTenantConfig(record);
      const statusPayload = await buildStatusResponseForUser(user);
      console.log(
        `[line-my-oa] Saved personal OA for ${user.uid.slice(0, 8)}... (${record.botDisplayName || 'LINE Bot'})`
      );
      res.json(statusPayload);
    } catch (err) {
      console.error('[line-my-oa] Save error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'ไม่สามารถบันทึกการตั้งค่า LINE OA ส่วนตัวได้',
      });
    }
  });

  // Protected: Rotate personal Webhook URL key
  app.post(
    '/api/line/my-oa/rotate-webhook',
    lineAdminRateLimit,
    requireVerifiedFirebaseUser,
    async (req: AuthedRequest, res) => {
      try {
        const user = req.firebaseUser!;
        const existing = await getTenantConfigByUid(user.uid);
        if (!existing) {
          res.status(404).json({
            ok: false,
            error: 'ยังไม่มีการเชื่อมต่อ LINE OA ส่วนตัวในบัญชีนี้',
          });
          return;
        }
        const updated: LineTenantConfigRecord = {
          ...existing,
          webhookKey: generateUniqueWebhookKey(),
          lastWebhookError: null,
          updatedAt: Date.now(),
        };
        await upsertTenantConfig(updated);
        const statusPayload = await buildStatusResponseForUser(user);
        res.json(statusPayload);
      } catch (err) {
        console.error('[line-my-oa] Rotate webhook error:', err instanceof Error ? err.message : err);
        res.status(500).json({
          ok: false,
          error: 'ไม่สามารถรีเซ็ตลิงก์ Webhook ได้',
        });
      }
    }
  );

  // Protected: Disconnect & remove caller's personal LINE OA credentials
  app.delete('/api/line/my-oa', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const user = req.firebaseUser!;
      await deleteTenantConfigByUid(user.uid);
      await resetTenantDataStore(user.uid);
      const statusPayload = await buildStatusResponseForUser(user);
      res.json(statusPayload);
    } catch (err) {
      console.error('[line-my-oa] Delete error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'ไม่สามารถยกเลิกการเชื่อมต่อ LINE OA ส่วนตัวได้',
      });
    }
  });

  // Protected: List contacts captured by Webhook (+ auto-recover Verified/Premium followers on cold start)
  async function syncLineFollowersFromApi(
    store: TenantDataStore,
    token: string
  ): Promise<{
    followersApiSupported: boolean;
    addedCount: number;
    totalFollowers: number;
    contacts: LineOaContactRecord[];
    error?: string;
  }> {
    const existing = await loadContactsOnce(store);
    const deletedMap = await loadDeletedOnce(store);

    if (!token) {
      return {
        followersApiSupported: false,
        addedCount: 0,
        totalFollowers: 0,
        contacts: existing,
        error: 'ยังไม่ได้ตั้งค่า Channel Access Token ของ LINE OA',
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
          followersApiSupported: store.followersApiSupportedCache ?? true,
          addedCount: 0,
          totalFollowers: followerIds.length,
          contacts: existing,
          error: 'หมดเวลาการเชื่อมต่อ LINE API เพื่อดึงรายชื่อผู้ติดตาม',
        };
      }
      clearTimeout(timeout);

      if (res.status === 403) {
        store.followersApiSupportedCache = false;
        return {
          followersApiSupported: false,
          addedCount: 0,
          totalFollowers: 0,
          contacts: existing,
        };
      }

      if (!res.ok) {
        return {
          followersApiSupported: store.followersApiSupportedCache ?? true,
          addedCount: 0,
          totalFollowers: followerIds.length,
          contacts: existing,
          error:
            res.status === 401
              ? 'LINE Channel Access Token ไม่ถูกต้องหรือหมดอายุ'
              : `ไม่สามารถดึงรายชื่อผู้ติดตามจาก LINE ได้ (${res.status})`,
        };
      }

      store.followersApiSupportedCache = true;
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
      const mergedRes = await mergeContactsBatch(store, fetchedContacts);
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

  app.get('/api/line/contacts', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (ctx.mode === 'unconfigured') {
        res.json({
          ok: true,
          configured: false,
          contacts: [],
          deletedIds: {},
          followersApiSupported: null,
        });
        return;
      }

      const store = getTenantStore(ctx.scopeKey);
      await (store.writeQueue = store.writeQueue.then(async () => {
        await syncAllFromFirestore(store);
      }));
      let contacts = await loadContactsOnce(store);
      const deletedIds = await loadDeletedOnce(store);

      if (contacts.length === 0 && !store.followersAutoSyncedOnBoot && ctx.token) {
        store.followersAutoSyncedOnBoot = true;
        const syncRes = await syncLineFollowersFromApi(store, ctx.token);
        contacts = syncRes.contacts;
      }

      res.json({
        ok: true,
        configured: Boolean(ctx.token && ctx.secret),
        contacts: [...contacts].sort((a, b) => b.lastInteractionAt - a.lastInteractionAt),
        deletedIds,
        followersApiSupported: store.followersApiSupportedCache,
        ...(ctx.mode === 'server_default' ? { cloudDbStatus } : {}),
      });
    } catch (err) {
      console.error('[line-contacts] Read error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้' });
    }
  });

  // Protected: Merge contacts & deletions synced from authenticated Firebase/local backup back onto server
  app.post('/api/line/contacts/sync', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (ctx.mode === 'unconfigured') {
        res.json({
          ok: true,
          contacts: [],
          deletedIds: {},
          followersApiSupported: null,
        });
        return;
      }

      const store = getTenantStore(ctx.scopeKey);
      const body = (req.body || {}) as { contacts?: unknown; deletedIds?: unknown };
      const rawList = Array.isArray(body.contacts) ? body.contacts.slice(0, 400) : [];
      const sanitizedContacts = rawList
        .map(sanitizeContactInput)
        .filter((item): item is LineOaContactRecord => item !== null);
      const sanitizedDeleted = sanitizeDeletedMapInput(body.deletedIds);

      const merged = await mergeContactsBatch(store, sanitizedContacts, sanitizedDeleted);
      res.json({
        ok: true,
        contacts: merged.contacts,
        deletedIds: merged.deletedIds,
        followersApiSupported: store.followersApiSupportedCache,
      });
    } catch (err) {
      console.error('[line-contacts-sync] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถซิงค์รายชื่อผู้ติดต่อ LINE OA ได้' });
    }
  });

  // Protected: Sync existing followers directly from LINE Messaging API (Verified / Premium OA)
  app.post('/api/line/sync-followers', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (!ctx.token) {
        res.status(400).json({
          ok: false,
          code: 'LINE_OA_NOT_CONFIGURED',
          error: 'ยังไม่ได้เชื่อมต่อ LINE OA ของคุณ กรุณากรอก Channel Access Token และ Channel Secret ในเมนูตั้งค่า LINE OA ก่อน',
        });
        return;
      }

      const store = getTenantStore(ctx.scopeKey);
      const result = await syncLineFollowersFromApi(store, ctx.token);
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
  app.post('/api/line/profile', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (!ctx.token) {
        res.status(400).json({
          ok: false,
          code: 'LINE_OA_NOT_CONFIGURED',
          error: 'ยังไม่ได้เชื่อมต่อ LINE OA ของคุณ กรุณากรอก Channel Access Token และ Channel Secret ในเมนูตั้งค่า LINE OA ก่อน',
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
      const profile = await fetchLineUserProfile(userId, ctx.token);
      if (!profile) {
        res.status(404).json({
          ok: false,
          error: 'ไม่พบข้อมูลผู้ใช้ LINE นี้ หรือลูกค้ายังไม่ได้เพิ่มเพื่อนกับ LINE OA ของคุณ',
        });
        return;
      }

      const store = getTenantStore(ctx.scopeKey);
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
      await upsertContact(store, contact);
      res.json({ ok: true, contact });
    } catch (err) {
      console.error('[line-profile] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถดึงข้อมูลโปรไฟล์ LINE ได้' });
    }
  });

  // Protected: List work groups captured by Webhook
  app.get('/api/line/groups', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (ctx.mode === 'unconfigured') {
        res.json({
          ok: true,
          configured: false,
          groups: [],
          deletedIds: {},
        });
        return;
      }

      const store = getTenantStore(ctx.scopeKey);
      await (store.writeQueue = store.writeQueue.then(async () => {
        await syncAllGroupsFromFirestore(store);
      }));
      const groups = await loadGroupsOnce(store);
      const deletedIds = await loadDeletedGroupsOnce(store);

      res.json({
        ok: true,
        configured: Boolean(ctx.token && ctx.secret),
        groups: [...groups].sort((a, b) => b.lastInteractionAt - a.lastInteractionAt),
        deletedIds,
        ...(ctx.mode === 'server_default' ? { cloudDbStatus } : {}),
      });
    } catch (err) {
      console.error('[line-groups] Read error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถโหลดรายชื่อกลุ่มงาน LINE OA ได้' });
    }
  });

  // Protected: Merge groups & deletions synced from authenticated Firebase/local backup back onto server
  app.post('/api/line/groups/sync', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (ctx.mode === 'unconfigured') {
        res.json({
          ok: true,
          groups: [],
          deletedIds: {},
        });
        return;
      }

      const store = getTenantStore(ctx.scopeKey);
      const body = (req.body || {}) as { groups?: unknown; deletedIds?: unknown };
      const rawList = Array.isArray(body.groups) ? body.groups.slice(0, 300) : [];
      const sanitizedGroups = rawList
        .map(sanitizeGroupInput)
        .filter((item): item is LineOaGroupRecord => item !== null);
      const sanitizedDeleted = sanitizeDeletedGroupsMapInput(body.deletedIds);

      const merged = await mergeGroupsBatch(store, sanitizedGroups, sanitizedDeleted);
      res.json({
        ok: true,
        groups: merged.groups,
        deletedIds: merged.deletedIds,
      });
    } catch (err) {
      console.error('[line-groups-sync] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถซิงค์รายชื่อกลุ่มงาน LINE OA ได้' });
    }
  });

  // Protected: Lookup & add a LINE work group manually by Group ID (C... or R...)
  app.post('/api/line/groups/lookup', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (!ctx.token) {
        res.status(400).json({
          ok: false,
          code: 'LINE_OA_NOT_CONFIGURED',
          error: 'ยังไม่ได้เชื่อมต่อ LINE OA ของคุณ กรุณากรอก Channel Access Token และ Channel Secret ในเมนูตั้งค่า LINE OA ก่อน',
        });
        return;
      }

      const body = (req.body || {}) as { groupId?: unknown; customAlias?: unknown };
      if (!isValidLineGroupOrRoomId(body.groupId)) {
        res.status(400).json({
          ok: false,
          error: 'รูปแบบ Group ID ไม่ถูกต้อง (ต้องขึ้นต้นด้วย C หรือ R และตามด้วยตัวอักษร/ตัวเลข 32 หลัก)',
        });
        return;
      }

      const groupId = body.groupId.trim();
      const sourceType: 'group' | 'room' = isValidLineRoomId(groupId) ? 'room' : 'group';
      const customAlias = cleanSingleLine(body.customAlias, 120) || undefined;

      let groupName = defaultGroupFallbackName(groupId, sourceType);
      let pictureUrl: string | undefined;
      let memberCount: number | undefined;

      if (sourceType === 'group') {
        const [summary, count] = await Promise.all([
          fetchLineGroupSummary(groupId, ctx.token),
          fetchLineGroupMemberCount(groupId, ctx.token),
        ]);
        if (!summary) {
          res.status(404).json({
            ok: false,
            error: 'ไม่พบกลุ่มไลน์นี้ หรือบอท LINE OA ยังไม่ได้อยู่ในกลุ่มดังกล่าว (กรุณาเชิญบอทเข้ากลุ่มก่อน)',
          });
          return;
        }
        groupName = cleanSingleLine(summary.groupName, 160) || groupName;
        pictureUrl = sanitizeLinePictureUrl(summary.pictureUrl);
        memberCount = count;
      }

      const store = getTenantStore(ctx.scopeKey);
      const groupRecord: LineOaGroupRecord = {
        groupId,
        sourceType,
        groupName,
        ...(customAlias ? { customAlias } : {}),
        ...(pictureUrl ? { pictureUrl } : {}),
        lastEventType: 'manual',
        lastMessageText: 'ดึงข้อมูลกลุ่มด้วย Group ID',
        lastInteractionAt: Date.now(),
        isJoined: true,
        ...(memberCount !== undefined ? { memberCount } : {}),
        summarySyncedAt: Date.now(),
      };

      await upsertGroup(store, groupRecord);
      res.json({ ok: true, group: groupRecord });
    } catch (err) {
      console.error('[line-groups-lookup] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถดึงข้อมูลกลุ่ม LINE ได้' });
    }
  });

  // Protected: Update customAlias or refresh group summary for a captured group
  app.patch('/api/line/groups/:groupId', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    const rawGroupId = req.params.groupId;
    if (!isValidLineGroupOrRoomId(rawGroupId)) {
      res.status(400).json({ ok: false, error: 'รูปแบบ Group ID ไม่ถูกต้อง' });
      return;
    }

    const groupId = rawGroupId.trim();
    const body = (req.body || {}) as { customAlias?: unknown; refreshSummary?: unknown };
    const hasAliasField = Object.prototype.hasOwnProperty.call(body, 'customAlias');
    const cleanedAlias = cleanSingleLine(body.customAlias, 120);
    const shouldRefreshSummary = body.refreshSummary === true && isValidLineGroupId(groupId);

    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      const store = getTenantStore(ctx.scopeKey);
      let summary: LineGroupSummaryResponse | null = null;
      let memberCount: number | undefined;
      if (shouldRefreshSummary && ctx.token) {
        [summary, memberCount] = await Promise.all([
          fetchLineGroupSummary(groupId, ctx.token),
          fetchLineGroupMemberCount(groupId, ctx.token),
        ]);
      }

      const result = await updateGroupRecordFields(store, groupId, (prev) => {
        const next: LineOaGroupRecord = {
          ...prev,
          ...(summary?.groupName
            ? { groupName: cleanSingleLine(summary.groupName, 160) || prev.groupName }
            : {}),
          ...(sanitizeLinePictureUrl(summary?.pictureUrl)
            ? { pictureUrl: sanitizeLinePictureUrl(summary?.pictureUrl) }
            : {}),
          ...(memberCount !== undefined ? { memberCount } : {}),
          ...(summary ? { summarySyncedAt: Date.now() } : {}),
        };
        if (hasAliasField) {
          if (cleanedAlias) {
            next.customAlias = cleanedAlias;
          } else {
            delete next.customAlias;
          }
        }
        return next;
      });

      if (!result.group) {
        res.status(404).json({ ok: false, error: 'ไม่พบกลุ่มงานนี้ในระบบ' });
        return;
      }

      res.json({ ok: true, group: result.group, groups: result.groups });
    } catch (err) {
      console.error('[line-groups-patch] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถอัปเดตข้อมูลกลุ่มงานได้' });
    }
  });

  // Protected: Delete a work group from stored list
  app.delete('/api/line/groups/:groupId', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    const groupId = req.params.groupId;
    if (!isValidLineGroupOrRoomId(groupId)) {
      res.status(400).json({ ok: false, error: 'รูปแบบ Group ID ไม่ถูกต้อง' });
      return;
    }
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      const store = getTenantStore(ctx.scopeKey);
      const groups = await deleteGroupById(store, groupId.trim());
      res.json({ ok: true, groups });
    } catch {
      res.status(500).json({ ok: false, error: 'ไม่สามารถลบกลุ่มงานได้' });
    }
  });

  // Protected: Delete a contact from the stored webhook list
  app.delete('/api/line/contacts/:userId', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    const userId = req.params.userId;
    if (!isValidLineUserId(userId)) {
      res.status(400).json({ ok: false, error: 'รูปแบบ LINE User ID ไม่ถูกต้อง' });
      return;
    }
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      const store = getTenantStore(ctx.scopeKey);
      const contacts = await deleteContactById(store, userId.trim());
      res.json({ ok: true, contacts });
    } catch {
      res.status(500).json({ ok: false, error: 'ไม่สามารถลบรายชื่อได้' });
    }
  });

async function pushLineMessagesToTarget(
  token: string,
  targetId: string,
  messages: Array<Record<string, unknown>>
): Promise<{ ok: true } | { ok: false; status: number; error: string; abortBatch?: boolean }> {
  const isGroupTarget = isValidLineGroupOrRoomId(targetId);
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
        to: targetId,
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
        'การเชื่อมต่อ LINE Channel Access Token ไม่ถูกต้องหรือหมดอายุ กรุณาตรวจสอบการตั้งค่า LINE OA';
      abortBatch = true;
    } else if (lineRes.status === 403) {
      readableThai = isGroupTarget
        ? 'ไม่สามารถส่งข้อความเข้ากลุ่มนี้ได้ (บอทอาจถูกนำออกจากกลุ่มแล้ว หรือยังไม่ได้เปิดสิทธิ์เข้าร่วมกลุ่มใน LINE OA)'
        : 'ไม่สามารถส่งถึงลูกค้ารายนี้ได้ (ลูกค้าอาจบล็อก LINE OA หรือแพ็กเกจไม่รองรับ Push API)';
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

  const docImageMemoryCache = new Map<
    string,
    { buffer: Buffer; ext: 'png' | 'jpg'; createdAt: number }
  >();

  const rememberDocImageInMemory = (
    fileName: string,
    buffer: Buffer,
    ext: 'png' | 'jpg'
  ): void => {
    const now = Date.now();
    for (const [k, entry] of docImageMemoryCache.entries()) {
      if (now - entry.createdAt > DOC_IMAGE_TTL_MS) {
        docImageMemoryCache.delete(k);
      }
    }
    while (docImageMemoryCache.size >= 40) {
      const oldestKey = docImageMemoryCache.keys().next().value;
      if (!oldestKey) break;
      docImageMemoryCache.delete(oldestKey);
    }
    docImageMemoryCache.set(fileName, { buffer, ext, createdAt: now });
  };

  const probePublicImageUrl = async (
    url: string
  ): Promise<{ status: 'ok' } | { status: 'blocked'; detail: string } | { status: 'network_error'; detail: string }> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const probeRes = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'LINE-ImageProxy/1.0',
          Accept: 'image/png,image/jpeg,image/*;q=0.8',
        },
        signal: controller.signal,
      });
      const contentType = (probeRes.headers.get('content-type') || '').toLowerCase();
      // Consume/cancel body cleanly to avoid open socket leaks
      await probeRes.body?.cancel().catch(() => {});
      if (probeRes.status === 200 && contentType.startsWith('image/')) {
        return { status: 'ok' };
      }
      return {
        status: 'blocked',
        detail: `HTTP ${probeRes.status}${contentType ? ` (${contentType.split(';')[0]})` : ''}`,
      };
    } catch (err) {
      return {
        status: 'network_error',
        detail: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timeout);
    }
  };

  const uploadImageToImgbb = async (
    buffer: Buffer,
    apiKey: string
  ): Promise<string | null> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const form = new URLSearchParams();
      form.set('image', buffer.toString('base64'));
      const res = await fetch(
        `https://api.imgbb.com/1/upload?expiration=86400&key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: controller.signal,
        }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        success?: boolean;
        data?: { url?: string; display_url?: string };
      };
      const uploadedUrl = json?.data?.url || json?.data?.display_url;
      if (json?.success && typeof uploadedUrl === 'string' && uploadedUrl.startsWith('https://')) {
        return uploadedUrl;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  };

  const hostLineImageForPush = async (
    req: Request,
    rawImageBase64: unknown,
    rawPreviewBase64: unknown,
    options?: { isDocumentFallbackHint?: boolean }
  ): Promise<
    | {
        ok: true;
        originalContentUrl: string;
        previewImageUrl: string;
        sizeBytes: number;
        cleanup: () => Promise<void>;
      }
    | {
        ok: false;
        status: number;
        code?: string;
        error: string;
      }
  > => {
    const decodedMain = decodeBase64ImageBuffer(rawImageBase64, 8 * 1024 * 1024);
    if (!decodedMain) {
      return {
        ok: false,
        status: 400,
        error: 'ไฟล์รูปภาพไม่ถูกต้องหรือมีขนาดเกิน 8MB',
      };
    }

    const decodedPreview = rawPreviewBase64
      ? decodeBase64ImageBuffer(rawPreviewBase64, 1024 * 1024)
      : null;

    if (decodedMain.buffer.length > 1024 * 1024 && !decodedPreview) {
      return {
        ok: false,
        status: 400,
        error: 'รูปภาพตัวอย่างมีขนาดเกิน 1MB กรุณาลองใหม่อีกครั้ง',
      };
    }

    const publicOrigin = resolvePublicHttpsOrigin(req);
    const imgbbApiKey = (process.env.IMGBB_API_KEY || '').trim();
    if (!publicOrigin && !imgbbApiKey) {
      return {
        ok: false,
        status: 400,
        code: 'PUBLIC_IMAGE_HOST_UNREACHABLE',
        error:
          'การส่งรูปภาพเข้า LINE OA ต้องใช้งานผ่านลิงก์ HTTPS สาธารณะ (ไม่สามารถส่งจาก localhost ได้)',
      };
    }

    const fileToken = crypto.randomBytes(16).toString('hex');
    const mainFileName = `${fileToken}.${decodedMain.ext}`;
    const mainPath = ensureConfinedDocPath(path.join(DOCS_DIR, mainFileName));
    let previewFileName = mainFileName;
    let previewPath: string | null = null;
    if (decodedPreview) {
      previewFileName = `${fileToken}_preview.${decodedPreview.ext}`;
      previewPath = ensureConfinedDocPath(path.join(DOCS_DIR, previewFileName));
    }

    let originalContentUrl = publicOrigin ? `${publicOrigin}/api/line/doc/${mainFileName}` : '';
    let previewImageUrl = publicOrigin ? `${publicOrigin}/api/line/doc/${previewFileName}` : '';

    const cleanup = async () => {
      docImageMemoryCache.delete(mainFileName);
      if (previewFileName !== mainFileName) {
        docImageMemoryCache.delete(previewFileName);
      }
      await fs.promises.unlink(mainPath).catch(() => {});
      if (previewPath) {
        await fs.promises.unlink(previewPath).catch(() => {});
      }
    };

    if (publicOrigin) {
      await fs.promises.mkdir(DOCS_DIR, { recursive: true });
      await fs.promises.writeFile(mainPath, decodedMain.buffer);
      rememberDocImageInMemory(mainFileName, decodedMain.buffer, decodedMain.ext);

      if (decodedPreview && previewPath) {
        await fs.promises.writeFile(previewPath, decodedPreview.buffer);
        rememberDocImageInMemory(previewFileName, decodedPreview.buffer, decodedPreview.ext);
      }
      void cleanupExpiredDocImages();

      // Verify that LINE's external image proxy can actually download the image without hitting an auth/cookie wall
      const probe = await probePublicImageUrl(originalContentUrl);
      const isDevPreviewUrl = publicOrigin.includes('ais-dev-');
      if (probe.status === 'blocked' || (probe.status === 'network_error' && isDevPreviewUrl)) {
        console.warn(
          `[line-image-host] Public image probe failed (${probe.status}: ${probe.detail}) on ${publicOrigin}`
        );
        if (imgbbApiKey) {
          const uploadedMain = await uploadImageToImgbb(decodedMain.buffer, imgbbApiKey);
          const uploadedPreview = decodedPreview
            ? await uploadImageToImgbb(decodedPreview.buffer, imgbbApiKey)
            : uploadedMain;
          await cleanup();
          if (!uploadedMain) {
            return {
              ok: false,
              status: 502,
              code: 'PUBLIC_IMAGE_HOST_UNREACHABLE',
              error: options?.isDocumentFallbackHint
                ? 'ไม่สามารถอัปโหลดรูปภาพไปยังเซิร์ฟเวอร์สำรองได้ กรุณาลองใหม่หรือส่งเป็นการ์ด LINE Flex แทน'
                : 'ไม่สามารถอัปโหลดรูปภาพไปยังเซิร์ฟเวอร์สำรองได้ กรุณาลองใหม่อีกครั้ง',
            };
          }
          originalContentUrl = uploadedMain;
          previewImageUrl = uploadedPreview || uploadedMain;
        } else {
          await cleanup();
          return {
            ok: false,
            status: 422,
            code: 'PUBLIC_IMAGE_HOST_UNREACHABLE',
            error: options?.isDocumentFallbackHint
              ? isDevPreviewUrl
                ? 'ลิงก์โหมด Preview (ais-dev) ติดหน้ายืนยันตัวตน ทำให้เซิร์ฟเวอร์ LINE ไม่สามารถดึงไฟล์รูปภาพได้ (หากฝืนส่งรูปจะไม่แสดงในแชท) กรุณากด "ส่งเฉพาะการ์ดสรุป (LINE Flex) แทน" หรือใช้งานผ่านลิงก์สาธารณะหลัง Publish'
                : `เซิร์ฟเวอร์ LINE ไม่สามารถดึงรูปภาพจากลิงก์นี้ได้ (${probe.detail}) กรุณากด "ส่งเฉพาะการ์ดสรุป (LINE Flex) แทน" หรือตรวจสอบการเปิดสิทธิ์สาธารณะของแอป`
              : isDevPreviewUrl
                ? 'ลิงก์โหมด Preview (ais-dev) ติดหน้ายืนยันตัวตน ทำให้เซิร์ฟเวอร์ LINE ไม่สามารถดึงรูปภาพได้ กรุณาใช้งานผ่านลิงก์สาธารณะหลัง Publish หรือตั้งค่า IMGBB_API_KEY'
                : `เซิร์ฟเวอร์ LINE ไม่สามารถดึงรูปภาพจากลิงก์นี้ได้ (${probe.detail}) กรุณาตรวจสอบการเปิดสิทธิ์สาธารณะของแอป หรือตั้งค่า IMGBB_API_KEY`,
          };
        }
      }
    } else if (imgbbApiKey) {
      const uploadedMain = await uploadImageToImgbb(decodedMain.buffer, imgbbApiKey);
      const uploadedPreview = decodedPreview
        ? await uploadImageToImgbb(decodedPreview.buffer, imgbbApiKey)
        : uploadedMain;
      if (!uploadedMain) {
        return {
          ok: false,
          status: 502,
          code: 'PUBLIC_IMAGE_HOST_UNREACHABLE',
          error: options?.isDocumentFallbackHint
            ? 'ไม่สามารถอัปโหลดรูปภาพสำหรับส่งเข้า LINE OA ได้ กรุณาลองส่งเป็นการ์ด LINE Flex แทน'
            : 'ไม่สามารถอัปโหลดรูปภาพสำหรับส่งเข้า LINE OA ได้ กรุณาลองใหม่อีกครั้ง',
        };
      }
      originalContentUrl = uploadedMain;
      previewImageUrl = uploadedPreview || uploadedMain;
    }

    return {
      ok: true,
      originalContentUrl,
      previewImageUrl,
      sizeBytes: decodedMain.buffer.length,
      cleanup,
    };
  };

  // Protected: Send LINE Push Message to linked customer OR work group
  app.post('/api/line/send', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (!ctx.token) {
        res.status(400).json({
          ok: false,
          code: 'LINE_OA_NOT_CONFIGURED',
          error: 'ยังไม่ได้เชื่อมต่อ LINE OA ของคุณ กรุณากรอก Channel Access Token และ Channel Secret ในเมนูตั้งค่า LINE OA ก่อนใช้งาน',
        });
        return;
      }

      const body = (req.body || {}) as {
        targetId?: unknown;
        lineUserId?: unknown;
        messageType?: unknown;
        customText?: unknown;
        sendAsFlex?: unknown;
        details?: LineNotifyDetails;
      };

      const rawTarget =
        typeof body.targetId === 'string' && body.targetId.trim()
          ? body.targetId
          : body.lineUserId;

      if (!isValidLineTargetId(rawTarget)) {
        res.status(400).json({
          ok: false,
          error: 'ยังไม่ได้เลือกผู้รับหรือกลุ่ม LINE OA ปลายทาง หรือรหัสไม่ถูกต้อง',
        });
        return;
      }

      const targetId = rawTarget.trim();
      const messageType: LineNotifyType =
        body.messageType === 'payment_reminder' ||
        body.messageType === 'overdue_notice' ||
        body.messageType === 'approval' ||
        body.messageType === 'rejection' ||
        body.messageType === 'delivery' ||
        body.messageType === 'installment_quote' ||
        body.messageType === 'dv_request' ||
        body.messageType === 'daily_report' ||
        body.messageType === 'period_closing'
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

      const pushResult = await pushLineMessagesToTarget(ctx.token, targetId, messages);
      if (!pushResult.ok) {
        res.status(pushResult.status).json({
          ok: false,
          error: pushResult.error,
        });
        return;
      }

      console.log(`[line-send] Sent ${messageType} push message to ${targetId.slice(0, 6)}...`);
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
  app.post('/api/line/send-batch', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (!ctx.token) {
        res.status(400).json({
          ok: false,
          code: 'LINE_OA_NOT_CONFIGURED',
          error: 'ยังไม่ได้เชื่อมต่อ LINE OA ของคุณ กรุณากรอก Channel Access Token และ Channel Secret ในเมนูตั้งค่า LINE OA ก่อนใช้งาน',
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

        if (!isValidLineTargetId(rawUid)) {
          results.push({
            caseId,
            lineUserId: rawUid,
            ok: false,
            error: 'LINE Target ID ไม่ถูกต้อง',
          });
          continue;
        }

        const messageType: LineNotifyType =
          item.messageType === 'payment_reminder' ||
          item.messageType === 'overdue_notice' ||
          item.messageType === 'approval' ||
          item.messageType === 'rejection' ||
          item.messageType === 'delivery' ||
          item.messageType === 'installment_quote' ||
          item.messageType === 'dv_request' ||
          item.messageType === 'daily_report' ||
          item.messageType === 'period_closing'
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

        const pushRes = await pushLineMessagesToTarget(ctx.token, rawUid, messages);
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

    const sendImageBuffer = (buf: Buffer, ext: 'png' | 'jpg') => {
      res.setHeader('Content-Type', ext === 'jpg' ? 'image/jpeg' : 'image/png');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Content-Disposition', `inline; filename="${rawName}"`);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    };

    const cached = docImageMemoryCache.get(rawName);
    if (cached) {
      if (Date.now() - cached.createdAt <= DOC_IMAGE_TTL_MS) {
        sendImageBuffer(cached.buffer, cached.ext);
        return;
      }
      docImageMemoryCache.delete(rawName);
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
      const ext: 'png' | 'jpg' = rawName.endsWith('.jpg') ? 'jpg' : 'png';
      rememberDocImageInMemory(rawName, fileBuf, ext);
      sendImageBuffer(fileBuf, ext);
    } catch {
      res.status(404).json({ ok: false, error: 'Document image not found or expired' });
    }
  });

  // Protected: Upload generated document image & push image (+ optional Flex summary) to LINE OA (1:1 or Work Group)
  app.post('/api/line/send-document', lineAdminRateLimit, requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveLineContextForUser(req.firebaseUser!);
      if (!ctx.token) {
        res.status(400).json({
          ok: false,
          code: 'LINE_OA_NOT_CONFIGURED',
          error: 'ยังไม่ได้เชื่อมต่อ LINE OA ของคุณ กรุณากรอก Channel Access Token และ Channel Secret ในเมนูตั้งค่า LINE OA ก่อนใช้งาน',
        });
        return;
      }

      const body = (req.body || {}) as {
        targetId?: unknown;
        lineUserId?: unknown;
        docType?: unknown;
        imageBase64?: unknown;
        previewBase64?: unknown;
        customText?: unknown;
        attachSummaryCard?: unknown;
        sendSummaryOnly?: unknown;
        details?: LineNotifyDetails;
      };

      const rawTarget =
        typeof body.targetId === 'string' && body.targetId.trim()
          ? body.targetId
          : body.lineUserId;

      if (!isValidLineTargetId(rawTarget)) {
        res.status(400).json({
          ok: false,
          error: 'ยังไม่ได้เลือกผู้รับหรือกลุ่ม LINE OA ปลายทาง หรือรหัสไม่ถูกต้อง',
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

      const targetId = rawTarget.trim();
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
        const pushResult = await pushLineMessagesToTarget(ctx.token, targetId, [flexMsg]);
        if (!pushResult.ok) {
          res.status(pushResult.status).json({
            ok: false,
            error: pushResult.error,
          });
          return;
        }
        console.log(`[line-send-document] Sent ${docType} Flex summary to ${targetId.slice(0, 6)}...`);
        res.json({ ok: true });
        return;
      }

      const hosted = await hostLineImageForPush(req, body.imageBase64, body.previewBase64, {
        isDocumentFallbackHint: true,
      });
      if (!hosted.ok) {
        res.status(hosted.status).json({
          ok: false,
          ...(hosted.code ? { code: hosted.code } : {}),
          error: hosted.error,
        });
        return;
      }

      const messages: Array<Record<string, unknown>> = [
        {
          type: 'image',
          originalContentUrl: hosted.originalContentUrl,
          previewImageUrl: hosted.previewImageUrl,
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

      const pushResult = await pushLineMessagesToTarget(ctx.token, targetId, messages);
      if (!pushResult.ok) {
        await hosted.cleanup();
        res.status(pushResult.status).json({
          ok: false,
          error: pushResult.error,
        });
        return;
      }

      console.log(
        `[line-send-document] Sent ${docType} image (${Math.round(hosted.sizeBytes / 1024)}KB) to ${targetId.slice(0, 6)}...`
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
