import React, { useEffect, useId, useState } from 'react';
import {
  Ban,
  Barcode,
  Bike,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  FileCheck,
  FileText,
  MapPin,
  PackageCheck,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import { formatBaht } from '../data/proposals';
import { MarqueeText } from './MarqueeText';
import {
  calculateAgeFromIsoDate,
  formatThaiDateFromIso,
  formatThaiIdDisplay,
  maskThaiIdDisplay,
  sanitizeCustomerPhotoDataUrl,
} from '../utils/thaiIdUtils';
import {
  calculateFirstPaymentDueDate,
  getCustomerDisplayName,
  resolveBikeBrand,
} from '../utils/savedCasesStorage';

export type ThaiIdDealStatusKey =
  | 'pending'
  | 'approved_pending'
  | 'delivered'
  | 'rejected'
  | 'cancelled';

export interface ThaiIdStatusMeta {
  key: ThaiIdDealStatusKey;
  label: string;
  subLabel?: string;
  badgeClass: string;
  iconColorClass: string;
}

interface ThaiIdCustomerCardProps {
  record: SavedCaseRecord;
  statusMeta: ThaiIdStatusMeta;
  isCurrentEditing: boolean;
  showFullIdCard: boolean;
  onToggleFullIdCard: () => void;
  onSelect: (record: SavedCaseRecord) => void;
  onOpenApprovalModal: (record: SavedCaseRecord) => void;
  crossMonthLabel?: string;
  createdDateTimeLabel: string;
  createdDateShortLabel: string;
  approvalDateShortLabel?: string;
  deliveryDateShortLabel?: string;
}

function formatIncomeCompact(raw?: string): string {
  if (!raw || !raw.trim()) return '';
  const num = Number(raw.replace(/,/g, '').trim());
  if (!Number.isFinite(num) || num <= 0) return raw.trim();
  return `฿${num.toLocaleString('th-TH')}/ด.`;
}

export const ThaiIdCustomerCard: React.FC<ThaiIdCustomerCardProps> = React.memo(
  ({
    record,
    statusMeta,
    isCurrentEditing,
    showFullIdCard,
    onToggleFullIdCard,
    onSelect,
    onOpenApprovalModal,
    crossMonthLabel,
    createdDateTimeLabel,
    createdDateShortLabel,
    approvalDateShortLabel,
    deliveryDateShortLabel,
  }) => {
    const uid = useId().replace(/:/g, '');
    const chipGradId = `chip-${uid}`;
    const holoGradId = `holo-${uid}`;
    const guillocheId = `guilloche-${uid}`;

    const custName = getCustomerDisplayName(record);
    const validPhoto = sanitizeCustomerPhotoDataUrl(record.customerPhotoUrl);
    const [imgError, setImgError] = useState(false);

    useEffect(() => {
      setImgError(false);
    }, [validPhoto]);

    const isApproved = record.approvalStatus === 'approved';
    const isDelivered = record.deliveryStatus === 'delivered';
    const firstDue = isDelivered
      ? calculateFirstPaymentDueDate(record.deliveryDate || record.createdAt)
      : null;

    const resolvedBrand = resolveBikeBrand(record);
    const displayBrand = resolvedBrand && resolvedBrand !== '-' ? resolvedBrand : '';

    const birthDateFormatted = formatThaiDateFromIso(record.customerBirthDate);
    const computedAge =
      record.customerAge && record.customerAge.trim()
        ? record.customerAge.trim()
        : (() => {
            const ageNum = calculateAgeFromIsoDate(record.customerBirthDate);
            return ageNum !== null ? String(ageNum) : '';
          })();

    const topRibbonClass =
      statusMeta.key === 'delivered'
        ? 'from-teal-400 via-emerald-400 to-cyan-500'
        : statusMeta.key === 'approved_pending'
        ? 'from-emerald-400 via-sky-400 to-cyan-500'
        : statusMeta.key === 'rejected'
        ? 'from-rose-400 via-red-500 to-rose-400'
        : statusMeta.key === 'cancelled'
        ? 'from-slate-300 via-slate-400 to-slate-300 dark:from-slate-600 dark:via-slate-500 dark:to-slate-600'
        : 'from-sky-400 via-blue-500 to-indigo-500';

    const paidInstallmentCount = record.installmentPayments
      ? Object.values(record.installmentPayments).filter((v) => v === 'paid').length
      : 0;
    const totalTrackedInstallments = record.installmentPayments
      ? Object.keys(record.installmentPayments).length
      : 0;

    // Build single-line personal / contact / occupation summary
    const personalLineParts: string[] = [];
    if (record.customerPhone) personalLineParts.push(`โทร ${record.customerPhone}`);
    if (computedAge) personalLineParts.push(`อายุ ${computedAge} ปี`);
    if (birthDateFormatted) personalLineParts.push(`เกิด ${birthDateFormatted}`);
    if (record.customerOccupation?.trim()) personalLineParts.push(record.customerOccupation.trim());
    const compactIncome = formatIncomeCompact(record.customerIncome);
    if (compactIncome) personalLineParts.push(`รายได้ ${compactIncome}`);

    // Build single-line bike & dealer summary
    const bikeTitle = `${displayBrand ? `${displayBrand} ` : ''}${
      record.bikeModelName || 'ไม่ระบุรุ่นรถ'
    }${record.bikeColor?.trim() ? ` สี${record.bikeColor.trim()}` : ''}${
      record.bikeModelCode ? ` (${record.bikeModelCode})` : ''
    }`;
    const bikeDealerLine = [bikeTitle, record.dealerName ? `ดีลเลอร์: ${record.dealerName}` : '']
      .filter(Boolean)
      .join(' · ');

    // Address or Maps summary
    const locationLine =
      record.customerAddress?.trim() || record.googleMapsLocation?.trim() || '';

    // Footer telemetry summary
    const footerParts: string[] = [];
    if (firstDue) {
      footerParts.push(`งวดแรก 2 ${firstDue.monthShort} ${firstDue.thaiShortYear}`);
    }
    if (isApproved && isDelivered && deliveryDateShortLabel) {
      footerParts.push(`รับรถ ${deliveryDateShortLabel}`);
    } else if (isApproved && approvalDateShortLabel) {
      footerParts.push(`อนุมัติ ${approvalDateShortLabel}`);
    }
    if (crossMonthLabel) footerParts.push(crossMonthLabel);
    if (totalTrackedInstallments > 0) {
      footerParts.push(`ชำระ ${paidInstallmentCount}/9 งวด`);
    }
    if (record.lineUserId) {
      footerParts.push(`LINE: ${record.lineDisplayName || 'ผูกแล้ว'}`);
    }
    if (record.approvalDoc) {
      footerParts.push(`PDF: ${record.approvalDoc.name}`);
    }
    if (record.officerName?.trim()) {
      footerParts.push(
        `จนท. ${record.officerName.trim()}${
          record.officerCode?.trim() ? ` (${record.officerCode.trim()})` : ''
        }`
      );
    }
    footerParts.push(`บันทึก ${createdDateTimeLabel}`);

    const portraitCaption = birthDateFormatted
      ? `เกิด ${birthDateFormatted}`
      : computedAge
      ? `อายุ ${computedAge} ปี`
      : createdDateShortLabel;

    return (
      <article
        role="button"
        tabIndex={0}
        onClick={() => onSelect(record)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(record);
          }
        }}
        className={`thai-id-card group relative rounded-[20px] overflow-hidden cursor-pointer select-none touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
          isCurrentEditing
            ? 'ring-2 ring-amber-400/80 dark:ring-amber-500/70'
            : ''
        }`}
      >
        {/* Top Status Metallic Ribbon */}
        <div className={`h-[3.5px] w-full bg-gradient-to-r ${topRibbonClass}`} />

        {/* Subtle Guilloche Thai ID Security Wave Pattern (Static SVG - Zero Repaint) */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.055] dark:opacity-[0.075] text-sky-700 dark:text-sky-300"
        >
          <defs>
            <pattern
              id={guillocheId}
              width="72"
              height="36"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M0 18 Q 18 4, 36 18 T 72 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="0.9"
              />
              <path
                d="M0 28 Q 18 14, 36 28 T 72 28"
                fill="none"
                stroke="currentColor"
                strokeWidth="0.6"
                strokeDasharray="2 2"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${guillocheId})`} />
        </svg>

        {/* Interactive Hover Specular Sweep */}
        <div aria-hidden="true" className="thai-id-card-sheen" />

        {/* 1. ID Card Top Official-Style Header Band */}
        <div className="relative px-3 sm:px-3.5 pt-2.5 pb-1.5 border-b border-sky-200/65 dark:border-sky-800/45 flex items-center justify-between gap-2 bg-sky-50/45 dark:bg-sky-950/25">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {/* Holographic Security Emblem */}
            <div
              aria-hidden="true"
              className="relative w-5 h-5 rounded-full flex items-center justify-center shrink-0 overflow-hidden shadow-2xs ring-1 ring-sky-300/60 dark:ring-sky-500/40"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5 animate-id-holo-spin">
                <defs>
                  <linearGradient id={holoGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#0284c7" />
                    <stop offset="45%" stopColor="#2dd4bf" />
                    <stop offset="75%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#6366f1" />
                  </linearGradient>
                </defs>
                <circle cx="12" cy="12" r="11" fill={`url(#${holoGradId})`} />
                <circle
                  cx="12"
                  cy="12"
                  r="6.5"
                  fill="none"
                  stroke="#ffffff"
                  strokeOpacity="0.65"
                  strokeWidth="1"
                  strokeDasharray="2 1.5"
                />
                <circle cx="12" cy="12" r="2.2" fill="#ffffff" fillOpacity="0.9" />
              </svg>
            </div>

            <div className="min-w-0 flex-1">
              <MarqueeText className="text-[10.5px] sm:text-[11px] font-extrabold text-sky-950 dark:text-sky-100 tracking-tight">
                <span>บัตรข้อมูลลูกค้า</span>
                <span className="text-sky-400 dark:text-sky-600 mx-1">·</span>
                <span className="text-sky-700 dark:text-sky-300 font-black">
                  {record.snapshot.proposalCode}
                </span>
                {record.isAceCustomer && (
                  <>
                    <span className="text-sky-400 dark:text-sky-600 mx-1">·</span>
                    <span className="text-amber-600 dark:text-amber-400 font-black inline-flex items-center gap-0.5 align-baseline">
                      <Sparkles className="w-2.5 h-2.5 inline" /> ACE
                    </span>
                  </>
                )}
                {isCurrentEditing && (
                  <>
                    <span className="text-sky-400 dark:text-sky-600 mx-1">·</span>
                    <span className="text-amber-700 dark:text-amber-300 font-black">
                      กำลังแก้ไข
                    </span>
                  </>
                )}
              </MarqueeText>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${statusMeta.badgeClass}`}
              title={statusMeta.subLabel || statusMeta.label}
            >
              {statusMeta.key === 'delivered' && (
                <PackageCheck className={`w-3 h-3 shrink-0 ${statusMeta.iconColorClass}`} />
              )}
              {statusMeta.key === 'approved_pending' && (
                <CheckCircle2 className={`w-3 h-3 shrink-0 ${statusMeta.iconColorClass}`} />
              )}
              {statusMeta.key === 'rejected' && (
                <XCircle className={`w-3 h-3 shrink-0 ${statusMeta.iconColorClass}`} />
              )}
              {statusMeta.key === 'cancelled' && (
                <Ban className={`w-3 h-3 shrink-0 ${statusMeta.iconColorClass}`} />
              )}
              {statusMeta.key === 'pending' && (
                <Clock className={`w-3 h-3 shrink-0 ${statusMeta.iconColorClass}`} />
              )}
              <span>{statusMeta.label}</span>
            </span>

            {isApproved && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenApprovalModal(record);
                }}
                className="w-7 h-7 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-700/70 flex items-center justify-center transition-transform active:scale-95 cursor-pointer shrink-0"
                title="เปิดดูใบอนุมัติผลชั่วคราว"
              >
                <FileCheck className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 2. Main Thai ID Card Body (Left: Chip + ID + Identity + Vehicle/Dealer, Right: Portrait Frame) */}
        <div className="relative px-3 sm:px-3.5 pt-2.5 pb-2 space-y-2">
          <div className="flex items-stretch gap-2.5 sm:gap-3 min-w-0">
            {/* Left Identity & Vehicle Zone */}
            <div className="min-w-0 flex-1 flex flex-col justify-between gap-1.5">
              {/* Row 1: EMV Smart Chip + 13-Digit Thai ID Number */}
              <div className="flex items-center gap-2 min-w-0">
                {/* EMV Gold IC Chip with Subtle Glint */}
                <div
                  aria-hidden="true"
                  className="relative w-7 h-5 rounded-[5px] overflow-hidden shrink-0 shadow-xs border border-amber-500/45 dark:border-amber-400/35"
                >
                  <svg viewBox="0 0 28 20" className="w-7 h-5 block">
                    <defs>
                      <linearGradient id={chipGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#fde68a" />
                        <stop offset="48%" stopColor="#f59e0b" />
                        <stop offset="100%" stopColor="#d97706" />
                      </linearGradient>
                    </defs>
                    <rect width="28" height="20" rx="3" fill={`url(#${chipGradId})`} />
                    <path
                      d="M9 0 V20 M19 0 V20 M0 7 H9 M19 7 H28 M0 13 H9 M19 13 H28 M9 10 H19"
                      stroke="#78350f"
                      strokeOpacity="0.45"
                      strokeWidth="0.9"
                      fill="none"
                    />
                  </svg>
                  <span className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-transparent via-white/75 to-transparent animate-id-chip-glint" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1 min-w-0">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-sky-700/80 dark:text-sky-400/85 whitespace-nowrap">
                      {record.customerIdCard ? 'เลขประจำตัวประชาชน' : 'ข้อมูลแคมเปญสินเชื่อ'}
                    </span>
                    {record.customerIdCard && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFullIdCard();
                        }}
                        className="p-0.5 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 cursor-pointer shrink-0 transition-colors"
                        title={showFullIdCard ? 'ซ่อนบางหลักเลขบัตร' : 'แสดงเลขบัตรครบ 13 หลัก'}
                        aria-label={showFullIdCard ? 'ซ่อนบางหลักเลขบัตร' : 'แสดงเลขบัตรครบ 13 หลัก'}
                      >
                        {showFullIdCard ? (
                          <EyeOff className="w-3 h-3" />
                        ) : (
                          <Eye className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                  <MarqueeText className="font-mono font-black text-[12px] sm:text-[12.5px] tracking-wider text-sky-950 dark:text-sky-100 tabular-nums leading-tight">
                    {record.customerIdCard
                      ? showFullIdCard
                        ? formatThaiIdDisplay(record.customerIdCard)
                        : maskThaiIdDisplay(record.customerIdCard)
                      : `${record.snapshot.proposalName || record.snapshot.proposalCode}${
                          record.snapshot.rateDisplayText
                            ? ` · ${record.snapshot.rateDisplayText}`
                            : ''
                        }`}
                  </MarqueeText>
                </div>
              </div>

              {/* Row 2: Customer Full Name (Zero Wrap, RTL Marquee on Overflow) */}
              <div className="min-w-0 pt-0.5">
                <MarqueeText className="font-black text-[15px] sm:text-base text-slate-900 dark:text-white tracking-tight leading-snug group-hover:text-sky-700 dark:group-hover:text-sky-300 transition-colors">
                  {custName}
                </MarqueeText>
              </div>

              {/* Row 3: Personal Details (Phone · Age · DOB · Occupation · Income) */}
              {personalLineParts.length > 0 && (
                <div className="flex items-center gap-1 min-w-0 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                  <User className="w-3 h-3 text-sky-600 dark:text-sky-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <MarqueeText>{personalLineParts.join(' · ')}</MarqueeText>
                  </div>
                </div>
              )}

              {/* Row 4: Motorcycle Model & Dealer */}
              <div className="flex items-center gap-1 min-w-0 text-[10.5px] font-bold text-slate-800 dark:text-slate-100">
                <Bike className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <MarqueeText>{bikeDealerLine}</MarqueeText>
                </div>
              </div>

              {/* Row 5: Address or Google Maps Location (if present) */}
              {locationLine && (
                <div className="flex items-center gap-1 min-w-0 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  <MapPin className="w-3 h-3 text-rose-500 dark:text-rose-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <MarqueeText>{locationLine}</MarqueeText>
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Official Thai ID Portrait Frame */}
            <div className="w-[74px] sm:w-[86px] shrink-0 flex flex-col items-center justify-between gap-1">
              <div className="relative w-[74px] h-[90px] sm:w-[86px] sm:h-[104px] rounded-xl overflow-hidden border-2 border-white dark:border-slate-700/90 shadow-md bg-gradient-to-b from-sky-100 via-sky-50 to-indigo-100 dark:from-slate-800 dark:to-slate-900">
                {validPhoto && !imgError ? (
                  <img
                    src={validPhoto}
                    alt={`รูปบัตร ${custName}`}
                    onError={() => setImgError(true)}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover object-top"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-0.5 text-sky-700 dark:text-sky-300">
                    <span className="text-lg sm:text-xl font-black leading-none">
                      {custName.slice(0, 1) || 'ค'}
                    </span>
                    <User className="w-4 h-4 opacity-55" />
                  </div>
                )}

                {/* Subtle Thai ID Photo Corner Seal */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full bg-gradient-to-tr from-sky-400/75 via-teal-300/75 to-white/90 ring-1 ring-white/80 shadow-2xs"
                />
              </div>

              <div className="w-full text-center min-w-0">
                <MarqueeText className="text-[9.5px] font-extrabold text-sky-900/85 dark:text-sky-300/90 tabular-nums">
                  {portraitCaption}
                </MarqueeText>
              </div>
            </div>
          </div>

          {/* 3. Vehicle Serial Strip (Engine & Chassis Numbers - Zero Clipping) */}
          {isApproved && isDelivered && (record.engineNumber || record.chassisNumber) && (
            <div
              className={`grid ${
                record.engineNumber && record.chassisNumber ? 'grid-cols-2' : 'grid-cols-1'
              } gap-1.5 text-[10px] font-mono font-bold`}
            >
              {record.engineNumber && (
                <div className="px-2 py-1 rounded-lg bg-teal-50/90 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200 border border-teal-200/80 dark:border-teal-800/70 flex items-center gap-1 min-w-0 overflow-hidden">
                  <Barcode className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span className="shrink-0 text-[9.5px] opacity-80 whitespace-nowrap">เครื่อง:</span>
                  <div className="min-w-0 flex-1">
                    <MarqueeText className="tabular-nums">{record.engineNumber}</MarqueeText>
                  </div>
                </div>
              )}
              {record.chassisNumber && (
                <div className="px-2 py-1 rounded-lg bg-cyan-50/90 dark:bg-cyan-950/60 text-cyan-900 dark:text-cyan-200 border border-cyan-200/80 dark:border-cyan-800/70 flex items-center gap-1 min-w-0 overflow-hidden">
                  <Barcode className="w-3 h-3 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="shrink-0 text-[9.5px] opacity-80 whitespace-nowrap">ถัง:</span>
                  <div className="min-w-0 flex-1">
                    <MarqueeText className="tabular-nums">{record.chassisNumber}</MarqueeText>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 4. Financial Summary Band (4 Single-Line Columns) */}
          <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-sky-200/70 dark:border-slate-700/75 tabular-nums">
            <div className="min-w-0 overflow-hidden">
              <span className="text-[9px] sm:text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 block whitespace-nowrap">
                ค่างวด/ด.
              </span>
              <MarqueeText className="font-black text-sky-700 dark:text-sky-300 text-[12px] sm:text-[13px] leading-tight">
                {formatBaht(record.snapshot.monthlyInstallment)}
              </MarqueeText>
            </div>

            <div className="min-w-0 overflow-hidden">
              <span className="text-[9px] sm:text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 block whitespace-nowrap">
                ระยะเวลา
              </span>
              <MarqueeText className="font-extrabold text-slate-800 dark:text-slate-100 text-[11.5px] sm:text-xs leading-tight">
                {record.term} งวด
              </MarqueeText>
            </div>

            <div className="min-w-0 overflow-hidden">
              <span className="text-[9px] sm:text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 block whitespace-nowrap">
                เงินดาวน์
              </span>
              <MarqueeText className="font-extrabold text-slate-800 dark:text-slate-100 text-[11.5px] sm:text-xs leading-tight">
                {formatBaht(record.snapshot.downAmount)}
              </MarqueeText>
            </div>

            <div className="min-w-0 overflow-hidden">
              <span className="text-[9px] sm:text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 block whitespace-nowrap">
                ยอดจัด
              </span>
              <MarqueeText className="font-extrabold text-slate-800 dark:text-slate-100 text-[11.5px] sm:text-xs leading-tight">
                {formatBaht(record.snapshot.financeAmount, true)}
              </MarqueeText>
            </div>
          </div>
        </div>

        {/* 5. Bottom Machine-Readable-Style Telemetry Footer */}
        <div className="relative px-3 sm:px-3.5 py-1.5 bg-sky-100/55 dark:bg-slate-900/80 border-t border-sky-200/65 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px]">
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            {firstDue && (
              <CalendarClock className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
            )}
            {record.approvalDoc && (
              <FileText className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <MarqueeText className="font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                {footerParts.join(' · ')}
              </MarqueeText>
            </div>
          </div>

          <span className="shrink-0 inline-flex items-center gap-0.5 font-extrabold text-sky-700 dark:text-sky-300 whitespace-nowrap">
            <span>รายละเอียด</span>
            <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </span>
        </div>
      </article>
    );
  }
);

ThaiIdCustomerCard.displayName = 'ThaiIdCustomerCard';
