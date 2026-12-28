import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Ban,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  FolderArchive,
  PackageCheck,
  Plus,
  RotateCcw,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import {
  calculateFirstPaymentDueDate,
  getNineInstallmentSchedule,
  getSavedCases,
} from '../utils/savedCasesStorage';
import { calculateCheckerCommission, getCaseEffectiveDate } from '../utils/checkerCommission';
import { formatBaht } from '../data/proposals';
import { triggerHaptic } from '../utils/haptics';
import { MonthlyCasesDashboard } from './MonthlyCasesDashboard';
import { GasolineAllowanceCard } from './GasolineAllowanceCard';
import { KpiMiniBucket, KpiSummaryChartCard } from './KpiSummaryChartCard';
import { DealPipelineAndDealersChartCard } from './DealPipelineAndDealersChartCard';
import { MarqueeText } from './MarqueeText';
import { BoxThemeToggle } from './BoxThemeToggle';
import { TabletSaasDashboard } from './TabletSaasDashboard';
import { CustomerAvatar } from './CustomerAvatar';

interface HomeDashboardProps {
  variant?: 'mobile' | 'tablet_saas';
  isTablet?: boolean;
  refreshTrigger?: number;
  officerName: string;
  officerCode: string;
  officerLicense: string;
  dealerName: string;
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
  onNavigateToOfficerSetup: () => void;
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

const THAI_MONTHS_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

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

function getCurrentMonthKey(): string {
  return getBangkokYearMonth(Date.now());
}

function shiftMonthKey(ym: string, delta: -1 | 1): string {
  const base = ym === 'all' ? getCurrentMonthKey() : ym;
  const [yStr, mStr] = base.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string): string {
  if (ym === 'all') return 'ทุกช่วงเวลา (ทั้งหมด)';
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return ym;
  return `${THAI_MONTHS_FULL[m - 1]} ${y + 543}`;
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

function getUnifiedStatus(record: SavedCaseRecord): {
  key: 'delivered' | 'approved' | 'pending' | 'rejected' | 'cancelled';
  label: string;
  className: string;
} {
  if (record.approvalStatus === 'approved') {
    if (record.deliveryStatus === 'delivered') {
      return {
        key: 'delivered',
        label: 'รับรถแล้ว',
        className:
          'bg-teal-50 text-teal-800 border-teal-300 dark:bg-teal-950/75 dark:text-teal-200 dark:border-teal-700/70',
      };
    }
    return {
      key: 'approved',
      label: 'อนุมัติแล้ว',
      className:
        'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/75 dark:text-emerald-200 dark:border-emerald-700/70',
    };
  }
  if (record.approvalStatus === 'rejected') {
    return {
      key: 'rejected',
      label: 'ไม่อนุมัติ',
      className:
        'bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/75 dark:text-rose-200 dark:border-rose-700/70',
    };
  }
  if (record.approvalStatus === 'cancelled') {
    return {
      key: 'cancelled',
      label: 'ยกเลิก',
      className:
        'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800/85 dark:text-slate-200 dark:border-slate-600/80',
    };
  }
  return {
    key: 'pending',
    label: 'รออนุมัติ',
    className:
      'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/75 dark:text-sky-200 dark:border-sky-700/70',
  };
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  variant = 'mobile',
  isTablet = false,
  refreshTrigger,
  officerName,
  officerCode,
  officerLicense,
  dealerName,
  activeDraft,
  onOpenSavedCases,
  onNavigateToCaseForm,
  onStartNewCase,
  onNavigateToOfficerSetup,
  onNavigateToDocuments,
  onNavigateToCheckerCommission,
  onNavigateToPeriodClosing,
  onNavigateToInstallments,
  onLoadCase,
}) => {
  const [savedCases, setSavedCases] = useState<SavedCaseRecord[]>(() => getSavedCases());
  const [currentMonthKey, setCurrentMonthKey] = useState<string>(() => getCurrentMonthKey());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthKey());

  useEffect(() => {
    setSavedCases(getSavedCases());
  }, [refreshTrigger]);

  useEffect(() => {
    const syncMonthRollover = () => {
      const latestKey = getCurrentMonthKey();
      setCurrentMonthKey((prevKey) => {
        if (prevKey !== latestKey) {
          setSelectedMonth((prevSelected) =>
            prevSelected === prevKey ? latestKey : prevSelected
          );
          return latestKey;
        }
        return prevKey;
      });
    };

    const onFocus = () => syncMonthRollover();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncMonthRollover();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = window.setInterval(syncMonthRollover, 60_000);

    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    const onSynced = () => setSavedCases(getSavedCases());
    window.addEventListener('ncap-cases-synced', onSynced);
    return () => window.removeEventListener('ncap-cases-synced', onSynced);
  }, []);

  // Available months sorted descending
  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonthKey]);
    for (const c of savedCases) {
      set.add(getBangkokYearMonth(c.createdAt));
      if (c.approvalDate) set.add(getBangkokYearMonth(c.approvalDate));
      if (c.deliveryDate) set.add(getBangkokYearMonth(c.deliveryDate));
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [savedCases, currentMonthKey]);

  // Cases active in selected month (created, approved, or delivered in month)
  const periodCases = useMemo(() => {
    if (selectedMonth === 'all') {
      return [...savedCases].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    return savedCases
      .filter((c) => {
        const cYM = getBangkokYearMonth(c.createdAt);
        const aYM = c.approvalDate ? getBangkokYearMonth(c.approvalDate) : '';
        const dYM = c.deliveryDate ? getBangkokYearMonth(c.deliveryDate) : '';
        return cYM === selectedMonth || aYM === selectedMonth || dYM === selectedMonth;
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [savedCases, selectedMonth]);

  // Core KPI & Pipeline aggregation
  const periodStats = useMemo(() => {
    let deliveredCount = 0;
    let approvedPendingDeliveryCount = 0;
    let pendingCount = 0;
    let rejectedOrCancelledCount = 0;
    let totalFinance = 0;
    let deliveredFinance = 0;
    let approvedPendingFinance = 0;
    let pendingFinance = 0;
    let rejectedFinance = 0;
    let approvedTotalFinance = 0;
    let totalMonthlyInstallments = 0;

    for (const c of periodCases) {
      const caseFinance = Number(c.snapshot?.financeAmount) || 0;
      totalFinance += caseFinance;
      totalMonthlyInstallments += Number(c.snapshot?.monthlyInstallment) || 0;

      if (c.approvalStatus === 'approved') {
        approvedTotalFinance += caseFinance;
        if (c.deliveryStatus === 'delivered') {
          deliveredCount += 1;
          deliveredFinance += caseFinance;
        } else {
          approvedPendingDeliveryCount += 1;
          approvedPendingFinance += caseFinance;
        }
      } else if (c.approvalStatus === 'rejected' || c.approvalStatus === 'cancelled') {
        rejectedOrCancelledCount += 1;
        rejectedFinance += caseFinance;
      } else {
        pendingCount += 1;
        pendingFinance += caseFinance;
      }
    }

    const totalCases = periodCases.length;
    const approvedTotalCount = deliveredCount + approvedPendingDeliveryCount;
    const avgFinance = totalCases > 0 ? totalFinance / totalCases : 0;
    const approvalRate = totalCases > 0 ? (approvedTotalCount / totalCases) * 100 : 0;

    return {
      totalCases,
      deliveredCount,
      approvedPendingDeliveryCount,
      approvedTotalCount,
      pendingCount,
      rejectedOrCancelledCount,
      totalFinance,
      deliveredFinance,
      approvedPendingFinance,
      pendingFinance,
      rejectedFinance,
      approvedTotalFinance,
      totalMonthlyInstallments,
      avgFinance,
      approvalRate,
    };
  }, [periodCases]);

  // Real Checker Insurance Commission calculation
  const commissionSummary = useMemo(
    () =>
      calculateCheckerCommission(
        savedCases,
        selectedMonth === 'all' ? undefined : selectedMonth
      ),
    [savedCases, selectedMonth]
  );

  // Real 6-interval time-series buckets for the 4 KPI card mini charts
  const kpiMiniSeries: KpiMiniBucket[] = useMemo(() => {
    if (selectedMonth !== 'all') {
      const labels = ['1-5', '6-10', '11-15', '16-20', '21-25', '26+'];
      const buckets: KpiMiniBucket[] = labels.map((label) => ({
        label,
        casesCount: 0,
        approvedCount: 0,
        deliveredCount: 0,
        financeAmount: 0,
        paDeliveredCount: 0,
        paInsuredCount: 0,
      }));

      const pickDayIndex = (dateStr: string): number => {
        const day = Number(dateStr.slice(8, 10));
        if (!Number.isFinite(day) || day < 1) return 0;
        return Math.max(0, Math.min(5, Math.floor((day - 1) / 5)));
      };

      for (const c of periodCases) {
        const effectiveDateStr =
          c.deliveryDate && c.deliveryDate.startsWith(selectedMonth)
            ? c.deliveryDate
            : c.approvalDate && c.approvalDate.startsWith(selectedMonth)
            ? c.approvalDate
            : getBangkokDateStr(c.createdAt);
        const idx = pickDayIndex(effectiveDateStr);
        const b = buckets[idx];
        b.casesCount += 1;
        if (c.approvalStatus === 'approved') {
          b.approvedCount += 1;
          if (c.deliveryStatus === 'delivered') {
            b.deliveredCount += 1;
          }
        }
        b.financeAmount += Number(c.snapshot?.financeAmount) || 0;
      }

      for (const detail of commissionSummary.cases) {
        const idx = pickDayIndex(getCaseEffectiveDate(detail.record));
        buckets[idx].paDeliveredCount += 1;
        if (detail.isInsured) {
          buckets[idx].paInsuredCount += 1;
        }
      }

      return buckets;
    }

    // All-time view: show chronological 6 most recent months
    const monthKeysSet = new Set<string>();
    for (const c of periodCases) {
      monthKeysSet.add(getBangkokYearMonth(c.deliveryDate || c.approvalDate || c.createdAt));
    }
    let sortedMonths = Array.from(monthKeysSet).sort((a, b) => a.localeCompare(b));
    if (sortedMonths.length === 0) {
      sortedMonths = [currentMonthKey];
    }
    while (sortedMonths.length < 6) {
      sortedMonths.unshift(shiftMonthKey(sortedMonths[0], -1));
    }
    const targetMonths = sortedMonths.slice(-6);
    const monthIdxMap = new Map<string, number>();
    const buckets: KpiMiniBucket[] = targetMonths.map((ym, idx) => {
      monthIdxMap.set(ym, idx);
      const mNum = Number(ym.split('-')[1]);
      return {
        label: THAI_MONTHS_SHORT[mNum - 1] || ym,
        casesCount: 0,
        approvedCount: 0,
        deliveredCount: 0,
        financeAmount: 0,
        paDeliveredCount: 0,
        paInsuredCount: 0,
      };
    });

    for (const c of periodCases) {
      const ym = getBangkokYearMonth(c.deliveryDate || c.approvalDate || c.createdAt);
      const idx = monthIdxMap.get(ym);
      if (idx === undefined) continue;
      const b = buckets[idx];
      b.casesCount += 1;
      if (c.approvalStatus === 'approved') {
        b.approvedCount += 1;
        if (c.deliveryStatus === 'delivered') {
          b.deliveredCount += 1;
        }
      }
      b.financeAmount += Number(c.snapshot?.financeAmount) || 0;
    }

    for (const detail of commissionSummary.cases) {
      const ym = getCaseEffectiveDate(detail.record).slice(0, 7);
      const idx = monthIdxMap.get(ym);
      if (idx === undefined) continue;
      buckets[idx].paDeliveredCount += 1;
      if (detail.isInsured) {
        buckets[idx].paInsuredCount += 1;
      }
    }

    return buckets;
  }, [periodCases, commissionSummary, selectedMonth, currentMonthKey]);

  // All Dealers in selected period (normalized whitespace/parentheses so totals reconcile 100%)
  const dealerSummaryList = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        total: number;
        delivered: number;
        approvedPending: number;
        other: number;
        finance: number;
        deliveredFinance: number;
      }
    >();
    for (const c of periodCases) {
      const display = (c.dealerName || '').replace(/\s+/g, ' ').trim() || 'ไม่ระบุร้านตัวแทน';
      const key = display
        .toLowerCase()
        .replace(/\s*\(\s*/g, '(')
        .replace(/\s*\)\s*/g, ')')
        .replace(/\s+/g, ' ')
        .trim();

      const caseFinance = Number(c.snapshot?.financeAmount) || 0;
      const entry = map.get(key) || {
        name: display,
        total: 0,
        delivered: 0,
        approvedPending: 0,
        other: 0,
        finance: 0,
        deliveredFinance: 0,
      };
      entry.total += 1;
      if (c.approvalStatus === 'approved') {
        if (c.deliveryStatus === 'delivered') {
          entry.delivered += 1;
          entry.deliveredFinance += caseFinance;
        } else {
          entry.approvedPending += 1;
        }
      } else {
        entry.other += 1;
      }
      entry.finance += caseFinance;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.total - a.total || b.delivered - a.delivered || b.finance - a.finance
    );
  }, [periodCases]);

  // First Payment Cohort summary (matches selected period & InstallmentTrackingPage due-date logic)
  const upcomingInstallmentSummary = useMemo(() => {
    const periodDelivered = periodCases.filter(
      (c) => c.approvalStatus === 'approved' && c.deliveryStatus === 'delivered'
    );
    const usePeriodScope = selectedMonth !== 'all' && periodDelivered.length > 0;
    const sourceDelivered = usePeriodScope
      ? periodDelivered
      : savedCases.filter(
          (c) => c.approvalStatus === 'approved' && c.deliveryStatus === 'delivered'
        );

    if (sourceDelivered.length === 0) return null;

    const cohorts = new Map<
      string,
      { label: string; shortDate: string; sortKey: string; count: number; sumInstallment: number }
    >();
    let totalMonthlyInstallment = 0;

    for (const c of sourceDelivered) {
      const schedule = getNineInstallmentSchedule(c);
      const firstSlot = schedule[0];
      const due = calculateFirstPaymentDueDate(c.deliveryDate || c.createdAt);
      const sortKey = firstSlot?.monthKey || `${due.year}-${String(due.month).padStart(2, '0')}`;
      const shortDate = firstSlot?.formattedShort || `2 ${due.monthShort} ${due.thaiShortYear}`;
      const monthly = Number(c.snapshot?.monthlyInstallment) || 0;
      totalMonthlyInstallment += monthly;

      const existing = cohorts.get(sortKey) || {
        label: shortDate,
        shortDate,
        sortKey,
        count: 0,
        sumInstallment: 0,
      };
      existing.count += 1;
      existing.sumInstallment += monthly;
      cohorts.set(sortKey, existing);
    }

    const sortedAsc = Array.from(cohorts.values()).sort((a, b) =>
      a.sortKey.localeCompare(b.sortKey)
    );

    return {
      isPeriodScoped: usePeriodScope,
      totalDeliveredCount: sourceDelivered.length,
      totalMonthlyInstallment,
      cohorts: sortedAsc,
      latestCohort: sortedAsc[sortedAsc.length - 1] || null,
    };
  }, [periodCases, savedCases, selectedMonth]);

  const recentCases = useMemo(() => periodCases.slice(0, 5), [periodCases]);

  const paTierProgress = Math.min(100, Math.max(0, commissionSummary.achievementPercent));

  if (variant === 'tablet_saas') {
    return (
      <TabletSaasDashboard
        isTablet={isTablet}
        officerName={officerName}
        savedCases={savedCases}
        periodCases={periodCases}
        recentCases={recentCases}
        selectedMonth={selectedMonth}
        currentMonthKey={currentMonthKey}
        availableMonths={availableMonths}
        formatMonthLabel={formatMonthLabel}
        onSelectMonth={(ym) => setSelectedMonth(ym)}
        onShiftMonth={(delta) => setSelectedMonth((prev) => shiftMonthKey(prev, delta))}
        stats={periodStats}
        commissionSummary={commissionSummary}
        miniSeries={kpiMiniSeries}
        dealerSummaryList={dealerSummaryList}
        upcomingInstallmentSummary={upcomingInstallmentSummary}
        activeDraft={activeDraft}
        onOpenSavedCases={onOpenSavedCases}
        onNavigateToCaseForm={onNavigateToCaseForm}
        onStartNewCase={onStartNewCase}
        onNavigateToDocuments={onNavigateToDocuments}
        onNavigateToCheckerCommission={onNavigateToCheckerCommission}
        onNavigateToPeriodClosing={onNavigateToPeriodClosing}
        onNavigateToInstallments={onNavigateToInstallments}
        onLoadCase={onLoadCase}
      />
    );
  }

  return (
    <div className="space-y-3 sm:space-y-4 animate-tab-fade">
      {/* Top Dashboard Command Bar */}
      <section className="glass-card-hero rounded-2xl p-3.5 sm:p-4.5 space-y-2.5 sm:space-y-3 relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-sky-300/35 to-transparent opacity-95"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none -right-12 -top-12 absolute w-48 h-48 rounded-full bg-[#53C9F2]/30 dark:bg-[#168FE8]/18 blur-2xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none -left-10 -bottom-12 absolute w-40 h-40 rounded-full bg-[#52D9AE]/25 dark:bg-[#52D9AE]/10 blur-2xl"
          aria-hidden="true"
        />

        <div className="relative space-y-1.5">
          {/* Top Row: Title (Left) + Month Switcher (Top-Right Corner) */}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <MarqueeText className="text-[14.5px] sm:text-lg font-black text-[#193B64] dark:text-slate-50 tracking-tight">
                แดชบอร์ดภาพรวมผลงาน
              </MarqueeText>
            </div>

            {/* Top-Right Month Switcher */}
            <div className="flex items-center gap-1 shrink-0">
              <div className="flex items-center gap-0.5 sm:gap-1 bg-white/55 dark:bg-slate-800/75 backdrop-blur-md p-0.5 sm:p-1 rounded-xl border border-white/85 dark:border-slate-700/80 shadow-2xs">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setSelectedMonth((prev) => shiftMonthKey(prev, -1));
                  }}
                  className="p-1 sm:p-1.5 rounded-lg hover:bg-white/60 dark:hover:bg-slate-700/70 text-slate-600 dark:text-slate-300 hover:text-sky-800 dark:hover:text-sky-300 transition-colors cursor-pointer"
                  title="เดือนก่อนหน้า"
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
                      setSelectedMonth(e.target.value);
                    }}
                    className="appearance-none bg-white/65 dark:bg-slate-900/80 border border-white/90 dark:border-slate-700/80 rounded-lg pl-2 pr-5 sm:pl-2.5 sm:pr-7 py-0.5 sm:py-1 text-[11px] sm:text-xs font-extrabold text-slate-800 dark:text-slate-100 max-w-[122px] sm:max-w-none truncate focus:outline-none focus:ring-2 focus:ring-sky-500/25 cursor-pointer"
                  >
                    <option value="all">ทุกช่วงเวลา (ทั้งหมด)</option>
                    {availableMonths.map((ym) => (
                      <option key={ym} value={ym}>
                        {formatMonthLabel(ym)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-1.5 sm:right-2 top-1/2 -translate-y-1/2" />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setSelectedMonth((prev) => shiftMonthKey(prev, 1));
                  }}
                  className="p-1 sm:p-1.5 rounded-lg hover:bg-white/60 dark:hover:bg-slate-700/70 text-slate-600 dark:text-slate-300 hover:text-sky-800 dark:hover:text-sky-300 transition-colors cursor-pointer"
                  title="เดือนถัดไป"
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
                    setSelectedMonth(currentMonthKey);
                  }}
                  className="p-1.5 sm:p-2 rounded-xl bg-white/55 dark:bg-slate-800/75 hover:bg-white/80 dark:hover:bg-slate-700 backdrop-blur-md text-sky-700 dark:text-sky-300 border border-white/85 dark:border-slate-700/80 shadow-2xs transition-colors cursor-pointer shrink-0"
                  title="กลับไปยังเดือนปัจจุบัน"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Officer Identity Row (1 tidy line; long metadata glides RTL) */}
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#71869D] dark:text-slate-300">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <UserCheck className="w-3.5 h-3.5 text-[#168FE8] dark:text-sky-400 shrink-0" />
              <MarqueeText className="min-w-0 flex-1">
                <span className="text-[#193B64] dark:text-slate-100 font-semibold">
                  {officerName.trim() || 'ยังไม่ระบุชื่อเจ้าหน้าที่'}
                </span>
                {officerCode.trim() && (
                  <span className="font-mono text-[#0875D1] dark:text-sky-300 font-bold">
                    {` · รหัส ${officerCode.trim()}`}
                  </span>
                )}
                {officerLicense.trim() && (
                  <span className="font-mono">{` · นายหน้า ${officerLicense.trim()}`}</span>
                )}
                {dealerName.trim() && <span>{` · ${dealerName.trim()}`}</span>}
              </MarqueeText>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onNavigateToOfficerSetup();
              }}
              className="text-[#0875D1] dark:text-sky-300 hover:text-[#193B64] dark:hover:text-sky-200 font-bold underline cursor-pointer whitespace-nowrap shrink-0"
            >
              แก้ไขข้อมูลเจ้าหน้าที่
            </button>
          </div>
        </div>

        {/* Primary Action Strip + Box Color Theme Toggle */}
        <div className="relative flex flex-col xl:flex-row xl:flex-wrap xl:items-center xl:justify-between gap-2 pt-0.5">
          <div className="grid grid-cols-2 xl:flex items-center gap-2 xl:shrink-0">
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
              className="btn-fluid-primary px-3 sm:px-4 py-2 rounded-xl font-bold text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 cursor-pointer min-w-0"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <MarqueeText fitContent>
                {activeDraft.isEditing ? 'กลับไปแก้ไขเคสที่เปิดอยู่' : 'คำนวณ / บันทึกเคสใหม่'}
              </MarqueeText>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenSavedCases();
              }}
              className="px-3 sm:px-3.5 py-2 rounded-xl bg-white/85 dark:bg-slate-800/85 hover:bg-white dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 border border-white/95 dark:border-slate-700/85 shadow-xs transition-all hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer min-w-0"
            >
              <FolderArchive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <MarqueeText fitContent>ตารางเคสทั้งหมด ({savedCases.length})</MarqueeText>
            </button>
          </div>

          <div className="flex items-center justify-end xl:ml-auto">
            <BoxThemeToggle showLabel />
          </div>
        </div>
      </section>

      {/* Unified 4-Dimension Interactive Summary Chart */}
      <KpiSummaryChartCard
        periodLabel={formatMonthLabel(selectedMonth)}
        stats={periodStats}
        commissionSummary={commissionSummary}
        miniSeries={kpiMiniSeries}
        onOpenSavedCases={onOpenSavedCases}
        onNavigateToCaseForm={onStartNewCase ?? onNavigateToCaseForm}
        onNavigateToCheckerCommission={onNavigateToCheckerCommission}
      />

      {/* Monthly Cases Recharts Dashboard */}
      <MonthlyCasesDashboard
        refreshTrigger={refreshTrigger}
        onOpenSavedCases={onOpenSavedCases}
        onGoToCalculate={onStartNewCase ?? onNavigateToCaseForm}
      />

      {/* 2-Column Analytics on Desktop, Mobile 1-Column on Phone/Tablet */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {/* Card A: Checker Insurance Commission Summary */}
        <div className="order-1 glass-card-primary rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between space-y-3 relative overflow-hidden">
          <div
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-amber-300/35 to-transparent opacity-90"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none -right-10 -top-10 absolute w-40 h-40 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(252,211,77,0.28) 0%, rgba(252,211,77,0.06) 45%, transparent 72%)',
            }}
            aria-hidden="true"
          />

          <div className="relative space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 border border-white/60 dark:border-amber-200/30 text-white flex items-center justify-center shrink-0 shadow-sm shadow-amber-500/25">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <MarqueeText className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-50">
                    ยอดสรุปค่าคอมประกัน Checker
                  </MarqueeText>
                  <MarqueeText className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    {formatMonthLabel(selectedMonth)} · เฉพาะเคสอนุมัติและรับรถแล้ว
                  </MarqueeText>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onNavigateToCheckerCommission();
                }}
                className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800/80 hover:bg-white dark:hover:bg-slate-800 border border-white/95 dark:border-slate-700/85 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs transition-colors"
              >
                <span>ตารางเต็ม</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {commissionSummary.totalDeliveredContracts === 0 ? (
              <div className="py-6 px-3 rounded-xl glass-panel-amber text-center space-y-1">
                <p className="text-xs font-bold text-amber-950 dark:text-amber-200">
                  ยังไม่มีเคสที่ "อนุมัติและรับรถแล้ว" ในงวดนี้
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  ระบบจะคำนวณยอดค่าคอมประกันและระดับ Tier ให้อัตโนมัติเมื่อมีการอัปเดตสถานะรับรถ
                </p>
              </div>
            ) : (
              <>
                {/* Main Commission & Tier Progress */}
                <div className="glass-panel-amber rounded-xl p-3 space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10.5px] font-semibold text-amber-950/75 dark:text-amber-200/85 block whitespace-nowrap">
                        ค่าคอมมิชชั่นที่คาดว่าจะได้รับ
                      </span>
                      <span className="text-2xl font-black text-amber-950 dark:text-amber-200 tabular-nums whitespace-nowrap">
                        {formatBaht(commissionSummary.totalCommissionBaht)}
                      </span>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`inline-block text-[11px] font-extrabold px-2 py-0.5 rounded-lg border whitespace-nowrap ${
                          commissionSummary.tier === 3
                            ? 'bg-emerald-50/85 text-emerald-800 border-emerald-300/80 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-700/75'
                            : commissionSummary.tier === 2
                            ? 'bg-sky-50/85 text-sky-800 border-sky-200/80 dark:bg-sky-950/80 dark:text-sky-200 dark:border-sky-700/75'
                            : 'bg-white/75 text-amber-800 border-amber-300/80 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700/75'
                        }`}
                      >
                        {commissionSummary.tierRule.label}
                      </span>
                      <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200 tabular-nums mt-0.5 whitespace-nowrap">
                        Achievement {commissionSummary.achievementPercent.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  {/* Achievement Progress Bar with Tier thresholds */}
                  <div className="space-y-1 pt-0.5">
                    <div className="relative py-1">
                      <div className="relative h-2.5 w-full rounded-full bg-white/75 dark:bg-slate-800/85 border border-white/95 dark:border-slate-700/80 shadow-inner overflow-hidden">
                        <div
                          className={`h-full rounded-full animate-fuel-shimmer transition-all duration-500 ease-out ${
                            commissionSummary.tier === 3
                              ? 'bg-gradient-to-r from-[#168FE8] via-[#28BDE6] to-[#52D9AE]'
                              : commissionSummary.tier === 2
                              ? 'bg-gradient-to-r from-[#0875D1] via-[#168FE8] to-[#53C9F2]'
                              : 'bg-gradient-to-r from-[#F5A81C] via-amber-500 to-orange-500'
                          }`}
                          style={{ width: `${paTierProgress}%` }}
                        />
                      </div>
                      {/* Threshold divider ticks at 60% & 75% */}
                      <span
                        className="pointer-events-none absolute top-1 h-2.5 w-0.5 bg-slate-400/55 dark:bg-slate-400/70 rounded-full"
                        style={{ left: '60%' }}
                        aria-hidden="true"
                      />
                      <span
                        className="pointer-events-none absolute top-1 h-2.5 w-0.5 bg-slate-400/55 dark:bg-slate-400/70 rounded-full"
                        style={{ left: '75%' }}
                        aria-hidden="true"
                      />
                      {/* Glowing Active Tip Dot */}
                      {paTierProgress > 0 && (
                        <div
                          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-all duration-500 ease-out z-10"
                          style={{ left: `${Math.min(98.5, Math.max(1.5, paTierProgress))}%` }}
                        >
                          <span
                            className={`absolute inset-0 w-3.5 h-3.5 -m-[3px] rounded-full animate-fuel-tip-ping ${
                              commissionSummary.tier === 3
                                ? 'bg-emerald-400'
                                : commissionSummary.tier === 2
                                ? 'bg-sky-400'
                                : 'bg-orange-400'
                            }`}
                          />
                          <span className="block w-2.5 h-2.5 rounded-full bg-white border-2 border-slate-800 shadow-sm" />
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[9.5px] text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      <span>0% (Tier 1)</span>
                      <span>60.01% (Tier 2)</span>
                      <span>75.01%+ (Tier 3)</span>
                    </div>
                  </div>
                </div>

                {/* PA Breakdown Grid */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="glass-panel-blue dashboard-card-lift p-2.5 rounded-xl min-w-0">
                    <MarqueeText className="text-[10px] font-semibold text-sky-900/80 dark:text-sky-200">
                      PA ปกติ
                    </MarqueeText>
                    <div className="text-base font-black text-sky-800 dark:text-sky-200 tabular-nums mt-0.5 whitespace-nowrap">
                      {commissionSummary.paCount}
                    </div>
                    <div className="text-[9.5px] text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {formatBaht(
                        commissionSummary.breakdown.pa[1].total +
                          commissionSummary.breakdown.pa[2].total +
                          commissionSummary.breakdown.pa[3].total
                      )}
                    </div>
                  </div>
                  <div className="glass-panel-amber dashboard-card-lift p-2.5 rounded-xl min-w-0">
                    <MarqueeText className="text-[10px] font-semibold text-amber-900/80 dark:text-amber-200">
                      PA Plus
                    </MarqueeText>
                    <div className="text-base font-black text-amber-800 dark:text-amber-200 tabular-nums mt-0.5 whitespace-nowrap">
                      {commissionSummary.paPlusCount}
                    </div>
                    <div className="text-[9.5px] text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {formatBaht(
                        commissionSummary.breakdown.pa_plus[1].total +
                          commissionSummary.breakdown.pa_plus[2].total +
                          commissionSummary.breakdown.pa_plus[3].total
                      )}
                    </div>
                  </div>
                  <div className="glass-mini-card dashboard-card-lift p-2.5 rounded-xl min-w-0">
                    <MarqueeText className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      ไม่ทำประกัน
                    </MarqueeText>
                    <div className="text-base font-black text-slate-700 dark:text-slate-100 tabular-nums mt-0.5 whitespace-nowrap">
                      {commissionSummary.totalNoInsuranceContracts}
                    </div>
                    <MarqueeText className="text-[9.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                      รวม {commissionSummary.totalDeliveredContracts} สัญญา
                    </MarqueeText>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Tier Advice Footer */}
          {commissionSummary.totalDeliveredContracts > 0 && (
            <div className="relative pt-2 border-t border-white/75 dark:border-slate-700/75 text-[11px] min-w-0">
              {commissionSummary.nextTierNeeded ? (
                <MarqueeText className="text-amber-800 dark:text-amber-300 font-semibold">
                  ขาย PA เพิ่มอีก{' '}
                  <strong className="tabular-nums">
                    {commissionSummary.nextTierNeeded.additionalInsuredNeeded}
                  </strong>{' '}
                  คัน เพื่อขึ้น Tier {commissionSummary.nextTierNeeded.nextTier} (เพิ่ม{' '}
                  <strong className="tabular-nums text-emerald-700 dark:text-emerald-300">
                    +{formatBaht(commissionSummary.nextTierNeeded.potentialCommissionIncrease)}
                  </strong>
                  )
                </MarqueeText>
              ) : (
                <MarqueeText className="text-emerald-700 dark:text-emerald-300 font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>บรรลุเป้าหมาย Tier 3 สูงสุดเรียบร้อย</span>
                  </span>
                </MarqueeText>
              )}
            </div>
          )}
        </div>

        {/* Card A-2: Gasoline Allowance (ค่าน้ำมัน) right after Checker Commission */}
        <GasolineAllowanceCard
          className="order-2 xl:order-3 xl:col-span-2"
          actualContractCount={commissionSummary.totalDeliveredContracts}
          periodLabel={formatMonthLabel(selectedMonth)}
          onOpenSavedCases={onOpenSavedCases}
        />

        {/* Card B: Interactive Deal Pipeline Donut & Dealers Stacked Chart */}
        <DealPipelineAndDealersChartCard
          className="order-3 xl:order-2"
          periodLabel={formatMonthLabel(selectedMonth)}
          stats={periodStats}
          dealers={dealerSummaryList}
          installmentSummary={upcomingInstallmentSummary}
          onNavigateToInstallments={onNavigateToInstallments}
        />
      </section>

      {/* Recent Deals Table with Unified Status Column */}
      <section className="glass-card-primary rounded-2xl overflow-hidden relative">
        <div
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white dark:via-sky-300/35 to-transparent opacity-90"
          aria-hidden="true"
        />
        <div className="px-3.5 sm:px-4 py-3 border-b border-white/75 dark:border-slate-700/80 flex items-center justify-between gap-2.5 bg-gradient-to-r from-sky-100/35 via-transparent to-cyan-100/35 dark:from-sky-950/50 dark:via-transparent dark:to-cyan-950/40">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-400 to-cyan-500 border border-white/60 dark:border-sky-300/30 text-white flex items-center justify-center shrink-0 shadow-sm shadow-sky-500/25">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <MarqueeText className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-50">
                รายการเคสล่าสุด ({formatMonthLabel(selectedMonth)})
              </MarqueeText>
              <MarqueeText className="text-[10.5px] text-slate-500 dark:text-slate-400">
                แตะที่รายการเพื่อโหลดข้อมูลค่างวด หรือกดเปิดดูตารางเคสทั้งหมดเพื่ออัปเดตสถานะ
              </MarqueeText>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onOpenSavedCases();
            }}
            className="px-2.5 py-1 rounded-lg bg-white/75 dark:bg-slate-800/85 hover:bg-sky-50 dark:hover:bg-slate-700 border border-white/90 dark:border-slate-700/85 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 flex items-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs transition-colors"
          >
            <span>ดูทั้งหมด</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentCases.length === 0 ? (
          <div className="p-6 text-center space-y-1.5 bg-gradient-to-b from-white/30 to-sky-50/35 dark:from-slate-900/40 dark:to-sky-950/30">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              ยังไม่มีรายการเคสในงวดที่เลือก
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              กด "คำนวณ / บันทึกเคสใหม่" เพื่อเริ่มต้นสร้างดีลหรือเลือกดู "ทุกช่วงเวลา"
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="bg-sky-50/60 dark:bg-slate-800/75 border-b border-white/80 dark:border-slate-700/80 text-[10.5px] font-extrabold text-slate-600 dark:text-slate-300">
                  <th className="py-2 px-3.5 whitespace-nowrap">ชื่อลูกค้า / รุ่นรถ</th>
                  <th className="py-2 px-2.5 whitespace-nowrap">สถานะ</th>
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">ค่างวด / งวด</th>
                  <th className="py-2 px-3.5 text-right whitespace-nowrap">วันที่บันทึก</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/75 dark:divide-slate-800/80 text-[11px]">
                {recentCases.map((c) => {
                  const status = getUnifiedStatus(c);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => {
                        triggerHaptic('light');
                        onLoadCase(c);
                      }}
                      className="hover:bg-sky-50/65 dark:hover:bg-slate-800/65 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-3.5 max-w-[250px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <CustomerAvatar
                            photoUrl={c.customerPhotoUrl}
                            customerName={c.customerName?.trim() || c.caseTitle || 'คุณลูกค้า'}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <MarqueeText className="font-bold text-slate-900 dark:text-slate-100">
                              {c.customerName?.trim() || c.caseTitle || 'คุณลูกค้า'}
                            </MarqueeText>
                            <MarqueeText className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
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
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10.5px] font-bold whitespace-nowrap ${status.className}`}
                        >
                          {status.key === 'delivered' && <PackageCheck className="w-3 h-3 shrink-0" />}
                          {status.key === 'approved' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                          {status.key === 'rejected' && <XCircle className="w-3 h-3 shrink-0" />}
                          {status.key === 'cancelled' && <Ban className="w-3 h-3 shrink-0" />}
                          {status.key === 'pending' && <Clock className="w-3 h-3 shrink-0" />}
                          <span>{status.label}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                        <span className="font-extrabold text-sky-700 dark:text-sky-300">
                          {formatBaht(c.snapshot?.monthlyInstallment || 0)}
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">
                          {' '}
                          · {c.term} งวด
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 text-right tabular-nums text-[10.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatThaiShortDate(c.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Quick Tools Grid (2x2 Mobile Style on Phone & Tablet, 4-Col on Desktop) */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            onNavigateToPeriodClosing();
          }}
          className="group glass-panel-blue dashboard-card-lift p-3 sm:p-3.5 rounded-2xl text-left cursor-pointer space-y-1.5 relative overflow-hidden min-w-0"
        >
          <div
            className="pointer-events-none inset-x-4 top-0 absolute h-px bg-gradient-to-r from-transparent via-white dark:via-sky-300/35 to-transparent opacity-95"
            aria-hidden="true"
          />
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white border border-white/60 dark:border-sky-300/30 flex items-center justify-center shadow-sm shadow-sky-500/25 transition-transform duration-200 group-hover:scale-105 group-hover:-translate-y-0.5">
            <CalendarDays className="w-3.5 h-3.5" />
          </span>
          <MarqueeText className="text-xs font-extrabold text-sky-950 dark:text-sky-100">
            ปิดยอด 1-15 / สิ้นเดือน
          </MarqueeText>
          <MarqueeText className="text-[10px] text-slate-600 dark:text-slate-300">
            สรุปยอด Approve & รับรถ
          </MarqueeText>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            onNavigateToCheckerCommission();
          }}
          className="group glass-panel-amber dashboard-card-lift p-3 sm:p-3.5 rounded-2xl text-left cursor-pointer space-y-1.5 relative overflow-hidden min-w-0"
        >
          <div
            className="pointer-events-none inset-x-4 top-0 absolute h-px bg-gradient-to-r from-transparent via-white dark:via-amber-300/35 to-transparent opacity-95"
            aria-hidden="true"
          />
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white border border-white/60 dark:border-amber-200/30 flex items-center justify-center shadow-sm shadow-amber-500/25 transition-transform duration-200 group-hover:scale-105 group-hover:-translate-y-0.5">
            <Award className="w-3.5 h-3.5" />
          </span>
          <MarqueeText className="text-xs font-extrabold text-amber-950 dark:text-amber-100">
            คำนวณค่าคอมประกัน
          </MarqueeText>
          <MarqueeText className="text-[10px] text-slate-600 dark:text-slate-300">
            รายงาน Tier 1-3 & ส่งไลน์
          </MarqueeText>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            onNavigateToDocuments();
          }}
          className="group glass-panel-teal dashboard-card-lift p-3 sm:p-3.5 rounded-2xl text-left cursor-pointer space-y-1.5 relative overflow-hidden min-w-0"
        >
          <div
            className="pointer-events-none inset-x-4 top-0 absolute h-px bg-gradient-to-r from-transparent via-white dark:via-teal-300/35 to-transparent opacity-95"
            aria-hidden="true"
          />
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white border border-white/60 dark:border-teal-300/30 flex items-center justify-center shadow-sm shadow-teal-500/25 transition-transform duration-200 group-hover:scale-105 group-hover:-translate-y-0.5">
            <FileText className="w-3.5 h-3.5" />
          </span>
          <MarqueeText className="text-xs font-extrabold text-teal-950 dark:text-teal-100">
            เอกสาร & ขออนุมัติ DV
          </MarqueeText>
          <MarqueeText className="text-[10px] text-slate-600 dark:text-slate-300">
            ใบเสนอราคา & แผน PA
          </MarqueeText>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            onNavigateToInstallments();
          }}
          className="group glass-panel-indigo dashboard-card-lift p-3 sm:p-3.5 rounded-2xl text-left cursor-pointer space-y-1.5 relative overflow-hidden min-w-0"
        >
          <div
            className="pointer-events-none inset-x-4 top-0 absolute h-px bg-gradient-to-r from-transparent via-white dark:via-indigo-300/35 to-transparent opacity-95"
            aria-hidden="true"
          />
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white border border-white/60 dark:border-indigo-300/30 flex items-center justify-center shadow-sm shadow-indigo-500/25 transition-transform duration-200 group-hover:scale-105 group-hover:-translate-y-0.5">
            <CalendarClock className="w-3.5 h-3.5" />
          </span>
          <MarqueeText className="text-xs font-extrabold text-indigo-950 dark:text-indigo-100">
            ติดตามกำหนดชำระ
          </MarqueeText>
          <MarqueeText className="text-[10px] text-slate-600 dark:text-slate-300">
            ตารางงวดที่ 1-9 รายเดือน
          </MarqueeText>
        </button>
      </section>
    </div>
  );
};
