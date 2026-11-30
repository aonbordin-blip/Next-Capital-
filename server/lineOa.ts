import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Express, NextFunction, Request, Response } from 'express';

const FIREBASE_PROJECT_ID = 'next-capital-28320';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const LINE_API_BASE = 'https://api.line.me/v2/bot';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CONTACTS_FILE_PATH = path.resolve(DATA_DIR, 'line-contacts.json');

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

export type LineNotifyType = 'payment_reminder' | 'approval' | 'delivery' | 'custom';

export interface LineNotifyDetails {
  customerName?: string;
  bikeModel?: string;
  dealerName?: string;
  installmentNo?: number;
  totalTerms?: number;
  dueDateText?: string;
  monthlyInstallment?: number;
  downAmount?: number;
  financeAmount?: number;
  approvalDateText?: string;
  deliveryDateText?: string;
  firstDueDateText?: string;
  isOverdue?: boolean;
  officerName?: string;
  officerPhone?: string;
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

// ============================================================================
// Persistent Confined Contact Store (.data/line-contacts.json)
// ============================================================================

let contactsLoaded = false;
let contactsCache: LineOaContactRecord[] = [];
let writeQueue: Promise<void> = Promise.resolve();

function ensureConfinedDataPath(targetFile: string): string {
  const resolved = path.resolve(targetFile);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Unsafe storage path');
  }
  return resolved;
}

async function loadContactsOnce(): Promise<LineOaContactRecord[]> {
  if (contactsLoaded) return contactsCache;
  try {
    const safePath = ensureConfinedDataPath(CONTACTS_FILE_PATH);
    const raw = await fs.promises.readFile(safePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      contactsCache = parsed
        .filter((item): item is LineOaContactRecord => Boolean(item && isValidLineUserId(item.userId)))
        .map((item) => ({
          userId: item.userId.trim(),
          displayName: cleanSingleLine(item.displayName, 120) || 'ลูกค้า LINE OA',
          ...(sanitizeLinePictureUrl(item.pictureUrl)
            ? { pictureUrl: sanitizeLinePictureUrl(item.pictureUrl) }
            : {}),
          ...(cleanSingleLine(item.statusMessage, 200)
            ? { statusMessage: cleanSingleLine(item.statusMessage, 200) }
            : {}),
          ...(cleanSingleLine(item.lastMessageText, 240)
            ? { lastMessageText: cleanSingleLine(item.lastMessageText, 240) }
            : {}),
          lastEventType: (
            item.lastEventType === 'follow' ||
            item.lastEventType === 'unfollow' ||
            item.lastEventType === 'manual'
              ? item.lastEventType
              : 'message'
          ) as LineOaContactRecord['lastEventType'],
          lastInteractionAt:
            typeof item.lastInteractionAt === 'number' && Number.isFinite(item.lastInteractionAt)
              ? item.lastInteractionAt
              : Date.now(),
          isFollowing: item.isFollowing !== false,
        }))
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

async function upsertContact(record: LineOaContactRecord): Promise<LineOaContactRecord[]> {
  writeQueue = writeQueue.then(async () => {
    const existing = await loadContactsOnce();
    const prev = existing.find((c) => c.userId === record.userId);
    const merged: LineOaContactRecord = {
      userId: record.userId,
      displayName: record.displayName || prev?.displayName || 'ลูกค้า LINE OA',
      pictureUrl: record.pictureUrl || prev?.pictureUrl,
      statusMessage: record.statusMessage ?? prev?.statusMessage,
      lastMessageText: record.lastMessageText ?? prev?.lastMessageText,
      lastEventType: record.lastEventType,
      lastInteractionAt: record.lastInteractionAt,
      isFollowing: record.isFollowing,
    };
    const filtered = existing.filter((c) => c.userId !== record.userId);
    contactsCache = [merged, ...filtered]
      .sort((a, b) => b.lastInteractionAt - a.lastInteractionAt)
      .slice(0, 500);
    await saveContactsAtomic(contactsCache);
  });
  await writeQueue;
  return contactsCache;
}

async function deleteContactById(userId: string): Promise<LineOaContactRecord[]> {
  writeQueue = writeQueue.then(async () => {
    const existing = await loadContactsOnce();
    contactsCache = existing.filter((c) => c.userId !== userId);
    await saveContactsAtomic(contactsCache);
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

  const allowedListRaw = (process.env.LINE_ALLOWED_ADMIN_EMAILS || '').trim();
  if (allowedListRaw) {
    const allowedEmails = allowedListRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowedEmails.length > 0 && !allowedEmails.includes(email)) {
      return null;
    }
  }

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

function buildLineFlexRow(label: string, value: string, valueColor = '#0F172A', bold = false) {
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    contents: [
      {
        type: 'text',
        text: label,
        color: '#64748B',
        size: 'xs',
        flex: 4,
        wrap: true,
      },
      {
        type: 'text',
        text: value || '-',
        color: valueColor,
        size: 'xs',
        weight: bold ? 'bold' : 'regular',
        flex: 6,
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
  const dealerName = cleanSingleLine(details.dealerName, 140);
  const officerName = cleanSingleLine(details.officerName, 100);
  const officerPhone = cleanSingleLine(details.officerPhone, 40);
  const monthlyStr = formatBahtNumber(details.monthlyInstallment);

  if (!sendAsFlex || messageType === 'custom') {
    const fallbackText =
      customText ||
      `สวัสดีคุณ ${customerName} แจ้งข้อมูลสัญญาเช่าซื้อรถจักรยานยนต์ ${bikeModel} จาก Next Capital`;
    return [
      {
        type: 'text',
        text: fallbackText.slice(0, 4500),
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
    const altText = `${headerBadge}: คุณ${customerName} งวดที่ ${instNo}/${totalTerms} ยอด ${monthlyStr} บาท (กำหนด ${dueDateText})`;

    const rows: Array<Record<string, unknown>> = [
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B'),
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
      ? `ผู้ดูแลเคส: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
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
    const financeStr = formatBahtNumber(details.financeAmount);
    const totalTerms =
      typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
        ? Math.max(1, Math.round(details.totalTerms))
        : 36;
    const approvalDateText = cleanSingleLine(details.approvalDateText, 80);
    const altText = `🎉 ยินดีด้วย! สินเชื่อรถจักรยานยนต์ของ คุณ${customerName} (${bikeModel}) ผ่านการอนุมัติแล้ว ค่างวด ${monthlyStr} บาท x ${totalTerms} งวด`;

    const rows: Array<Record<string, unknown>> = [
      buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
      buildLineFlexRow('ผลการพิจารณา', 'อนุมัติสินเชื่อแล้ว ✓', '#059669', true),
      buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
      ...(dealerName ? [buildLineFlexRow('ร้านตัวแทน', dealerName, '#334155')] : []),
      ...(details.downAmount !== undefined
        ? [buildLineFlexRow('เงินดาวน์', `${downStr} บาท`, '#334155')]
        : []),
      ...(details.financeAmount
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
      : 'สามารถติดต่อร้านตัวแทนเพื่อนัดวันรับรถได้เลยครับ/ค่ะ';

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

  // delivery notification
  const deliveryDateText = cleanSingleLine(details.deliveryDateText, 80) || '-';
  const firstDueDateText = cleanSingleLine(details.firstDueDateText, 80) || 'วันที่ 2 ของเดือน';
  const totalTerms =
    typeof details.totalTerms === 'number' && Number.isFinite(details.totalTerms)
      ? Math.max(1, Math.round(details.totalTerms))
      : 36;
  const altText = `🏍️ ข้อมูลการรับรถของ คุณ${customerName} (${bikeModel}) กำหนดชำระงวดแรก ${firstDueDateText} ค่างวด ${monthlyStr} บาท/เดือน`;

  const rows: Array<Record<string, unknown>> = [
    buildLineFlexRow('ลูกค้า', `คุณ${customerName}`, '#0F172A', true),
    buildLineFlexRow('รุ่นรถ', bikeModel, '#1E293B', true),
    buildLineFlexRow('วันที่รับรถ', deliveryDateText, '#0F766E', true),
    buildLineFlexRow('กำหนดชำระงวดแรก', firstDueDateText, '#0369A1', true),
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
              text: 'สรุปวันรับรถและตารางงวดแรก',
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
                ? `ผู้ดูแลเคส: ${officerName}${officerPhone ? ` (${officerPhone})` : ''}`
                : 'ขอบคุณที่ไว้วางใจ Next Capital ครับ/ค่ะ',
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
          res.status(401).json({ ok: false, error: 'Invalid LINE signature' });
          return;
        }

        let payload: { events?: unknown[] } = {};
        if (rawBuf.length > 0) {
          try {
            payload = JSON.parse(rawBuf.toString('utf8')) as { events?: unknown[] };
          } catch {
            res.status(400).json({ ok: false, error: 'Invalid JSON payload' });
            return;
          }
        }

        const events = Array.isArray(payload.events) ? payload.events : [];
        let processed = 0;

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

          if (ev.type === 'follow' || ev.type === 'message') {
            const profile = await fetchLineUserProfile(userId, token);
            let msgSummary = 'เพิ่มเพื่อน LINE OA';
            if (ev.type === 'message') {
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

        res.json({ ok: true, processed });
      } catch (err) {
        console.error('[line-webhook] Error:', err instanceof Error ? err.message : err);
        res.status(500).json({ ok: false, error: 'Webhook processing error' });
      }
    }
  );
}

export function registerLineApiRoutes(app: Express): void {
  // Public boolean status only (zero secrets, zero PII)
  app.get('/api/line/status', (_req, res) => {
    const { token, secret } = getLineSecrets();
    res.json({
      ok: true,
      hasToken: Boolean(token),
      hasSecret: Boolean(secret),
      configured: Boolean(token && secret),
      webhookPath: '/api/line/webhook',
    });
  });

  // Protected: List contacts captured by Webhook
  app.get('/api/line/contacts', requireVerifiedFirebaseUser, async (_req, res) => {
    try {
      const contacts = await loadContactsOnce();
      res.json({
        ok: true,
        contacts: [...contacts].sort((a, b) => b.lastInteractionAt - a.lastInteractionAt),
      });
    } catch (err) {
      console.error('[line-contacts] Read error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้' });
    }
  });

  // Protected: Lookup & add a LINE contact manually by userId
  app.post('/api/line/profile', requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน Settings > Secrets',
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
  app.delete('/api/line/contacts/:userId', requireVerifiedFirebaseUser, async (req, res) => {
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

  // Protected: Send LINE Push Message to linked customer
  app.post('/api/line/send', requireVerifiedFirebaseUser, async (req, res) => {
    try {
      const { token } = getLineSecrets();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน Settings > Secrets',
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
        body.messageType === 'approval' ||
        body.messageType === 'delivery'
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
        if (lineRes.status === 401) {
          readableThai =
            'LINE Channel Access Token ไม่ถูกต้องหรือหมดอายุ กรุณาอัปเดตใน Settings > Secrets';
        } else if (lineRes.status === 403) {
          readableThai =
            'ไม่สามารถส่งถึงลูกค้ารายนี้ได้ (ลูกค้าอาจบล็อก LINE OA หรือแพ็กเกจไม่รองรับ Push API)';
        } else if (lineRes.status === 429) {
          readableThai =
            'จำนวนข้อความฟรีรายเดือนของ LINE OA เต็มโควต้าแล้ว (Monthly Limit)';
        } else if (lineRes.status === 400) {
          readableThai = `รูปแบบข้อมูลส่ง LINE ไม่ถูกต้อง: ${lineErrMsg}`;
        }

        res.status(lineRes.status >= 400 && lineRes.status < 500 ? lineRes.status : 502).json({
          ok: false,
          error: readableThai,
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
}
