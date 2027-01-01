import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowRight,
  Award,
  Ban,
  Banknote,
  BarChart3,
  Building2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  FolderArchive,
  Fuel,
  LayoutList,
  Maximize2,
  Minimize2,
  PackageCheck,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import { formatBaht } from '../data/proposals';
import { CustomerAvatar } from './CustomerAvatar';
import { triggerHaptic } from '../utils/haptics';
import { calculateGasolineAllowance } from '../utils/gasolineAllowance';
import { CheckerCommissionSummary } from '../utils/checkerCommission';
import type { KpiMiniBucket } from './KpiSummaryChartCard';
import { GasolineAllowanceCard } from './GasolineAllowanceCard';
import { useModalTransition } from '../hooks/useModalTransition';
import { MarqueeText } from './MarqueeText';

interface PeriodStatsShape {
  totalCases: number;
  deliveredCount: number;
  approvedPendingDeliveryCount: number;
  approvedTotalCount: number;
  pendingCount: number;
  rejectedOrCancelledCount: number;
  totalFinance: number;
  deliveredFinance: number;
  approvedPendingFinance: number;
  pendingFinance: number;
  rejectedFinance: number;
  approvedTotalFinance: number;
  totalMonthlyInstallments: number;
  avgFinance: number;
  approvalRate: number;
}

interface DealerSummaryItem {
  name: string;
  total: number;
  delivered: number;
  approvedPending: number;
  other: number;
  finance: number;
  deliveredFinance: number;
}

interface UpcomingInstallmentCohort {
  label: string;
  shortDate: string;
  sortKey: string;
  count: number;
  sumInstallment: number;
}

interface UpcomingInstallmentSummaryShape {
  isPeriodScoped: boolean;
  totalDeliveredCount: number;
  totalMonthlyInstallment: number;
  cohorts: UpcomingInstallmentCohort[];
  latestCohort: UpcomingInstallmentCohort | null;
}

export interface TabletSaasDashboardProps {
  isTablet?: boolean;
  officerName?: string;
  savedCases: SavedCaseRecord[];
  periodCases: SavedCaseRecord[];
  recentCases: SavedCaseRecord[];
  selectedMonth: string;
  currentMonthKey: string;
  availableMonths: string[];
  formatMonthLabel: (ym: string) => string;
  onSelectMonth: (ym: string) => void;
  onShiftMonth: (delta: -1 | 1) => void;
  stats: PeriodStatsShape;
  commissionSummary: CheckerCommissionSummary;
  miniSeries?: KpiMiniBucket[];
  dealerSummaryList: DealerSummaryItem[];
  upcomingInstallmentSummary: UpcomingInstallmentSummaryShape | null;
  activeDraft: {
    customerName: string;
    bikeModelName?: string;
    monthlyInstallment: number;
    term: number;
    isEditing: boolean;
  };
  onOpenSavedCases: () => void;
  onNavigateToCaseForm: () => void;
  onStartNewCase?: () => void;
  onNavigateToDocuments: () => void;
  onNavigateToCheckerCommission: () => void;
  onNavigateToPeriodClosing: () => void;
  onNavigateToInstallments: () => void;
  onLoadCase: (record: SavedCaseRecord) => void;
}

const THAI_MONTHS_SHORT = [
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

function formatCompactBaht(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  if (safe >= 1_000_000) {
    return `฿${(safe / 1_000_000).toFixed(2)}M`;
  }
  if (safe >= 100_000) {
    return `฿${(safe / 1_000).toFixed(0)}K`;
  }
  return formatBaht(safe);
}

function getThaiGreeting(): string {
  let hour = new Date().getHours();
  try {
    const part = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      hour12: false,
    })
      .formatToParts(new Date())
      .find((p) => p.type === 'hour')?.value;
    if (part !== undefined) {
      const parsed = Number(part);
      if (Number.isFinite(parsed)) hour = parsed;
    }
  } catch {
    // keep local hour fallback
  }
  if (hour >= 5 && hour < 12) return 'สวัสดีตอนเช้า';
  if (hour >= 12 && hour < 17) return 'สวัสดีตอนบ่าย';
  if (hour >= 17 && hour < 21) return 'สวัสดีตอนเย็น';
  return 'สวัสดี';
}

function getBangkokYearMonth(tsOrDate?: number | string): string {
  if (typeof tsOrDate === 'string' && /^\d{4}-\d{2}/.test(tsOrDate)) {
    return tsOrDate.slice(0, 7);
  }
  const ts =
    typeof tsOrDate === 'number' && Number.isFinite(tsOrDate) && tsOrDate > 0
      ? tsOrDate
      : Date.now();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date(ts));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch {
    // fallback
  }
  const bkk = new Date(ts + 7 * 60 * 60 * 1000);
  return `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getBangkokDateStr(tsOrDate?: number | string): string {
  if (typeof tsOrDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(tsOrDate)) {
    return tsOrDate.slice(0, 10);
  }
  const ts =
    typeof tsOrDate === 'number' && Number.isFinite(tsOrDate) && tsOrDate > 0
      ? tsOrDate
      : Date.now();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ts));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  const bkk = new Date(ts + 7 * 60 * 60 * 1000);
  return `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, '0')}-${String(
    bkk.getUTCDate()
  ).padStart(2, '0')}`;
}

function formatThaiShortDate(input?: number | string): string {
  if (!input) return '-';
  let d: Date;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, day] = input.split('-').map(Number);
    d = new Date(y, m - 1, day);
  } else {
    d = new Date(input);
  }
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getDate()} ${THAI_MONTHS_SHORT[d.getMonth()] || ''} ${String(
    d.getFullYear() + 543
  ).slice(-2)}`;
}

function getStatusBadge(record: SavedCaseRecord) {
  if (record.approvalStatus === 'approved') {
    if (record.deliveryStatus === 'delivered') {
      return {
        key: 'delivered' as const,
        label: 'รับรถแล้ว',
        className:
          'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
      };
    }
    return {
      key: 'approved' as const,
      label: 'อนุมัติแล้ว',
      className:
        'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
    };
  }
  if (record.approvalStatus === 'rejected') {
    return {
      key: 'rejected' as const,
      label: 'ไม่อนุมัติ',
      className:
        'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
    };
  }
  if (record.approvalStatus === 'cancelled') {
    return {
      key: 'cancelled' as const,
      label: 'ยกเลิก',
      className:
        'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    };
  }
  return {
    key: 'pending' as const,
    label: 'รออนุมัติ',
    className:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  };
}

interface CircularRingProps {
  percent: number;
  gradientId: string;
  startColor: string;
  endColor: string;
  glowColor: string;
  subLabel?: string;
  size?: number;
}

const CircularRing: React.FC<CircularRingProps> = ({
  percent,
  gradientId,
  startColor,
  endColor,
  glowColor,
  subLabel,
  size = 54,
}) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const strokeWidth = 5.2;
  const radius = (size - strokeWidth * 2) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  // Endpoint glowing specular dot angle (SVG starts at 3 o'clock, rotated -90deg -> 12 o'clock)
  const angleRad = ((clamped / 100) * 360 - 90) * (Math.PI / 180);
  const tipX = center + radius * Math.cos(angleRad);
  const tipY = center + radius * Math.sin(angleRad);

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0 transition-transform duration-300 ease-out group-hover:scale-105"
      style={{ width: size, height: size }}
    >
      {/* Subtle 3D ambient aura behind ring */}
      <span
        className="pointer-events-none absolute inset-1 rounded-full blur-md opacity-25 group-hover:opacity-45 transition-opacity duration-300"
        style={{ backgroundColor: glowColor }}
        aria-hidden="true"
      />
      <svg width={size} height={size} className="relative overflow-visible">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={startColor} />
            <stop offset="100%" stopColor={endColor} />
          </linearGradient>
          <filter id={`${gradientId}-glow`} x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="1.5" stdDeviation="2" floodColor={glowColor} floodOpacity="0.38" />
          </filter>
        </defs>

        {/* Recessed Track Groove */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(148, 163, 184, 0.18)"
          strokeWidth={strokeWidth}
        />

        {/* Progress Gradient Arc */}
        {clamped > 0 && (
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            transform={`rotate(-90 ${center} ${center})`}
            filter={`url(#${gradientId}-glow)`}
            className="transition-all duration-500 ease-out"
          />
        )}

        {/* Specular Tip Beacon */}
        {clamped >= 3 && (
          <circle
            cx={tipX}
            cy={tipY}
            r={2.2}
            fill="#ffffff"
            stroke={endColor}
            strokeWidth={1.3}
          />
        )}
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="text-[11px] font-black text-slate-800 dark:text-slate-100 tabular-nums">
          {Math.round(clamped)}%
        </span>
        {subLabel && (
          <span className="text-[8px] font-bold text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {subLabel}
          </span>
        )}
      </div>
    </div>
  );
};

function buildSmoothWavePath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildSteppedDonutSectorPath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number
): string {
  const sweep = endDeg - startDeg;
  if (sweep >= 359.9) {
    const midDeg = startDeg + 180;
    const o1 = polarToCartesian(cx, cy, rOuter, startDeg);
    const o2 = polarToCartesian(cx, cy, rOuter, midDeg);
    const i1 = polarToCartesian(cx, cy, rInner, startDeg);
    const i2 = polarToCartesian(cx, cy, rInner, midDeg);
    return [
      `M ${o1.x.toFixed(2)} ${o1.y.toFixed(2)}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${o2.x.toFixed(2)} ${o2.y.toFixed(2)}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${o1.x.toFixed(2)} ${o1.y.toFixed(2)}`,
      `M ${i1.x.toFixed(2)} ${i1.y.toFixed(2)}`,
      `A ${rInner} ${rInner} 0 1 0 ${i2.x.toFixed(2)} ${i2.y.toFixed(2)}`,
      `A ${rInner} ${rInner} 0 1 0 ${i1.x.toFixed(2)} ${i1.y.toFixed(2)}`,
      'Z',
    ].join(' ');
  }

  const outerStart = polarToCartesian(cx, cy, rOuter, startDeg);
  const outerEnd = polarToCartesian(cx, cy, rOuter, endDeg);
  const innerEnd = polarToCartesian(cx, cy, rInner, endDeg);
  const innerStart = polarToCartesian(cx, cy, rInner, startDeg);
  const largeArc = sweep > 180 ? 1 : 0;

  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

const CARD_WAVE_BACK_STROKE =
  'M0,27 C25,38 40,38 60,38 C80,38 95,38 120,27 C145,16 160,16 180,16 C200,16 215,16 240,27 C265,38 280,38 300,38 C320,38 335,38 360,27 C385,16 400,16 420,16 C440,16 455,16 480,27';
const CARD_WAVE_BACK_FILL = `${CARD_WAVE_BACK_STROKE} L480,68 L0,68 Z`;

const CARD_WAVE_FRONT_STROKE =
  'M0,33 C25,22 40,22 60,22 C80,22 95,22 120,33 C145,44 160,44 180,44 C200,44 215,44 240,33 C265,22 280,22 300,22 C320,22 335,22 360,33 C385,44 400,44 420,44 C440,44 455,44 480,33';
const CARD_WAVE_FRONT_FILL = `${CARD_WAVE_FRONT_STROKE} L480,68 L0,68 Z`;

const AnimatedCardWaterWave: React.FC<{
  frontDuration?: string;
  backDuration?: string;
  swellDuration?: string;
  delay?: string;
}> = ({
  frontDuration = '5.6s',
  backDuration = '8.4s',
  swellDuration = '3.8s',
  delay = '0s',
}) => (
  <div
    className="pointer-events-none absolute inset-x-0 bottom-0 h-14 overflow-hidden animate-card-wave-swell"
    style={{ animationDuration: swellDuration, animationDelay: delay }}
    aria-hidden="true"
  >
    {/* Back slower counter-flowing translucent water sheet */}
    <svg
      viewBox="0 0 480 64"
      preserveAspectRatio="none"
      className="absolute left-0 bottom-0 w-[200%] h-full max-w-none animate-card-wave-back"
      style={{ animationDuration: backDuration, animationDelay: delay }}
    >
      <path d={CARD_WAVE_BACK_FILL} fill="rgba(255,255,255,0.16)" />
      <path
        d={CARD_WAVE_BACK_STROKE}
        fill="none"
        stroke="rgba(255,255,255,0.36)"
        strokeWidth="1.2"
      />
    </svg>

    {/* Front primary glistening water wave */}
    <svg
      viewBox="0 0 480 64"
      preserveAspectRatio="none"
      className="absolute left-0 bottom-0 w-[200%] h-full max-w-none animate-card-wave-front"
      style={{ animationDuration: frontDuration, animationDelay: delay }}
    >
      <path d={CARD_WAVE_FRONT_FILL} fill="rgba(255,255,255,0.22)" />
      <path
        d={CARD_WAVE_FRONT_STROKE}
        fill="none"
        stroke="rgba(255,255,255,0.68)"
        strokeWidth="1.6"
      />
    </svg>
  </div>
);

const DEFAULT_MINI_BUCKETS: KpiMiniBucket[] = ['1-5', '6-10', '11-15', '16-20', '21-25', '26+'].map(
  (label) => ({
    label,
    casesCount: 0,
    approvedCount: 0,
    deliveredCount: 0,
    financeAmount: 0,
    paDeliveredCount: 0,
    paInsuredCount: 0,
  })
);

interface StatBarDatum {
  label: string;
  fullLabel: string;
  total: number;
  delivered: number;
  finance: number;
}

const StatBarTooltip: React.FC<{
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: StatBarDatum }>;
}> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  const deliveryPct = item.total > 0 ? Math.round((item.delivered / item.total) * 100) : 0;

  return (
    <div className="rounded-xl bg-[#f4f7fb]/95 dark:bg-[#1f2836]/95 backdrop-blur-sm border border-white/80 dark:border-white/10 shadow-lg px-3.5 py-2.5 text-xs text-slate-800 dark:text-slate-100 min-w-[185px]">
      <div className="flex items-center justify-between gap-3 pb-1.5 border-b border-slate-200/80 dark:border-white/10">
        <span className="font-extrabold text-slate-800 dark:text-white">{item.fullLabel}</span>
        <span className="text-[10.5px] font-bold text-[#2563eb] dark:text-blue-400 tabular-nums">
          ส่งมอบ {deliveryPct}%
        </span>
      </div>
      <div className="pt-1.5 space-y-1 text-[11px] tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-[#2563eb]" />
            เคสทั้งหมด
          </span>
          <span className="font-extrabold">{item.total} เคส</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            รับรถแล้ว
          </span>
          <span className="font-extrabold">{item.delivered} คัน</span>
        </div>
        <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-200/80 dark:border-white/10">
          <span className="text-slate-500 dark:text-slate-400">ยอดจัดรวม</span>
          <span className="font-extrabold text-slate-800 dark:text-white">
            {formatCompactBaht(item.finance)}
          </span>
        </div>
      </div>
    </div>
  );
};

const HeroTrendTooltip: React.FC<{
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: StatBarDatum }>;
}> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div className="rounded-xl bg-[#f4f7fb]/95 dark:bg-[#1f2836]/95 backdrop-blur-sm border border-white/80 dark:border-white/10 shadow-lg px-3.5 py-2.5 text-xs min-w-[175px]">
      <div className="font-extrabold text-slate-800 dark:text-slate-100 pb-1 border-b border-slate-200/80 dark:border-white/10">
        {item.fullLabel}
      </div>
      <div className="pt-1.5 space-y-1 text-[11px] tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500 dark:text-slate-400">ยอดจัดรวม</span>
          <span className="font-extrabold text-[#2563eb] dark:text-blue-400">
            {formatCompactBaht(item.finance)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500 dark:text-slate-400">เคสทั้งหมด</span>
          <span className="font-bold text-slate-800 dark:text-white">{item.total} เคส</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500 dark:text-slate-400">รับรถแล้ว</span>
          <span className="font-bold text-emerald-600 dark:text-emerald-400">
            {item.delivered} คัน
          </span>
        </div>
      </div>
    </div>
  );
};

interface Performance3DBarShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  payload?: StatBarDatum;
  series: 'total' | 'delivered';
  peakIdx: number;
  activeIdx: number | null;
  onHover: (idx: number | null) => void;
  onSelect: (idx: number) => void;
}

const Performance3DBarShape: React.FC<Performance3DBarShapeProps> = ({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  index = 0,
  payload,
  series,
  peakIdx,
  activeIdx,
  onHover,
  onSelect,
}) => {
  if (width <= 0) return <g />;

  const isTotal = series === 'total';
  const gradId = isTotal ? 'tsdPerfTotalGrad' : 'tsdPerfDelivGrad';
  const glowFilter = isTotal ? 'url(#tsdPerfTotalGlow)' : 'url(#tsdPerfDelivGlow)';
  const accentColor = isTotal ? '#5b5be6' : '#10b981';
  const rimColor = isTotal ? '#93c5fd' : '#6ee7b7';
  const isSelected = activeIdx === index;
  const isDimmed = activeIdx !== null && !isSelected;
  const isPeak = isTotal && index === peakIdx && (payload?.total ?? 0) > 0;

  if (height <= 0) {
    return (
      <g
        onMouseEnter={() => onHover(index)}
        onMouseLeave={() => onHover(null)}
        onClick={() => onSelect(index)}
        className="cursor-pointer"
      >
        <rect
          x={x}
          y={y - 3}
          width={width}
          height={3}
          rx={1.5}
          fill={accentColor}
          fillOpacity={isSelected ? 0.55 : 0.16}
        />
      </g>
    );
  }

  const rx = Math.min(6, width / 2);

  return (
    <g
      onMouseEnter={() => onHover(index)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onSelect(index)}
      style={{
        cursor: 'pointer',
        opacity: isDimmed ? 0.42 : 1,
        transition: 'opacity 180ms ease',
      }}
    >
      {/* 3D Soft Ground Shadow */}
      <ellipse
        cx={x + width / 2}
        cy={y + height + 1.5}
        rx={width * 0.52}
        ry={1.8}
        fill={accentColor}
        fillOpacity={isSelected ? 0.3 : 0.14}
      />

      {/* Active Column Outer Luminous Aura */}
      {isSelected && (
        <rect
          x={x - 2.5}
          y={y - 2.5}
          width={width + 5}
          height={height + 5}
          rx={rx + 2}
          fill={accentColor}
          fillOpacity={0.14}
          stroke={rimColor}
          strokeWidth={1.5}
          filter={glowFilter}
          className="animate-kpi-bar-aura"
        />
      )}

      {/* Main 3D Gradient Column */}
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={rx}
        fill={`url(#${gradId})`}
        filter={isSelected || isPeak ? glowFilter : 'url(#tsdPerfBarShadow)'}
      />

      {/* 3D Cylindrical Right Shaded Bevel */}
      {width >= 6 && height > 6 && (
        <rect
          x={x + width * 0.66}
          y={y + 1}
          width={width * 0.28}
          height={Math.max(0, height - 2)}
          rx={Math.max(1.5, rx * 0.45)}
          fill="#0f172a"
          fillOpacity={0.14}
          pointerEvents="none"
        />
      )}

      {/* Specular Crystal Top Reflection Cap */}
      {height > 8 && (
        <rect
          x={x + 1.5}
          y={y + 1.5}
          width={Math.max(2, width - 3)}
          height={Math.min(7, height * 0.24)}
          rx={Math.max(1.5, rx - 1.5)}
          fill="#ffffff"
          fillOpacity={isSelected ? 0.62 : 0.42}
          pointerEvents="none"
        />
      )}

      {/* Left-Edge Crisp Rim Highlight */}
      {height > 10 && (
        <line
          x1={x + 1.6}
          y1={y + 3}
          x2={x + 1.6}
          y2={y + height - 2.5}
          stroke="#ffffff"
          strokeOpacity={0.35}
          strokeWidth={0.9}
          strokeLinecap="round"
          pointerEvents="none"
        />
      )}

      {/* Pulsing Peak Beacon & Count Label */}
      {isPeak && payload && (
        <g className="pointer-events-none">
          <circle
            cx={x + width / 2}
            cy={Math.max(6, y - 6)}
            r={3.2}
            fill="#6366f1"
            className="animate-fuel-tip-ping"
            style={{ transformOrigin: `${x + width / 2}px ${Math.max(6, y - 6)}px` }}
          />
          <circle
            cx={x + width / 2}
            cy={Math.max(6, y - 6)}
            r={2.2}
            fill="#ffffff"
            stroke="#4f46e5"
            strokeWidth={1.3}
          />
        </g>
      )}
    </g>
  );
};

export const TabletSaasDashboard: React.FC<TabletSaasDashboardProps> = ({
  isTablet: _isTablet = false,
  officerName = '',
  savedCases,
  recentCases,
  selectedMonth,
  currentMonthKey,
  availableMonths,
  formatMonthLabel,
  onSelectMonth,
  onShiftMonth,
  stats,
  commissionSummary,
  miniSeries,
  dealerSummaryList,
  upcomingInstallmentSummary,
  activeDraft,
  onOpenSavedCases,
  onNavigateToCaseForm,
  onStartNewCase,
  onNavigateToDocuments,
  onNavigateToCheckerCommission,
  onNavigateToPeriodClosing,
  onNavigateToInstallments,
  onLoadCase,
}) => {
  const [statGraphTab, setStatGraphTab] = useState<'monthly' | 'weekly'>('monthly');
  const [statVisualMode, setStatVisualMode] = useState<'bars' | 'wave'>('bars');
  const [hoveredPerfIdx, setHoveredPerfIdx] = useState<number | null>(null);
  const [pinnedPerfIdx, setPinnedPerfIdx] = useState<number | null>(null);
  const [rightBottomTab, setRightBottomTab] = useState<'recent' | 'timeline' | 'tools'>('recent');
  const [dealerViewMode, setDealerViewMode] = useState<'chart' | 'list'>('chart');
  const [dealerMetricMode, setDealerMetricMode] = useState<'cases' | 'finance'>('cases');
  const [dealerSearchQuery, setDealerSearchQuery] = useState<string>('');
  const [dealerListExpanded, setDealerListExpanded] = useState<boolean>(false);
  const [selectedDealerName, setSelectedDealerName] = useState<string | null>(null);
  const [hoveredDealerName, setHoveredDealerName] = useState<string | null>(null);
  const [hoveredDealKey, setHoveredDealKey] = useState<string | null>(null);
  const [pinnedDealKey, setPinnedDealKey] = useState<string | null>(null);
  const [showGasolineModal, setShowGasolineModal] = useState<boolean>(false);
  const {
    shouldRender: shouldRenderGasolineModal,
    isClosing: isClosingGasolineModal,
    backdropAnimClass: gasolineBackdropAnimClass,
    sheetAnimClass: gasolineSheetAnimClass,
  } = useModalTransition(showGasolineModal, () => setShowGasolineModal(false));

  useEffect(() => {
    if (!showGasolineModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showGasolineModal]);

  const [hoveredKpiSlot, setHoveredKpiSlot] = useState<{
    card: 'cases' | 'delivered' | 'finance' | 'pa';
    idx: number;
  } | null>(null);

  const chartBuckets = useMemo(
    () => (miniSeries && miniSeries.length > 0 ? miniSeries : DEFAULT_MINI_BUCKETS),
    [miniSeries]
  );

  const gasolineSummary = useMemo(
    () => calculateGasolineAllowance(commissionSummary.totalDeliveredContracts),
    [commissionSummary.totalDeliveredContracts]
  );

  const deliveryRate = stats.totalCases > 0 ? (stats.deliveredCount / stats.totalCases) * 100 : 0;
  const approvedFinanceRatio =
    stats.totalFinance > 0 ? (stats.approvedTotalFinance / stats.totalFinance) * 100 : 0;

  // Donut breakdown matching "Job Details" right card in reference image
  const dealBreakdownRows = useMemo(() => {
    const total = Math.max(1, stats.totalCases);
    const items = [
      {
        key: 'delivered',
        label: 'รับรถแล้ว',
        count: stats.deliveredCount,
        amount: stats.deliveredFinance,
        pct: (stats.deliveredCount / total) * 100,
        color: '#0086d6',
        gradStart: '#44f5e0',
        gradEnd: '#0086d6',
        gradCoords: { x1: '100%', y1: '0%', x2: '0%', y2: '100%' },
        gradId: 'tsdDealGradDelivered',
      },
      {
        key: 'approvedPending',
        label: 'อนุมัติรอรับรถ',
        count: stats.approvedPendingDeliveryCount,
        amount: stats.approvedPendingFinance,
        pct: (stats.approvedPendingDeliveryCount / total) * 100,
        color: '#ff6808',
        gradStart: '#ff9624',
        gradEnd: '#ff6808',
        gradCoords: { x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
        gradId: 'tsdDealGradApprovedPending',
      },
      {
        key: 'pending',
        label: 'รออนุมัติ',
        count: stats.pendingCount,
        amount: stats.pendingFinance,
        pct: (stats.pendingCount / total) * 100,
        color: '#1b5be0',
        gradStart: '#2e86ff',
        gradEnd: '#1b5be0',
        gradCoords: { x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
        gradId: 'tsdDealGradPending',
      },
      {
        key: 'closedOther',
        label: 'ไม่อนุมัติ/ยกเลิก',
        count: stats.rejectedOrCancelledCount,
        amount: stats.rejectedFinance,
        pct: (stats.rejectedOrCancelledCount / total) * 100,
        color: '#f0008c',
        gradStart: '#f0008c',
        gradEnd: '#8d009a',
        gradCoords: { x1: '0%', y1: '100%', x2: '100%', y2: '0%' },
        gradId: 'tsdDealGradClosedOther',
      },
      {
        key: 'paInsured',
        label: 'ทำประกัน PA',
        count: commissionSummary.totalInsuredContracts,
        amount: commissionSummary.totalCommissionBaht,
        pct: commissionSummary.achievementPercent,
        color: '#5474ff',
        gradStart: '#7b61ff',
        gradEnd: '#5474ff',
        gradCoords: { x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
        gradId: 'tsdDealGradPaInsured',
      },
    ];
    return items;
  }, [stats, commissionSummary]);

  const steppedPieSlices = useMemo(() => {
    const active = dealBreakdownRows.filter((item) => item.count > 0);
    if (active.length === 0) return [];

    const totalCount = active.reduce((sum, item) => sum + item.count, 0);
    const maxCount = Math.max(...active.map((item) => item.count), 1);

    const rankedIndices = [...active.keys()].sort((a, b) => {
      const diff = active[b].count - active[a].count;
      return diff !== 0 ? diff : a - b;
    });
    const rankMap = new Map<number, number>();
    rankedIndices.forEach((origIdx, rankIdx) => rankMap.set(origIdx, rankIdx));

    const rInner = 45;
    const haloOuterR = 49;
    const minOuterR = 64;
    const maxOuterR = 100;

    let currentAngle = -215; // Places first slice across top-left like the reference chart
    const built = active.map((item, idx) => {
      const sweepDeg = (item.count / totalCount) * 360;
      const startDeg = currentAngle;
      const endDeg = startDeg + sweepDeg;
      currentAngle = endDeg;

      const ratio = item.count / maxCount;
      const rank = rankMap.get(idx) ?? idx;
      const rankFactor = active.length > 1 ? 1 - rank / (active.length - 1) : 1;
      const weight = 0.58 * ratio + 0.42 * rankFactor;
      const rOuter = minOuterR + (maxOuterR - minOuterR) * weight;

      const midDeg = (startDeg + endDeg) / 2;
      const labelR = haloOuterR + (rOuter - haloOuterR) * 0.52;
      const labelPos = polarToCartesian(110, 110, labelR, midDeg);
      const showInsideLabel =
        (sweepDeg >= 38 && rOuter - haloOuterR >= 24) ||
        (active.length === 1 && sweepDeg >= 30);

      return {
        ...item,
        startDeg,
        endDeg,
        sweepDeg,
        rInner,
        rOuter,
        path: buildSteppedDonutSectorPath(110, 110, rInner, rOuter, startDeg, endDeg),
        labelPos,
        showInsideLabel,
      };
    });

    // Render smaller outer-radius slices first so larger stepped slices cast clean 3D shadows over neighbors
    return [...built].sort((a, b) => a.rOuter - b.rOuter);
  }, [dealBreakdownRows]);

  const focusedDealKey = hoveredDealKey ?? pinnedDealKey;
  const focusedDealRow = useMemo(
    () =>
      focusedDealKey
        ? dealBreakdownRows.find((row) => row.key === focusedDealKey) ?? null
        : null,
    [dealBreakdownRows, focusedDealKey]
  );

  // Bottom-Left Graph Data (Monthly 8 months OR Last 7 Days)
  const monthlyBarData: StatBarDatum[] = useMemo(() => {
    const [curY, curM] = currentMonthKey.split('-').map(Number);
    const buckets: { key: string; label: string; fullLabel: string }[] = [];
    for (let i = 7; i >= 0; i -= 1) {
      const d = new Date(curY, curM - 1 - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const thaiYr = String(d.getFullYear() + 543).slice(-2);
      buckets.push({
        key,
        label: THAI_MONTHS_SHORT[d.getMonth()] || key,
        fullLabel: `${THAI_MONTHS_SHORT[d.getMonth()]} ${thaiYr}`,
      });
    }

    const map = new Map<string, StatBarDatum>();
    for (const b of buckets) {
      map.set(b.key, { label: b.label, fullLabel: b.fullLabel, total: 0, delivered: 0, finance: 0 });
    }

    for (const c of savedCases) {
      const ym = getBangkokYearMonth(c.deliveryDate || c.approvalDate || c.createdAt);
      const entry = map.get(ym);
      if (!entry) continue;
      entry.total += 1;
      if (c.approvalStatus === 'approved' && c.deliveryStatus === 'delivered') {
        entry.delivered += 1;
      }
      entry.finance += Number(c.snapshot?.financeAmount) || 0;
    }

    return buckets.map((b) => map.get(b.key)!);
  }, [savedCases, currentMonthKey]);

  const weeklyBarData: StatBarDatum[] = useMemo(() => {
    const todayStr = getBangkokDateStr(Date.now());
    const [y, m, day] = todayStr.split('-').map(Number);
    const baseUtc = Date.UTC(y, m - 1, day, 5, 0, 0);
    const keys: { key: string; label: string; fullLabel: string }[] = [];

    for (let offset = 6; offset >= 0; offset -= 1) {
      const dateStr = getBangkokDateStr(baseUtc - offset * 86400_000);
      const [dy, dm, dd] = dateStr.split('-').map(Number);
      keys.push({
        key: dateStr,
        label: `${dd}/${dm}`,
        fullLabel: `${dd} ${THAI_MONTHS_SHORT[dm - 1]} ${String(dy + 543).slice(-2)}`,
      });
    }

    const map = new Map<string, StatBarDatum>();
    for (const k of keys) {
      map.set(k.key, { label: k.label, fullLabel: k.fullLabel, total: 0, delivered: 0, finance: 0 });
    }

    for (const c of savedCases) {
      const ds = getBangkokDateStr(c.createdAt);
      const entry = map.get(ds);
      if (!entry) continue;
      entry.total += 1;
      if (c.approvalStatus === 'approved' && c.deliveryStatus === 'delivered') {
        entry.delivered += 1;
      }
      entry.finance += Number(c.snapshot?.financeAmount) || 0;
    }

    return keys.map((k) => map.get(k.key)!);
  }, [savedCases]);

  const activeBarData = statGraphTab === 'monthly' ? monthlyBarData : weeklyBarData;

  const perfSummary = useMemo(() => {
    let sumTotal = 0;
    let sumDelivered = 0;
    let peakIdx = 0;
    activeBarData.forEach((d, idx) => {
      sumTotal += d.total;
      sumDelivered += d.delivered;
      if (d.total > (activeBarData[peakIdx]?.total ?? -1)) {
        peakIdx = idx;
      }
    });
    const avgTotal = activeBarData.length > 0 ? sumTotal / activeBarData.length : 0;
    return {
      sumTotal,
      sumDelivered,
      peakIdx,
      peakItem: activeBarData[peakIdx] || null,
      avgTotal,
    };
  }, [activeBarData]);

  const effectivePerfIdx = hoveredPerfIdx ?? pinnedPerfIdx;
  const spotlightPerfItem =
    effectivePerfIdx !== null ? activeBarData[effectivePerfIdx] ?? null : null;

  const sortedDealerList = useMemo(() => {
    return [...dealerSummaryList].sort((a, b) => {
      if (dealerMetricMode === 'finance') {
        return b.finance - a.finance || b.total - a.total;
      }
      return b.total - a.total || b.finance - a.finance;
    });
  }, [dealerSummaryList, dealerMetricMode]);

  const dealerRankMap = useMemo(() => {
    const map = new Map<string, number>();
    sortedDealerList.forEach((d, idx) => map.set(d.name, idx + 1));
    return map;
  }, [sortedDealerList]);

  const filteredDealerList = useMemo(() => {
    const q = dealerSearchQuery.trim().toLowerCase();
    if (!q) return sortedDealerList;
    return sortedDealerList.filter((d) => d.name.toLowerCase().includes(q));
  }, [sortedDealerList, dealerSearchQuery]);

  const maxDealerCases = useMemo(
    () => Math.max(1, ...sortedDealerList.map((d) => d.total)),
    [sortedDealerList]
  );

  const maxDealerFinance = useMemo(
    () => Math.max(1, ...sortedDealerList.map((d) => d.finance)),
    [sortedDealerList]
  );

  const focusedDealerName = hoveredDealerName ?? selectedDealerName;
  const focusedDealer = useMemo(() => {
    if (sortedDealerList.length === 0) return null;
    if (focusedDealerName) {
      return sortedDealerList.find((d) => d.name === focusedDealerName) ?? sortedDealerList[0];
    }
    return sortedDealerList[0];
  }, [sortedDealerList, focusedDealerName]);

  const focusedDealerRank = focusedDealer ? dealerRankMap.get(focusedDealer.name) ?? 1 : 1;

  const timelineItems = useMemo(() => {
    if (upcomingInstallmentSummary && upcomingInstallmentSummary.cohorts.length > 0) {
      return upcomingInstallmentSummary.cohorts.slice(0, 5).map((coh, idx) => ({
        id: coh.sortKey,
        badge: coh.shortDate,
        stepNum: `0${idx + 1}`,
        title: `${coh.count} สัญญา`,
        subtitle: formatBaht(coh.sumInstallment),
      }));
    }
    return [
      { id: 's1', badge: 'ขั้น 1', stepNum: '01', title: 'คำนวณค่างวด', subtitle: 'เลือกรถ & ดาวน์' },
      { id: 's2', badge: 'ขั้น 2', stepNum: '02', title: 'บันทึกเคส', subtitle: 'รออนุมัติ / DV' },
      { id: 's3', badge: 'ขั้น 3', stepNum: '03', title: 'รับรถส่งมอบ', subtitle: 'นับ PA & น้ำมัน' },
      { id: 's4', badge: 'ขั้น 4', stepNum: '04', title: 'งวดแรกวันที่ 2', subtitle: 'ติดตามงวด 1-9' },
    ];
  }, [upcomingInstallmentSummary]);

  return (
    <div className="space-y-3.5 animate-tab-fade">
      {/* =====================================================================
          HERO GREETING ROW (Sky-Blue Frosted Workspace)
         ===================================================================== */}
      {(() => {
        const firstName = (officerName || '').trim().split(/\s+/)[0] || '';
        const greetingText = firstName
          ? `${getThaiGreeting()}, ${firstName}`
          : 'แดชบอร์ดภาพรวมผลงาน';
        const goalPct = Math.min(
          100,
          Math.max(
            0,
            Math.round(
              commissionSummary.achievementPercent > 0
                ? commissionSummary.achievementPercent
                : deliveryRate
            )
          )
        );
        const gaugeRadius = 78;
        const gaugeArcLength = Math.PI * gaugeRadius;
        const gaugeDashOffset = gaugeArcLength * (1 - goalPct / 100);
        const gaugeTheta = Math.PI * (1 - goalPct / 100);
        const tipX = 110 + gaugeRadius * Math.cos(gaugeTheta);
        const tipY = 108 - gaugeRadius * Math.sin(gaugeTheta);
        const maxTrendFinance = Math.max(...activeBarData.map((d) => d.finance), 0);

        return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
              <div className="min-w-0">
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight leading-snug">
                  {greetingText}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  งวด {formatMonthLabel(selectedMonth)} · เคสทั้งหมด {stats.totalCases} เคส · รับรถแล้ว{' '}
                  {stats.deliveredCount} คัน
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
                <div className="flex items-center gap-0.5 saas-control-pill px-1.5 py-1 rounded-full">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onShiftMonth(-1);
                    }}
                    className="p-1.5 rounded-full hover:bg-blue-500/10 text-slate-600 dark:text-slate-200 hover:text-[#2563eb] cursor-pointer transition-colors"
                    aria-label="เดือนก่อนหน้า"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <div className="relative">
                    <select
                      aria-label="เลือกงวดเดือนของแดชบอร์ด"
                      value={selectedMonth}
                      onChange={(e) => {
                        triggerHaptic('light');
                        onSelectMonth(e.target.value);
                      }}
                      className="appearance-none bg-transparent pl-2.5 pr-6 py-1 text-xs font-bold text-slate-700 dark:text-slate-100 focus:outline-none cursor-pointer"
                    >
                      <option value="all" className="dark:bg-[#1e2634]">
                        ทุกช่วงเวลา (ทั้งหมด)
                      </option>
                      {availableMonths.map((ym) => (
                        <option key={ym} value={ym} className="dark:bg-[#1e2634]">
                          {formatMonthLabel(ym)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2" />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onShiftMonth(1);
                    }}
                    className="p-1.5 rounded-full hover:bg-blue-500/10 text-slate-600 dark:text-slate-200 hover:text-[#2563eb] cursor-pointer transition-colors"
                    aria-label="เดือนถัดไป"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {selectedMonth !== currentMonthKey && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onSelectMonth(currentMonthKey);
                    }}
                    className="p-2.5 rounded-full saas-control-pill text-[#2563eb] dark:text-blue-400 hover:brightness-97 cursor-pointer transition-all"
                    title="กลับไปยังเดือนปัจจุบัน"
                    aria-label="กลับไปยังเดือนปัจจุบัน"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    if (onStartNewCase) {
                      onStartNewCase();
                    } else {
                      onNavigateToCaseForm();
                    }
                  }}
                  className="btn-emerald-tablet rounded-full px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>คำนวณเคสใหม่</span>
                </button>
              </div>
            </div>

            {/* =====================================================================
                HERO NEUMORPHIC BENTO ROW: Recessed Trend Chart + Sculpted Goal Gauge
               ===================================================================== */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              {/* Left 8 cols: Soft Neumorphic Trend Area Chart */}
              <div className="lg:col-span-8 saas-surface-card rounded-[26px] p-4 sm:p-5 flex flex-col justify-between gap-3.5 relative">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                      ภาพรวมยอดจัด &amp; เคส
                    </div>
                    <div className="flex items-baseline gap-2.5 mt-0.5 flex-wrap">
                      <span className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-white tracking-tight tabular-nums">
                        {formatCompactBaht(stats.approvedTotalFinance)}
                      </span>
                      <span className="text-[11px] font-semibold text-[#2563eb] dark:text-blue-400 tabular-nums">
                        อนุมัติ {stats.approvalRate.toFixed(0)}% · {stats.approvedTotalCount} เคส
                      </span>
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 rounded-full neu-inset-well shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setStatGraphTab('monthly');
                      }}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                        statGraphTab === 'monthly'
                          ? 'saas-control-pill text-[#2563eb] dark:text-blue-400'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                      }`}
                    >
                      รายเดือน
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setStatGraphTab('weekly');
                      }}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                        statGraphTab === 'weekly'
                          ? 'saas-control-pill text-[#2563eb] dark:text-blue-400'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                      }`}
                    >
                      7 วัน
                    </button>
                  </div>
                </div>

                {/* Recessed Dashed Neumorphic Chart Well (Signature motif from reference) */}
                <div className="h-[198px] w-full rounded-2xl neu-dashed-well p-2.5">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={activeBarData}
                      margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="tsdHeroAreaFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.34} />
                          <stop offset="65%" stopColor="#93c5fd" stopOpacity={0.14} />
                          <stop offset="100%" stopColor="#dbeafe" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        vertical={false}
                        strokeDasharray="3 4"
                        stroke="rgba(100, 116, 139, 0.14)"
                      />
                      <XAxis
                        dataKey="label"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        dy={6}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        width={54}
                        tick={{ fontSize: 10.5, fill: '#64748b' }}
                        tickFormatter={(val: number) => {
                          if (!val) return '0';
                          if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
                          if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
                          return String(val);
                        }}
                        domain={[0, maxTrendFinance > 0 ? Math.ceil(maxTrendFinance * 1.15) : 100000]}
                      />
                      <Tooltip
                        content={<HeroTrendTooltip />}
                        cursor={{
                          stroke: 'rgba(59, 130, 246, 0.45)',
                          strokeWidth: 1.5,
                          strokeDasharray: '4 4',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="finance"
                        stroke="#2563eb"
                        strokeWidth={2.5}
                        fill="url(#tsdHeroAreaFill)"
                        activeDot={{
                          r: 5,
                          fill: '#2563eb',
                          stroke: '#ffffff',
                          strokeWidth: 2,
                        }}
                        isAnimationActive={true}
                        animationDuration={550}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                {/* Bottom 4-column unboxed summary strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2.5 border-t border-slate-300/45 dark:border-white/10 tabular-nums">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                      ยอดจัดรวม
                    </div>
                    <div className="text-sm font-extrabold text-slate-800 dark:text-white mt-0.5 truncate">
                      {formatCompactBaht(stats.totalFinance)}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                      อนุมัติแล้ว
                    </div>
                    <div className="text-sm font-extrabold text-slate-800 dark:text-white mt-0.5 truncate">
                      {stats.approvedTotalCount} เคส
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                      เฉลี่ยต่อเคส
                    </div>
                    <div className="text-sm font-extrabold text-slate-800 dark:text-white mt-0.5 truncate">
                      {formatCompactBaht(stats.avgFinance)}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                      ค่าคอมฯ PA
                    </div>
                    <div className="text-sm font-extrabold text-[#2563eb] dark:text-blue-400 mt-0.5 truncate">
                      {formatCompactBaht(commissionSummary.totalCommissionBaht)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right 4 cols: Sculpted Neumorphic Monthly Goal Arc Gauge */}
              <div className="lg:col-span-4 saas-surface-card rounded-[26px] p-4 sm:p-5 flex flex-col justify-between gap-3 relative">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-800 dark:text-white tracking-tight">
                      เป้าหมายประจำเดือน
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      อิงจากเคสรับรถแล้ว · {commissionSummary.tierRule.label}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onNavigateToCheckerCommission();
                    }}
                    className="p-2 rounded-full saas-control-pill text-[#2563eb] dark:text-blue-400 hover:scale-105 active:scale-95 cursor-pointer transition-all shrink-0"
                    title="เปิดสรุปค่าคอมฯ PA"
                    aria-label="เปิดสรุปค่าคอมฯ PA"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Semicircular Arc Gauge SVG */}
                <div className="flex flex-col items-center justify-center py-1 rounded-2xl neu-inset-well">
                  <svg
                    viewBox="0 0 220 128"
                    className="w-full max-w-[232px] h-auto overflow-visible"
                    role="img"
                    aria-label={`ความคืบหน้าเป้าหมายประจำเดือน ${goalPct}%`}
                  >
                    <defs>
                      <linearGradient id="tsdGoalArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#1d4ed8" />
                        <stop offset="55%" stopColor="#2563eb" />
                        <stop offset="100%" stopColor="#60a5fa" />
                      </linearGradient>
                    </defs>
                    {/* Track Arc */}
                    <path
                      d="M 32 108 A 78 78 0 0 1 188 108"
                      fill="none"
                      stroke="rgba(148, 163, 184, 0.24)"
                      strokeWidth={14}
                      strokeLinecap="round"
                    />
                    {/* Active Progress Arc */}
                    {goalPct > 0 && (
                      <path
                        d="M 32 108 A 78 78 0 0 1 188 108"
                        fill="none"
                        stroke="url(#tsdGoalArcGrad)"
                        strokeWidth={14}
                        strokeLinecap="round"
                        strokeDasharray={gaugeArcLength}
                        strokeDashoffset={gaugeDashOffset}
                        style={{
                          transition: 'stroke-dashoffset 0.7s cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                      />
                    )}
                    {/* Crisp Indicator Dot */}
                    <circle
                      cx={tipX}
                      cy={tipY}
                      r={7}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={3.5}
                      style={{
                        transition: 'cx 0.7s cubic-bezier(0.22, 1, 0.36, 1), cy 0.7s cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                    />
                    {/* Center Percentage */}
                    <text
                      x="110"
                      y="93"
                      textAnchor="middle"
                      className="fill-slate-800 dark:fill-white font-black tabular-nums"
                      style={{ fontSize: '34px' }}
                    >
                      {goalPct}%
                    </text>
                    <text
                      x="110"
                      y="112"
                      textAnchor="middle"
                      className="fill-slate-500 dark:fill-slate-400 font-semibold"
                      style={{ fontSize: '11px' }}
                    >
                      {commissionSummary.achievementPercent > 0 ? 'Achievement PA' : 'อัตราส่งมอบสำเร็จ'}
                    </text>
                  </svg>
                </div>

                {/* Bottom 3 Compact Neumorphic Mini Cells */}
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onOpenSavedCases();
                    }}
                    className="rounded-xl saas-control-pill hover:-translate-y-0.5 active:scale-[0.98] px-2.5 py-2 text-left transition-all cursor-pointer min-w-0"
                  >
                    <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                      รับรถแล้ว
                    </div>
                    <div className="text-sm font-extrabold text-slate-800 dark:text-white mt-0.5 truncate">
                      {stats.deliveredCount} คัน
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onNavigateToDocuments();
                    }}
                    className="rounded-xl saas-control-pill hover:-translate-y-0.5 active:scale-[0.98] px-2.5 py-2 text-left transition-all cursor-pointer min-w-0"
                  >
                    <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                      รอรับรถ
                    </div>
                    <div className="text-sm font-extrabold text-slate-800 dark:text-white mt-0.5 truncate">
                      {stats.approvedPendingDeliveryCount} คัน
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onNavigateToCheckerCommission();
                    }}
                    className="rounded-xl btn-emerald-tablet px-2.5 py-2 text-left cursor-pointer min-w-0"
                  >
                    <div className="text-[10px] font-semibold text-blue-100 truncate">
                      ค่าคอมฯ
                    </div>
                    <div className="text-sm font-extrabold mt-0.5 truncate">
                      {formatCompactBaht(commissionSummary.totalCommissionBaht)}
                    </div>
                  </button>
                </div>
              </div>
            </section>
          </>
        );
      })()}

      {/* =====================================================================
          ROW 1: 4 Dimensional KPI Cards with Interactive 3D Mini Charts & Rings
         ===================================================================== */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
        {/* KPI 1: เคสทั้งหมด — 3D Layered Crystal Capsules */}
        {(() => {
          const maxCases = Math.max(1, ...chartBuckets.map((b) => b.casesCount));
          const peakIdx = chartBuckets.reduce(
            (best, b, idx, arr) => (b.casesCount > (arr[best]?.casesCount ?? -1) ? idx : best),
            0
          );
          const activeIdx =
            hoveredKpiSlot?.card === 'cases' ? hoveredKpiSlot.idx : null;
          const activeBucket = activeIdx !== null ? chartBuckets[activeIdx] : null;
          const peakBucket = chartBuckets[peakIdx];
          const slotW = 180 / chartBuckets.length;

          return (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenSavedCases();
              }}
              onMouseLeave={() =>
                setHoveredKpiSlot((prev) => (prev?.card === 'cases' ? null : prev))
              }
              className="group relative overflow-hidden text-left h-full rounded-2xl saas-kpi-indigo hover:border-sky-300/90 dark:hover:border-sky-500/60 hover:-translate-y-0.5 active:scale-[0.99] p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-200 cursor-pointer min-w-0"
            >
              {/* Top Specular Highlight & Corner Ambient Glow */}
              <span
                className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-sky-300/35 to-transparent"
                aria-hidden="true"
              />
              <span
                className="pointer-events-none -right-6 -top-6 absolute w-24 h-24 rounded-full bg-sky-400/16 dark:bg-sky-500/15 blur-xl group-hover:bg-sky-400/24 transition-colors duration-300"
                aria-hidden="true"
              />

              {/* Top Row: Icon + Primary Stat + Glowing Ring */}
              <div className="relative flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1.5">
                  <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#1a6fc4] via-[#268de8] to-[#38bdf8] text-white flex items-center justify-center shadow-sm shadow-sky-600/25 ring-1 ring-white/70 dark:ring-white/15 group-hover:scale-105 transition-transform duration-200">
                    <FolderArchive className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-xl font-black text-[#193B64] dark:text-white tabular-nums leading-tight">
                      {stats.totalCases}
                    </div>
                    <div className="text-[11px] font-semibold text-[#71869D] dark:text-slate-400 mt-0.5">
                      <MarqueeText>เคสทั้งหมด · อนุมัติ {stats.approvedTotalCount}</MarqueeText>
                    </div>
                  </div>
                </div>
                <CircularRing
                  percent={stats.approvalRate}
                  gradientId="tsd-ring-cases"
                  startColor="#38bdf8"
                  endColor="#5b5be6"
                  glowColor="#5b5be6"
                  subLabel="อนุมัติ"
                />
              </div>

              {/* Bottom Interactive 3D Crystal Capsules Chart */}
              <div className="relative pt-2 border-t border-slate-100/90 dark:border-slate-800/80 space-y-1">
                <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums min-w-0">
                  <MarqueeText fitContent className="font-semibold text-slate-400 dark:text-slate-500 max-w-[48%]">
                    {activeBucket ? `ช่วง ${activeBucket.label}` : 'สถิติ 6 ช่วง'}
                  </MarqueeText>
                  <MarqueeText fitContent className="font-bold text-indigo-600 dark:text-sky-300 max-w-[52%]">
                    {activeBucket
                      ? `${activeBucket.casesCount} เคส · อนุมัติ ${activeBucket.approvedCount}`
                      : peakBucket && peakBucket.casesCount > 0
                        ? `สูงสุด ${peakBucket.casesCount} เคส`
                        : 'รอข้อมูลเคส'}
                  </MarqueeText>
                </div>

                <div className="h-[52px] w-full">
                  <svg viewBox="0 0 180 54" className="w-full h-full overflow-visible">
                    <defs>
                      <linearGradient id="tsdCasesFillGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#53C9F2" />
                        <stop offset="52%" stopColor="#168FE8" />
                        <stop offset="100%" stopColor="#0875D1" />
                      </linearGradient>
                      <linearGradient id="tsdCasesShellGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#53C9F2" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="#52D9AE" stopOpacity="0.08" />
                      </linearGradient>
                      <filter id="tsdCasesGlow" x="-25%" y="-25%" width="150%" height="150%">
                        <feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#168FE8" floodOpacity="0.34" />
                      </filter>
                    </defs>

                    <line
                      x1="4"
                      y1="40.5"
                      x2="176"
                      y2="40.5"
                      stroke="currentColor"
                      className="text-indigo-900/10 dark:text-indigo-200/15"
                      strokeWidth="1"
                      strokeLinecap="round"
                    />

                    {chartBuckets.map((b, idx) => {
                      const barW = 14.5;
                      const x = idx * slotW + (slotW - barW) / 2;
                      const totalH = b.casesCount > 0 ? Math.max(8, (b.casesCount / maxCases) * 30) : 4;
                      const approvedH =
                        b.approvedCount > 0
                          ? Math.max(5.5, Math.min(totalH, (b.approvedCount / maxCases) * 30))
                          : b.casesCount > 0
                            ? 3.5
                            : 0;
                      const totalY = 40 - totalH;
                      const approvedY = 40 - approvedH;
                      const isPeak = idx === peakIdx && b.casesCount > 0;
                      const isHovered = activeIdx === idx;
                      const isDimmed = activeIdx !== null && !isHovered;

                      return (
                        <g
                          key={`cases-${b.label}-${idx}`}
                          onMouseEnter={() => setHoveredKpiSlot({ card: 'cases', idx })}
                          onTouchStart={() => setHoveredKpiSlot({ card: 'cases', idx })}
                          className="animate-kpi-mini-bar cursor-pointer"
                          style={{
                            animationDelay: `${idx * 45}ms`,
                            opacity: isDimmed ? 0.45 : 1,
                            transition: 'opacity 160ms ease',
                          }}
                        >
                          <rect x={idx * slotW} y={0} width={slotW} height={54} fill="transparent" />
                          <ellipse
                            cx={x + barW / 2}
                            cy={41.6}
                            rx={barW * 0.45}
                            ry={1.3}
                            fill="#4338ca"
                            fillOpacity={b.casesCount > 0 ? (isHovered ? 0.28 : 0.14) : 0.05}
                          />
                          <rect
                            x={x}
                            y={totalY}
                            width={barW}
                            height={totalH}
                            rx={4}
                            fill="url(#tsdCasesShellGrad)"
                            stroke="#6366f1"
                            strokeOpacity={isHovered ? 0.85 : b.casesCount > 0 ? 0.42 : 0.16}
                            strokeWidth={isHovered ? 1.1 : 0.75}
                          />
                          {approvedH > 0 && (
                            <g filter={isPeak || isHovered ? 'url(#tsdCasesGlow)' : undefined}>
                              <rect
                                x={x + 1.5}
                                y={approvedY}
                                width={barW - 3}
                                height={approvedH}
                                rx={3}
                                fill="url(#tsdCasesFillGrad)"
                              />
                              <rect
                                x={x + 2.6}
                                y={approvedY + 1.1}
                                width={Math.max(2, barW - 5.2)}
                                height={Math.min(3.5, Math.max(1.5, approvedH * 0.28))}
                                rx={1.4}
                                fill="#ffffff"
                                fillOpacity={0.65}
                              />
                            </g>
                          )}
                          {(isPeak || isHovered) && b.casesCount > 0 && (
                            <g>
                              <circle
                                cx={x + barW / 2}
                                cy={Math.max(3.5, totalY - 3.4)}
                                r={2.2}
                                fill="#5b5be6"
                                className="animate-fuel-tip-ping"
                                style={{
                                  transformOrigin: `${x + barW / 2}px ${Math.max(3.5, totalY - 3.4)}px`,
                                }}
                              />
                              <circle
                                cx={x + barW / 2}
                                cy={Math.max(3.5, totalY - 3.4)}
                                r={1.7}
                                fill="#ffffff"
                                stroke="#4f46e5"
                                strokeWidth={1.1}
                              />
                            </g>
                          )}
                          <text
                            x={x + barW / 2}
                            y={51}
                            textAnchor="middle"
                            fontSize="7.5"
                            fontWeight={isHovered ? 800 : 600}
                            fill="currentColor"
                            className={
                              isHovered
                                ? 'text-indigo-600 dark:text-sky-300'
                                : 'text-slate-400 dark:text-slate-500'
                            }
                          >
                            {b.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </button>
          );
        })()}

        {/* KPI 2: รับรถแล้ว — 3D Luminous Area Wave Sparkline */}
        {(() => {
          const maxDelivered = Math.max(1, ...chartBuckets.map((b) => b.deliveredCount));
          const count = chartBuckets.length;
          const slotW = 180 / count;
          const points = chartBuckets.map((b, idx) => {
            const x = count > 1 ? 14 + (idx / (count - 1)) * 152 : 90;
            const y = b.deliveredCount > 0 ? 35 - (b.deliveredCount / maxDelivered) * 25 : 37;
            return { x, y, count: b.deliveredCount, label: b.label };
          });
          const linePath = buildSmoothWavePath(points);
          const areaPath =
            points.length > 0
              ? `${linePath} L ${points[points.length - 1].x.toFixed(2)} 40 L ${points[0].x.toFixed(2)} 40 Z`
              : '';
          let latestActiveIdx = points.length - 1;
          for (let i = points.length - 1; i >= 0; i--) {
            if (points[i].count > 0) {
              latestActiveIdx = i;
              break;
            }
          }
          const activeIdx =
            hoveredKpiSlot?.card === 'delivered' ? hoveredKpiSlot.idx : null;
          const activeBucket = activeIdx !== null ? chartBuckets[activeIdx] : null;

          return (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onNavigateToPeriodClosing();
              }}
              onMouseLeave={() =>
                setHoveredKpiSlot((prev) => (prev?.card === 'delivered' ? null : prev))
              }
              className="group relative overflow-hidden text-left h-full rounded-2xl saas-kpi-emerald hover:border-emerald-300/90 dark:hover:border-emerald-600/80 hover:-translate-y-0.5 active:scale-[0.99] p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-200 cursor-pointer min-w-0"
            >
              <span
                className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-emerald-300/35 to-transparent"
                aria-hidden="true"
              />
              <span
                className="pointer-events-none -right-6 -top-6 absolute w-24 h-24 rounded-full bg-emerald-400/14 dark:bg-emerald-500/15 blur-xl group-hover:bg-emerald-400/24 transition-colors duration-300"
                aria-hidden="true"
              />

              <div className="relative flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1.5">
                  <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white flex items-center justify-center shadow-sm shadow-emerald-500/25 ring-1 ring-white/50 dark:ring-white/15 group-hover:scale-105 transition-transform duration-200">
                    <PackageCheck className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-xl font-black text-slate-900 dark:text-white tabular-nums leading-tight">
                      {stats.deliveredCount}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                      <MarqueeText>รับรถแล้ว · {formatCompactBaht(stats.deliveredFinance)}</MarqueeText>
                    </div>
                  </div>
                </div>
                <CircularRing
                  percent={deliveryRate}
                  gradientId="tsd-ring-delivered"
                  startColor="#34d399"
                  endColor="#0d9488"
                  glowColor="#10b981"
                  subLabel="ส่งมอบ"
                />
              </div>

              {/* Bottom Interactive 3D Smooth Area Sparkline */}
              <div className="relative pt-2 border-t border-slate-100/90 dark:border-slate-800/80 space-y-1">
                <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums min-w-0">
                  <MarqueeText fitContent className="font-semibold text-slate-400 dark:text-slate-500 max-w-[46%]">
                    {activeBucket ? `ช่วง ${activeBucket.label}` : 'แนวโน้มส่งมอบ'}
                  </MarqueeText>
                  <MarqueeText fitContent className="font-bold text-emerald-600 dark:text-emerald-300 max-w-[54%]">
                    {activeBucket
                      ? `รับรถ ${activeBucket.deliveredCount} คัน`
                      : `รอรับรถ ${stats.approvedPendingDeliveryCount} คัน`}
                  </MarqueeText>
                </div>

                <div className="h-[52px] w-full">
                  <svg viewBox="0 0 180 54" className="w-full h-full overflow-visible">
                    <defs>
                      <linearGradient id="tsdDeliveredAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10b981" stopOpacity="0.46" />
                        <stop offset="65%" stopColor="#14b8a6" stopOpacity="0.16" />
                        <stop offset="100%" stopColor="#0d9488" stopOpacity="0.02" />
                      </linearGradient>
                      <linearGradient id="tsdDeliveredStrokeGrad" x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="#52D9AE" />
                        <stop offset="50%" stopColor="#28BDE6" />
                        <stop offset="100%" stopColor="#168FE8" />
                      </linearGradient>
                      <filter id="tsdDeliveredGlow" x="-20%" y="-25%" width="140%" height="160%">
                        <feDropShadow dx="0" dy="2.5" stdDeviation="2.2" floodColor="#059669" floodOpacity="0.36" />
                      </filter>
                    </defs>

                    <line
                      x1="4"
                      y1="40.5"
                      x2="176"
                      y2="40.5"
                      stroke="currentColor"
                      className="text-emerald-900/10 dark:text-emerald-200/15"
                      strokeWidth="1"
                      strokeLinecap="round"
                    />

                    {points.map((pt, idx) => (
                      <line
                        key={`deliv-guide-${idx}`}
                        x1={pt.x}
                        y1={pt.y}
                        x2={pt.x}
                        y2={40}
                        stroke="currentColor"
                        className={
                          activeIdx === idx
                            ? 'text-emerald-500/45 dark:text-emerald-300/45'
                            : 'text-emerald-700/15 dark:text-emerald-300/15'
                        }
                        strokeWidth={activeIdx === idx ? 1.1 : 0.75}
                        strokeDasharray="1.8 1.8"
                      />
                    ))}

                    {areaPath && (
                      <path
                        d={areaPath}
                        fill="url(#tsdDeliveredAreaGrad)"
                        className="animate-kpi-mini-area"
                      />
                    )}

                    {linePath && (
                      <g filter="url(#tsdDeliveredGlow)">
                        <path
                          d={linePath}
                          fill="none"
                          stroke="url(#tsdDeliveredStrokeGrad)"
                          strokeWidth={2.4}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="animate-kpi-mini-line"
                        />
                        <path
                          d={linePath}
                          fill="none"
                          stroke="#ffffff"
                          strokeOpacity={0.58}
                          strokeWidth={0.85}
                          strokeLinecap="round"
                          transform="translate(0, -0.7)"
                          className="animate-kpi-mini-line"
                        />
                      </g>
                    )}

                    {points.map((pt, idx) => {
                      const isHovered = activeIdx === idx;
                      const isHeroNode =
                        isHovered || (activeIdx === null && idx === latestActiveIdx && pt.count > 0);
                      return (
                        <g
                          key={`deliv-pt-${idx}`}
                          onMouseEnter={() => setHoveredKpiSlot({ card: 'delivered', idx })}
                          onTouchStart={() => setHoveredKpiSlot({ card: 'delivered', idx })}
                          className="cursor-pointer"
                        >
                          <rect x={idx * slotW} y={0} width={slotW} height={54} fill="transparent" />
                          {isHeroNode && (
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={4.5}
                              fill="#10b981"
                              fillOpacity={0.32}
                              className="animate-fuel-tip-ping"
                              style={{ transformOrigin: `${pt.x}px ${pt.y}px` }}
                            />
                          )}
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={isHeroNode ? 3 : pt.count > 0 ? 2.2 : 1.5}
                            fill={pt.count > 0 || isHovered ? '#ffffff' : '#10b981'}
                            fillOpacity={pt.count > 0 || isHovered ? 1 : 0.35}
                            stroke={pt.count > 0 || isHovered ? '#059669' : 'none'}
                            strokeWidth={isHeroNode ? 1.6 : 1.2}
                          />
                          <text
                            x={pt.x}
                            y={51}
                            textAnchor="middle"
                            fontSize="7.5"
                            fontWeight={isHovered ? 800 : 600}
                            fill="currentColor"
                            className={
                              isHovered
                                ? 'text-emerald-600 dark:text-emerald-300'
                                : 'text-slate-400 dark:text-slate-500'
                            }
                          >
                            {pt.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </button>
          );
        })()}

        {/* KPI 3: ยอดจัดไฟแนนซ์รวม — 3D Isometric Finance Prisms */}
        {(() => {
          const maxFinance = Math.max(1, ...chartBuckets.map((b) => b.financeAmount));
          const nonZero = chartBuckets.filter((b) => b.financeAmount > 0).map((b) => b.financeAmount);
          const avgBucketFinance =
            nonZero.length > 0 ? nonZero.reduce((sum, v) => sum + v, 0) / nonZero.length : 0;
          const avgLineY = avgBucketFinance > 0 ? 39.5 - (avgBucketFinance / maxFinance) * 28 : 37;
          const slotW = 180 / chartBuckets.length;
          const activeIdx =
            hoveredKpiSlot?.card === 'finance' ? hoveredKpiSlot.idx : null;
          const activeBucket = activeIdx !== null ? chartBuckets[activeIdx] : null;

          return (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onNavigateToCaseForm();
              }}
              onMouseLeave={() =>
                setHoveredKpiSlot((prev) => (prev?.card === 'finance' ? null : prev))
              }
              className="group relative overflow-hidden text-left h-full rounded-2xl saas-kpi-amber hover:border-amber-300/90 dark:hover:border-amber-600/80 hover:-translate-y-0.5 active:scale-[0.99] p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-200 cursor-pointer min-w-0"
            >
              <span
                className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-amber-300/35 to-transparent"
                aria-hidden="true"
              />
              <span
                className="pointer-events-none -right-6 -top-6 absolute w-24 h-24 rounded-full bg-amber-400/16 dark:bg-amber-500/15 blur-xl group-hover:bg-amber-400/26 transition-colors duration-300"
                aria-hidden="true"
              />

              <div className="relative flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1.5">
                  <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white flex items-center justify-center shadow-sm shadow-amber-500/25 ring-1 ring-white/50 dark:ring-white/15 group-hover:scale-105 transition-transform duration-200">
                    <Banknote className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-lg xl:text-xl font-black text-slate-900 dark:text-white tabular-nums leading-tight">
                      <MarqueeText>{formatCompactBaht(stats.totalFinance)}</MarqueeText>
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                      <MarqueeText>ยอดจัดรวม · เฉลี่ย {formatCompactBaht(stats.avgFinance)}</MarqueeText>
                    </div>
                  </div>
                </div>
                <CircularRing
                  percent={approvedFinanceRatio}
                  gradientId="tsd-ring-finance"
                  startColor="#fbbf24"
                  endColor="#ea580c"
                  glowColor="#f59e0b"
                  subLabel="อนุมัติ"
                />
              </div>

              {/* Bottom Interactive 3D Isometric Finance Prisms */}
              <div className="relative pt-2 border-t border-slate-100/90 dark:border-slate-800/80 space-y-1">
                <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums min-w-0">
                  <MarqueeText fitContent className="font-semibold text-slate-400 dark:text-slate-500 max-w-[44%]">
                    {activeBucket ? `ช่วง ${activeBucket.label}` : 'ยอดจัด 6 ช่วง'}
                  </MarqueeText>
                  <MarqueeText fitContent className="font-bold text-amber-600 dark:text-amber-300 max-w-[56%]">
                    {activeBucket
                      ? formatCompactBaht(activeBucket.financeAmount)
                      : `รับรถแล้ว ${formatCompactBaht(stats.deliveredFinance)}`}
                  </MarqueeText>
                </div>

                <div className="h-[52px] w-full">
                  <svg viewBox="0 0 180 54" className="w-full h-full overflow-visible">
                    <defs>
                      <linearGradient id="tsdFinanceFrontGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#fbbf24" />
                        <stop offset="55%" stopColor="#f59e0b" />
                        <stop offset="100%" stopColor="#d97706" />
                      </linearGradient>
                      <linearGradient id="tsdFinanceSideGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#d97706" />
                        <stop offset="100%" stopColor="#92400e" />
                      </linearGradient>
                      <filter id="tsdFinanceGlow" x="-25%" y="-25%" width="150%" height="150%">
                        <feDropShadow dx="1" dy="2.5" stdDeviation="2" floodColor="#d97706" floodOpacity="0.34" />
                      </filter>
                    </defs>

                    <line
                      x1="4"
                      y1="40.5"
                      x2="176"
                      y2="40.5"
                      stroke="currentColor"
                      className="text-amber-900/10 dark:text-amber-200/15"
                      strokeWidth="1"
                      strokeLinecap="round"
                    />

                    {chartBuckets.map((b, idx) => {
                      const frontW = 11.5;
                      const depthX = 3.8;
                      const depthY = 2.8;
                      const x = idx * slotW + (slotW - (frontW + depthX)) / 2;
                      const barH =
                        b.financeAmount > 0 ? Math.max(6.5, (b.financeAmount / maxFinance) * 28.5) : 3;
                      const y = 40 - barH;
                      const isPeak = b.financeAmount === maxFinance && b.financeAmount > 0;
                      const isHovered = activeIdx === idx;
                      const isDimmed = activeIdx !== null && !isHovered;

                      return (
                        <g
                          key={`fin-${b.label}-${idx}`}
                          onMouseEnter={() => setHoveredKpiSlot({ card: 'finance', idx })}
                          onTouchStart={() => setHoveredKpiSlot({ card: 'finance', idx })}
                          className="animate-kpi-mini-bar cursor-pointer"
                          style={{
                            animationDelay: `${idx * 50}ms`,
                            opacity: isDimmed ? 0.42 : 1,
                            transition: 'opacity 160ms ease',
                          }}
                          filter={isPeak || isHovered ? 'url(#tsdFinanceGlow)' : undefined}
                        >
                          <rect x={idx * slotW} y={0} width={slotW} height={54} fill="transparent" />
                          <ellipse
                            cx={x + (frontW + depthX) / 2}
                            cy={41.6}
                            rx={frontW * 0.6}
                            ry={1.3}
                            fill="#92400e"
                            fillOpacity={b.financeAmount > 0 ? (isHovered ? 0.28 : 0.16) : 0.05}
                          />
                          {/* 3D Right Facet */}
                          <polygon
                            points={`${x + frontW},${y} ${x + frontW + depthX},${y - depthY} ${x + frontW + depthX},${40 - depthY} ${x + frontW},40`}
                            fill="url(#tsdFinanceSideGrad)"
                            fillOpacity={b.financeAmount > 0 ? 0.92 : 0.22}
                          />
                          {/* 3D Top Diamond Facet */}
                          <polygon
                            points={`${x},${y} ${x + depthX},${y - depthY} ${x + frontW + depthX},${y - depthY} ${x + frontW},${y}`}
                            fill={b.financeAmount > 0 ? '#fef08a' : '#fde68a'}
                            fillOpacity={b.financeAmount > 0 ? 0.96 : 0.35}
                          />
                          {/* Front Crystal Face */}
                          <rect
                            x={x}
                            y={y}
                            width={frontW}
                            height={barH}
                            rx={1.3}
                            fill="url(#tsdFinanceFrontGrad)"
                            fillOpacity={b.financeAmount > 0 ? 1 : 0.28}
                          />
                          {b.financeAmount > 0 && barH > 6 && (
                            <line
                              x1={x + 1.4}
                              y1={y + 1.2}
                              x2={x + 1.4}
                              y2={39}
                              stroke="#ffffff"
                              strokeOpacity={0.5}
                              strokeWidth={0.95}
                              strokeLinecap="round"
                            />
                          )}
                          <text
                            x={x + (frontW + depthX) / 2}
                            y={51}
                            textAnchor="middle"
                            fontSize="7.5"
                            fontWeight={isHovered ? 800 : 600}
                            fill="currentColor"
                            className={
                              isHovered
                                ? 'text-amber-600 dark:text-amber-300'
                                : 'text-slate-400 dark:text-slate-500'
                            }
                          >
                            {b.label}
                          </text>
                        </g>
                      );
                    })}

                    {/* Average Benchmark Reference Line */}
                    {avgBucketFinance > 0 && (
                      <g className="pointer-events-none animate-kpi-mini-area">
                        <line
                          x1="4"
                          y1={avgLineY}
                          x2="174"
                          y2={avgLineY}
                          stroke="#ea580c"
                          strokeOpacity={0.55}
                          strokeWidth="1"
                          strokeDasharray="3 2.5"
                        />
                        <circle
                          cx="173"
                          cy={avgLineY}
                          r={1.8}
                          fill="#ffffff"
                          stroke="#ea580c"
                          strokeWidth={1.1}
                        />
                      </g>
                    )}
                  </svg>
                </div>
              </div>
            </button>
          );
        })()}

        {/* KPI 4: PA Insurance Mix + Penetration Columns */}
        {(() => {
          const totalMix = Math.max(
            1,
            commissionSummary.paCount +
              commissionSummary.paPlusCount +
              commissionSummary.totalNoInsuranceContracts
          );
          const paShareW = (commissionSummary.paCount / totalMix) * 100;
          const paPlusShareW = (commissionSummary.paPlusCount / totalMix) * 100;
          const noPaShareW = (commissionSummary.totalNoInsuranceContracts / totalMix) * 100;
          const maxPaDelivered = Math.max(
            1,
            ...chartBuckets.map((b) => Math.max(b.paDeliveredCount, b.paInsuredCount))
          );
          const slotW = 180 / chartBuckets.length;
          const activeIdx =
            hoveredKpiSlot?.card === 'pa' ? hoveredKpiSlot.idx : null;
          const activeBucket = activeIdx !== null ? chartBuckets[activeIdx] : null;

          return (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onNavigateToCheckerCommission();
              }}
              onMouseLeave={() =>
                setHoveredKpiSlot((prev) => (prev?.card === 'pa' ? null : prev))
              }
              className="group relative overflow-hidden text-left h-full rounded-2xl saas-kpi-violet hover:border-violet-300/90 dark:hover:border-violet-600/80 hover:-translate-y-0.5 active:scale-[0.99] p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-200 cursor-pointer min-w-0"
            >
              <span
                className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-violet-300/35 to-transparent"
                aria-hidden="true"
              />
              <span
                className="pointer-events-none -right-6 -top-6 absolute w-24 h-24 rounded-full bg-violet-400/14 dark:bg-violet-500/15 blur-xl group-hover:bg-violet-400/24 transition-colors duration-300"
                aria-hidden="true"
              />

              {/* Top Row: 3-Line PA Breakdown + Glowing Tier Ring */}
              <div className="relative flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1.5 text-[11px] font-semibold">
                  <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
                    <MarqueeText className="flex-1 min-w-0">PA ปกติ</MarqueeText>
                    <span className="font-mono font-extrabold text-slate-900 dark:text-white tabular-nums ml-auto shrink-0">
                      {commissionSummary.paCount}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                    <MarqueeText className="flex-1 min-w-0">PA Plus</MarqueeText>
                    <span className="font-mono font-extrabold text-slate-900 dark:text-white tabular-nums ml-auto shrink-0">
                      {commissionSummary.paPlusCount}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                    <MarqueeText className="flex-1 min-w-0">ไม่ทำ PA</MarqueeText>
                    <span className="font-mono font-extrabold text-slate-900 dark:text-white tabular-nums ml-auto shrink-0">
                      {commissionSummary.totalNoInsuranceContracts}
                    </span>
                  </div>
                </div>
                <CircularRing
                  percent={commissionSummary.achievementPercent}
                  gradientId="tsd-ring-pa"
                  startColor="#818cf8"
                  endColor="#7c3aed"
                  glowColor="#6366f1"
                  subLabel={`Tier ${commissionSummary.tier}`}
                />
              </div>

              {/* Bottom Interactive PA Mix Ribbon + 6-Period Penetration Chart */}
              <div className="relative pt-2 border-t border-slate-100/90 dark:border-slate-800/80 space-y-1">
                <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums min-w-0">
                  <MarqueeText fitContent className="font-semibold text-slate-400 dark:text-slate-500 max-w-[46%]">
                    {activeBucket ? `ช่วง ${activeBucket.label}` : 'สัดส่วน PA 6 ช่วง'}
                  </MarqueeText>
                  <MarqueeText fitContent className="font-bold text-violet-600 dark:text-violet-300 max-w-[54%]">
                    {activeBucket
                      ? `ทำ PA ${activeBucket.paInsuredCount}/${activeBucket.paDeliveredCount}`
                      : `คอม ${formatBaht(commissionSummary.totalCommissionBaht)}`}
                  </MarqueeText>
                </div>

                {/* Proportional 3D Stacked Mix Ribbon */}
                <div
                  className="relative h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex shadow-inner"
                  aria-hidden="true"
                >
                  {commissionSummary.totalDeliveredContracts > 0 ? (
                    <>
                      {paShareW > 0 && (
                        <div
                          className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-500"
                          style={{ width: `${paShareW}%` }}
                        />
                      )}
                      {paPlusShareW > 0 && (
                        <div
                          className="h-full bg-gradient-to-r from-amber-400 to-orange-400 transition-all duration-500"
                          style={{ width: `${paPlusShareW}%` }}
                        />
                      )}
                      {noPaShareW > 0 && (
                        <div
                          className="h-full bg-gradient-to-r from-emerald-400 to-teal-500 transition-all duration-500"
                          style={{ width: `${noPaShareW}%` }}
                        />
                      )}
                    </>
                  ) : (
                    <div className="h-full w-full bg-slate-200/70 dark:bg-slate-700/60" />
                  )}
                  <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-white/45" />
                </div>

                {/* 6-Period PA Penetration Columns */}
                <div className="h-[40px] w-full">
                  <svg viewBox="0 0 180 42" className="w-full h-full overflow-visible">
                    <defs>
                      <linearGradient id="tsdPaFillGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#a78bfa" />
                        <stop offset="55%" stopColor="#6366f1" />
                        <stop offset="100%" stopColor="#4f46e5" />
                      </linearGradient>
                    </defs>

                    <line
                      x1="4"
                      y1="29.5"
                      x2="176"
                      y2="29.5"
                      stroke="currentColor"
                      className="text-violet-900/10 dark:text-violet-200/15"
                      strokeWidth="1"
                      strokeLinecap="round"
                    />

                    {chartBuckets.map((b, idx) => {
                      const barW = 13;
                      const x = idx * slotW + (slotW - barW) / 2;
                      const delivVal = Math.max(b.paDeliveredCount, b.paInsuredCount);
                      const delivH =
                        delivVal > 0 ? Math.max(6, (delivVal / maxPaDelivered) * 23) : 3;
                      const insH =
                        b.paInsuredCount > 0
                          ? Math.max(4.5, Math.min(delivH, (b.paInsuredCount / maxPaDelivered) * 23))
                          : 0;
                      const delivY = 29 - delivH;
                      const insY = 29 - insH;
                      const isHovered = activeIdx === idx;
                      const isDimmed = activeIdx !== null && !isHovered;

                      return (
                        <g
                          key={`pa-${b.label}-${idx}`}
                          onMouseEnter={() => setHoveredKpiSlot({ card: 'pa', idx })}
                          onTouchStart={() => setHoveredKpiSlot({ card: 'pa', idx })}
                          className="animate-kpi-mini-bar cursor-pointer"
                          style={{
                            animationDelay: `${idx * 45}ms`,
                            opacity: isDimmed ? 0.45 : 1,
                            transition: 'opacity 160ms ease',
                          }}
                        >
                          <rect x={idx * slotW} y={0} width={slotW} height={42} fill="transparent" />
                          <rect
                            x={x}
                            y={delivY}
                            width={barW}
                            height={delivH}
                            rx={3}
                            fill="#818cf8"
                            fillOpacity={delivVal > 0 ? 0.2 : 0.08}
                            stroke="#6366f1"
                            strokeOpacity={isHovered ? 0.85 : delivVal > 0 ? 0.42 : 0.16}
                            strokeWidth={isHovered ? 1 : 0.7}
                          />
                          {insH > 0 && (
                            <>
                              <rect
                                x={x + 1.3}
                                y={insY}
                                width={barW - 2.6}
                                height={insH}
                                rx={2.2}
                                fill="url(#tsdPaFillGrad)"
                              />
                              <rect
                                x={x + 2.3}
                                y={insY + 0.9}
                                width={Math.max(2, barW - 4.6)}
                                height={Math.min(2.6, Math.max(1.2, insH * 0.28))}
                                rx={1.1}
                                fill="#ffffff"
                                fillOpacity={0.62}
                              />
                            </>
                          )}
                          <text
                            x={x + barW / 2}
                            y={39.5}
                            textAnchor="middle"
                            fontSize="7.5"
                            fontWeight={isHovered ? 800 : 600}
                            fill="currentColor"
                            className={
                              isHovered
                                ? 'text-violet-600 dark:text-violet-300'
                                : 'text-slate-400 dark:text-slate-500'
                            }
                          >
                            {b.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </button>
          );
        })()}
      </section>

      {/* =====================================================================
          ROW 2: Left 2x2 Gradient Wave Cards + Right Deal Breakdown & Donut
         ===================================================================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left 6 cols: 2x2 Sculpted Neumorphic Action & Metric Tiles */}
        <div className="lg:col-span-6 saas-surface-card rounded-[26px] p-4 flex flex-col justify-between">
          <div className="grid grid-cols-2 gap-3.5 h-full">
            {/* Tile 1: Approved Finance (Soft Blue Icon Socket) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onNavigateToPeriodClosing();
              }}
              className="group relative rounded-2xl saas-control-pill hover:-translate-y-0.5 active:scale-[0.985] p-4 text-left flex flex-col justify-between gap-3 min-h-[124px] transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-blue-100/90 dark:bg-blue-500/20 text-[#2563eb] dark:text-blue-300 flex items-center justify-center shrink-0">
                  <Banknote className="w-5 h-5" />
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#2563eb] group-hover:translate-x-0.5 transition-all" />
              </div>
              <div className="space-y-0.5">
                <div className="text-xl xl:text-2xl font-black text-slate-800 dark:text-white tabular-nums tracking-tight">
                  {formatCompactBaht(stats.approvedTotalFinance)}
                </div>
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  ยอดจัดอนุมัติ · {stats.approvedTotalCount} เคส
                </div>
                <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                  แตะเพื่อเปิดสรุปปิดยอด
                </div>
              </div>
            </button>

            {/* Tile 2: Gasoline Allowance (Soft Mint-Green Icon Socket) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setShowGasolineModal(true);
              }}
              className="group relative rounded-2xl saas-control-pill hover:-translate-y-0.5 active:scale-[0.985] p-4 text-left flex flex-col justify-between gap-3 min-h-[124px] transition-all cursor-pointer"
              title="แตะเพื่อเปิดกล่องสรุปยอดค่าน้ำมันและจำลองเป้าหมาย"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Fuel className="w-5 h-5" />
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 group-hover:translate-x-0.5 transition-all" />
              </div>
              <div className="space-y-0.5">
                <div className="text-xl xl:text-2xl font-black text-slate-800 dark:text-white tabular-nums tracking-tight">
                  {formatBaht(gasolineSummary.currentTier.allowanceBaht)}
                </div>
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  ค่าน้ำมัน Checker · {commissionSummary.totalDeliveredContracts} สัญญา
                </div>
                <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500 truncate">
                  {gasolineSummary.currentTier.tierName} ({gasolineSummary.currentTier.shortRangeLabel} สัญญา)
                </div>
              </div>
            </button>

            {/* Tile 3: Pending / Documents (Soft Amber Icon Socket) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onNavigateToDocuments();
              }}
              className="group relative rounded-2xl saas-control-pill hover:-translate-y-0.5 active:scale-[0.985] p-4 text-left flex flex-col justify-between gap-3 min-h-[124px] transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-amber-100/90 dark:bg-amber-500/20 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 group-hover:translate-x-0.5 transition-all" />
              </div>
              <div className="space-y-0.5">
                <div className="text-xl xl:text-2xl font-black text-slate-800 dark:text-white tabular-nums tracking-tight">
                  {stats.pendingCount + stats.approvedPendingDeliveryCount} เคส
                </div>
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  รออนุมัติ {stats.pendingCount} · รอรับรถ {stats.approvedPendingDeliveryCount}
                </div>
                <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                  แตะเพื่อจัดการเอกสาร & DV
                </div>
              </div>
            </button>

            {/* Tile 4: PA Commission (Soft Sky-Indigo Icon Socket) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onNavigateToCheckerCommission();
              }}
              className="group relative rounded-2xl saas-control-pill hover:-translate-y-0.5 active:scale-[0.985] p-4 text-left flex flex-col justify-between gap-3 min-h-[124px] transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-sky-100/90 dark:bg-sky-500/20 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#2563eb] group-hover:translate-x-0.5 transition-all" />
              </div>
              <div className="space-y-0.5">
                <div className="text-xl xl:text-2xl font-black text-slate-800 dark:text-white tabular-nums tracking-tight">
                  {formatBaht(commissionSummary.totalCommissionBaht)}
                </div>
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  ค่าคอม PA · {commissionSummary.tierRule.label}
                </div>
                <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                  Achievement {commissionSummary.achievementPercent.toFixed(1)}%
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Right 6 cols: Deal Details Breakdown Table + Stepped Variable-Radius Gradient Donut */}
        <div className="lg:col-span-6 saas-surface-card rounded-[26px] p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-800 dark:text-white tracking-tight">
                รายละเอียดสถานะดีล & ยอดจัด
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                สรุป 4 ขั้นตอนและสัดส่วนประกัน PA
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenSavedCases();
              }}
              className="px-3 py-1.5 rounded-full saas-control-pill text-[11px] font-bold text-[#2563eb] dark:text-blue-400 flex items-center gap-1 cursor-pointer transition-all hover:scale-[1.02] whitespace-nowrap shrink-0"
            >
              <span>ตารางเคส</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-12 items-center gap-3 flex-1">
            {/* Clean Tabular Breakdown matching Reference Table */}
            <div className="col-span-12 sm:col-span-7 overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11.5px] tabular-nums">
                <thead>
                  <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <th className="pb-2 font-semibold">สถานะ</th>
                    <th className="pb-2 text-right font-semibold">เคส</th>
                    <th className="pb-2 text-right font-semibold">ยอด</th>
                    <th className="pb-2 text-right font-semibold">%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/90 dark:divide-slate-800/80">
                  {dealBreakdownRows.map((row) => {
                    const isRowHighlighted = focusedDealKey === row.key;
                    return (
                      <tr
                        key={row.key}
                        onMouseEnter={() => setHoveredDealKey(row.key)}
                        onMouseLeave={() => setHoveredDealKey(null)}
                        onClick={() => {
                          triggerHaptic('light');
                          if (row.key === 'paInsured') {
                            onNavigateToCheckerCommission();
                          } else {
                            onOpenSavedCases();
                          }
                        }}
                        className={`cursor-pointer transition-colors ${
                          isRowHighlighted
                            ? 'bg-slate-50/95 dark:bg-slate-800/75'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="py-2.5 pr-1.5 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-3 h-3 rounded-full shrink-0 shadow-[0_1px_4px_rgba(15,23,42,0.16)]"
                              style={{
                                background: `linear-gradient(135deg, ${row.gradStart} 0%, ${row.gradEnd} 100%)`,
                              }}
                            />
                            <span>{row.label}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-1 text-right font-bold text-slate-800 dark:text-white">
                          {row.count}
                        </td>
                        <td className="py-2.5 px-1 text-right font-medium text-slate-500 dark:text-slate-300 whitespace-nowrap">
                          {formatCompactBaht(row.amount)}
                        </td>
                        <td className="py-2.5 pl-1 text-right font-semibold text-slate-500 dark:text-slate-300">
                          {row.pct > 0 && row.pct < 10 ? row.pct.toFixed(1) : row.pct.toFixed(0)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Stepped Variable-Radius Gradient Donut Chart */}
            <div className="col-span-12 sm:col-span-5 relative flex items-center justify-center min-h-[204px]">
              <svg
                viewBox="0 0 220 220"
                className="w-[202px] h-[202px] xl:w-[214px] xl:h-[214px] overflow-visible select-none"
                role="img"
                aria-label="กราฟวงกลมแสดงสัดส่วนสถานะดีลแบบไล่ระดับรัศมี"
              >
                <defs>
                  {dealBreakdownRows.map((row) => (
                    <linearGradient
                      key={row.gradId}
                      id={row.gradId}
                      x1={row.gradCoords.x1}
                      y1={row.gradCoords.y1}
                      x2={row.gradCoords.x2}
                      y2={row.gradCoords.y2}
                    >
                      <stop offset="0%" stopColor={row.gradStart} />
                      <stop offset="100%" stopColor={row.gradEnd} />
                    </linearGradient>
                  ))}
                  <filter id="tsdDealSliceBaseShadow" x="-25%" y="-25%" width="150%" height="150%">
                    <feDropShadow
                      dx="0"
                      dy="1.8"
                      stdDeviation="2.2"
                      floodColor="#0f172a"
                      floodOpacity="0.16"
                    />
                  </filter>
                  <filter id="tsdDealDonutCenterShadow" x="-30%" y="-30%" width="160%" height="160%">
                    <feDropShadow
                      dx="0"
                      dy="3"
                      stdDeviation="4.5"
                      floodColor="#0f172a"
                      floodOpacity="0.11"
                    />
                  </filter>
                  <filter id="tsdDealSliceFocusGlow" x="-25%" y="-25%" width="150%" height="150%">
                    <feDropShadow
                      dx="0"
                      dy="3.5"
                      stdDeviation="4.5"
                      floodColor="#0f172a"
                      floodOpacity="0.24"
                    />
                  </filter>
                </defs>

                {steppedPieSlices.length === 0 ? (
                  <path
                    d={buildSteppedDonutSectorPath(110, 110, 45, 84, -215, 145)}
                    fillRule="evenodd"
                    className="fill-slate-200/90 dark:fill-slate-800"
                  />
                ) : (
                  <g
                    className="animate-deal-donut-spin"
                    style={{
                      transformOrigin: '110px 110px',
                      transformBox: 'view-box',
                      animationPlayState: focusedDealKey ? 'paused' : 'running',
                    }}
                  >
                    <rect x={0} y={0} width={220} height={220} fill="none" pointerEvents="none" />
                    {steppedPieSlices.map((slice) => {
                      const isFocused = focusedDealKey === slice.key;
                      const isDimmed = focusedDealKey !== null && !isFocused;
                      return (
                        <g
                          key={slice.key}
                          onMouseEnter={() => setHoveredDealKey(slice.key)}
                          onMouseLeave={() => setHoveredDealKey(null)}
                          onClick={() => {
                            triggerHaptic('light');
                            setPinnedDealKey((prev) => (prev === slice.key ? null : slice.key));
                          }}
                          style={{
                            transform: isFocused ? 'scale(1.035)' : 'scale(1)',
                            transformOrigin: '110px 110px',
                            transformBox: 'view-box',
                            opacity: isDimmed ? 0.34 : 1,
                            transition:
                              'transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease',
                            cursor: 'pointer',
                          }}
                        >
                          <path
                            d={slice.path}
                            fill={`url(#${slice.gradId})`}
                            fillRule="evenodd"
                            stroke={slice.gradEnd}
                            strokeOpacity={0.22}
                            strokeWidth={0.9}
                            filter={
                              isFocused
                                ? 'url(#tsdDealSliceFocusGlow)'
                                : 'url(#tsdDealSliceBaseShadow)'
                            }
                          />
                          {slice.showInsideLabel && (
                            <g
                              className="animate-deal-donut-counter-spin"
                              style={{
                                transformOrigin: `${slice.labelPos.x}px ${slice.labelPos.y}px`,
                                transformBox: 'view-box',
                                animationPlayState: focusedDealKey ? 'paused' : 'running',
                                pointerEvents: 'none',
                              }}
                            >
                              <text
                                x={slice.labelPos.x}
                                y={slice.labelPos.y}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill="#ffffff"
                                fontSize="11.5"
                                fontWeight="800"
                                style={{
                                  pointerEvents: 'none',
                                  fontVariantNumeric: 'tabular-nums',
                                  textShadow: '0 1px 2.5px rgba(15, 23, 42, 0.25)',
                                }}
                              >
                                {Math.round(slice.pct)}%
                              </text>
                            </g>
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Prominent Soft Icy Halo Ring separating stepped petals from white center */}
                <circle
                  cx={110}
                  cy={110}
                  r={49.5}
                  className="fill-[#eef4f8] dark:fill-slate-800/95 pointer-events-none"
                />

                {/* Crisp Pure White Elevated Center Medallion */}
                <g
                  onClick={() => {
                    if (pinnedDealKey) {
                      triggerHaptic('light');
                      setPinnedDealKey(null);
                    }
                  }}
                  style={{ cursor: pinnedDealKey ? 'pointer' : 'default' }}
                >
                  <circle
                    cx={110}
                    cy={110}
                    r={38.5}
                    className="fill-white dark:fill-slate-900"
                    filter="url(#tsdDealDonutCenterShadow)"
                  />
                </g>
              </svg>

              {/* Crisp HTML Typography inside Center Medallion */}
              <button
                type="button"
                onClick={() => {
                  if (pinnedDealKey) {
                    triggerHaptic('light');
                    setPinnedDealKey(null);
                  }
                }}
                aria-label="ศูนย์กลางกราฟสถานะดีล"
                className={`absolute w-[74px] h-[74px] rounded-full flex flex-col items-center justify-center text-center px-1 ${
                  pinnedDealKey ? 'cursor-pointer' : 'pointer-events-none'
                }`}
              >
                {focusedDealRow ? (
                  <>
                    <span className="text-[9px] font-bold text-slate-400 dark:text-slate-400 max-w-[66px] truncate leading-tight">
                      {focusedDealRow.label}
                    </span>
                    <span className="text-[20px] font-black text-slate-800 dark:text-white tabular-nums leading-tight">
                      {focusedDealRow.count}
                    </span>
                    <span
                      className="text-[10.5px] font-bold tabular-nums leading-tight"
                      style={{ color: focusedDealRow.gradEnd }}
                    >
                      {focusedDealRow.pct > 0 && focusedDealRow.pct < 10
                        ? focusedDealRow.pct.toFixed(1)
                        : focusedDealRow.pct.toFixed(0)}
                      %
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-[23px] font-black text-slate-800 dark:text-white tabular-nums tracking-tight leading-none">
                      {stats.totalCases}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums mt-1 leading-tight">
                      {stats.totalCases > 0
                        ? `${stats.approvalRate.toFixed(0)}% อนุมัติ`
                        : 'ยังไม่มีเคส'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          ROW 3: Bottom 2-Column Graphs (Statistic Bar Graph + Cases/Timeline)
         ===================================================================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
        {/* Bottom Left 6 cols: Dimensional Animated Performance Statistics Chart */}
        <div className="lg:col-span-6 relative overflow-hidden rounded-2xl saas-surface-card p-4 flex flex-col justify-between gap-2.5">
          {/* Top Hairline Highlight & Corner Ambient Glow */}
          <span
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-indigo-300/35 to-transparent"
            aria-hidden="true"
          />
          <span
            className="pointer-events-none -right-10 -top-10 absolute w-36 h-36 rounded-full bg-indigo-400/12 dark:bg-indigo-500/12 blur-2xl"
            aria-hidden="true"
          />

          <div className="relative flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-indigo-500 to-sky-500 text-white flex items-center justify-center shadow-sm shadow-indigo-500/25 ring-1 ring-white/50 dark:ring-white/15 shrink-0">
                <BarChart3 className="w-3.5 h-3.5" />
              </span>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white min-w-0 flex-1">
                <MarqueeText>กราฟสถิติผลงาน</MarqueeText>
              </h3>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Visual Mode Switcher: 3D Pillars vs Smooth Wave */}
              <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setStatVisualMode('bars');
                  }}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                    statVisualMode === 'bars'
                      ? 'bg-white dark:bg-indigo-600 text-indigo-600 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <BarChart3 className="w-3 h-3" />
                  <span>แท่ง 3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setStatVisualMode('wave');
                  }}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                    statVisualMode === 'wave'
                      ? 'bg-white dark:bg-indigo-600 text-indigo-600 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  <span>คลื่น 3D</span>
                </button>
              </div>
            </div>
          </div>

          {/* Timeframe Tabs + Legend Row */}
          <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-5 text-xs">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setStatGraphTab('monthly');
                  setPinnedPerfIdx(null);
                  setHoveredPerfIdx(null);
                }}
                className={`pb-2 font-bold border-b-2 transition-colors cursor-pointer ${
                  statGraphTab === 'monthly'
                    ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                    : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                สถิติรายเดือน
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setStatGraphTab('weekly');
                  setPinnedPerfIdx(null);
                  setHoveredPerfIdx(null);
                }}
                className={`pb-2 font-bold border-b-2 transition-colors cursor-pointer ${
                  statGraphTab === 'weekly'
                    ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                    : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                7 วันล่าสุด
              </button>
            </div>

            <div className="flex items-center gap-3 pb-2 text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-br from-sky-400 to-indigo-600 shadow-2xs" />
                เคสทั้งหมด
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 shadow-2xs" />
                รับรถแล้ว
              </span>
            </div>
          </div>

          {/* Interactive Spotlight Readout Bar */}
          {savedCases.length > 0 && (
            <div className="relative flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-[11px] tabular-nums min-w-0">
              {spotlightPerfItem ? (
                <>
                  <MarqueeText className="flex-1 min-w-0">
                    <span className="font-extrabold text-indigo-600 dark:text-sky-300">
                      {spotlightPerfItem.fullLabel}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600 mx-1.5">·</span>
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      เคส {spotlightPerfItem.total}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600 mx-1.5">·</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      รับรถ {spotlightPerfItem.delivered} (
                      {spotlightPerfItem.total > 0
                        ? Math.round((spotlightPerfItem.delivered / spotlightPerfItem.total) * 100)
                        : 0}
                      %)
                    </span>
                  </MarqueeText>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-extrabold text-slate-900 dark:text-white">
                      {formatCompactBaht(spotlightPerfItem.finance)}
                    </span>
                    {pinnedPerfIdx !== null && (
                      <button
                        type="button"
                        onClick={() => setPinnedPerfIdx(null)}
                        className="text-[10px] font-bold text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 underline cursor-pointer"
                      >
                        รีเซ็ต
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <MarqueeText className="flex-1 min-w-0 text-slate-600 dark:text-slate-300 font-semibold">
                    รวม {perfSummary.sumTotal} เคส · รับรถ {perfSummary.sumDelivered} คัน
                  </MarqueeText>
                  <span className="font-bold text-indigo-600 dark:text-sky-300 shrink-0">
                    {perfSummary.peakItem && perfSummary.peakItem.total > 0
                      ? `สูงสุด ${perfSummary.peakItem.fullLabel} (${perfSummary.peakItem.total})`
                      : 'แตะแท่งกราฟเพื่อเจาะลึก'}
                  </span>
                </>
              )}
            </div>
          )}

          {/* Animated 3D Chart Viewport */}
          <div key={`${statGraphTab}-${statVisualMode}`} className="h-[190px] w-full pt-1 animate-tab-fade">
            {savedCases.length === 0 ? (
              <div className="h-full rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center p-4 space-y-2">
                <TrendingUp className="w-6 h-6 text-indigo-500" />
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  ยังไม่มีข้อมูลเคสสำหรับแสดงกราฟ
                </p>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium');
                    (onStartNewCase ?? onNavigateToCaseForm)();
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>คำนวณ / บันทึกเคสแรก</span>
                </button>
              </div>
            ) : statVisualMode === 'bars' ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={activeBarData}
                  barGap={4}
                  margin={{ top: 14, right: 8, left: -24, bottom: 2 }}
                  onMouseLeave={() => setHoveredPerfIdx(null)}
                >
                  <defs>
                    <linearGradient id="tsdPerfTotalGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" />
                      <stop offset="48%" stopColor="#6366f1" />
                      <stop offset="100%" stopColor="#4338ca" />
                    </linearGradient>
                    <linearGradient id="tsdPerfDelivGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#34d399" />
                      <stop offset="52%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#047857" />
                    </linearGradient>
                    <filter id="tsdPerfBarShadow" x="-20%" y="-15%" width="140%" height="140%">
                      <feDropShadow dx="0" dy="2.5" stdDeviation="2" floodColor="#1e293b" floodOpacity="0.18" />
                    </filter>
                    <filter id="tsdPerfTotalGlow" x="-35%" y="-25%" width="170%" height="160%">
                      <feDropShadow dx="0" dy="3" stdDeviation="3.5" floodColor="#4f46e5" floodOpacity="0.45" />
                    </filter>
                    <filter id="tsdPerfDelivGlow" x="-35%" y="-25%" width="170%" height="160%">
                      <feDropShadow dx="0" dy="3" stdDeviation="3.5" floodColor="#059669" floodOpacity="0.42" />
                    </filter>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.22)" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10.5, fill: '#64748b', fontWeight: 700 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                  />
                  {perfSummary.avgTotal > 0 && (
                    <ReferenceLine
                      y={perfSummary.avgTotal}
                      stroke="#6366f1"
                      strokeDasharray="4 4"
                      strokeOpacity={0.38}
                    />
                  )}
                  <Tooltip
                    content={<StatBarTooltip />}
                    cursor={{ fill: 'rgba(99,102,241,0.06)', radius: 8 }}
                  />
                  <Bar
                    dataKey="total"
                    barSize={13}
                    name="เคสทั้งหมด"
                    isAnimationActive
                    animationDuration={680}
                    animationEasing="ease-out"
                    shape={(props: unknown) => {
                      const p = props as Performance3DBarShapeProps;
                      return (
                        <Performance3DBarShape
                          {...p}
                          series="total"
                          peakIdx={perfSummary.peakIdx}
                          activeIdx={effectivePerfIdx}
                          onHover={setHoveredPerfIdx}
                          onSelect={(idx) => {
                            triggerHaptic('light');
                            setPinnedPerfIdx((prev) => (prev === idx ? null : idx));
                          }}
                        />
                      );
                    }}
                  />
                  <Bar
                    dataKey="delivered"
                    barSize={13}
                    name="รับรถแล้ว"
                    isAnimationActive
                    animationDuration={760}
                    animationEasing="ease-out"
                    shape={(props: unknown) => {
                      const p = props as Performance3DBarShapeProps;
                      return (
                        <Performance3DBarShape
                          {...p}
                          series="delivered"
                          peakIdx={perfSummary.peakIdx}
                          activeIdx={effectivePerfIdx}
                          onHover={setHoveredPerfIdx}
                          onSelect={(idx) => {
                            triggerHaptic('light');
                            setPinnedPerfIdx((prev) => (prev === idx ? null : idx));
                          }}
                        />
                      );
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={activeBarData}
                  margin={{ top: 14, right: 10, left: -24, bottom: 2 }}
                >
                  <defs>
                    <linearGradient id="tsdPerfWaveFillTotal" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity="0.42" />
                      <stop offset="65%" stopColor="#38bdf8" stopOpacity="0.14" />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
                    </linearGradient>
                    <linearGradient id="tsdPerfWaveFillDeliv" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.38" />
                      <stop offset="65%" stopColor="#2dd4bf" stopOpacity="0.12" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                    </linearGradient>
                    <linearGradient id="tsdPerfWaveStrokeTotal" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#38bdf8" />
                      <stop offset="50%" stopColor="#6366f1" />
                      <stop offset="100%" stopColor="#8b5cf6" />
                    </linearGradient>
                    <linearGradient id="tsdPerfWaveStrokeDeliv" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#34d399" />
                      <stop offset="50%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#06b6d4" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.22)" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10.5, fill: '#64748b', fontWeight: 700 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                  />
                  {perfSummary.avgTotal > 0 && (
                    <ReferenceLine
                      y={perfSummary.avgTotal}
                      stroke="#6366f1"
                      strokeDasharray="4 4"
                      strokeOpacity={0.45}
                    />
                  )}
                  <Tooltip content={<StatBarTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="url(#tsdPerfWaveStrokeTotal)"
                    strokeWidth={2.8}
                    fill="url(#tsdPerfWaveFillTotal)"
                    dot={{ r: 3, fill: '#ffffff', stroke: '#5b5be6', strokeWidth: 1.6 }}
                    activeDot={{ r: 5.5, fill: '#ffffff', stroke: '#4f46e5', strokeWidth: 2.5 }}
                    isAnimationActive
                    animationDuration={680}
                    animationEasing="ease-out"
                  />
                  <Area
                    type="monotone"
                    dataKey="delivered"
                    stroke="url(#tsdPerfWaveStrokeDeliv)"
                    strokeWidth={2.6}
                    fill="url(#tsdPerfWaveFillDeliv)"
                    dot={{ r: 2.8, fill: '#ffffff', stroke: '#10b981', strokeWidth: 1.6 }}
                    activeDot={{ r: 5.5, fill: '#ffffff', stroke: '#059669', strokeWidth: 2.5 }}
                    isAnimationActive
                    animationDuration={760}
                    animationEasing="ease-out"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Bottom Right 6 cols: Recent Cases / Timeline & Dealers / Quick Tools */}
        <div className="lg:col-span-6 saas-surface-card rounded-2xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              ข้อมูลเคส · กำหนดชำระ & ทางลัด
            </h3>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenSavedCases();
              }}
              className="text-[11px] font-bold text-indigo-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              ดูทั้งหมด ({savedCases.length}) →
            </button>
          </div>

          <div className="flex items-center gap-4 border-b border-slate-100 dark:border-slate-800 text-xs overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setRightBottomTab('recent');
              }}
              className={`pb-2 font-bold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                rightBottomTab === 'recent'
                  ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              เคสล่าสุด ({recentCases.length})
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setRightBottomTab('timeline');
              }}
              className={`pb-2 font-bold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                rightBottomTab === 'timeline'
                  ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              ไทม์ไลน์งวดชำระ & ดีลเลอร์
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setRightBottomTab('tools');
              }}
              className={`pb-2 font-bold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                rightBottomTab === 'tools'
                  ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              ทางลัดฟังก์ชัน
            </button>
          </div>

          <div className="min-h-[195px] flex flex-col justify-between">
            {rightBottomTab === 'recent' && (
              recentCases.length === 0 ? (
                <div className="h-[195px] rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center p-4 space-y-2">
                  <FileText className="w-6 h-6 text-slate-400" />
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    ยังไม่มีรายการเคสในงวดนี้
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('medium');
                      if (activeDraft.isEditing) {
                        onNavigateToCaseForm();
                      } else {
                        (onStartNewCase ?? onNavigateToCaseForm)();
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{activeDraft.isEditing ? 'กลับไปแก้ไขเคส' : 'สร้างเคสแรก'}</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentCases.slice(0, 4).map((c) => {
                    const badge = getStatusBadge(c);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          onLoadCase(c);
                        }}
                        className="w-full py-2 px-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
                      >
                        <CustomerAvatar
                          photoUrl={c.customerPhotoUrl}
                          customerName={c.customerName?.trim() || c.caseTitle || 'คุณลูกค้า'}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            <MarqueeText>{c.customerName?.trim() || c.caseTitle || 'คุณลูกค้า'}</MarqueeText>
                          </div>
                          <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                            <MarqueeText>
                              {[
                                c.bikeModelName || c.snapshot?.proposalCode || '-',
                                c.bikeColor ? `สี${c.bikeColor}` : '',
                                c.dealerName || '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </MarqueeText>
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-bold whitespace-nowrap shrink-0 ${badge.className}`}
                        >
                          {badge.key === 'delivered' && <PackageCheck className="w-3 h-3" />}
                          {badge.key === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                          {badge.key === 'rejected' && <Ban className="w-3 h-3" />}
                          {badge.key === 'pending' && <Clock className="w-3 h-3" />}
                          <span>{badge.label}</span>
                        </span>
                        <div className="text-right tabular-nums shrink-0">
                          <div className="text-xs font-extrabold text-indigo-600 dark:text-sky-400">
                            {formatBaht(c.snapshot?.monthlyInstallment || 0)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {c.term} งวด · {formatThaiShortDate(c.createdAt)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}

            {rightBottomTab === 'timeline' && (
              <div className="flex flex-col justify-between gap-3 pt-2">
                {/* Horizontal Alternating Milestone Timeline (matches bottom-right reference graphic) */}
                <div className="relative py-5 px-2">
                  <div
                    className="absolute inset-x-4 top-1/2 -translate-y-1/2 border-t-2 border-dashed border-indigo-200 dark:border-slate-700"
                    aria-hidden="true"
                  />
                  <div className="relative grid grid-cols-4 gap-2">
                    {timelineItems.slice(0, 4).map((item, idx) => {
                      const isOdd = idx % 2 === 1;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            onNavigateToInstallments();
                          }}
                          className="group flex flex-col items-center text-center cursor-pointer"
                        >
                          <div className={`min-h-[38px] flex flex-col justify-end pb-1.5 ${isOdd ? 'opacity-100' : ''}`}>
                            {!isOdd ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold whitespace-nowrap shadow-xs">
                                {item.badge}
                              </span>
                            ) : (
                              <div>
                                <div className="text-[11px] font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">
                                  {item.title}
                                </div>
                                <div className="text-[9.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {item.subtitle}
                                </div>
                              </div>
                            )}
                          </div>

                          <span className="relative z-10 w-3.5 h-3.5 rounded-full bg-white dark:bg-slate-900 border-2 border-indigo-500 flex items-center justify-center group-hover:scale-125 transition-transform">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                          </span>

                          <div className="min-h-[38px] flex flex-col justify-start pt-1.5">
                            {isOdd ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold whitespace-nowrap shadow-xs">
                                {item.badge}
                              </span>
                            ) : (
                              <div>
                                <div className="text-[11px] font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">
                                  {item.title}
                                </div>
                                <div className="text-[9.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {item.subtitle}
                                </div>
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Top Dealer Snapshot Row */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                  <MarqueeText className="flex-1 min-w-0 text-slate-500 dark:text-slate-400">
                    ร้านตัวแทนสูงสุด:{' '}
                    <strong className="text-slate-800 dark:text-slate-100">
                      {dealerSummaryList[0]?.name || 'ยังไม่มีข้อมูล'}
                    </strong>
                    {dealerSummaryList[0] ? ` (${dealerSummaryList[0].total} เคส)` : ''}
                  </MarqueeText>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onNavigateToInstallments();
                    }}
                    className="font-bold text-indigo-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    ติดตามงวดชำระ →
                  </button>
                </div>
              </div>
            )}

            {rightBottomTab === 'tools' && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onNavigateToPeriodClosing();
                  }}
                  className="p-3 rounded-xl bg-sky-50/80 hover:bg-sky-100/80 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 border border-sky-200/70 dark:border-sky-800/60 text-left space-y-1 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-sky-700 dark:text-sky-300 font-extrabold text-xs">
                    <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                    <span>ปิดยอด 1-15 / สิ้นเดือน</span>
                  </div>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-300">
                    สรุปยอดอนุมัติ & รับรถประจำงวด
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onNavigateToCheckerCommission();
                  }}
                  className="p-3 rounded-xl bg-amber-50/80 hover:bg-amber-100/80 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 border border-amber-200/70 dark:border-amber-800/60 text-left space-y-1 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-extrabold text-xs">
                    <Award className="w-3.5 h-3.5 shrink-0" />
                    <span>คำนวณค่าคอม PA</span>
                  </div>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-300">
                    รายงาน Tier 1-3 & ส่ง LINE
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onNavigateToDocuments();
                  }}
                  className="p-3 rounded-xl bg-emerald-50/80 hover:bg-emerald-100/80 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 border border-emerald-200/70 dark:border-emerald-800/60 text-left space-y-1 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-extrabold text-xs">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>เอกสาร & ขออนุมัติ DV</span>
                  </div>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-300">
                    ใบเสนอราคา & แผน PA
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onNavigateToInstallments();
                  }}
                  className="p-3 rounded-xl bg-indigo-50/80 hover:bg-indigo-100/80 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 border border-indigo-200/70 dark:border-indigo-800/60 text-left space-y-1 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-extrabold text-xs">
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span>ติดตามกำหนดชำระ</span>
                  </div>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-300">
                    ตารางงวดที่ 1-9 รายเดือน
                  </p>
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* =====================================================================
          ROW 4: กราฟสรุปตามร้านตัวแทน & สาขา (Futuristic Bounded Telemetry Stage)
         ===================================================================== */}
      <section className="relative overflow-hidden rounded-2xl saas-surface-card p-4 space-y-3">
        <span
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-sky-300/35 to-transparent"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none -right-14 -top-14 absolute w-44 h-44 rounded-full bg-sky-400/10 dark:bg-sky-500/10 blur-2xl"
          aria-hidden="true"
        />

        {/* Header Row */}
        <div className="relative flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#0875D1] via-[#168FE8] to-[#52D9AE] text-white flex items-center justify-center shadow-sm shadow-[#168FE8]/25 ring-1 ring-white/60 dark:ring-white/15 shrink-0">
              <Building2 className="w-4 h-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                <MarqueeText>กราฟสรุปตามร้านตัวแทน (Dealers)</MarqueeText>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <MarqueeText>
                  งวด {formatMonthLabel(selectedMonth)} · {dealerSummaryList.length} ร้าน · {stats.totalCases} เคส ·{' '}
                  {formatCompactBaht(stats.totalFinance)}
                </MarqueeText>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {dealerSummaryList.length > 0 && (
              <>
                {/* Metric Scale Switcher: Cases vs Finance */}
                <div
                  role="group"
                  aria-label="เรียงและเทียบสัดส่วนตาม"
                  className="flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80"
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setDealerMetricMode('cases');
                    }}
                    aria-pressed={dealerMetricMode === 'cases'}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                      dealerMetricMode === 'cases'
                        ? 'bg-white dark:bg-teal-600 text-teal-700 dark:text-white shadow-2xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    จำนวนเคส
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setDealerMetricMode('finance');
                    }}
                    aria-pressed={dealerMetricMode === 'finance'}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                      dealerMetricMode === 'finance'
                        ? 'bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-2xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    ยอดจัด (฿)
                  </button>
                </div>

                {/* View Mode Switcher: 3D Chart vs Table */}
                <div
                  role="group"
                  aria-label="มุมมองกราฟร้านตัวแทน"
                  className="flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80"
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setDealerViewMode('chart');
                    }}
                    aria-pressed={dealerViewMode === 'chart'}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                      dealerViewMode === 'chart'
                        ? 'bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-2xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <BarChart3 className="w-3 h-3" />
                    <span>กราฟ 3D</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setDealerViewMode('list');
                    }}
                    aria-pressed={dealerViewMode === 'list'}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                      dealerViewMode === 'list'
                        ? 'bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-2xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutList className="w-3 h-3" />
                    <span>ตาราง</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {dealerSummaryList.length === 0 ? (
          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 py-8 px-4 text-center space-y-2">
            <Building2 className="w-6 h-6 text-sky-500 mx-auto" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              ยังไม่มีข้อมูลร้านตัวแทนในงวด {formatMonthLabel(selectedMonth)}
            </p>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium');
                (onStartNewCase ?? onNavigateToCaseForm)();
              }}
              className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>คำนวณ / บันทึกเคสใหม่</span>
            </button>
          </div>
        ) : dealerViewMode === 'chart' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* Left 8 cols: Panoramic Market Share Strip + Bounded 3D Luminous Bar Matrix */}
            <div className="lg:col-span-8 rounded-2xl bg-gradient-to-b from-slate-50/90 to-slate-100/55 dark:from-slate-800/55 dark:to-slate-900/55 border border-slate-200/80 dark:border-slate-800 p-3 flex flex-col justify-between gap-2.5 min-w-0">
              {/* Top Panoramic Share Spectrum Bar (All dealers at a glance in 1 compact line) */}
              {(() => {
                const totalSpectrum =
                  dealerMetricMode === 'finance'
                    ? Math.max(1, sortedDealerList.reduce((sum, d) => sum + d.finance, 0))
                    : Math.max(1, sortedDealerList.reduce((sum, d) => sum + d.total, 0));
                const spectrumGradients = [
                  'from-teal-500 via-emerald-400 to-cyan-400',
                  'from-sky-500 to-indigo-500',
                  'from-indigo-500 to-violet-500',
                  'from-cyan-500 to-sky-400',
                  'from-amber-400 to-orange-500',
                  'from-emerald-500 to-lime-400',
                  'from-fuchsia-500 to-pink-500',
                  'from-slate-400 to-slate-500',
                ];

                return (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <MarqueeText className="flex-1 min-w-0 font-bold text-slate-600 dark:text-slate-300">
                        สัดส่วนรวมทุกร้าน ({sortedDealerList.length} ร้าน)
                        {focusedDealer && (
                          <span className="ml-1.5 font-extrabold text-sky-700 dark:text-sky-300 tabular-nums">
                            · {focusedDealer.name}{' '}
                            {((dealerMetricMode === 'finance'
                              ? focusedDealer.finance
                              : focusedDealer.total) /
                              totalSpectrum *
                              100
                            ).toFixed(1)}
                            %
                          </span>
                        )}
                      </MarqueeText>
                      <div className="flex items-center gap-2.5 text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <span className="w-2 h-2 rounded-full bg-gradient-to-r from-teal-500 to-emerald-400" />
                          <span>รับรถแล้ว</span>
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <span className="w-2 h-2 rounded-full bg-gradient-to-r from-emerald-400 to-lime-300" />
                          <span>รอรับรถ</span>
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <span className="w-2 h-2 rounded-full bg-slate-400" />
                          <span>อื่นๆ</span>
                        </span>
                      </div>
                    </div>

                    {/* 3D Luminous Proportional Spectrum Tube */}
                    <div
                      className="relative h-3 w-full rounded-full bg-slate-200/80 dark:bg-slate-900/85 p-0.5 shadow-[inset_0_1px_2px_rgba(15,23,42,0.16)] flex items-center gap-0.5 overflow-hidden"
                      role="group"
                      aria-label="แถบสัดส่วนรวมตามร้านตัวแทน"
                    >
                      {sortedDealerList.map((d, idx) => {
                        const val = dealerMetricMode === 'finance' ? d.finance : d.total;
                        const sharePct = (val / totalSpectrum) * 100;
                        if (sharePct <= 0) return null;
                        const isActive = focusedDealerName === d.name;
                        const isDimmed = Boolean(focusedDealerName && !isActive);
                        const grad = spectrumGradients[idx % spectrumGradients.length];
                        return (
                          <button
                            key={`spec-${d.name}`}
                            type="button"
                            title={`${d.name} · ${sharePct.toFixed(1)}%`}
                            onClick={() => {
                              triggerHaptic('selection');
                              setSelectedDealerName((prev) => (prev === d.name ? null : d.name));
                            }}
                            onMouseEnter={() => setHoveredDealerName(d.name)}
                            onMouseLeave={() => setHoveredDealerName(null)}
                            style={{ width: `${Math.max(sharePct, 1.4)}%` }}
                            className={`relative h-full rounded-full bg-gradient-to-r ${grad} transition-all duration-200 cursor-pointer overflow-hidden ${
                              isActive
                                ? 'brightness-110 ring-1 ring-white dark:ring-sky-300 shadow-[0_0_8px_rgba(14,165,233,0.45)]'
                                : isDimmed
                                  ? 'opacity-35'
                                  : 'opacity-90 hover:opacity-100'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-x-0 top-0 h-[45%] bg-gradient-to-b from-white/45 to-transparent"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Utility Row: Inline Search + Expand/Compact + Reset */}
              {(sortedDealerList.length > 5 || selectedDealerName || dealerSearchQuery) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {sortedDealerList.length > 5 ? (
                    <div className="relative flex-1 min-w-[160px] max-w-[260px]">
                      <Search className="w-3 h-3 text-slate-400 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={dealerSearchQuery}
                        onChange={(e) => setDealerSearchQuery(e.target.value)}
                        placeholder={`ค้นหาร้านใน ${sortedDealerList.length} สาขา...`}
                        aria-label="ค้นหาร้านตัวแทน"
                        className="w-full pl-7 pr-6 py-1 rounded-xl bg-white/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                      />
                      {dealerSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setDealerSearchQuery('')}
                          aria-label="ล้างคำค้นหาร้าน"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div />
                  )}

                  <div className="flex items-center gap-2 shrink-0">
                    {selectedDealerName && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setSelectedDealerName(null);
                          setHoveredDealerName(null);
                        }}
                        className="px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200/80 dark:border-sky-700/70 text-[10.5px] text-sky-700 dark:text-sky-300 font-bold hover:brightness-95 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>ล้างที่เลือก</span>
                      </button>
                    )}

                    {filteredDealerList.length > 6 && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setDealerListExpanded((prev) => !prev);
                        }}
                        className="px-2 py-1 rounded-lg bg-white/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-700/80 text-[10.5px] text-slate-600 dark:text-slate-300 font-bold hover:text-sky-700 dark:hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        {dealerListExpanded ? (
                          <>
                            <Minimize2 className="w-3 h-3" />
                            <span>ย่อกรอบกราฟ</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3 h-3" />
                            <span>กางครบ {filteredDealerList.length} ร้าน</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Bounded-Height 3D Luminous Bar Viewport with Aligned Scale Gridlines */}
              <div className="relative flex-1 flex flex-col justify-between">
                <div className="relative">
                  {/* Vertical Dashed Gridlines aligned 1:1 with the bar tracks (left-2.5 .. right-[86px]) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 left-2.5 right-[86px] z-0"
                  >
                    {[0, 25, 50, 75, 100].map((posPct) => (
                      <div
                        key={posPct}
                        className="absolute top-0 bottom-0 border-l border-dashed border-slate-300/65 dark:border-slate-700/65"
                        style={{ left: `${posPct}%` }}
                      />
                    ))}
                  </div>

                  {/* Scrollable Bounded List (caps height when dealer count grows) */}
                  <div
                    className={`relative z-10 space-y-1.5 ${
                      dealerListExpanded
                        ? ''
                        : 'max-h-[268px] overflow-y-auto overscroll-contain tsd-slim-scroll pr-1'
                    }`}
                  >
                    {filteredDealerList.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                        ไม่พบร้านที่ตรงกับ &ldquo;{dealerSearchQuery}&rdquo;
                      </div>
                    ) : (
                      filteredDealerList.map((d, idx) => {
                        const rank = dealerRankMap.get(d.name) ?? idx + 1;
                        const isPinned = selectedDealerName === d.name;
                        const isActive = focusedDealerName === d.name;
                        const isDimmed = Boolean(focusedDealerName && !isActive);

                        const primaryRatio =
                          dealerMetricMode === 'finance'
                            ? d.finance / maxDealerFinance
                            : d.total / maxDealerCases;
                        const barTrackPct = Math.min(100, Math.max(d.total > 0 ? 4 : 0, primaryRatio * 100));

                        const delShare =
                          dealerMetricMode === 'finance'
                            ? d.finance > 0
                              ? (d.deliveredFinance / d.finance) * 100
                              : 0
                            : d.total > 0
                              ? (d.delivered / d.total) * 100
                              : 0;
                        const nonDelShare = Math.max(0, 100 - delShare);
                        const pendPartRatio =
                          d.total - d.delivered > 0 ? d.approvedPending / (d.total - d.delivered) : 0;
                        const pendShare =
                          dealerMetricMode === 'finance'
                            ? nonDelShare * pendPartRatio
                            : d.total > 0
                              ? (d.approvedPending / d.total) * 100
                              : 0;
                        const otherShare = Math.max(0, 100 - delShare - pendShare);

                        const rankBadgeClass =
                          rank === 1
                            ? 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-2xs shadow-amber-500/30'
                            : rank === 2
                              ? 'bg-gradient-to-br from-sky-400 to-indigo-500 text-white shadow-2xs shadow-sky-500/25'
                              : rank === 3
                                ? 'bg-gradient-to-br from-teal-400 to-emerald-500 text-white shadow-2xs shadow-teal-500/25'
                                : 'bg-slate-200/85 dark:bg-slate-700/85 text-slate-600 dark:text-slate-300';

                        return (
                          <button
                            key={d.name}
                            type="button"
                            onClick={() => {
                              triggerHaptic('selection');
                              setSelectedDealerName((prev) => (prev === d.name ? null : d.name));
                            }}
                            onMouseEnter={() => setHoveredDealerName(d.name)}
                            onMouseLeave={() => setHoveredDealerName(null)}
                            aria-pressed={isPinned}
                            className={`group w-full text-left rounded-xl px-2.5 py-1.5 border transition-all duration-150 cursor-pointer space-y-1 ${
                              isActive
                                ? 'bg-white dark:bg-slate-800/95 border-sky-300/95 dark:border-sky-500/80 shadow-sm shadow-sky-500/10'
                                : isDimmed
                                  ? 'border-transparent opacity-50 hover:opacity-95'
                                  : 'border-transparent hover:bg-white/85 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            {/* Top Info Line */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span
                                  className={`w-4 h-4 rounded-md text-[9.5px] font-black tabular-nums flex items-center justify-center shrink-0 ${rankBadgeClass}`}
                                >
                                  {rank}
                                </span>
                                <MarqueeText className="flex-1 min-w-0 text-[11.5px] font-bold text-slate-800 dark:text-slate-100">
                                  {d.name}
                                </MarqueeText>
                              </div>
                              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap shrink-0">
                                รับรถ{' '}
                                <strong className="text-teal-700 dark:text-teal-300">
                                  {d.delivered}
                                </strong>
                                /{d.total} ·{' '}
                                <strong className="text-sky-700 dark:text-sky-300">
                                  {dealerMetricMode === 'finance'
                                    ? `${d.total} เคส`
                                    : formatCompactBaht(d.finance)}
                                </strong>
                              </span>
                            </div>

                            {/* Bottom 3D Recessed Track + Luminous Liquid Bar + Fixed-Width Right Metric */}
                            <div className="flex items-center gap-2 w-full">
                              <div className="flex-1 h-3 rounded-full bg-slate-200/75 dark:bg-slate-900/80 shadow-[inset_0_1px_2px_rgba(15,23,42,0.14)] overflow-hidden p-[1px]">
                                <div
                                  style={{
                                    width: `${barTrackPct}%`,
                                    animationDelay: `${Math.min(idx, 10) * 35}ms`,
                                  }}
                                  className={`animate-dealer-bar-grow relative h-full rounded-full overflow-hidden flex transition-[box-shadow,filter] duration-200 ${
                                    isActive
                                      ? 'shadow-[0_0_12px_rgba(14,165,233,0.45)] brightness-105'
                                      : ''
                                  }`}
                                >
                                  {delShare > 0 && (
                                    <div
                                      style={{ width: `${delShare}%` }}
                                      className="h-full bg-gradient-to-r from-teal-500 via-emerald-500 to-cyan-400"
                                    />
                                  )}
                                  {pendShare > 0 && (
                                    <div
                                      style={{ width: `${pendShare}%` }}
                                      className="h-full bg-gradient-to-r from-emerald-400 to-lime-300"
                                    />
                                  )}
                                  {otherShare > 0 && (
                                    <div
                                      style={{ width: `${otherShare}%` }}
                                      className="h-full bg-gradient-to-r from-slate-400 to-slate-500"
                                    />
                                  )}
                                  {/* 3D Top Bevel Specular Highlight */}
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-x-0 top-0 h-[48%] bg-gradient-to-b from-white/45 to-transparent"
                                  />
                                  {/* Smooth Hover/Active Sheen Sweep */}
                                  <span
                                    aria-hidden="true"
                                    className={`dealer-bar-sheen pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-transparent via-white/55 to-transparent -translate-x-full ${
                                      isActive ? 'dealer-bar-sheen-active' : ''
                                    }`}
                                  />
                                </div>
                              </div>

                              <span className="w-[68px] text-right text-[11px] font-black tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
                                {dealerMetricMode === 'finance'
                                  ? formatCompactBaht(d.finance)
                                  : `${d.total} เคส`}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Pinned X-Axis Scale Footer aligned to Bar Tracks */}
                <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
                  <div className="relative ml-2.5 mr-[86px] h-4 text-[9.5px] font-bold text-slate-400 dark:text-slate-500 tabular-nums select-none">
                    <span className="absolute left-0">0</span>
                    <span className="absolute -translate-x-1/2" style={{ left: '50%' }}>
                      {dealerMetricMode === 'finance'
                        ? formatCompactBaht(maxDealerFinance / 2)
                        : Math.round(maxDealerCases / 2)}
                    </span>
                    <span className="absolute right-0">
                      {dealerMetricMode === 'finance'
                        ? formatCompactBaht(maxDealerFinance)
                        : `${maxDealerCases} เคส`}
                    </span>
                  </div>

                  {!dealerListExpanded && filteredDealerList.length > 5 && (
                    <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 px-1">
                      <span>เลื่อนภายในกรอบเพื่อดูครบทั้ง {filteredDealerList.length} ร้าน</span>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setDealerListExpanded(true);
                        }}
                        className="font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        ขยายดูทั้งหมด →
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right 4 cols: Futuristic Radial Spotlight Pod + Portfolio Reconciliation */}
            <div className="lg:col-span-4 flex flex-col justify-between gap-2.5 min-w-0">
              {focusedDealer &&
                (() => {
                  const total = Math.max(1, focusedDealer.total);
                  const delPct = (focusedDealer.delivered / total) * 100;
                  const pendPct = (focusedDealer.approvedPending / total) * 100;
                  const otherPct = Math.max(0, 100 - delPct - pendPct);
                  const ringR = 37;
                  const ringC = 2 * Math.PI * ringR;
                  const delLen = (delPct / 100) * ringC;
                  const pendLen = (pendPct / 100) * ringC;
                  const otherLen = (otherPct / 100) * ringC;
                  const avgFinancePerCase = Math.round(focusedDealer.finance / total);
                  const caseSharePct =
                    stats.totalCases > 0 ? (focusedDealer.total / stats.totalCases) * 100 : 0;
                  const financeSharePct =
                    stats.totalFinance > 0 ? (focusedDealer.finance / stats.totalFinance) * 100 : 0;

                  return (
                    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-sky-50/95 via-white to-teal-50/85 dark:from-sky-950/60 dark:via-slate-900 dark:to-teal-950/50 border border-sky-200/85 dark:border-sky-800/75 p-3.5 space-y-3 shadow-xs">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none -right-8 -top-8 absolute w-24 h-24 rounded-full bg-teal-400/15 dark:bg-teal-400/10 blur-xl"
                      />

                      {/* Spotlight Header */}
                      <div className="relative flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-bold text-sky-700 dark:text-sky-300 block">
                            อันดับ #{focusedDealerRank} ·{' '}
                            {focusedDealerName ? 'ร้านที่กำลังดู' : 'ผลงานสูงสุด'}
                          </span>
                          <h4 className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
                            <MarqueeText>{focusedDealer.name}</MarqueeText>
                          </h4>
                        </div>
                        <span className="px-2 py-0.5 rounded-lg bg-gradient-to-r from-sky-600 to-teal-600 text-white text-[11px] font-black tabular-nums shrink-0 shadow-2xs">
                          {focusedDealer.total} เคส
                        </span>
                      </div>

                      {/* 3D SVG Segmented Conversion Ring + Compact 3-Row Breakdown */}
                      <div className="relative flex items-center gap-3">
                        <div className="relative w-[88px] h-[88px] shrink-0 flex items-center justify-center">
                          <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90 overflow-visible">
                            <defs>
                              <linearGradient id="tsdDealerRingDel" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor="#14b8a6" />
                                <stop offset="100%" stopColor="#22d3ee" />
                              </linearGradient>
                              <linearGradient id="tsdDealerRingPend" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor="#34d399" />
                                <stop offset="100%" stopColor="#a3e635" />
                              </linearGradient>
                              <filter id="tsdDealerRingGlow" x="-25%" y="-25%" width="150%" height="150%">
                                <feDropShadow dx="0" dy="1.5" stdDeviation="2.2" floodColor="#0d9488" floodOpacity="0.32" />
                              </filter>
                            </defs>
                            <circle
                              cx={50}
                              cy={50}
                              r={ringR}
                              fill="none"
                              stroke="currentColor"
                              className="text-slate-200/80 dark:text-slate-800"
                              strokeWidth={9}
                            />
                            {otherLen > 0 && (
                              <circle
                                cx={50}
                                cy={50}
                                r={ringR}
                                fill="none"
                                stroke="#94a3b8"
                                strokeWidth={9}
                                strokeLinecap="round"
                                strokeDasharray={`${otherLen} ${ringC}`}
                                strokeDashoffset={-(delLen + pendLen)}
                                style={{
                                  transition:
                                    'stroke-dasharray 450ms cubic-bezier(0.16, 1, 0.3, 1), stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)',
                                }}
                              />
                            )}
                            {pendLen > 0 && (
                              <circle
                                cx={50}
                                cy={50}
                                r={ringR}
                                fill="none"
                                stroke="url(#tsdDealerRingPend)"
                                strokeWidth={9}
                                strokeLinecap="round"
                                strokeDasharray={`${pendLen} ${ringC}`}
                                strokeDashoffset={-delLen}
                                style={{
                                  transition:
                                    'stroke-dasharray 450ms cubic-bezier(0.16, 1, 0.3, 1), stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)',
                                }}
                              />
                            )}
                            {delLen > 0 && (
                              <circle
                                cx={50}
                                cy={50}
                                r={ringR}
                                fill="none"
                                stroke="url(#tsdDealerRingDel)"
                                strokeWidth={9.5}
                                strokeLinecap="round"
                                strokeDasharray={`${delLen} ${ringC}`}
                                strokeDashoffset={0}
                                filter="url(#tsdDealerRingGlow)"
                                style={{
                                  transition:
                                    'stroke-dasharray 450ms cubic-bezier(0.16, 1, 0.3, 1)',
                                }}
                              />
                            )}
                          </svg>
                          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                            <span className="text-[15px] font-black text-slate-900 dark:text-white tabular-nums leading-none">
                              {delPct.toFixed(0)}%
                            </span>
                            <span className="text-[9px] font-bold text-teal-700 dark:text-teal-300 mt-0.5">
                              รับรถแล้ว
                            </span>
                          </div>
                        </div>

                        {/* Clean Tabular Status Breakdown */}
                        <div className="flex-1 min-w-0 divide-y divide-sky-200/50 dark:divide-slate-700/60 text-[11px] tabular-nums">
                          <div className="py-1 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                              <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />
                              <span>รับรถแล้ว</span>
                            </span>
                            <span className="font-black text-teal-700 dark:text-teal-300">
                              {focusedDealer.delivered}
                            </span>
                          </div>
                          <div className="py-1 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                              <span>รอรับรถ</span>
                            </span>
                            <span className="font-black text-emerald-700 dark:text-emerald-300">
                              {focusedDealer.approvedPending}
                            </span>
                          </div>
                          <div className="py-1 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                              <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
                              <span>รอผล/อื่นๆ</span>
                            </span>
                            <span className="font-black text-slate-700 dark:text-slate-200">
                              {focusedDealer.other}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Financial & Share Telemetry Rows */}
                      <div className="pt-2 border-t border-sky-200/65 dark:border-slate-700/70 space-y-1.5 text-[11px] tabular-nums">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">ยอดจัดรวมร้านนี้</span>
                          <span className="font-black text-indigo-700 dark:text-sky-300">
                            {formatBaht(Math.round(focusedDealer.finance))}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">ยอดจัดรับรถแล้ว</span>
                          <span className="font-bold text-teal-700 dark:text-teal-300">
                            {formatBaht(Math.round(focusedDealer.deliveredFinance))}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">เฉลี่ยยอดจัด / เคส</span>
                          <span className="font-bold text-slate-700 dark:text-slate-200">
                            {formatBaht(avgFinancePerCase)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">สัดส่วนเคส · ยอดจัด</span>
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {caseSharePct.toFixed(1)}% · {financeSharePct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

              {/* Total Portfolio Reconciliation Box */}
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3 space-y-1.5 text-[11px] tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-700 dark:text-slate-200">
                    รวมทุกร้าน ({dealerSummaryList.length} ร้าน)
                  </span>
                  <span className="font-black text-slate-900 dark:text-white">
                    {stats.totalCases} เคส (รับรถ {stats.deliveredCount})
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">ยอดจัดรวมทั้งหมด</span>
                  <span className="font-black text-indigo-700 dark:text-sky-300">
                    {formatBaht(Math.round(stats.totalFinance))}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    onOpenSavedCases();
                  }}
                  className="w-full mt-1 py-1.5 px-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-slate-800 border border-slate-200/90 dark:border-slate-700 text-[11px] font-bold text-sky-700 dark:text-sky-300 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <span>ดูเคสแยกตามร้านในตาราง</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* List View Mode (Bounded height with sticky header) */
          <div className="overflow-auto max-h-[360px] tsd-slim-scroll rounded-2xl border border-slate-200/80 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs text-slate-500 dark:text-slate-400 border-b border-slate-200/80 dark:border-slate-700">
                  <th className="py-2.5 px-3 font-bold">#</th>
                  <th className="py-2.5 px-3 font-bold">ร้านตัวแทน / สาขา</th>
                  <th className="py-2.5 px-3 text-right font-bold">ทั้งหมด</th>
                  <th className="py-2.5 px-3 text-right font-bold">รับรถแล้ว</th>
                  <th className="py-2.5 px-3 text-right font-bold">รอรับรถ</th>
                  <th className="py-2.5 px-3 text-right font-bold">อื่นๆ</th>
                  <th className="py-2.5 px-3 text-right font-bold">อัตราส่งมอบ</th>
                  <th className="py-2.5 px-3 text-right font-bold">ยอดจัดรวม</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sortedDealerList.map((d, idx) => {
                  const delRate = d.total > 0 ? (d.delivered / d.total) * 100 : 0;
                  return (
                    <tr
                      key={d.name}
                      onClick={() => {
                        triggerHaptic('selection');
                        setSelectedDealerName(d.name);
                        setDealerViewMode('chart');
                      }}
                      className="hover:bg-sky-50/60 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                    >
                      <td className="py-2 px-3 font-bold text-slate-400">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-800 dark:text-slate-100">
                        {d.name}
                      </td>
                      <td className="py-2 px-3 text-right font-black text-slate-900 dark:text-white">
                        {d.total} เคส
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-teal-700 dark:text-teal-300">
                        {d.delivered}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-emerald-700 dark:text-emerald-300">
                        {d.approvedPending}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                        {d.other}
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-teal-700 dark:text-teal-300">
                        {delRate.toFixed(0)}%
                      </td>
                      <td className="py-2 px-3 text-right font-extrabold text-indigo-700 dark:text-sky-300 whitespace-nowrap">
                        {formatBaht(Math.round(d.finance))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* =====================================================================
          POPUP MODAL: สรุปยอดค่าน้ำมัน (GasolineAllowanceCard Portal Modal)
         ===================================================================== */}
      {shouldRenderGasolineModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="สรุปยอดค่าน้ำมัน Checker"
            data-modal-portal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isClosingGasolineModal) {
                setShowGasolineModal(false);
              }
            }}
            className={`fixed inset-0 z-[999] flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/75 backdrop-blur-xs overflow-y-auto overscroll-contain ${gasolineBackdropAnimClass}`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`bg-white/95 dark:bg-slate-900/95 rounded-[26px] w-full max-w-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 my-auto flex flex-col overflow-hidden shadow-2xl border border-white/80 dark:border-slate-700/80 ${gasolineSheetAnimClass}`}
            >
              {/* Modal Top Bar */}
              <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-gradient-to-r from-amber-50/90 via-white to-sky-50/80 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-fuchsia-500 via-violet-500 to-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
                    <Fuel className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                      <MarqueeText>สรุปยอดค่าน้ำมัน Checker & จำลองเป้าหมาย</MarqueeText>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      <MarqueeText>
                        {formatMonthLabel(selectedMonth)} · อ้างอิง {commissionSummary.totalDeliveredContracts} สัญญา
                      </MarqueeText>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setShowGasolineModal(false);
                  }}
                  aria-label="ปิดหน้าต่างสรุปค่าน้ำมัน"
                  className="w-8 h-8 rounded-full bg-slate-200/70 dark:bg-slate-800 hover:bg-slate-300/80 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable GasolineAllowanceCard Body */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2.5 sm:p-3.5">
                <GasolineAllowanceCard
                  actualContractCount={commissionSummary.totalDeliveredContracts}
                  periodLabel={formatMonthLabel(selectedMonth)}
                  onOpenSavedCases={() => {
                    setShowGasolineModal(false);
                    onOpenSavedCases();
                  }}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
