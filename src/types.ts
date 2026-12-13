export type BuiltinProposalKey =
  | 'small_bike'
  | 'fazzio'
  | 'top_small'
  | 'aec'
  | 'vespa'
  | 'honda_yamaha'
  | 'second_hand';

export type ProposalKey = BuiltinProposalKey | (string & {});

export type ProposalRateMode =
  | 'flat_by_term'
  | 'flat_uniform'
  | 'annual_uniform'
  | 'annual_down_amount'
  | 'annual_down_percent';

export type ProposalRoundingMode = 'next_capital_05' | 'standard_integer';

export type DownMode = 'amount' | 'percent';

export type InsurancePlan = 'none' | 'plan_a' | 'plan_b';
export type InsuranceYears = 1 | 2 | 3;

export interface InsurancePlanDetail {
  id: InsurancePlan;
  name: string;
  code: string;
  badge: string;
  premiums: Record<InsuranceYears, number>;
  generalAccident: number;
  motorcycleAccident: number;
  assaultMurder: number;
  medicalExpense: number;
  funeralExpense: number;
  hospitalCompensationPerDay: number;
}

export interface ProposalDefinition {
  key: ProposalKey;
  name: string;
  code: string;
  category: string;
  defaultDownMode: DownMode;
  defaultDownValue: number;
  validTerms: number[];
  description: string;
  badgeColor: string;
  minInterestRule?: number;
  fixedTerm?: number;
  conditionNote?: string;
  rateMode?: ProposalRateMode;
  flatRatesByTerm?: Record<number, number>;
  uniformMonthlyRate?: number;
  uniformAnnualRate?: number;
  roundingMode?: ProposalRoundingMode;
  eligibilityTier?: 'small_bike' | 'top_small' | 'medium_bike';
  isAceDefault?: boolean;
  isCustom?: boolean;
  isModified?: boolean;
  baseProposalKey?: BuiltinProposalKey;
  updatedAt?: number;
}

export interface BikePreset {
  id: string;
  name: string;
  brand: 'Honda' | 'Yamaha' | 'Vespa' | 'Lambretta' | 'Other';
  price: number;
  proposalKey: ProposalKey;
  defaultDownPercent: number;
  badge?: string;
  popular?: boolean;
  code?: string;
}

export interface CalculationResult {
  proposalCode: string;
  proposalName: string;
  baseVehiclePrice: number; // ราคารถตัวเปล่า เช่น 71,500
  vehiclePrice: number; // ราคารถ (คงไว้เพื่อ backward compatibility)
  downAmount: number; // เงินดาวน์
  downPercent: number; // เงินดาวน์ %
  vehicleFinanceAmount: number; // ยอดจัดเฉพาะตัวรถ (ราคารถ - เงินดาวน์) เช่น 71,500
  baseFinanceAmount: number; // ยอดจัดเฉพาะตัวรถ (alias ของ vehicleFinanceAmount)
  insurancePlan: InsurancePlan;
  insurancePlanName: string;
  insuranceYears: InsuranceYears;
  insurancePremium: number; // เบี้ยประกันสุทธิ เช่น 3,987
  insuranceBasePremium: number; // เบี้ยประกันสุทธิ เช่น 3,987
  insuranceVat: number; // ภาษีมูลค่าเพิ่ม 7% ของเบี้ยประกัน เช่น 279.09
  insuranceTotalWithVat: number; // เบี้ยประกันรวมภาษี 7% เช่น 4,266.09
  financeAmount: number; // ยอดจัดไฟแนนซ์รวม (ยอดจัดตัวรถ + เบี้ยประกันรวมภาษี) เช่น 75,766.09
  term: number; // ระยะเวลาผ่อน เช่น 36
  rateDisplayText: string;
  monthlyRate: number; // อัตราดอกเบี้ยต่อเดือนที่นำไปใช้คำนวณจริง เช่น 0.01089 (1.089%)
  annualRate: number;
  isAnnualRate: boolean;
  // EIR (Effective Interest Rate) Compliance Fields
  proposalMonthlyRate: number; // อัตราดอกเบี้ยตาม Proposal ที่ขอมา เช่น 0.01090 (1.090%)
  maxAllowedMonthlyRate: number; // อัตราดอกเบี้ยสูงสุดที่ไม่เกินเพดาน EIR 23% เช่น 0.01089 (1.089%)
  effectiveMonthlyRate: number; // อัตราดอกเบี้ยที่ใช้จริง (ผ่านการควบคุมเพดาน EIR) เช่น 0.01089
  isCappedByEir: boolean; // มีการล็อกและบังคับใช้อัตราสูงสุดหรือไม่ (true เมื่อ proposalMonthlyRate > maxAllowedMonthlyRate)
  eirMaxMessage: string; // ข้อความกำกับ เช่น "สูงสุด 1.089 เป็นอัตราดอกเบี้ยไม่เกิน EIR 23%"
  eirAnnualPercent: number; // อัตราดอกเบี้ยที่แท้จริงต่อปี (EIR %) เช่น 22.92%
  eirReason: string; // คำอธิบายเกณฑ์และเหตุผลการล็อกอัตราดอกเบี้ย
  monthlyInterest: number; // ดอกเบี้ยต่อเดือน เช่น 825.850381
  totalInterest: number; // ดอกเบี้ยรวมทั้งสัญญา เช่น 29,730.613716
  minInterestApplied: boolean;
  totalBeforeVat: number; // มูลค่ารวมก่อนภาษีมูลค่าเพิ่ม (ถอด VAT 7%)
  vatAmount: number; // ภาษีมูลค่าเพิ่ม 7% รวม
  totalWithVat: number; // ยอดรวมทั้งสัญญา (ยอดจัด + ดอกเบี้ยรวม) เช่น 105,496.703716
  rawMonthlyInstallment: number; // ค่างวดก่อนปัดเศษ เช่น 2,410.71
  monthlyInstallment: number; // ค่างวดต่อเดือนตามเกณฑ์ Next Capital ปัดเศษลงท้าย 0 หรือ 5 เช่น 2,415 หรือ 2,420
  roundingRuleNote: string; // คำอธิบายเกณฑ์ปัดเศษค่างวด
  remarkText: string;
  // Custom Interest Rate Fields (แก้ไขดอกเบี้ยตามระบบบริษัท)
  isCustomRate?: boolean;
  customRateType?: 'monthly' | 'annual';
  customRateValue?: number;
  // Day of delivery costs
  registrationFee: number;
  theftInsuranceFee: number;
  totalDriveAwayCost: number; // เงินที่ต้องจ่ายวันออกรถ
}

export interface CustomRateConfig {
  rate: number; // e.g. 1.09 for 1.09% per month or 6.5 for 6.5% per year
  type: 'monthly' | 'annual';
  enforceEirCap?: boolean; // false = calculate exact custom rate, true = cap at EIR 23%
}

export interface TermComparisonItem {
  term: number;
  monthlyInstallment: number;
  totalInterest: number;
  totalWithVat: number;
  rateDisplayText: string;
  isCurrent: boolean;
  proposalMonthlyRate?: number;
  maxAllowedMonthlyRate?: number;
  effectiveMonthlyRate?: number;
  isCappedByEir?: boolean;
  eirAnnualPercent?: number;

  // เปรียบเทียบส่วนประกันภัย PA
  hasInsurance?: boolean;
  monthlyInstallmentWithoutInsurance: number;
  insuranceMonthlyDiff: number; // ค่างวดที่เพิ่มมาเนื่องจากทำประกัน (บาท/เดือน)
  totalWithoutInsurance: number;
  insuranceTotalDiff: number;   // ยอดรวมทั้งสัญญาที่เพิ่มมาเนื่องจากทำประกัน (บาท)
  insurancePlanName?: string;
  planAInstallment?: number;
  planADiff?: number;
  planBInstallment?: number;
  planBDiff?: number;
}

export interface SavedCaseRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  caseTitle: string;

  // Officer info
  officerName: string;
  officerCode: string;
  officerLicense?: string;

  // Customer & Dealer info
  customerName: string;
  customerPhone?: string;
  customerNote?: string;
  customerAge?: string;
  customerIdCard?: string; // เลขบัตรประชาชน 13 หลัก (เก็บในข้อมูลเคสเท่านั้น ไม่แสดงในใบเสนอราคา)
  customerAddress?: string; // ที่อยู่ตามบัตรประชาชน (เก็บในข้อมูลเคสเท่านั้น ไม่แสดงในใบเสนอราคา)
  customerBirthDate?: string; // วันเดือนปีเกิด ISO YYYY-MM-DD จากบัตรประชาชน
  customerPhotoUrl?: string; // รูปใบหน้าโปรไฟล์ขนาดย่อจากบัตรประชาชน (เก็บในข้อมูลเคสเท่านั้น)
  customerWorkMonths?: string;
  customerIncome?: string;
  customerResidenceMonths?: string;
  customerOccupation?: string;
  isAceCustomer?: boolean;
  dealerName?: string;

  // Bike & Proposal
  proposalKey: ProposalKey;
  vehiclePrice: number;
  bikeModelName?: string;
  bikeModelCode?: string;
  bikeColor?: string; // สีตัวรถ (เช่น ขาว, ดำด้าน, แดง-ดำ)

  // Financing terms
  downMode: DownMode;
  downValue: number;
  term: number;
  includeDeliveryFees: boolean;
  registrationFee: number;
  theftInsuranceFee: number;

  // Custom rate
  isCustomRateEnabled: boolean;
  customRateInput: string;
  customRateType: 'monthly' | 'annual';
  enforceEirCap: boolean;

  // Insurance
  insurancePlan: InsurancePlan;
  insuranceYears: InsuranceYears;

  // Snapshot calculation results
  snapshot: {
    monthlyInstallment: number;
    rawMonthlyInstallment?: number;
    financeAmount: number;
    downAmount: number;
    downPercent: number;
    totalInterest: number;
    totalWithVat: number;
    effectiveMonthlyRate: number;
    eirAnnualPercent: number;
    proposalCode: string;
    proposalName: string;
    rateDisplayText: string;
    totalDriveAwayCost?: number;
  };

  // Case Status & Delivery Tracking (สถานะการอนุมัติและการรับรถ)
  approvalStatus?: CaseApprovalStatus; // 'pending' (รอผล) | 'approved' (อนุมัติ) | 'rejected' (ไม่อนุมัติ) | 'cancelled' (ยกเลิก)
  deliveryStatus?: VehicleDeliveryStatus; // 'pending_delivery' (รอรับรถ) | 'delivered' (รับรถแล้ว)
  approvalDate?: string; // วันที่อนุมัติ รูปแบบ YYYY-MM-DD
  deliveryDate?: string; // วันที่รับรถ รูปแบบ YYYY-MM-DD
  deliveryConfirmedAt?: number; // เวลา (timestamp) ณ ตอนที่กดรับรถแล้ว
  approvalNote?: string;
  approvalUpdatedAt?: number;

  // Payment Schedule & Customer Location (สำหรับลูกค้าอนุมัติ/รับรถแล้ว)
  paymentDueDay?: number; // กำหนดวันชำระค่างวด (เช่น วันที่ 1-31 ของทุกเดือน)
  googleMapsLocation?: string; // ลิงก์ พิกัด หรือที่อยู่ปัจจุบันที่คัดลอกมาจาก Google Maps

  // Vehicle Brand, Engine/Chassis Numbers & 9-Installment Payment Tracking (ติดตามชำระงวด 1-9)
  bikeBrand?: string;
  engineNumber?: string; // เลขเครื่องยนต์ (สำหรับเคสที่ผ่านและรับรถแล้ว)
  chassisNumber?: string; // เลขตัวถัง / เลขถัง / VIN (สำหรับเคสที่ผ่านและรับรถแล้ว)
  installmentPayments?: Record<number, InstallmentPaymentStatus>;

  // Approval Document (เอกสารการอนุมัติ PDF)
  approvalDoc?: ApprovalDocInfo;

  // LINE OA Integration (ผูกบัญชี LINE OA ลูกค้าเพื่อส่งแจ้งเตือน)
  lineUserId?: string;
  lineDisplayName?: string;
  linePictureUrl?: string;
  lineLinkedAt?: number;
  lineLastNotifiedAt?: number;
  lineLastNotifySummary?: string;
}

export interface ApprovalDocInfo {
  name: string; // ชื่อไฟล์ เช่น "ใบอนุมัติ_ศราวิน.pdf"
  size: number; // ขนาดไฟล์ (bytes)
  uploadedAt: number; // วันที่อัปโหลด (timestamp)
  type?: string; // mime type
  dataUrl?: string; // data URL สำรอง (ถ้ามี)
}

export type InstallmentPaymentStatus = 'paid' | 'unpaid';
export type CaseApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type VehicleDeliveryStatus = 'pending_delivery' | 'delivered';
export type DvRequestStatus = 'pending' | 'approved' | 'rejected';

export interface SavedDvRequestRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  customerName: string;
  topics: string[];
  ncb: string;
  dealer: string;
  bikeModel: string;
  bikeCode: string;
  bikeColor?: string;
  occupation: string;
  income: string;
  financialDocs: string;
  downPayment: string;
  remark: string;
  ck: string;
  yodRate: string;
  dvMessage: string;
  status: DvRequestStatus;
  proposalKey?: ProposalKey;
  financeAmount?: number;
  monthlyInstallment?: number;
  term?: number;
  customerAge?: string;
  customerWorkMonths?: string;
  customerIncome?: string;
  customerResidenceMonths?: string;
  isAceCustomer?: boolean;
}

