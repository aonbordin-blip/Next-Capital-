import { auth } from '../firebase';
import { SavedCaseRecord } from '../types';
import {
  calculateFirstPaymentDueDate,
  getCustomerDisplayName,
  updateCaseLineNotified,
} from './savedCasesStorage';

export type LineNotifyType = 'payment_reminder' | 'approval' | 'delivery' | 'custom';

export interface LineOaStatus {
  ok: boolean;
  hasToken: boolean;
  hasSecret: boolean;
  configured: boolean;
  webhookPath: string;
}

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

const THAI_SHORT_MONTHS = [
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

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('กรุณาเข้าสู่ระบบด้วย Google (ปุ่ม Cloud ด้านบน) ก่อนใช้งาน LINE OA');
  }
  const idToken = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

export function formatThaiDateLabelForLine(dateInput?: string | number): string {
  if (!dateInput) return '';
  let d: Date;
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    const [y, m, day] = dateInput.split('-').map(Number);
    d = new Date(y, m - 1, day);
  } else {
    d = new Date(dateInput);
  }
  if (isNaN(d.getTime())) return '';
  const day = d.getDate();
  const month = THAI_SHORT_MONTHS[d.getMonth()] || '';
  const thaiYear = d.getFullYear() + 543;
  return `${day} ${month} ${thaiYear}`;
}

export function buildLineNotifyDetailsFromCase(
  record: SavedCaseRecord,
  overrides?: Partial<LineNotifyDetails>
): LineNotifyDetails {
  const customerName = getCustomerDisplayName(record);
  const bikeModel =
    record.bikeModelName?.trim() ||
    (record.bikeModelCode ? `รุ่น ${record.bikeModelCode}` : 'รถจักรยานยนต์');
  const deliverySource = record.deliveryDate || record.createdAt;
  const firstDue = calculateFirstPaymentDueDate(deliverySource);
  const dueDay =
    typeof record.paymentDueDay === 'number' &&
    record.paymentDueDay >= 1 &&
    record.paymentDueDay <= 31
      ? record.paymentDueDay
      : firstDue.day;

  const firstDueDateText = `${dueDay} ${firstDue.monthName} ${firstDue.thaiYear}`;
  const approvalDateText = record.approvalDate
    ? formatThaiDateLabelForLine(record.approvalDate)
    : formatThaiDateLabelForLine(Date.now());
  const deliveryDateText = record.deliveryDate
    ? formatThaiDateLabelForLine(record.deliveryDate)
    : undefined;

  return {
    customerName,
    bikeModel,
    dealerName: record.dealerName?.trim() || undefined,
    totalTerms: record.term,
    monthlyInstallment: Math.round(record.snapshot?.monthlyInstallment || 0),
    downAmount: Math.round(record.snapshot?.downAmount || 0),
    financeAmount: Math.round(record.snapshot?.financeAmount || 0),
    approvalDateText: approvalDateText || undefined,
    deliveryDateText,
    firstDueDateText,
    dueDateText: firstDueDateText,
    officerName: record.officerName?.trim() || undefined,
    ...overrides,
  };
}

export function buildDefaultLineMessageText(
  messageType: LineNotifyType,
  details: LineNotifyDetails
): string {
  const name = details.customerName?.trim() || 'คุณลูกค้า';
  const bike = details.bikeModel?.trim() || 'รถจักรยานยนต์';
  const monthly = Math.round(details.monthlyInstallment || 0).toLocaleString('th-TH');
  const totalTerms = details.totalTerms || 36;

  if (messageType === 'payment_reminder') {
    const instNo = details.installmentNo || 1;
    const dueText = details.dueDateText || details.firstDueDateText || 'วันที่ 2 ของเดือน';
    if (details.isOverdue) {
      return `สวัสดีคุณ${name} แจ้งเตือนค่างวดรถจักรยานยนต์ ${bike} งวดที่ ${instNo}/${totalTerms} (ครบกำหนด ${dueText}) ยอดชำระ ${monthly} บาท หากชำระแล้วสามารถส่งสลิปทางแชทนี้ได้เลยครับ/ค่ะ`;
    }
    return `สวัสดีคุณ${name} แจ้งเตือนกำหนดชำระค่างวดรถจักรยานยนต์ ${bike} งวดที่ ${instNo}/${totalTerms} ครบกำหนดวันที่ ${dueText} ยอดชำระ ${monthly} บาท ขอบคุณครับ/ค่ะ`;
  }

  if (messageType === 'approval') {
    return `ยินดีด้วยคุณ${name}! สินเชื่อรถจักรยานยนต์ ${bike} ผ่านการอนุมัติเรียบร้อยแล้ว ค่างวด ${monthly} บาท/เดือน (${totalTerms} งวด) สามารถติดต่อร้านตัวแทนเพื่อนัดวันรับรถได้เลยครับ/ค่ะ`;
  }

  if (messageType === 'delivery') {
    const firstDue = details.firstDueDateText || details.dueDateText || 'วันที่ 2 ของเดือนถัดไป';
    return `แจ้งข้อมูลสัญญาและกำหนดชำระงวดแรก คุณ${name} (${bike}) เริ่มชำระงวดแรกวันที่ ${firstDue} ค่างวดเดือนละ ${monthly} บาท (${totalTerms} งวด) ขอบคุณที่ไว้วางใจ Next Capital ครับ/ค่ะ`;
  }

  return `สวัสดีคุณ${name} ติดต่อจากเจ้าหน้าที่ดูแลสินเชื่อ Next Capital เรื่องรถจักรยานยนต์ ${bike}`;
}

export async function fetchLineOaStatus(): Promise<LineOaStatus> {
  const res = await fetch('/api/line/status', { method: 'GET' });
  const data = (await res.json()) as LineOaStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data?.error || 'ไม่สามารถตรวจสอบสถานะ LINE OA ได้');
  }
  return data;
}

export async function fetchLineOaContacts(): Promise<LineOaContactRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/contacts', {
    method: 'GET',
    headers,
  });
  const data = (await res.json()) as {
    ok?: boolean;
    contacts?: LineOaContactRecord[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้');
  }
  return Array.isArray(data.contacts) ? data.contacts : [];
}

export async function lookupLineOaProfile(lineUserId: string): Promise<LineOaContactRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/profile', {
    method: 'POST',
    headers,
    body: JSON.stringify({ lineUserId: lineUserId.trim() }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    contact?: LineOaContactRecord;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.contact) {
    throw new Error(data?.error || 'ไม่พบข้อมูลบัญชี LINE นี้');
  }
  return data.contact;
}

export async function deleteLineOaContact(lineUserId: string): Promise<LineOaContactRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/line/contacts/${encodeURIComponent(lineUserId.trim())}`, {
    method: 'DELETE',
    headers,
  });
  const data = (await res.json()) as {
    ok?: boolean;
    contacts?: LineOaContactRecord[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถลบรายชื่อผู้ติดต่อ LINE ได้');
  }
  return Array.isArray(data.contacts) ? data.contacts : [];
}

export async function sendLineOaMessage(params: {
  lineUserId: string;
  messageType: LineNotifyType;
  customText?: string;
  sendAsFlex?: boolean;
  details?: LineNotifyDetails;
}): Promise<{ ok: boolean; error?: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/send', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      lineUserId: params.lineUserId.trim(),
      messageType: params.messageType,
      customText: params.customText,
      sendAsFlex: params.sendAsFlex,
      details: params.details,
    }),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    return {
      ok: false,
      error: data?.error || 'ส่งข้อความเข้า LINE OA ไม่สำเร็จ',
    };
  }
  return { ok: true };
}

export async function sendAutoApprovalLineNotification(record: SavedCaseRecord): Promise<{
  sent: boolean;
  skippedReason?: string;
  error?: string;
  updatedList?: SavedCaseRecord[];
}> {
  if (!record.lineUserId) {
    return { sent: false, skippedReason: 'no_line_link' };
  }
  if (!auth.currentUser) {
    return { sent: false, skippedReason: 'not_signed_in' };
  }

  try {
    const details = buildLineNotifyDetailsFromCase(record, {
      approvalDateText: formatThaiDateLabelForLine(record.approvalDate || Date.now()),
    });

    const result = await sendLineOaMessage({
      lineUserId: record.lineUserId,
      messageType: 'approval',
      sendAsFlex: true,
      details,
    });

    if (!result.ok) {
      return { sent: false, error: result.error };
    }

    const updatedList = updateCaseLineNotified(
      record.id,
      `แจ้งผลอนุมัติอัตโนมัติ (${details.bikeModel || 'สินเชื่อรถ'})`
    );
    return { sent: true, updatedList };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'ส่งแจ้งเตือน LINE OA ไม่สำเร็จ',
    };
  }
}
