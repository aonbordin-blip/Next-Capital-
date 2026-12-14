import { auth } from '../firebase';
import { cleanPlanNameForLine, INSURANCE_PLANS } from '../data/proposals';
import { getAllMotorcycleModels } from '../data/motorcycleModels';
import { SavedCaseRecord } from '../types';
import {
  calculateFirstPaymentDueDate,
  getCustomerDisplayName,
  updateCaseLineNotified,
} from './savedCasesStorage';
import {
  areLineContactListsEqual,
  areLineGroupListsEqual,
  clearLocalLineCaches,
  emitLineGroupsUpdated,
  getLocalDeletedLineContacts,
  getLocalDeletedLineGroups,
  getLocalLineContacts,
  getLocalLineGroups,
  isValidLineGroupOrRoomId,
  isValidLineTargetId,
  LineDeletedMap,
  markLocalLineContactDeleted,
  markLocalLineGroupDeleted,
  mergeDeletedGroupMaps,
  mergeDeletedMaps,
  mergeLineContactLists,
  mergeLineGroupLists,
  persistLocalDeletedLineContacts,
  persistLocalDeletedLineGroups,
  persistLocalLineContacts,
  persistLocalLineGroups,
} from './lineContactsStorage';
import {
  clearRtdbLineCaches,
  syncLineContactsWithRtdb,
  syncLineGroupsWithRtdb,
} from './cloudSync';

export { isValidLineGroupOrRoomId, isValidLineTargetId };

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

export const LINE_OA_CONFIG_CHANGED_EVENT = 'ncap-line-oa-config-changed';

export function emitLineOaConfigChanged(status?: LineOaStatus): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LINE_OA_CONFIG_CHANGED_EVENT, { detail: status }));
  }
}

export interface LineOaStatus {
  ok: boolean;
  hasToken: boolean;
  hasSecret: boolean;
  configured: boolean;
  webhookPath: string;
  authChecked?: boolean;
  isAdmin?: boolean;
  mode?: 'personal' | 'server_default' | 'unconfigured';
  hasPersonalConfig?: boolean;
  canUseServerDefault?: boolean;
  tokenHint?: string;
  botName?: string;
  botBasicId?: string;
  botPictureUrl?: string;
  lastWebhookReceivedAt?: number | null;
  webhookReceivedCount?: number;
  lastWebhookError?: string | null;
  cloudDbStatus?: 'unknown' | 'connected' | 'permission_denied' | 'error' | 'unavailable';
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

export interface RejectionReasonPreset {
  id: string;
  label: string;
  text: string;
  outcome: 'pending' | 'rejected';
}

export const REJECTION_REASON_PRESETS: RejectionReasonPreset[] = [
  {
    id: 'credit_history',
    label: 'ผลการตรวจสอบข้อมูลเครดิต',
    text: 'ผลการตรวจสอบข้อมูลเครดิตยังไม่ผ่านเกณฑ์การพิจารณาของบริษัทในขณะนี้',
    outcome: 'rejected',
  },
  {
    id: 'down_or_guarantor',
    label: 'แนะนำเพิ่มดาวน์ / ผู้กู้ร่วม',
    text: 'คุณสมบัติและสัดส่วนภาระผ่อนชำระยังไม่สอดคล้องกับเกณฑ์อนุมัติในรอบนี้ แนะนำพิจารณาเพิ่มเงินดาวน์ หรือเพิ่มเติมผู้ค้ำประกัน/ผู้กู้ร่วม เพื่อยื่นพิจารณาใหม่อีกครั้งครับ',
    outcome: 'pending',
  },
  {
    id: 'income_docs',
    label: 'ขอเอกสารรายได้เพิ่มเติม',
    text: 'เอกสารแสดงรายได้และการเดินบัญชียังไม่เพียงพอต่อการประเมินความสามารถในการผ่อนชำระ สามารถจัดเตรียมสลิปเงินเดือนหรือ Statement ย้อนหลังเพิ่มเติม เพื่อปรึกษาแนวทางยื่นใหม่ได้ครับ',
    outcome: 'pending',
  },
  {
    id: 'tenure',
    label: 'อายุงาน / อาชีพยังไม่ครบเกณฑ์',
    text: 'อายุงานหรือระยะเวลาการประกอบอาชีพในปัจจุบันยังไม่ครบตามเกณฑ์พิจารณาของบริษัท ยินดีดูแลและนัดหมายยื่นเอกสารใหม่อีกครั้งเมื่อครบกำหนดครับ',
    outcome: 'pending',
  },
  {
    id: 'vehicle_adjust',
    label: 'ปรับยอดจัด / รุ่นรถให้เหมาะสม',
    text: 'ยอดจัดสินเชื่อสำหรับรุ่นรถที่เลือกยังสูงกว่าวงเงินที่อนุมัติได้ในรอบนี้ สามารถปรึกษาเจ้าหน้าที่เพื่อปรับเงินดาวน์หรือเลือกรุ่นที่เหมาะสมเพิ่มเติมได้ครับ',
    outcome: 'pending',
  },
  {
    id: 'unreachable',
    label: 'ติดต่อยืนยันข้อมูลไม่สำเร็จ',
    text: 'เจ้าหน้าที่ไม่สามารถติดต่อผู้สมัครหรือผู้เกี่ยวข้องเพื่อยืนยันข้อมูลการเช่าซื้อได้ครบถ้วนภายในเวลาที่กำหนด หากสะดวกให้ตรวจสอบข้อมูลใหม่สามารถทักแชทแจ้งวันเวลาได้เลยครับ',
    outcome: 'pending',
  },
];

export function inferRejectionOutcome(details: Pick<LineNotifyDetails, 'rejectionOutcome' | 'rejectionReason'>): 'pending' | 'rejected' {
  if (details.rejectionOutcome === 'pending' || details.rejectionOutcome === 'rejected') {
    return details.rejectionOutcome;
  }
  const reason = (details.rejectionReason || '').trim();
  if (!reason) return 'rejected';
  const matchedPreset = REJECTION_REASON_PRESETS.find((p) => p.text === reason);
  if (matchedPreset) return matchedPreset.outcome;
  if (/(เพิ่มเงินดาวน์|ผู้ค้ำ|ผู้กู้ร่วม|เอกสารแสดงรายได้|สลิปเงินเดือน|Statement|อายุงาน|ปรับเงินดาวน์|เลือกรุ่นที่เหมาะสม|ไม่สามารถติดต่อผู้สมัคร|ยืนยันข้อมูล)/.test(reason)) {
    return 'pending';
  }
  return 'rejected';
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

let cachedNormalizedModels: Array<{
  code: string;
  price?: number;
  mName: string;
  mShort: string;
}> | null = null;

function getNormalizedModelsIndex() {
  if (!cachedNormalizedModels) {
    cachedNormalizedModels = getAllMotorcycleModels().map((m) => ({
      code: m.code,
      price: m.price,
      mName: m.name.toLowerCase().replace(/[\s\-_/().]+/g, ''),
      mShort: m.name
        .replace(/^(HONDA|YAMAHA|VESPA|LAMBRETTA|SUZUKI|KAWASAKI|GPX)\s+/i, '')
        .toLowerCase()
        .replace(/[\s\-_/().]+/g, ''),
    }));
  }
  return cachedNormalizedModels;
}

export function resolveCaseBikeModelCode(
  record: Pick<SavedCaseRecord, 'bikeModelCode' | 'bikeModelName' | 'vehiclePrice'>
): string | undefined {
  const direct = record.bikeModelCode?.trim();
  if (direct) return direct;

  const rawName = record.bikeModelName?.trim();
  if (!rawName) return undefined;

  const cleanName = rawName.toLowerCase().replace(/[\s\-_/().]+/g, '');
  if (!cleanName) return undefined;

  const models = getNormalizedModelsIndex();
  const candidates = models.filter(
    (m) =>
      m.mName === cleanName ||
      m.mShort === cleanName ||
      (cleanName.length >= 4 && (m.mName.includes(cleanName) || cleanName.includes(m.mShort)))
  );

  if (candidates.length === 1) {
    return candidates[0].code;
  }

  if (candidates.length > 1 && record.vehiclePrice > 0) {
    const priceMatch = candidates.find(
      (m) => typeof m.price === 'number' && Math.abs(m.price - record.vehiclePrice) <= 100
    );
    if (priceMatch) return priceMatch.code;
  }

  return undefined;
}

export function buildLineNotifyDetailsFromCase(
  record: SavedCaseRecord,
  overrides?: Partial<LineNotifyDetails>
): LineNotifyDetails {
  const customerName = getCustomerDisplayName(record);
  const resolvedCode = resolveCaseBikeModelCode(record);
  const bikeModel =
    record.bikeModelName?.trim() ||
    (resolvedCode ? `รุ่น ${resolvedCode}` : 'รถจักรยานยนต์');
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

  const vehicleFinanceOnly =
    record.vehiclePrice > 0
      ? Math.max(0, Math.round(record.vehiclePrice - (record.snapshot?.downAmount || 0)))
      : Math.round(record.snapshot?.financeAmount || 0);

  let insurancePlanName = 'ไม่รับประกันภัย';
  let insuranceTotalWithVat: number | undefined = undefined;
  if (
    record.insurancePlan &&
    record.insurancePlan !== 'none' &&
    INSURANCE_PLANS[record.insurancePlan]
  ) {
    const planDetail = INSURANCE_PLANS[record.insurancePlan];
    const yrs = record.insuranceYears || 1;
    const basePremium = planDetail.premiums[yrs] || 0;
    insurancePlanName = cleanPlanNameForLine(`${planDetail.name} (คุ้มครอง ${yrs} ปี)`);
    insuranceTotalWithVat = Math.round(basePremium * 1.07);
  }

  return {
    customerName,
    customerPhone: record.customerPhone?.trim() || undefined,
    bikeModel,
    bikeModelCode: resolvedCode,
    bikeColor: record.bikeColor?.trim() || undefined,
    dealerName: record.dealerName?.trim() || undefined,
    totalTerms: record.term,
    monthlyInstallment: Math.round(record.snapshot?.monthlyInstallment || 0),
    vehiclePrice: Math.round(record.vehiclePrice || 0),
    downAmount: Math.round(record.snapshot?.downAmount || 0),
    downPercent: record.snapshot?.downPercent,
    vehicleFinanceAmount: vehicleFinanceOnly,
    financeAmount: Math.round(record.snapshot?.financeAmount || 0),
    insurancePlanName,
    insuranceTotalWithVat,
    totalInterest: record.snapshot?.totalInterest,
    totalWithVat: record.snapshot?.totalWithVat,
    rateDisplayText: record.snapshot?.rateDisplayText
      ? record.snapshot.rateDisplayText
          .replace(/\s*\[\s*กำหนดเอง\s*\]/gi, '')
          .replace(/\s*\(\s*กำหนดเอง\s*\)/gi, '')
          .trim()
      : undefined,
    proposalCode: record.snapshot?.proposalCode || undefined,
    registrationFee: undefined,
    theftInsuranceFee: undefined,
    totalDriveAwayCost: undefined,
    approvalDateText,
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
  const bikeColor = details.bikeColor?.trim();
  const colorPart = bikeColor ? ` สี${bikeColor}` : '';
  const modelCode = details.bikeModelCode?.trim();
  const codePart = modelCode ? ` รหัสรุ่น ${modelCode}` : '';
  const monthly = Math.round(details.monthlyInstallment || 0).toLocaleString('th-TH');
  const totalTerms = details.totalTerms || 36;

  if (messageType === 'payment_reminder') {
    const instNo = details.installmentNo || 1;
    const dueText = details.dueDateText || details.firstDueDateText || 'วันที่ 2 ของเดือน';
    if (details.isOverdue) {
      return `สวัสดีคุณ${name} แจ้งเตือนค่างวดรถจักรยานยนต์ ${bike}${colorPart}${codePart} งวดที่ ${instNo}/${totalTerms} (ครบกำหนด ${dueText}) ยอดชำระ ${monthly} บาท หากชำระแล้วสามารถส่งสลิปทางแชทนี้ได้เลยครับ`;
    }
    return `สวัสดีคุณ${name} แจ้งเตือนกำหนดชำระค่างวดรถจักรยานยนต์ ${bike}${colorPart}${codePart} งวดที่ ${instNo}/${totalTerms} ครบกำหนดวันที่ ${dueText} ยอดชำระ ${monthly} บาท ขอบคุณครับ`;
  }

  if (messageType === 'overdue_notice') {
    const instNo = details.installmentNo || 1;
    const dueText = details.dueDateText || details.firstDueDateText || 'วันที่ 2 ของเดือน';
    const overdueDaysVal =
      typeof details.overdueDays === 'number' && Number.isFinite(details.overdueDays) && details.overdueDays > 0
        ? Math.round(details.overdueDays)
        : 0;
    return [
      `เรียนคุณ${name} ขอแจ้งเตือนค่างวดรถจักรยานยนต์เกินกำหนดชำระครับ`,
      `• รุ่นรถ: ${bike}${codePart}`,
      ...(bikeColor ? [`• สีรถ: ${bikeColor}`] : []),
      `• งวดที่ค้างชำระ: งวดที่ ${instNo}/${totalTerms}`,
      `• กำหนดชำระเดิม: ${dueText}`,
      ...(overdueDaysVal > 0 ? [`• เกินกำหนดชำระ: ${overdueDaysVal} วัน`] : []),
      `• ยอดชำระค่างวด: ${monthly} บาท`,
      `รบกวนดำเนินการชำระยอดค่างวดดังกล่าวโดยเร็ว และส่งสลิปยืนยันการชำระกลับทางแชทนี้ได้เลยครับ หากชำระแล้วต้องขออภัยและรบกวนส่งหลักฐานเพื่ออัปเดตยอด ขอบคุณครับ`,
    ].join('\n');
  }

  if (messageType === 'approval') {
    return `ยินดีด้วยคุณ${name}! สินเชื่อรถจักรยานยนต์ ${bike}${colorPart}${codePart} ผ่านการอนุมัติเรียบร้อยแล้ว ค่างวด ${monthly} บาท/เดือน (${totalTerms} งวด) สามารถติดต่อร้านตัวแทนเพื่อนัดวันรับรถได้เลยครับ`;
  }

  if (messageType === 'rejection') {
    const outcome = inferRejectionOutcome(details);
    const reasonText =
      details.rejectionReason?.trim() ||
      'ผลการตรวจสอบข้อมูลเครดิตยังไม่ผ่านเกณฑ์การพิจารณาของบริษัทในขณะนี้';
    if (outcome === 'pending') {
      return `เรียนคุณ${name} ขอแจ้งผลการพิจารณาสินเชื่อรถจักรยานยนต์ ${bike}${colorPart}${codePart} ขณะนี้อยู่ระหว่างรอการพิจารณาเพิ่มเติมครับ\nเงื่อนไข/แนวทาง: ${reasonText}\nหากต้องการปรึกษาหรือส่งเอกสารเพิ่มเติมสามารถทักแชทสอบถามเจ้าหน้าที่ได้ตลอดครับ`;
    }
    return `เรียนคุณ${name} ขอแจ้งผลการพิจารณาสินเชื่อรถจักรยานยนต์ ${bike}${colorPart}${codePart} ยังไม่ผ่านการอนุมัติครับ\nเหตุผล/แนวทาง: ${reasonText}\nขอขอบคุณที่ไว้วางใจ Next Capital หากต้องการปรึกษาแนวทางยื่นพิจารณาใหม่สามารถทักแชทสอบถามเจ้าหน้าที่ได้ตลอดครับ`;
  }

  if (messageType === 'installment_quote') {
    const insName = details.insurancePlanName?.trim();
    const insPart = insName ? ` | ประกัน: ${insName}` : '';
    return `สวัสดีคุณ${name} ส่งรายละเอียดสรุปค่างวดรถจักรยานยนต์ ${bike}${colorPart}${codePart} ค่างวด ${monthly} บาท/เดือน (${totalTerms} งวด)${insPart} ครับ`;
  }

  if (messageType === 'delivery') {
    const firstDue = details.firstDueDateText || details.dueDateText || 'วันที่ 2 ของเดือนถัดไป';
    return `แจ้งข้อมูลสัญญาและกำหนดชำระงวดแรก คุณ${name} (${bike}${colorPart}${codePart}) เริ่มชำระงวดแรกวันที่ ${firstDue} ค่างวดเดือนละ ${monthly} บาท (${totalTerms} งวด) ขอบคุณที่ไว้วางใจ Next Capital ครับ`;
  }

  if (messageType === 'dv_request') {
    const dvTopicsList = Array.isArray(details.dvTopics)
      ? details.dvTopics.map((t) => t.trim()).filter(Boolean)
      : [];
    const dvTopicsBlock =
      dvTopicsList.length <= 1
        ? `📌 หัวข้อ : ${dvTopicsList[0] || '-'}`
        : ['📌 หัวข้อ :', ...dvTopicsList.map((t) => `  • ${t}`)].join('\n');
    const dvDownText =
      details.dvDownPaymentText?.trim() ||
      (details.downAmount !== undefined
        ? `${Math.round(details.downAmount).toLocaleString('th-TH')} บาท`
        : '-');
    const dvRemarkText = details.dvRemark?.trim() || '';
    return [
      '📋 ขออนุมัติเคส DV',
      '━━━━━━━━━━━━━━━━━━━━',
      `👤 ชื่อลูกค้า : ${name}`,
      `🛡️ NCB : ${details.dvNcb?.trim() || 'Normal'}`,
      `🏪 Dealer : ${details.dealerName?.trim() || '-'}`,
      dvTopicsBlock,
      '──────────────',
      '🏍️ ข้อมูลรถ & เงินดาวน์',
      `• รุ่นรถ : ${bike}`,
      `• รหัสรุ่นรถ : ${modelCode || '-'}`,
      `• สีรถ : ${bikeColor || '-'}`,
      `• เงินดาวน์ : ${dvDownText}`,
      '──────────────',
      '💼 ข้อมูลอาชีพ & การเงิน',
      `• อาชีพ : ${details.dvOccupation?.trim() || '-'}`,
      `• รายได้ : ${details.dvIncome?.trim() || '-'}`,
      `• เอกสารการเงิน : ${details.dvFinancialDocs?.trim() || '-'}`,
      '──────────────',
      dvRemarkText
        ? dvRemarkText.includes('\n')
          ? `📝 หมายเหตุ :\n${dvRemarkText}`
          : `📝 หมายเหตุ : ${dvRemarkText}`
        : '📝 หมายเหตุ : -',
      '━━━━━━━━━━━━━━━━━━━━',
      `👨‍💼 CK : ${details.dvCk?.trim() || details.officerName?.trim() || '-'}`,
      `📊 YOD1-9% : ${details.dvYodRate?.trim() || '-'}`,
    ].join('\n');
  }

  if (messageType === 'daily_report') {
    const dealers = Array.isArray(details.dailyDealers) ? details.dailyDealers : [];
    const totalCases =
      typeof details.dailyTotalCases === 'number' && Number.isFinite(details.dailyTotalCases)
        ? Math.max(0, Math.round(details.dailyTotalCases))
        : dealers.reduce((sum, d) => sum + (d.subtotal || 0), 0);
    return [
      `📊 รายงานประจำวันยอดเคสไฟแนนซ์ (${details.dailyReportDateText?.trim() || '-'})`,
      ...(details.officerName?.trim() ? [`👤 ผู้รายงาน: ${details.officerName.trim()}`] : []),
      '────────────────────',
      ...dealers.flatMap((d) => [
        `📍 ${d.dealerName} (รวม ${d.subtotal ?? 0} เคส)`,
        ...d.finances.map((f) => `• ${f.name} = ${f.count}`),
      ]),
      `📊 รวมทั้งหมด: ${totalCases} เคส`,
    ].join('\n');
  }

  if (messageType === 'period_closing') {
    const pendingNames = Array.isArray(details.closingPendingNames)
      ? details.closingPendingNames.map((n) => n.trim()).filter(Boolean)
      : [];
    return [
      `📊 สรุปปิดยอด ${details.closingPeriodLabel?.trim() || '-'}`,
      `👨‍💼 เจ้าหน้าที่: ${details.closingOfficerTag?.trim() || details.officerName?.trim() || '-'}`,
      `✅ Approve: ${details.closingApproveCount ?? 0} เคส`,
      `🏍️ รับรถแล้ว: ${details.closingDeliveredCount ?? 0} คัน`,
      `⏳ ยกยอด: ${details.closingPendingCount ?? pendingNames.length} คัน`,
      ...(pendingNames.length > 0
        ? [`📋 รายชื่อยกยอด (${pendingNames.length} ราย):`, ...pendingNames.map((n, i) => `${i + 1}. ${n}`)]
        : ['🎉 รับรถครบแล้ว ไม่มีเคสยกยอด']),
    ].join('\n');
  }

  return `สวัสดีคุณ${name} ติดต่อจากเจ้าหน้าที่ดูแลสินเชื่อ Next Capital เรื่องรถจักรยานยนต์ ${bike}${colorPart}${codePart} ครับ`;
}

export async function fetchLineOaStatus(): Promise<LineOaStatus> {
  const headers: Record<string, string> = {};
  const user = auth.currentUser;
  if (user) {
    try {
      const idToken = await user.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    } catch {
      // fallback to unauthenticated status check
    }
  }
  const res = await fetch('/api/line/status', {
    method: 'GET',
    headers,
  });
  const data = (await res.json()) as LineOaStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data?.error || 'ไม่สามารถตรวจสอบสถานะ LINE OA ได้');
  }
  return data;
}

export async function savePersonalLineOaConfig(params: {
  channelAccessToken: string;
  channelSecret: string;
  previousStatus?: LineOaStatus | null;
}): Promise<LineOaStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/my-oa', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      channelAccessToken: params.channelAccessToken.trim(),
      channelSecret: params.channelSecret.trim(),
    }),
  });
  const data = (await res.json()) as LineOaStatus & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถบันทึกการตั้งค่า LINE OA ส่วนตัวได้');
  }

  const prev = params.previousStatus;
  const botOrModeChanged =
    !prev ||
    prev.mode !== data.mode ||
    (prev.botBasicId && data.botBasicId && prev.botBasicId !== data.botBasicId) ||
    (prev.botName && data.botName && prev.botName !== data.botName) ||
    (prev.webhookPath && data.webhookPath && prev.webhookPath !== data.webhookPath);

  if (botOrModeChanged) {
    clearLocalLineCaches();
    if (auth.currentUser && auth.currentUser.emailVerified) {
      await clearRtdbLineCaches(auth.currentUser);
    }
  }
  emitLineOaConfigChanged(data);
  return data;
}

export async function rotatePersonalLineOaWebhook(): Promise<LineOaStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/my-oa/rotate-webhook', {
    method: 'POST',
    headers,
  });
  const data = (await res.json()) as LineOaStatus & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถรีเซ็ตลิงก์ Webhook ได้');
  }
  emitLineOaConfigChanged(data);
  return data;
}

export async function deletePersonalLineOaConfig(): Promise<LineOaStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/my-oa', {
    method: 'DELETE',
    headers,
  });
  const data = (await res.json()) as LineOaStatus & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถยกเลิกการเชื่อมต่อ LINE OA ส่วนตัวได้');
  }
  clearLocalLineCaches();
  if (auth.currentUser && auth.currentUser.emailVerified) {
    await clearRtdbLineCaches(auth.currentUser);
  }
  emitLineOaConfigChanged(data);
  return data;
}

export function filterUnlinkedLineContacts(
  serverContacts: LineOaContactRecord[],
  linkedCaseMap: Map<string, SavedCaseRecord>
): LineOaContactRecord[] {
  const byId = new Map<string, LineOaContactRecord>();
  for (const c of serverContacts) {
    if (c && c.userId && !linkedCaseMap.has(c.userId)) {
      byId.set(c.userId, c);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.lastInteractionAt - a.lastInteractionAt);
}

let lastFollowersApiSupported: boolean | null = null;

export function getLastFollowersApiSupported(): boolean | null {
  return lastFollowersApiSupported;
}

async function pushContactsToServerCache(
  headers: Record<string, string>,
  contacts: LineOaContactRecord[],
  deletedIds: LineDeletedMap
): Promise<LineOaContactRecord[] | null> {
  try {
    const res = await fetch('/api/line/contacts/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({ contacts, deletedIds }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      contacts?: LineOaContactRecord[];
      followersApiSupported?: boolean | null;
    };
    if (typeof data.followersApiSupported === 'boolean' || data.followersApiSupported === null) {
      lastFollowersApiSupported = data.followersApiSupported;
    }
    return data.ok && Array.isArray(data.contacts) ? data.contacts : null;
  } catch {
    return null;
  }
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
    deletedIds?: LineDeletedMap;
    followersApiSupported?: boolean | null;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้');
  }

  if (typeof data.followersApiSupported === 'boolean' || data.followersApiSupported === null) {
    lastFollowersApiSupported = data.followersApiSupported;
  }

  const serverContacts = Array.isArray(data.contacts) ? data.contacts : [];
  const serverDeleted = data.deletedIds || {};
  const currentUser = auth.currentUser;

  let mergedContacts: LineOaContactRecord[];
  let mergedDeleted: LineDeletedMap;

  if (currentUser && currentUser.emailVerified) {
    const rtdbSynced = await syncLineContactsWithRtdb(currentUser, serverContacts, serverDeleted);
    mergedContacts = rtdbSynced.contacts;
    mergedDeleted = rtdbSynced.deletedMap;
  } else {
    mergedDeleted = mergeDeletedMaps(getLocalDeletedLineContacts(), serverDeleted);
    mergedContacts = mergeLineContactLists([getLocalLineContacts(), serverContacts], mergedDeleted);
    persistLocalDeletedLineContacts(mergedDeleted);
    persistLocalLineContacts(mergedContacts);
  }

  // Re-hydrate server cache cleanly if Cloud Run container restarted or lagged behind Firebase/local cache
  const serverNeedsHydration =
    !areLineContactListsEqual(serverContacts, mergedContacts) ||
    Object.keys(mergedDeleted).some((uid) => (serverDeleted[uid] || 0) < mergedDeleted[uid]);

  if (serverNeedsHydration && (mergedContacts.length > 0 || Object.keys(mergedDeleted).length > 0)) {
    const syncedBack = await pushContactsToServerCache(headers, mergedContacts, mergedDeleted);
    if (syncedBack && syncedBack.length > 0) {
      mergedContacts = syncedBack;
      if (currentUser && currentUser.emailVerified) {
        const finalSync = await syncLineContactsWithRtdb(currentUser, syncedBack, mergedDeleted);
        mergedContacts = finalSync.contacts;
      } else {
        persistLocalLineContacts(syncedBack);
      }
    }
  }

  return mergedContacts;
}

export async function syncLineOaFollowers(): Promise<{
  followersApiSupported: boolean;
  addedCount: number;
  totalFollowers: number;
  contacts: LineOaContactRecord[];
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/sync-followers', {
    method: 'POST',
    headers,
  });
  const data = (await res.json()) as {
    ok?: boolean;
    followersApiSupported?: boolean;
    addedCount?: number;
    totalFollowers?: number;
    contacts?: LineOaContactRecord[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถซิงค์รายชื่อผู้ติดตาม LINE OA ได้');
  }

  const supported = Boolean(data.followersApiSupported);
  lastFollowersApiSupported = supported;

  const serverContacts = Array.isArray(data.contacts) ? data.contacts : [];
  const currentUser = auth.currentUser;
  let finalContacts = serverContacts;

  if (currentUser && currentUser.emailVerified) {
    const synced = await syncLineContactsWithRtdb(currentUser, serverContacts);
    finalContacts = synced.contacts;
    if (!areLineContactListsEqual(serverContacts, finalContacts)) {
      await pushContactsToServerCache(headers, finalContacts, synced.deletedMap);
    }
  } else {
    finalContacts = mergeLineContactLists(
      [getLocalLineContacts(), serverContacts],
      getLocalDeletedLineContacts()
    );
    persistLocalLineContacts(finalContacts);
  }

  return {
    followersApiSupported: supported,
    addedCount: Number(data.addedCount) || 0,
    totalFollowers: Number(data.totalFollowers) || 0,
    contacts: finalContacts,
  };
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

  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    await syncLineContactsWithRtdb(currentUser, [data.contact]);
  } else {
    const merged = mergeLineContactLists(
      [getLocalLineContacts(), [data.contact]],
      getLocalDeletedLineContacts()
    );
    persistLocalLineContacts(merged);
  }

  return data.contact;
}

export async function deleteLineOaContact(lineUserId: string): Promise<LineOaContactRecord[]> {
  const cleanId = lineUserId.trim();
  const nextDeleted = markLocalLineContactDeleted(cleanId, Date.now());
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/line/contacts/${encodeURIComponent(cleanId)}`, {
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

  const serverContacts = Array.isArray(data.contacts) ? data.contacts : [];
  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    const synced = await syncLineContactsWithRtdb(currentUser, serverContacts, nextDeleted, {
      authoritative: true,
    });
    return synced.contacts;
  }

  const merged = mergeLineContactLists([getLocalLineContacts(), serverContacts], nextDeleted);
  persistLocalLineContacts(merged);
  return merged;
}

async function pushGroupsToServerCache(
  headers: Record<string, string>,
  groups: LineOaGroupRecord[],
  deletedIds: LineDeletedMap
): Promise<LineOaGroupRecord[] | null> {
  try {
    const res = await fetch('/api/line/groups/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({ groups, deletedIds }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      groups?: LineOaGroupRecord[];
    };
    return data.ok && Array.isArray(data.groups) ? data.groups : null;
  } catch {
    return null;
  }
}

export async function fetchLineOaGroups(): Promise<LineOaGroupRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/groups', {
    method: 'GET',
    headers,
  });
  const data = (await res.json()) as {
    ok?: boolean;
    groups?: LineOaGroupRecord[];
    deletedIds?: LineDeletedMap;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถโหลดรายชื่อกลุ่มงาน LINE OA ได้');
  }

  const serverGroups = Array.isArray(data.groups) ? data.groups : [];
  const serverDeleted = data.deletedIds || {};
  const currentUser = auth.currentUser;

  let mergedGroups: LineOaGroupRecord[];
  let mergedDeleted: LineDeletedMap;

  if (currentUser && currentUser.emailVerified) {
    const rtdbSynced = await syncLineGroupsWithRtdb(currentUser, serverGroups, serverDeleted);
    mergedGroups = rtdbSynced.groups;
    mergedDeleted = rtdbSynced.deletedMap;
  } else {
    mergedDeleted = mergeDeletedGroupMaps(getLocalDeletedLineGroups(), serverDeleted);
    mergedGroups = mergeLineGroupLists([getLocalLineGroups(), serverGroups], mergedDeleted);
    persistLocalDeletedLineGroups(mergedDeleted);
    persistLocalLineGroups(mergedGroups);
    emitLineGroupsUpdated(mergedGroups);
  }

  const serverNeedsHydration =
    !areLineGroupListsEqual(serverGroups, mergedGroups) ||
    Object.keys(mergedDeleted).some((gid) => (serverDeleted[gid] || 0) < mergedDeleted[gid]);

  if (serverNeedsHydration && (mergedGroups.length > 0 || Object.keys(mergedDeleted).length > 0)) {
    const syncedBack = await pushGroupsToServerCache(headers, mergedGroups, mergedDeleted);
    if (syncedBack && syncedBack.length > 0) {
      mergedGroups = syncedBack;
      if (currentUser && currentUser.emailVerified) {
        const finalSync = await syncLineGroupsWithRtdb(currentUser, syncedBack, mergedDeleted);
        mergedGroups = finalSync.groups;
      } else {
        persistLocalLineGroups(syncedBack);
        emitLineGroupsUpdated(syncedBack);
      }
    }
  }

  return mergedGroups;
}

export async function lookupLineOaGroup(
  groupId: string,
  customAlias?: string
): Promise<LineOaGroupRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/groups/lookup', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      groupId: groupId.trim(),
      ...(customAlias?.trim() ? { customAlias: customAlias.trim() } : {}),
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    group?: LineOaGroupRecord;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.group) {
    throw new Error(data?.error || 'ไม่พบข้อมูลกลุ่ม LINE นี้');
  }

  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    await syncLineGroupsWithRtdb(currentUser, [data.group]);
  } else {
    const merged = mergeLineGroupLists(
      [getLocalLineGroups(), [data.group]],
      getLocalDeletedLineGroups()
    );
    persistLocalLineGroups(merged);
    emitLineGroupsUpdated(merged);
  }

  return data.group;
}

export async function updateLineOaGroupAlias(
  groupId: string,
  customAlias: string
): Promise<{ group: LineOaGroupRecord; groups: LineOaGroupRecord[] }> {
  const cleanId = groupId.trim();
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/line/groups/${encodeURIComponent(cleanId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ customAlias: customAlias.trim() }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    group?: LineOaGroupRecord;
    groups?: LineOaGroupRecord[];
    error?: string;
  };
  if (!res.ok || !data.ok || !data.group) {
    throw new Error(data?.error || 'ไม่สามารถแก้ไขชื่อเล่นกลุ่มงานได้');
  }

  const serverGroups = Array.isArray(data.groups) ? data.groups : [data.group];
  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    const synced = await syncLineGroupsWithRtdb(currentUser, serverGroups, undefined, {
      authoritative: true,
    });
    return { group: data.group, groups: synced.groups };
  }

  const persisted = persistLocalLineGroups(serverGroups);
  emitLineGroupsUpdated(persisted);
  return { group: data.group, groups: persisted };
}

export async function refreshLineOaGroupSummary(
  groupId: string
): Promise<{ group: LineOaGroupRecord; groups: LineOaGroupRecord[] }> {
  const cleanId = groupId.trim();
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/line/groups/${encodeURIComponent(cleanId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ refreshSummary: true }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    group?: LineOaGroupRecord;
    groups?: LineOaGroupRecord[];
    error?: string;
  };
  if (!res.ok || !data.ok || !data.group) {
    throw new Error(data?.error || 'ไม่สามารถอัปเดตข้อมูลกลุ่มงานได้');
  }

  const serverGroups = Array.isArray(data.groups) ? data.groups : [data.group];
  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    const synced = await syncLineGroupsWithRtdb(currentUser, serverGroups, undefined, {
      authoritative: true,
    });
    return { group: data.group, groups: synced.groups };
  }

  const persisted = persistLocalLineGroups(serverGroups);
  emitLineGroupsUpdated(persisted);
  return { group: data.group, groups: persisted };
}

export async function deleteLineOaGroup(groupId: string): Promise<LineOaGroupRecord[]> {
  const cleanId = groupId.trim();
  const nextDeleted = markLocalLineGroupDeleted(cleanId, Date.now());
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/line/groups/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
    headers,
  });
  const data = (await res.json()) as {
    ok?: boolean;
    groups?: LineOaGroupRecord[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data?.error || 'ไม่สามารถลบกลุ่มงาน LINE ได้');
  }

  const serverGroups = Array.isArray(data.groups) ? data.groups : [];
  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    const synced = await syncLineGroupsWithRtdb(currentUser, serverGroups, nextDeleted, {
      authoritative: true,
    });
    return synced.groups;
  }

  const merged = mergeLineGroupLists([getLocalLineGroups(), serverGroups], nextDeleted);
  persistLocalLineGroups(merged);
  emitLineGroupsUpdated(merged);
  return merged;
}

export async function sendLineOaMessage(params: {
  targetId?: string;
  lineUserId?: string;
  messageType: LineNotifyType;
  customText?: string;
  sendAsFlex?: boolean;
  details?: LineNotifyDetails;
}): Promise<{ ok: boolean; error?: string }> {
  const effectiveTarget = (params.targetId || params.lineUserId || '').trim();
  const headers = await getAuthHeaders();
  const res = await fetch('/api/line/send', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: effectiveTarget,
      lineUserId: effectiveTarget,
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

export interface LineBatchSendItem {
  caseId: string;
  targetId?: string;
  lineUserId: string;
  messageType: LineNotifyType;
  customText?: string;
  sendAsFlex?: boolean;
  details?: LineNotifyDetails;
}

export interface LineBatchSendResultItem {
  caseId: string;
  lineUserId: string;
  ok: boolean;
  error?: string;
}

export interface LineBatchSendResponse {
  ok: boolean;
  total: number;
  sentCount: number;
  failedCount: number;
  results: LineBatchSendResultItem[];
  error?: string;
}

export async function sendLineOaBatchMessages(
  items: LineBatchSendItem[]
): Promise<LineBatchSendResponse> {
  if (items.length === 0) {
    return {
      ok: false,
      total: 0,
      sentCount: 0,
      failedCount: 0,
      results: [],
      error: 'กรุณาเลือกลูกค้าอย่างน้อย 1 ราย',
    };
  }

  const headers = await getAuthHeaders();
  const allResults: LineBatchSendResultItem[] = [];
  const CHUNK_SIZE = 50;

  for (let start = 0; start < items.length; start += CHUNK_SIZE) {
    const chunk = items.slice(start, start + CHUNK_SIZE).map((item) => ({
      caseId: item.caseId,
      lineUserId: item.lineUserId.trim(),
      messageType: item.messageType,
      customText: item.customText,
      sendAsFlex: item.sendAsFlex,
      details: item.details,
    }));

    const res = await fetch('/api/line/send-batch', {
      method: 'POST',
      headers,
      body: JSON.stringify({ items: chunk }),
    });

    const data = (await res.json()) as Partial<LineBatchSendResponse>;
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        total: items.length,
        sentCount: allResults.filter((r) => r.ok).length,
        failedCount: items.length - allResults.filter((r) => r.ok).length,
        results: allResults,
        error: data?.error || 'ส่งข้อความแจ้งเตือนกลุ่มเข้า LINE OA ไม่สำเร็จ',
      };
    }

    if (Array.isArray(data.results)) {
      allResults.push(...data.results);
    }
  }

  const sentCount = allResults.filter((r) => r.ok).length;
  return {
    ok: true,
    total: allResults.length,
    sentCount,
    failedCount: allResults.length - sentCount,
    results: allResults,
  };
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

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
      }
    };
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.readAsDataURL(blob);
  });
}

function renderBlobToScaledJpegDataUrl(
  blob: Blob,
  maxWidth: number,
  quality: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('ไม่สามารถสร้างภาพตัวอย่างได้'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('ไม่สามารถประมวลผลรูปภาพเอกสารได้'));
    };
    img.src = url;
  });
}

export async function prepareDocumentImagePayloads(blob: Blob): Promise<{
  imageBase64: string;
  previewBase64?: string;
}> {
  let imageBase64 = await readBlobAsDataUrl(blob);
  // If PNG exceeds 4.5MB, convert main image to high-resolution JPEG so JSON upload stays crisp and fast
  if (blob.size > 4.5 * 1024 * 1024) {
    imageBase64 = await renderBlobToScaledJpegDataUrl(blob, 1560, 0.92);
  }

  // LINE Push API requires previewImageUrl <= 1MB; always produce a lightweight JPEG preview for PNGs or >300KB images
  let previewBase64: string | undefined;
  const approxMainBytes = Math.floor((imageBase64.length * 3) / 4);
  if (blob.type !== 'image/jpeg' || approxMainBytes > 300 * 1024) {
    previewBase64 = await renderBlobToScaledJpegDataUrl(blob, 960, 0.84);
  }

  return { imageBase64, previewBase64 };
}

export function buildDefaultDocumentNoteText(
  docType: LineDocumentType,
  details: LineNotifyDetails
): string {
  const name = details.customerName?.trim() || 'คุณลูกค้า';
  const bike = details.bikeModel?.trim() || 'รถจักรยานยนต์';
  const bikeColor = details.bikeColor?.trim();
  const colorPart = bikeColor ? ` สี${bikeColor}` : '';
  const modelCode = details.bikeModelCode?.trim();
  const codePart = modelCode ? ` รหัสรุ่น ${modelCode}` : '';
  if (docType === 'approval_cert') {
    return `สวัสดีคุณ${name} ส่งเอกสารใบแจ้งผลการอนุมัติสินเชื่อ (เบื้องต้น) สำหรับรถ ${bike}${colorPart}${codePart} ให้ครับ`;
  }
  if (docType === 'quotation') {
    return `สวัสดีคุณ${name} ส่งใบเสนอราคาเช่าซื้อรถจักรยานยนต์ ${bike}${colorPart}${codePart} ให้พิจารณาครับ`;
  }
  return `สวัสดีคุณ${name} ส่งเอกสารรายละเอียดแผนความคุ้มครองประกันภัยอุบัติเหตุ PA สำหรับรถ ${bike}${colorPart}${codePart} ให้ครับ`;
}

export async function sendLineOaDocumentImage(params: {
  targetId?: string;
  lineUserId?: string;
  docType: LineDocumentType;
  imageBlob?: Blob | null;
  customText?: string;
  attachSummaryCard?: boolean;
  sendSummaryOnly?: boolean;
  details?: LineNotifyDetails;
}): Promise<{ ok: boolean; error?: string; code?: string }> {
  const effectiveTarget = (params.targetId || params.lineUserId || '').trim();
  const headers = await getAuthHeaders();

  let imageBase64: string | undefined;
  let previewBase64: string | undefined;

  if (!params.sendSummaryOnly) {
    if (!params.imageBlob) {
      return { ok: false, error: 'ไม่พบไฟล์รูปภาพเอกสารสำหรับส่ง' };
    }
    const prepared = await prepareDocumentImagePayloads(params.imageBlob);
    imageBase64 = prepared.imageBase64;
    previewBase64 = prepared.previewBase64;
  }

  const res = await fetch('/api/line/send-document', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: effectiveTarget,
      lineUserId: effectiveTarget,
      docType: params.docType,
      imageBase64,
      previewBase64,
      customText: params.customText,
      attachSummaryCard: params.attachSummaryCard,
      sendSummaryOnly: params.sendSummaryOnly,
      details: params.details,
    }),
  });

  const data = (await res.json()) as { ok?: boolean; error?: string; code?: string };
  if (!res.ok || !data.ok) {
    return {
      ok: false,
      error: data?.error || 'ส่งเอกสารเข้า LINE OA ไม่สำเร็จ',
      code: data?.code,
    };
  }
  return { ok: true };
}

