import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  Plus,
  Trash2,
  Copy,
  Check,
  Share2,
  Calendar,
  User,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  RefreshCw,
  Sparkles,
  BarChart3,
  ExternalLink,
  Layers,
  ArrowRight,
  TrendingUp,
  FileText,
  BadgeAlert,
  SlidersHorizontal,
  AlignLeft,
  Box,
  Code,
  Network,
  AlignJustify,
  X,
  ArrowUpRight,
  Users,
  Search,
  Cloud,
  CloudOff,
  Loader2,
} from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import { DEFAULT_DEALER_LIST, useDealerCatalog } from '../utils/dealerCatalog';
import { getLocalTodayDateStr, getSavedCases } from '../utils/savedCasesStorage';
import {
  aggregateCasesForDate,
  isNcapFinanceName,
  mergeDailyCasesIntoReportDealers,
  normalizeDealerMatchKey,
  parseFinanceCaseTotal,
  type DealerCaseTally,
} from '../utils/dailyCaseSummary';
import {
  DAILY_REPORTS_SYNCED_EVENT,
  DAILY_REPORT_BY_DATE_KEY,
  DAILY_REPORT_LEGACY_KEY,
  readDailyReportsMap,
  sanitizeDailyReportDealersArray,
  writeDailyReportsMap,
  type DailyReportsSyncedEventDetail,
} from '../utils/dailyReportStorage';
import { useFirebase } from '../contexts/FirebaseContext';
import { CardModalOverlay } from './CardModalOverlay';
import { MarqueeText } from './MarqueeText';
import { LineReportGroupPushModal } from './LineReportGroupPushModal';
import { LineNotifyDetails } from '../utils/lineOaClient';

export interface FinanceItem {
  id: string;
  name: string;
  count: string;
  manualCount?: boolean;
}

export interface DealerReport {
  id: string;
  dealerName: string;
  finances: FinanceItem[];
  autoAdded?: boolean;
}

export type ReportStyle = 'modern_dots' | 'tree' | 'spaced' | 'boxed' | 'simple_dots';

export interface ReportFormatOptions {
  style: ReportStyle;
  separator: '=' | ':';
  includeUnit: boolean;
  includeSubtotal: boolean;
  includeGrandTotal: boolean;
  includeDealerIcon: boolean;
  useCodeBlock: boolean;
  includeHeader: boolean;
}

export const FORMAT_PREFS_KEY = 'ncap_daily_report_format_options_v2';

export const DEFAULT_FORMAT_OPTIONS: ReportFormatOptions = {
  style: 'modern_dots',
  separator: '=',
  includeUnit: false,
  includeSubtotal: false,
  includeGrandTotal: true,
  includeDealerIcon: true,
  useCodeBlock: false,
  includeHeader: false,
};

// Strips zero-width Thai tone and vowel marks for precise visual alignment across fonts
export function getVisualWidth(str: string): number {
  if (!str) return 0;
  // Normalize and remove Thai non-spacing combining marks:
  // \u0E31: Mai Han-Akat
  // \u0E34-\u0E3A: Sara I, Ii, Ue, Uee, U, Uu, Phinthu
  // \u0E47-\u0E4E: Maitaikhu, Mai Ek, Mai Tho, Mai Tri, Mai Chattawa, Thanthakhat, Yamakkan
  const stripped = str.normalize('NFC').replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');
  return stripped.length;
}

// Calculate character width in "LINE dot units" (where 1 dot '.' has width 1.0)
// Specifically calibrated for mobile LINE font (iOS Sukhumvit/SF Pro and Android Noto Sans Thai/Roboto)
export function getLineDotUnits(str: string): number {
  if (!str) return 0;
  // Normalize and remove Thai non-spacing combining marks (tones and upper/lower vowels)
  const stripped = str.normalize('NFC').replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');

  let units = 0;
  for (const ch of stripped) {
    const code = ch.charCodeAt(0);

    // Thai characters:
    if (code >= 0x0e01 && code <= 0x0e2e) {
      // Thai consonants (ก-ฮ): typically 0.62em, dot is 0.28em -> ~2.2 dot units
      if (/[ญณฌฎฏฐฒ]/.test(ch)) {
        units += 2.5;
      } else if (/[ขชซ]/.test(ch)) {
        units += 2.0;
      } else {
        units += 2.2;
      }
    } else if ((code >= 0x0e40 && code <= 0x0e44) || code === 0x0e30 || code === 0x0e32 || code === 0x0e33) {
      // Thai spacing vowels (เ, แ, โ, ใ, ไ, ะ, า, ำ)
      if (ch === 'แ') {
        units += 3.6;
      } else {
        units += 2.1;
      }
    } else if (code >= 0x0e50 && code <= 0x0e59) {
      // Thai digits (๐-๙)
      units += 2.0;
    }
    // Latin Uppercase
    else if (ch === 'M' || ch === 'W') {
      units += 3.4;
    } else if (ch === 'C' || ch === 'G' || ch === 'O' || ch === 'Q') {
      units += 2.6;
    } else if (ch === 'I' || ch === 'J') {
      units += 1.2;
    } else if (/[A-Z]/.test(ch)) {
      units += 2.3;
    }
    // Latin Lowercase
    else if (ch === 'm' || ch === 'w') {
      units += 3.0;
    } else if (ch === 'i' || ch === 'l') {
      units += 0.9;
    } else if (ch === 'r' || ch === 't' || ch === 'f') {
      units += 1.2;
    } else if (ch === 's' || ch === 'k' || ch === 'c') {
      units += 1.7;
    } else if (/[a-z]/.test(ch)) {
      units += 1.9;
    }
    // Digits
    else if (/[0-9]/.test(ch)) {
      units += 1.9;
    }
    // Space
    else if (ch === ' ') {
      units += 1.1;
    }
    // Punctuation
    else if (ch === '.') {
      units += 1.0;
    } else if (ch === '-' || ch === '_') {
      units += 1.2;
    } else if (ch === '(' || ch === ')') {
      units += 1.2;
    } else {
      units += 2.0;
    }
  }

  return units;
}

export function padEndLineDots(str: string, targetUnits: number): string {
  const currentUnits = getLineDotUnits(str);
  const diff = Math.round(targetUnits - currentUnits);
  const dotCount = Math.max(2, diff);
  return str + '.'.repeat(dotCount);
}

export function padEndVisual(str: string, targetVisualLen: number, padChar = '.'): string {
  const currentVisual = getVisualWidth(str);
  const diff = targetVisualLen - currentVisual;
  if (diff <= 0) {
    return str + padChar;
  }
  return str + padChar.repeat(diff);
}

export function getDealerNumericTotal(dealer: DealerReport): number {
  let sum = 0;
  dealer.finances.forEach((f) => {
    sum += parseFinanceCaseTotal(f.count);
  });
  return sum;
}

export const STANDARD_FINANCES = [
  'NCAP',
  'SM',
  'SL',
  'CT',
  'AY',
  'เสริม',
  'HW',
];

export const OTHER_FINANCES = [
  'SS',
  'CL',
  'TTB',
  'MTC',
  'SAWAD',
  'TIDLOR',
  'GL',
  'CK',
  'KL',
  'AEON',
  'ECL',
  'THANI',
];

export const FINANCE_DESCRIPTIONS: Record<string, string> = {
  'NCAP': 'Next Capital',
  'SM': 'Summit Capital (ซัมมิท)',
  'SMT': 'Summit Capital (ซัมมิท)',
  'SL': 'S Leasing',
  'CT': 'Cathay Lease',
  'CL': 'Cathay Leaseplan',
  'AY': 'Krungsri Auto (อย.)',
  'เสริม': 'เสริมสร้าง / เสริมสุข',
  'HW': 'ไฮเวย์ (Highway / สมหวัง)',
  'SS': 'เสริมสร้าง (SS)',
  'TTB': 'ทีทีบี (TTB Drive)',
  'MTC': 'เมืองไทย แคปปิตอล',
  'SAWAD': 'ศรีสวัสดิ์',
  'TIDLOR': 'เงินติดล้อ',
  'GL': 'กรุ๊ปลีส',
  'CK': 'ชูเกียรติลิสซิ่ง',
  'KL': 'กสิกร ลิสซิ่ง',
  'AEON': 'อิออน ธนสินทรัพย์',
  'ECL': 'ตะวันออกพาณิชย์ลีสซิ่ง',
  'THANI': 'ราชธานีลิสซิ่ง',
};

export const FINANCE_NAME_TO_ABBREVIATION: Record<string, string> = {
  'next capital': 'NCAP',
  'nextcapital': 'NCAP',
  'next': 'NCAP',
  'summit': 'SM',
  'summit capital': 'SM',
  'smt': 'SM',
  'sm': 'SM',
  's leasing': 'SL',
  's-leasing': 'SL',
  's lease': 'SL',
  'sleasing': 'SL',
  'cathay': 'CT',
  'cathay lease': 'CT',
  'cathay leaseplan': 'CT',
  'highway': 'HW',
  'hw': 'HW',
  'ไฮเวย์': 'HW',
  'สมหวัง': 'HW',
  'เมืองไทย แคปปิตอล': 'MTC',
  'ศรีสวัสดิ์': 'SAWAD',
  'เงินติดล้อ': 'TIDLOR',
  'กรุ๊ปลีส': 'GL',
  'ชูเกียรติ': 'CK',
};

export function normalizeFinanceName(name: string): string {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  return FINANCE_NAME_TO_ABBREVIATION[lower] || trimmed;
}

export const COMMON_DEALER_SUGGESTIONS: readonly string[] = DEFAULT_DEALER_LIST;

const STORAGE_KEY = DAILY_REPORT_LEGACY_KEY;
const REPORTS_BY_DATE_KEY = DAILY_REPORT_BY_DATE_KEY;

function createNcapOnlyFinances(initialCount = '0'): FinanceItem[] {
  return [
    { id: `f-ncap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: 'NCAP', count: initialCount },
  ];
}

function normalizeStoredDealers(rawList: unknown): DealerReport[] {
  return sanitizeDailyReportDealersArray(rawList).map((dealer, idx) => ({
    ...dealer,
    id: dealer.id || `d-${Date.now()}-${idx}`,
    dealerName: dealer.dealerName || '',
    finances:
      dealer.finances.length > 0
        ? dealer.finances.map((f, fIdx) => ({
            id: f.id || `f-${Date.now()}-${idx}-${fIdx}`,
            name: normalizeFinanceName(f.name || ''),
            count: typeof f.count === 'string' ? f.count : '0',
            ...(f.manualCount === true ? { manualCount: true } : {}),
          }))
        : createNcapOnlyFinances('0'),
  }));
}

const DEFAULT_START_DEALER_NAME = 'ป.ยานยนต์ (สนญ.)';

function createDefaultStartDealer(dateStr: string): DealerReport {
  return {
    id: `d-default-${dateStr}`,
    dealerName: DEFAULT_START_DEALER_NAME,
    finances: createNcapOnlyFinances('0'),
    autoAdded: true,
  };
}

function buildDealersForDate(
  dateStr: string,
  uid?: string | null
): {
  dealers: DealerReport[];
  tallies: DealerCaseTally[];
  hasStoredEntry: boolean;
  storedUpdatedAt: number;
} {
  const tallies = aggregateCasesForDate(getSavedCases(), dateStr);
  const byDateMap = readDailyReportsMap(uid);
  const storedEntry = Object.prototype.hasOwnProperty.call(byDateMap, dateStr)
    ? byDateMap[dateStr]
    : undefined;
  const hasStoredEntry = Boolean(storedEntry && Array.isArray(storedEntry.dealers));

  // Every new day starts fresh at 0 with default dealer ป.ยานยนต์ (สนญ.) and NCAP only
  const baseDealers = hasStoredEntry
    ? normalizeStoredDealers(storedEntry!.dealers)
    : [createDefaultStartDealer(dateStr)];

  const { dealers: merged } = mergeDailyCasesIntoReportDealers(baseDealers, tallies, {
    resetMissingAutoDealers: true,
  });

  return {
    dealers: merged,
    tallies,
    hasStoredEntry,
    storedUpdatedAt: hasStoredEntry ? storedEntry!.updatedAt : 0,
  };
}

// Format date string YYYY-MM-DD to Thai short date DD/MM/YY (e.g. 22/10/69)
export function formatThaiShortDate(dateStr: string): string {
  try {
    if (!dateStr) return '';
    const [yearStr, monthStr, dayStr] = dateStr.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);
    if (!year || !month || !day) return dateStr;

    // Convert Gregorian year to Buddhist Era short year (e.g. 2026 -> 2569 -> 69)
    const buddhistYear = year > 2400 ? year : year + 543;
    const shortYear = String(buddhistYear).slice(-2);
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');

    return `${dd}/${mm}/${shortYear}`;
  } catch {
    return dateStr;
  }
}

/**
 * Extract only first name and code (excluding surname per user requirement)
 * e.g. "บดินทร์ วงศ์หาโคตร" + "6683" -> "บดินทร์ (6683)"
 */
export function formatOfficerShort(
  name?: string,
  code?: string,
  display?: string
): string {
  let cleanCode = code ? code.replace(/[()]/g, '').trim() : '';
  let rawName = name ? name.trim() : '';

  if (!rawName && display) {
    const codeMatch = display.match(/\(([^)]+)\)/);
    if (codeMatch && !cleanCode) {
      cleanCode = codeMatch[1].trim();
    }
    // Remove parenthesized code from display to get name
    rawName = display.replace(/\([^)]*\)/g, '').trim();
  }

  // Extract only the first name (first word before whitespace)
  const firstName = rawName.split(/\s+/)[0] || '';

  if (firstName && cleanCode) {
    return `${firstName} (${cleanCode})`;
  }
  if (firstName) {
    return firstName;
  }
  if (cleanCode) {
    return `(${cleanCode})`;
  }
  return '';
}

interface DailyFinanceReportCardProps {
  officerName?: string;
  officerCode?: string;
  officerDisplay?: string;
  activeDealerName?: string;
  className?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

export function DailyFinanceReportCard({
  officerName,
  officerCode,
  officerDisplay,
  activeDealerName,
  className = '',
  isExpanded = false,
  onToggleExpand,
}: DailyFinanceReportCardProps) {
  const catalogDealers = useDealerCatalog();
  const { user, dailyReportSyncState, saveDailyReportDate } = useFirebase();
  const activeUid = user && user.emailVerified ? user.uid : null;
  const activeUidRef = React.useRef<string | null>(activeUid);
  activeUidRef.current = activeUid;

  // Load saved dealers for selected date and auto-merge saved cases for that date
  const [reportDate, setReportDate] = useState<string>(() => getLocalTodayDateStr());
  const [loadedDate, setLoadedDate] = useState<string>(() => reportDate);
  const [casesRevision, setCasesRevision] = useState<number>(0);

  const initialLoadRef = React.useRef<ReturnType<typeof buildDealersForDate> | null>(null);
  if (!initialLoadRef.current) {
    initialLoadRef.current = buildDealersForDate(reportDate, activeUid);
  }

  const [dealers, setDealers] = useState<DealerReport[]>(() => initialLoadRef.current!.dealers);
  const loadedUpdatedAtRef = React.useRef<number>(initialLoadRef.current!.storedUpdatedAt);
  const pendingPersistMetaRef = React.useRef<{ updatedAt: number; pushToCloud: boolean } | null>(null);
  const prevActiveUidRef = React.useRef<string | null>(activeUid);

  const [syncFeedbackMsg, setSyncFeedbackMsg] = useState('');

  const persistCurrentDateLocally = React.useCallback(
    (dateStr: string, nextDealers: DealerReport[], updatedAt: number, pushToCloud: boolean) => {
      const uid = activeUidRef.current;
      const map = readDailyReportsMap(uid);
      map[dateStr] = { updatedAt, dealers: nextDealers };
      writeDailyReportsMap(map, uid);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDealers));
      } catch {
        // ignore
      }
      loadedUpdatedAtRef.current = updatedAt;
      if (pushToCloud && uid) {
        saveDailyReportDate(dateStr, nextDealers, updatedAt);
      }
    },
    [saveDailyReportDate]
  );

  // Atomically switch date so dealers from the previous date are never saved under the new date
  const handleReportDateChange = (nextDate: string) => {
    if (!nextDate) return;
    if (nextDate === reportDate) return;
    const loaded = buildDealersForDate(nextDate, activeUidRef.current);
    pendingPersistMetaRef.current = null;
    loadedUpdatedAtRef.current = loaded.storedUpdatedAt;
    setReportDate(nextDate);
    setLoadedDate(nextDate);
    setDealers(loaded.dealers);
  };

  // Reload scoped per-user dealers when signing in, signing out, or switching Google accounts
  useEffect(() => {
    if (prevActiveUidRef.current === activeUid) return;
    prevActiveUidRef.current = activeUid;
    const loaded = buildDealersForDate(reportDate, activeUid);
    pendingPersistMetaRef.current = null;
    loadedUpdatedAtRef.current = loaded.storedUpdatedAt;
    setLoadedDate(reportDate);
    setDealers(loaded.dealers);
  }, [activeUid, reportDate]);

  // Live tallies derived from saved cases for the selected date (used for legend & badges)
  const dayCaseTallies = useMemo(
    () => aggregateCasesForDate(getSavedCases(), reportDate),
    [reportDate, casesRevision]
  );

  const tallyByDealerKey = useMemo(() => {
    const map = new Map<string, DealerCaseTally>();
    dayCaseTallies.forEach((t) => map.set(t.dealerKey, t));
    return map;
  }, [dayCaseTallies]);

  const dayTotals = useMemo(
    () =>
      dayCaseTallies.reduce(
        (acc, t) => ({
          approved: acc.approved + t.approved,
          pending: acc.pending + t.pending,
          rejected: acc.rejected + t.rejected,
          total: acc.total + t.total,
        }),
        { approved: 0, pending: 0, rejected: 0, total: 0 }
      ),
    [dayCaseTallies]
  );

  // Track last known local "today" so leaving the app open overnight rolls cleanly into the new day
  const lastKnownTodayRef = React.useRef<string>(reportDate);

  // Listen to real-time case updates, cloud RTDB daily report updates, cross-tab updates, and midnight rollover
  useEffect(() => {
    const bumpCases = () => setCasesRevision((v) => v + 1);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'ncap_saved_cases_v1') {
        bumpCases();
      } else if (e.key && e.key.startsWith(REPORTS_BY_DATE_KEY)) {
        const uid = activeUidRef.current;
        const map = readDailyReportsMap(uid);
        const rec = map[reportDate];
        if (rec && rec.updatedAt > loadedUpdatedAtRef.current) {
          loadedUpdatedAtRef.current = rec.updatedAt;
          pendingPersistMetaRef.current = null;
          setDealers(normalizeStoredDealers(rec.dealers));
        }
      }
    };
    const handleDailyReportsCloudSync = (e: Event) => {
      const detail = (e as CustomEvent<DailyReportsSyncedEventDetail>).detail;
      if (!detail || detail.source !== 'cloud') return;
      if (detail.uid !== activeUidRef.current) return;
      const rec = detail.map?.[reportDate];
      if (!rec) return;
      if (rec.updatedAt > loadedUpdatedAtRef.current && !pendingPersistMetaRef.current) {
        const tallies = aggregateCasesForDate(getSavedCases(), reportDate);
        const normalized = normalizeStoredDealers(rec.dealers);
        const { dealers: merged } = mergeDailyCasesIntoReportDealers(normalized, tallies, {
          resetMissingAutoDealers: true,
        });
        loadedUpdatedAtRef.current = rec.updatedAt;
        pendingPersistMetaRef.current = null;
        setDealers(merged);
      }
    };
    const checkDateRollover = () => {
      const currentToday = getLocalTodayDateStr();
      const prevToday = lastKnownTodayRef.current;
      if (currentToday !== prevToday) {
        lastKnownTodayRef.current = currentToday;
        setReportDate((prevDate) => {
          if (prevDate === prevToday) {
            const loaded = buildDealersForDate(currentToday, activeUidRef.current);
            pendingPersistMetaRef.current = null;
            loadedUpdatedAtRef.current = loaded.storedUpdatedAt;
            setLoadedDate(currentToday);
            setDealers(loaded.dealers);
            return currentToday;
          }
          return prevDate;
        });
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkDateRollover();
        bumpCases();
      }
    };
    window.addEventListener('ncap-cases-synced', bumpCases);
    window.addEventListener(DAILY_REPORTS_SYNCED_EVENT, handleDailyReportsCloudSync);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', checkDateRollover);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('ncap-cases-synced', bumpCases);
      window.removeEventListener(DAILY_REPORTS_SYNCED_EVENT, handleDailyReportsCloudSync);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', checkDateRollover);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [reportDate]);

  // Sync dealers whenever saved cases change for the currently loaded date
  useEffect(() => {
    if (loadedDate !== reportDate) return;
    setDealers((prev) => {
      const { dealers: merged, changed } = mergeDailyCasesIntoReportDealers(
        prev,
        dayCaseTallies,
        { resetMissingAutoDealers: true }
      );
      if (changed) {
        pendingPersistMetaRef.current = {
          updatedAt: Math.max(Date.now(), loadedUpdatedAtRef.current + 1),
          pushToCloud: true,
        };
        return merged;
      }
      return prev;
    });
  }, [loadedDate, reportDate, dayCaseTallies]);

  // Format options state with localStorage persistence
  const [formatOptions, setFormatOptions] = useState<ReportFormatOptions>(() => {
    try {
      const saved = localStorage.getItem(FORMAT_PREFS_KEY);
      if (saved) {
        return { ...DEFAULT_FORMAT_OPTIONS, ...JSON.parse(saved) };
      }
    } catch {
      // fallback
    }
    return DEFAULT_FORMAT_OPTIONS;
  });

  // Save format options to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(FORMAT_PREFS_KEY, JSON.stringify(formatOptions));
    } catch {
      // ignore
    }
  }, [formatOptions]);

  // Copy & LINE state feedback
  const [isCopied, setIsCopied] = useState(false);
  const [lineSentFeedback, setLineSentFeedback] = useState(false);
  const [showGroupPushModal, setShowGroupPushModal] = useState(false);
  const [groupPushSuccessMsg, setGroupPushSuccessMsg] = useState('');

  // Quick Finance Picker modal state for a specific dealer
  const [addingFinanceToDealerId, setAddingFinanceToDealerId] = useState<string | null>(null);
  const [customFinanceName, setCustomFinanceName] = useState('');
  const [pendingConfirmAction, setPendingConfirmAction] = useState<'reset' | null>(null);

  // Compact slide-down dealer suggestion dropdown state
  const [openDealerPickerId, setOpenDealerPickerId] = useState<string | null>(null);
  const [dealerPickerQuery, setDealerPickerQuery] = useState('');

  const suggestedDealerOptions = useMemo(() => {
    const opts: Array<{ name: string; isFromHome?: boolean }> = [];
    const trimmedActive = activeDealerName?.trim();
    if (trimmedActive && !catalogDealers.includes(trimmedActive)) {
      opts.push({ name: trimmedActive, isFromHome: true });
    }
    catalogDealers.forEach((name) => {
      opts.push({ name });
    });
    return opts;
  }, [activeDealerName, catalogDealers]);

  // Persist ONLY explicit user changes or real case-merge updates so untouched defaults never overwrite cloud data
  useEffect(() => {
    if (loadedDate !== reportDate) return;
    const meta = pendingPersistMetaRef.current;
    if (!meta) return;
    pendingPersistMetaRef.current = null;
    persistCurrentDateLocally(reportDate, dealers, meta.updatedAt, meta.pushToCloud);
  }, [dealers, reportDate, loadedDate, persistCurrentDateLocally]);

  // Formatted Thai Date: short format DD/MM/YY (e.g. 22/10/69) to prevent line wrapping in LINE chat
  const thaiFormattedDate = useMemo(() => {
    return formatThaiShortDate(reportDate);
  }, [reportDate]);

  // Total cases summary calculation across all dealers (supports multi-status strings like "2A 1P")
  const summary = useMemo(() => {
    let totalNumericCases = 0;
    const financeCountsMap: Record<string, string[]> = {};

    dealers.forEach((d) => {
      d.finances.forEach((f) => {
        const val = f.count.trim();
        if (val) {
          totalNumericCases += parseFinanceCaseTotal(val);
          if (!financeCountsMap[f.name]) {
            financeCountsMap[f.name] = [];
          }
          if (val !== '0' && val !== '') {
            financeCountsMap[f.name].push(val);
          }
        }
      });
    });

    return {
      dealersCount: dealers.length,
      totalNumericCases,
      financeCountsMap,
    };
  }, [dealers]);

  const dailyFlexDetails = useMemo<LineNotifyDetails>(() => {
    const officerLabel = formatOfficerShort(officerName, officerCode, officerDisplay);
    return {
      officerName: officerLabel || undefined,
      dailyReportDateText: thaiFormattedDate,
      dailyTotalCases: summary.totalNumericCases,
      dailyDealers: dealers.map((d, idx) => ({
        dealerName: d.dealerName.trim() || `Dealer ${idx + 1}`,
        subtotal: getDealerNumericTotal(d),
        finances: d.finances.map((f) => ({
          name: f.name.trim() || '-',
          count: f.count.trim() || '0',
        })),
      })),
    };
  }, [dealers, officerName, officerCode, officerDisplay, summary.totalNumericCases, thaiFormattedDate]);

  // Generate plain-text report with precise vertical alignment and professional styling
  // Generate plain-text report with precise vertical alignment and professional styling
  const generateReportText = (): string => {
    // 1. Calculate max LINE dot units across all dealers (for proportional fonts like LINE mobile)
    let maxLineUnits = 0;
    // 2. Also calculate max visual char width (for monospace code blocks and boxed tables)
    let maxFinanceVisualWidth = 0;

    dealers.forEach((d) => {
      d.finances.forEach((f) => {
        const u = getLineDotUnits(f.name.trim());
        if (u > maxLineUnits) {
          maxLineUnits = u;
        }
        const w = getVisualWidth(f.name.trim());
        if (w > maxFinanceVisualWidth) {
          maxFinanceVisualWidth = w;
        }
      });
    });

    // Target dot units for LINE proportional font:
    // Ensure at least 3-4 dots after the longest finance name (e.g. Next Capital)
    const targetDotUnits = Math.ceil(maxLineUnits + 3.5);
    // Target char width for monospace / code block
    const targetCharWidth = Math.max(14, maxFinanceVisualWidth + 3);

    const lines: string[] = [];

    // Optional Header
    if (formatOptions.includeHeader) {
      lines.push(`📊 รายงานยอดประจำวัน (${thaiFormattedDate})`);
      const reporterDisplay = formatOfficerShort(officerName, officerCode, officerDisplay);
      if (reporterDisplay) {
        lines.push(`👤 ผู้รายงาน: ${reporterDisplay}`);
      }
      lines.push('────────────────────────');
    }

    // Process each dealer
    dealers.forEach((d, dealerIdx) => {
      const rawDealerName = d.dealerName.trim() || `Dealer ${dealerIdx + 1}`;
      const dealerHeading = formatOptions.includeDealerIcon ? `📍 ${rawDealerName}` : rawDealerName;

      if (formatOptions.style === 'boxed') {
        const innerWidth = Math.max(targetCharWidth + 10, getVisualWidth(dealerHeading) + 2, 28);
        const topBorder = '┌' + '─'.repeat(innerWidth) + '┐';
        const midBorder = '├' + '─'.repeat(innerWidth) + '┤';
        const bottomBorder = '└' + '─'.repeat(innerWidth) + '┘';

        lines.push(topBorder);
        const headerPadded = dealerHeading + ' '.repeat(Math.max(1, innerWidth - getVisualWidth(dealerHeading) - 1));
        lines.push(`│ ${headerPadded}│`);
        lines.push(midBorder);

        d.finances.forEach((f) => {
          const name = f.name.trim();
          const count = f.count.trim() || '0';
          const sep = ` ${formatOptions.separator} `;
          const unit = formatOptions.includeUnit ? ' เคส' : '';
          const paddedName = padEndVisual(name, targetCharWidth, '.');
          const rowContent = `${paddedName}${sep}${count}${unit}`;
          const currentW = getVisualWidth(rowContent);
          const spaceNeeded = Math.max(1, innerWidth - currentW - 1);
          lines.push(`│ ${rowContent}${' '.repeat(spaceNeeded)}│`);
        });

        if (formatOptions.includeSubtotal) {
          const subtotal = getDealerNumericTotal(d);
          const subContent = `(รวม: ${subtotal} เคส)`;
          const currentW = getVisualWidth(subContent);
          const spaceNeeded = Math.max(1, innerWidth - currentW - 1);
          lines.push(`│ ${subContent}${' '.repeat(spaceNeeded)}│`);
        }

        lines.push(bottomBorder);
      } else if (formatOptions.style === 'tree') {
        lines.push(dealerHeading);
        d.finances.forEach((f, fIdx) => {
          const isLast = fIdx === d.finances.length - 1;
          const prefix = isLast ? '└── ' : '├── ';
          const fillChar = isLast ? '─' : '┈';
          const name = f.name.trim();
          const count = f.count.trim() || '0';
          const sep = ` ${formatOptions.separator} `;
          const unit = formatOptions.includeUnit ? ' เคส' : '';
          const paddedName = padEndVisual(name, targetCharWidth, fillChar);
          lines.push(`${prefix}${paddedName}${sep}${count}${unit}`);
        });
        if (formatOptions.includeSubtotal) {
          const subtotal = getDealerNumericTotal(d);
          lines.push(`    ↳ รวม: ${subtotal} เคส`);
        }
      } else if (formatOptions.style === 'spaced') {
        lines.push(dealerHeading);
        d.finances.forEach((f) => {
          const name = f.name.trim();
          const count = f.count.trim() || '0';
          const sep = `  ${formatOptions.separator}  `;
          const unit = formatOptions.includeUnit ? ' เคส' : '';
          const paddedName = padEndVisual(name, targetCharWidth, ' ');
          lines.push(`${paddedName}${sep}${count}${unit}`);
        });
        if (formatOptions.includeSubtotal) {
          const subtotal = getDealerNumericTotal(d);
          lines.push(`(รวม: ${subtotal} เคส)`);
        }
      } else if (formatOptions.style === 'simple_dots') {
        lines.push(dealerHeading);
        d.finances.forEach((f) => {
          const name = f.name.trim();
          const count = f.count.trim() || '0';
          const sep = ` ${formatOptions.separator} `;
          const unit = formatOptions.includeUnit ? ' เคส' : '';
          // If code block, use monospace character padding; if standard LINE message, use LINE-calibrated dot units
          const paddedName = formatOptions.useCodeBlock
            ? padEndVisual(name, targetCharWidth, '.')
            : padEndLineDots(name, targetDotUnits);
          lines.push(`${paddedName}${sep}${count}${unit}`);
        });
        if (formatOptions.includeSubtotal) {
          const subtotal = getDealerNumericTotal(d);
          lines.push(`(รวม: ${subtotal} เคส)`);
        }
      } else {
        // 'modern_dots' (Default & Recommended)
        lines.push(dealerHeading);
        d.finances.forEach((f) => {
          const name = f.name.trim();
          const count = f.count.trim() || '0';
          const sep = ` ${formatOptions.separator} `;
          const unit = formatOptions.includeUnit ? ' เคส' : '';
          // If code block, use monospace character padding; if standard LINE message, use LINE-calibrated dot units
          const paddedName = formatOptions.useCodeBlock
            ? padEndVisual(name, targetCharWidth, '.')
            : padEndLineDots(name, targetDotUnits);
          lines.push(`• ${paddedName}${sep}${count}${unit}`);
        });
        if (formatOptions.includeSubtotal) {
          const subtotal = getDealerNumericTotal(d);
          lines.push(`  ↳ รวม: ${subtotal} เคส`);
        }
      }

      // Blank line between dealers
      if (dealerIdx < dealers.length - 1) {
        lines.push('');
      }
    });

    // Grand total at bottom
    if (formatOptions.includeGrandTotal) {
      lines.push('');
      if (dealers.length > 1) {
        lines.push(`📊 รวมทุกดีลเลอร์: ${summary.totalNumericCases} เคส (${dealers.length} ดีลเลอร์)`);
      } else {
        lines.push(`📊 รวมทั้งหมด: ${summary.totalNumericCases} เคส`);
      }
    }

    let result = lines.join('\n');
    if (formatOptions.useCodeBlock) {
      result = '```\n' + result + '\n```';
    }
    return result;
  };

  const handleCopyText = async () => {
    triggerHaptic('success');
    const text = generateReportText();
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2400);
    } catch {
      // fallback
    }
  };

  const handleSendLine = async () => {
    triggerHaptic('success');
    const text = generateReportText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore
    }
    setLineSentFeedback(true);
    setTimeout(() => setLineSentFeedback(false), 3000);

    const lineUrl = `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
    window.open(lineUrl, '_blank', 'noopener,noreferrer');
  };

  const handleToggle = () => {
    triggerHaptic('light');
    if (onToggleExpand) {
      onToggleExpand();
    }
  };

  const updateDealersByUser = (updater: (prev: DealerReport[]) => DealerReport[]) => {
    const nextStamp = Math.max(Date.now(), loadedUpdatedAtRef.current + 1);
    loadedUpdatedAtRef.current = nextStamp;
    pendingPersistMetaRef.current = { updatedAt: nextStamp, pushToCloud: true };
    setDealers(updater);
  };

  // Add a new dealer (starts with ONLY NCAP — user adds competitors manually)
  const handleAddDealer = (namePreset?: string) => {
    triggerHaptic('selection');
    const newDealer: DealerReport = {
      id: `d-${Date.now()}`,
      dealerName: namePreset || `ดีลเลอร์ใหม่ ${dealers.length + 1}`,
      finances: createNcapOnlyFinances('0'),
    };
    updateDealersByUser((prev) => [...prev, newDealer]);
  };

  // Remove a dealer
  const handleRemoveDealer = (dealerId: string) => {
    triggerHaptic('warning');
    updateDealersByUser((prev) => prev.filter((d) => d.id !== dealerId));
  };

  // Duplicate a dealer
  const handleDuplicateDealer = (dealer: DealerReport) => {
    triggerHaptic('selection');
    const duplicated: DealerReport = {
      id: `d-${Date.now()}`,
      dealerName: `${dealer.dealerName} (สาขา 2)`,
      finances: dealer.finances.map((f, i) => ({
        id: `f-${Date.now()}-${i}`,
        name: f.name,
        count: '0',
      })),
    };
    updateDealersByUser((prev) => [...prev, duplicated]);
  };

  // Update dealer name
  const handleUpdateDealerName = (dealerId: string, name: string) => {
    updateDealersByUser((prev) =>
      prev.map((d) =>
        d.id === dealerId ? { ...d, dealerName: name, autoAdded: false } : d
      )
    );
  };

  // Update finance count (marks manualCount so auto-sync will never overwrite user's edit)
  const handleUpdateFinanceCount = (
    dealerId: string,
    financeId: string,
    newCount: string
  ) => {
    updateDealersByUser((prev) =>
      prev.map((d) => {
        if (d.id !== dealerId) return d;
        return {
          ...d,
          finances: d.finances.map((f) =>
            f.id === financeId ? { ...f, count: newCount, manualCount: true } : f
          ),
        };
      })
    );
  };

  // Restore a single dealer's NCAP row back to automatic real-case tally
  const handleResetDealerNcapToAuto = (dealerId: string, tallyCount: string) => {
    triggerHaptic('selection');
    updateDealersByUser((prev) =>
      prev.map((d) => {
        if (d.id !== dealerId) return d;
        return {
          ...d,
          finances: d.finances.map((f) =>
            isNcapFinanceName(f.name)
              ? { id: f.id, name: f.name, count: tallyCount }
              : f
          ),
        };
      })
    );
  };

  // Add finance to dealer
  const handleAddFinance = (dealerId: string, name: string) => {
    triggerHaptic('selection');
    const normalized = normalizeFinanceName(name);
    if (!normalized) return;

    updateDealersByUser((prev) =>
      prev.map((d) => {
        if (d.id !== dealerId) return d;
        // Avoid duplicate name in same dealer if possible, or allow it
        if (d.finances.some((f) => f.name.toLowerCase() === normalized.toLowerCase())) {
          return d;
        }
        return {
          ...d,
          finances: [
            ...d.finances,
            { id: `f-${Date.now()}`, name: normalized, count: '0' },
          ],
        };
      })
    );
    setAddingFinanceToDealerId(null);
    setCustomFinanceName('');
  };

  // Remove finance row from dealer
  const handleRemoveFinance = (dealerId: string, financeId: string) => {
    triggerHaptic('light');
    updateDealersByUser((prev) =>
      prev.map((d) => {
        if (d.id !== dealerId) return d;
        return {
          ...d,
          finances: d.finances.filter((f) => f.id !== financeId),
        };
      })
    );
  };

  // Reset all counts to 0 for a new day
  const handleResetCountsToZero = () => {
    triggerHaptic('warning');
    setPendingConfirmAction('reset');
  };

  const executeResetCountsToZero = () => {
    triggerHaptic('success');
    updateDealersByUser((prev) =>
      prev.map((d) => ({
        ...d,
        finances: d.finances.map((f) => ({ ...f, count: '0', manualCount: true })),
      }))
    );
    setPendingConfirmAction(null);
  };

  // Force re-sync NCAP rows & missing dealers from saved cases for the selected date
  const handleSyncFromSavedCases = () => {
    triggerHaptic('success');
    const latestTallies = aggregateCasesForDate(getSavedCases(), reportDate);
    setCasesRevision((v) => v + 1);
    updateDealersByUser((prev) => {
      const { dealers: merged } = mergeDailyCasesIntoReportDealers(prev, latestTallies, {
        resetMissingAutoDealers: true,
        forceOverwriteManual: true,
      });
      return merged;
    });
    const totalFound = latestTallies.reduce((acc, t) => acc + t.total, 0);
    setSyncFeedbackMsg(
      totalFound > 0
        ? `✓ ซิงค์ยอดวันที่ ${thaiFormattedDate} แล้ว (${latestTallies.length} สาขา · ${totalFound} เคส)`
        : `ไม่พบเคสที่บันทึกในวันที่ ${thaiFormattedDate}`
    );
    window.setTimeout(() => setSyncFeedbackMsg(''), 3200);
  };

  return (
    <>
      <div
        id="daily-finance-report-section"
        data-card-id="daily_report"
        data-card-toggle="true"
        onClick={handleToggle}
        className={`glass-card-primary rounded-[24px] p-3 sm:p-4 h-full flex flex-col justify-between relative overflow-hidden elevated-data-box border shadow-md cursor-pointer select-none transition-all ${
          isExpanded
            ? 'border-violet-400 dark:border-violet-500 ring-2 ring-violet-400/40'
            : 'border-violet-200/80 dark:border-violet-800/60 hover:border-violet-300 dark:hover:border-violet-700'
        } ${className}`}
      >
        {/* Top Gradient Header Accent Bar */}
        <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-violet-500 via-indigo-500 to-sky-500 opacity-95" />

        <div className="flex flex-col justify-between gap-2 h-full">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl sm:rounded-2xl bg-gradient-to-br from-violet-600 via-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-xs shadow-violet-500/30 shrink-0">
                <BarChart3 className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-white" />
              </div>
              <h3 className="font-extrabold text-[11.5px] sm:text-sm text-slate-800 dark:text-slate-100 leading-tight min-w-0 flex-1">
                <MarqueeText>รายงานประจำวัน</MarqueeText>
              </h3>
            </div>
            <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-white/90 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0 shadow-2xs">
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="space-y-1 min-w-0">
            <span className="inline-block max-w-full text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-violet-100/90 dark:bg-violet-950/80 text-violet-800 dark:text-violet-200 border border-violet-200/80 dark:border-violet-800/70">
              <MarqueeText fitContent>
                {dealers.length} ดีลเลอร์ • {summary.totalNumericCases} เคส
              </MarqueeText>
            </span>
            <MarqueeText className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
              สรุปยอดไฟแนนซ์ราย Dealer ส่ง LINE
            </MarqueeText>
          </div>
        </div>
      </div>

      {/* Popup Modal for Daily Finance Report */}
      <CardModalOverlay
        isOpen={isExpanded}
        onClose={handleToggle}
        accentBarClass="bg-gradient-to-r from-violet-500 via-indigo-500 to-sky-500"
      >
        {/* Sticky Modal Header matching QuotationModal */}
        <div className="shrink-0 px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/95 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="p-2 sm:p-2.5 bg-gradient-to-br from-violet-600 via-indigo-600 to-purple-600 text-white rounded-2xl shadow-md shadow-violet-500/20 flex-shrink-0">
              <BarChart3 className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100 leading-tight min-w-0">
                  <MarqueeText fitContent>รายงานประจำวันยอดเคสไฟแนนซ์</MarqueeText>
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100/90 dark:bg-violet-950/80 text-violet-800 dark:text-violet-200 border border-violet-200/80 dark:border-violet-800/70 shrink-0 hidden xs:inline-block">
                  Daily Finance Report
                </span>
              </div>
              <MarqueeText className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                สรุปยอดแต่ละไฟแนนซ์แยกราย Dealer เพิ่ม-ลบได้ไม่จำกัด พร้อมคัดลอกส่งเข้า LINE ประจำวัน
              </MarqueeText>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyText}
              className={`p-1.5 sm:px-2.5 rounded-xl border text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer shadow-2xs ${
                isCopied
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white dark:bg-slate-800 hover:bg-violet-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-violet-700 dark:hover:text-violet-300 border-slate-200 dark:border-slate-700'
              }`}
              title="คัดลอกข้อความรายงาน"
            >
              {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />}
              <span className="hidden sm:inline text-[10.5px]">
                {isCopied ? 'คัดลอกแล้ว' : 'คัดลอก'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggle}
              className="p-1.5 sm:p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-800 rounded-full transition-colors cursor-pointer flex-shrink-0 -mr-1"
              title="ปิดหน้าต่าง"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="overflow-y-auto flex-1 min-h-0 overscroll-contain p-3 sm:p-5 bg-slate-50/60 dark:bg-slate-950/75 space-y-4">
          {/* Quick Date and Officer Subheader Bar */}
          <div className="p-3 rounded-2xl bg-gradient-to-r from-violet-50/70 via-indigo-50/50 to-white dark:from-violet-950/60 dark:via-indigo-950/50 dark:to-slate-900/90 border border-violet-100 dark:border-violet-800/60 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-xl border border-violet-200/80 dark:border-violet-800/70 shadow-2xs">
                <Calendar className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">วันที่:</span>
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => handleReportDateChange(e.target.value)}
                  className="text-xs font-semibold text-violet-950 dark:text-violet-200 bg-transparent outline-none cursor-pointer dark:[color-scheme:dark]"
                />
                <span className="text-[10px] text-violet-700 dark:text-violet-300 font-bold bg-violet-50 dark:bg-violet-950/80 px-1.5 py-0.5 rounded border border-violet-200/60 dark:border-violet-800/60 whitespace-nowrap">
                  ({thaiFormattedDate})
                </span>
              </div>

              {formatOfficerShort(officerName, officerCode, officerDisplay) && (
                <div className="flex items-center gap-1.5 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-xl border border-violet-200/80 dark:border-violet-800/70 shadow-2xs text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  <User className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>เจ้าหน้าที่: <strong className="text-indigo-900 dark:text-indigo-200">{formatOfficerShort(officerName, officerCode, officerDisplay)}</strong></span>
                </div>
              )}

              {activeUid ? (
                dailyReportSyncState === 'syncing' ? (
                  <div className="inline-flex items-center gap-1 bg-sky-50 dark:bg-sky-950/60 border border-sky-200/80 dark:border-sky-800/70 px-2 py-0.5 rounded-lg text-[10px] font-semibold text-sky-700 dark:text-sky-300 whitespace-nowrap">
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    <span>กำลังซิงค์...</span>
                  </div>
                ) : dailyReportSyncState === 'error' ? (
                  <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-200/80 dark:border-rose-800/70 px-2 py-0.5 rounded-lg text-[10px] font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                    <CloudOff className="w-3 h-3 shrink-0" />
                    <span>ซิงค์ไม่สำเร็จ</span>
                  </div>
                ) : (
                  <div
                    className="inline-flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/70 px-2 py-0.5 rounded-lg text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
                    title="ซิงค์ข้อมูลดีลเลอร์และยอดประจำวันข้ามอุปกรณ์เฉพาะบัญชีนี้แบบเรียลไทม์"
                  >
                    <Cloud className="w-3 h-3 shrink-0" />
                    <span>ซิงค์ข้ามอุปกรณ์แล้ว</span>
                  </div>
                )
              ) : (
                <div
                  className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 px-2 py-0.5 rounded-lg text-[10px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  title="เข้าสู่ระบบ Google เพื่อซิงค์ข้อมูลดีลเลอร์ข้ามมือถือและแท็บเล็ต"
                >
                  <CloudOff className="w-3 h-3 shrink-0" />
                  <span>เก็บในเครื่อง</span>
                </div>
              )}
            </div>

            {/* Quick summary badges */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-violet-600 text-white shadow-2xs">
                {dealers.length} ดีลเลอร์
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-600 text-white shadow-2xs">
                รวม {summary.totalNumericCases} เคส
              </span>
              {pendingConfirmAction === 'reset' ? (
                <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-800 px-2 py-0.5 rounded-lg">
                  <span className="text-[10px] font-bold text-rose-800 dark:text-rose-200">รีเซ็ตยอดเป็น 0?</span>
                  <button
                    type="button"
                    onClick={executeResetCountsToZero}
                    className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9.5px] font-bold cursor-pointer"
                  >
                    ยืนยัน
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConfirmAction(null)}
                    className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[9.5px] font-semibold cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleResetCountsToZero}
                  className="text-[9.5px] font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer flex items-center gap-1"
                  title="รีเซ็ตจำนวนเคสเป็น 0"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>รีเซ็ตยอดเป็น 0</span>
                </button>
              )}
            </div>
          </div>

          {/* Clean Mobile-First Live Auto-Sync Summary & A/P/R Grid */}
          <div className="p-3 rounded-2xl bg-white dark:bg-slate-900/90 border border-sky-200/85 dark:border-sky-800/60 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-[#0875D1] to-[#52D9AE] text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0 leading-tight">
                  <div className="text-[11.5px] sm:text-xs font-extrabold text-[#193B64] dark:text-sky-100 truncate">
                    เคส NCAP วันนี้
                  </div>
                  <div className="text-[9.5px] font-semibold text-[#71869D] dark:text-slate-400 tabular-nums">
                    รวมทั้งหมด {dayTotals.total} เคส
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSyncFromSavedCases}
                className="text-[10.5px] font-bold text-sky-700 dark:text-sky-300 hover:text-white bg-sky-50 dark:bg-slate-800 hover:bg-sky-600 dark:hover:bg-sky-600 px-2.5 py-1.5 rounded-xl border border-sky-200/90 dark:border-sky-700 transition-colors cursor-pointer flex items-center gap-1 shrink-0 whitespace-nowrap active:scale-95"
                title="ดึงยอดเคสที่บันทึกในวันนี้มาอัปเดตอัตโนมัติ (เฉพาะแถว NCAP)"
              >
                <RefreshCw className="w-3 h-3 shrink-0" />
                <span>ซิงค์จากเคส</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <div className="rounded-xl bg-emerald-50/90 dark:bg-emerald-950/55 border border-emerald-200/80 dark:border-emerald-800/70 px-2 py-1.5 text-center">
                <div className="text-sm font-black text-emerald-700 dark:text-emerald-300 leading-none tabular-nums">
                  {dayTotals.approved}
                </div>
                <div className="text-[9.5px] font-bold text-emerald-800/90 dark:text-emerald-300/90 mt-1 truncate">
                  A · อนุมัติ
                </div>
              </div>

              <div className="rounded-xl bg-amber-50/90 dark:bg-amber-950/55 border border-amber-200/80 dark:border-amber-800/70 px-2 py-1.5 text-center">
                <div className="text-sm font-black text-amber-700 dark:text-amber-300 leading-none tabular-nums">
                  {dayTotals.pending}
                </div>
                <div className="text-[9.5px] font-bold text-amber-800/90 dark:text-amber-300/90 mt-1 truncate">
                  P · รอผล
                </div>
              </div>

              <div className="rounded-xl bg-rose-50/90 dark:bg-rose-950/55 border border-rose-200/80 dark:border-rose-800/70 px-2 py-1.5 text-center">
                <div className="text-sm font-black text-rose-700 dark:text-rose-300 leading-none tabular-nums">
                  {dayTotals.rejected}
                </div>
                <div className="text-[9.5px] font-bold text-rose-800/90 dark:text-rose-300/90 mt-1 truncate">
                  R · ไม่ผ่าน/ยกเลิก
                </div>
              </div>
            </div>
          </div>

          {syncFeedbackMsg && (
            <div className="px-3 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/70 text-sky-800 dark:text-sky-200 text-[11px] font-bold">
              {syncFeedbackMsg}
            </div>
          )}

          {/* List of Dealers Cards */}
          <div className="space-y-3.5">
            {dealers.length === 0 && (
              <div className="glass-panel-white p-6 rounded-2xl border border-dashed border-sky-300/80 dark:border-sky-700/70 text-center space-y-2.5">
                <div className="w-10 h-10 rounded-2xl bg-sky-100 dark:bg-sky-950/80 text-sky-600 dark:text-sky-400 flex items-center justify-center mx-auto">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                    ยังไม่มีดีลเลอร์ในวันที่ {thaiFormattedDate}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    กดเริ่มดีลเลอร์เริ่มต้น ป.ยานยนต์ (สนญ.) หรือบันทึกเคสใหม่เพื่อให้ระบบเพิ่มให้อัตโนมัติ
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleAddDealer(DEFAULT_START_DEALER_NAME)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#0875D1] to-[#168FE8] text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่ม {DEFAULT_START_DEALER_NAME} (NCAP)</span>
                </button>
              </div>
            )}

            {dealers.map((dealer, dIdx) => {
              const dealerSubtotal = getDealerNumericTotal(dealer);
              const matchedTally = tallyByDealerKey.get(normalizeDealerMatchKey(dealer.dealerName));

              return (
                <div
                  key={dealer.id}
                  className="glass-panel-white p-3.5 sm:p-4 rounded-2xl elevated-data-box border border-violet-100/90 dark:border-violet-800/60 shadow-2xs space-y-3"
                >
                  {/* Dealer Header (Zero Overlap on Narrow Mobile Screens) */}
                  <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <div className="w-6 h-6 rounded-lg bg-violet-100 dark:bg-violet-950/80 text-violet-700 dark:text-violet-300 flex items-center justify-center text-xs font-bold shrink-0">
                          {dIdx + 1}
                        </div>
                        <input
                          type="text"
                          value={dealer.dealerName}
                          onChange={(e) => handleUpdateDealerName(dealer.id, e.target.value)}
                          placeholder="ชื่อ Dealer (เช่น ป.ยานยนต์ (สนญ.))"
                          className="w-full min-w-0 flex-1 text-[13px] sm:text-sm font-bold text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 bg-transparent border-b border-transparent hover:border-violet-300 dark:hover:border-violet-600 focus:border-violet-500 outline-none px-1 py-0.5 transition-colors truncate"
                        />
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 whitespace-nowrap shrink-0 tabular-nums">
                          รวม {dealerSubtotal} เคส
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDuplicateDealer(dealer)}
                          className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors cursor-pointer shrink-0"
                          title="คัดลอกเป็นดีลเลอร์ใหม่"
                        >
                          <Layers className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveDealer(dealer.id)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors cursor-pointer shrink-0"
                          title="ลบดีลเลอร์นี้"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {matchedTally && (() => {
                      const ncapRow = dealer.finances.find((f) => isNcapFinanceName(f.name));
                      const isManuallyOverridden = Boolean(
                        ncapRow?.manualCount &&
                          ncapRow.count.trim() !== matchedTally.formattedCount
                      );
                      return (
                        <div className="pl-8 flex items-center gap-1.5 flex-wrap">
                          <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/70 whitespace-nowrap">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                            <span>ลิงก์เคสจริง</span>
                          </span>
                          <span className="text-[9.5px] font-semibold text-[#71869D] dark:text-slate-400 tabular-nums">
                            A:{matchedTally.approved} · P:{matchedTally.pending} · R:{matchedTally.rejected}
                          </span>
                          {isManuallyOverridden && (
                            <button
                              type="button"
                              onClick={() =>
                                handleResetDealerNcapToAuto(dealer.id, matchedTally.formattedCount)
                              }
                              className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/70 dark:hover:bg-amber-900/70 text-amber-700 dark:text-amber-300 border border-amber-200/90 dark:border-amber-800/70 whitespace-nowrap cursor-pointer transition-colors"
                              title={`กดเพื่อดึงยอดอัตโนมัติ ${matchedTally.formattedCount} กลับมา`}
                            >
                              <span>แก้ไขเอง · กลับเป็น {matchedTally.formattedCount}</span>
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Compact Slide-Down Suggested Dealer Dropdown */}
                  {(() => {
                    const isPickerOpen = openDealerPickerId === dealer.id;
                    const q = isPickerOpen ? dealerPickerQuery.trim().toLowerCase() : '';
                    const filteredOptions = q
                      ? suggestedDealerOptions.filter((opt) =>
                          opt.name.toLowerCase().includes(q)
                        )
                      : suggestedDealerOptions;

                    return (
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            if (isPickerOpen) {
                              setOpenDealerPickerId(null);
                              setDealerPickerQuery('');
                            } else {
                              setOpenDealerPickerId(dealer.id);
                              setDealerPickerQuery('');
                            }
                          }}
                          aria-expanded={isPickerOpen}
                          className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            isPickerOpen
                              ? 'bg-violet-50/90 dark:bg-violet-950/60 border-violet-300 dark:border-violet-700 text-violet-900 dark:text-violet-100'
                              : 'bg-slate-50/85 hover:bg-violet-50/65 dark:bg-slate-800/65 dark:hover:bg-slate-800 border-slate-200/85 dark:border-slate-700/80 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <Building2
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isPickerOpen
                                  ? 'text-violet-600 dark:text-violet-400'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            />
                            <span className="text-[11px] font-bold truncate">
                              เลือกรายชื่อสาขาแนะนำ
                            </span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-white/90 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700 tabular-nums shrink-0">
                              {suggestedDealerOptions.length}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-violet-700 dark:text-violet-300 shrink-0 whitespace-nowrap">
                            <span>{isPickerOpen ? 'ซ่อน' : 'เลือก'}</span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                isPickerOpen ? 'rotate-180' : 'rotate-0'
                              }`}
                            />
                          </span>
                        </button>

                        <div
                          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                            isPickerOpen
                              ? 'grid-rows-[1fr] opacity-100'
                              : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                          }`}
                          aria-hidden={!isPickerOpen}
                        >
                          <div className="overflow-hidden">
                            <div className="p-2 rounded-xl bg-white dark:bg-slate-900/95 border border-violet-200/90 dark:border-violet-800/70 shadow-sm space-y-1.5">
                              {/* Search input inside dropdown */}
                              <div className="relative flex items-center">
                                <Search className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400 absolute left-2.5 pointer-events-none" />
                                <input
                                  type="text"
                                  value={isPickerOpen ? dealerPickerQuery : ''}
                                  onChange={(e) => setDealerPickerQuery(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setOpenDealerPickerId(null);
                                      setDealerPickerQuery('');
                                    }
                                  }}
                                  placeholder="ค้นหาชื่อสาขาหรือดีลเลอร์..."
                                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11.5px] font-semibold text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                                />
                                {isPickerOpen && dealerPickerQuery && (
                                  <button
                                    type="button"
                                    onClick={() => setDealerPickerQuery('')}
                                    className="absolute right-1.5 w-5 h-5 rounded-full bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                                    aria-label="ล้างคำค้นหา"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>

                              {/* Vertical scrollable dropdown list */}
                              <div className="max-h-[210px] overflow-y-auto overscroll-contain space-y-1 pr-0.5">
                                {filteredOptions.length === 0 ? (
                                  <div className="py-3 text-center text-[11px] font-medium text-slate-400 dark:text-slate-500">
                                    ไม่พบสาขาที่ตรงกับ "{dealerPickerQuery}"
                                  </div>
                                ) : (
                                  filteredOptions.map((opt) => {
                                    const isSelected =
                                      normalizeDealerMatchKey(dealer.dealerName) ===
                                      normalizeDealerMatchKey(opt.name);
                                    return (
                                      <button
                                        key={opt.name}
                                        type="button"
                                        onClick={() => {
                                          triggerHaptic(isSelected ? 'light' : 'success');
                                          handleUpdateDealerName(dealer.id, opt.name);
                                          setOpenDealerPickerId(null);
                                          setDealerPickerQuery('');
                                        }}
                                        className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                                          isSelected
                                            ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white border-violet-600 shadow-2xs'
                                            : 'bg-slate-50/70 hover:bg-violet-50 dark:bg-slate-800/70 dark:hover:bg-slate-700/80 text-slate-800 dark:text-slate-100 border-transparent hover:border-violet-200 dark:hover:border-violet-700'
                                        }`}
                                      >
                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                          <span
                                            className={`text-xs font-bold truncate ${
                                              isSelected
                                                ? 'text-white'
                                                : 'text-slate-800 dark:text-slate-100'
                                            }`}
                                          >
                                            {opt.name}
                                          </span>
                                          {opt.isFromHome && (
                                            <span
                                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                                isSelected
                                                  ? 'bg-white/20 text-white'
                                                  : 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300'
                                              }`}
                                            >
                                              จากหน้าโฮม
                                            </span>
                                          )}
                                        </div>
                                        {isSelected && (
                                          <Check className="w-3.5 h-3.5 text-white shrink-0" />
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Finances Table / Rows inside this Dealer */}
                  <div className="space-y-1.5">
                    {dealer.finances.map((f) => {
                      const isNextCapital = isNcapFinanceName(f.name);

                      return (
                        <div
                          key={f.id}
                          className={`flex items-center gap-2 p-1.5 sm:p-2 rounded-xl border transition-all ${
                            isNextCapital
                              ? 'bg-gradient-to-r from-sky-50/70 via-indigo-50/40 to-white dark:from-sky-950/60 dark:via-indigo-950/40 dark:to-slate-900/90 border-sky-200/90 dark:border-sky-800/70 shadow-2xs'
                              : 'bg-slate-50/60 dark:bg-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800 border-slate-200/70 dark:border-slate-700/80'
                          }`}
                        >
                          {/* Finance Name */}
                          <div className="w-[120px] sm:w-[150px] shrink-0 flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isNextCapital
                                  ? 'bg-sky-500 ring-2 ring-sky-200 dark:ring-sky-800'
                                  : 'bg-slate-400 dark:bg-slate-500'
                              }`}
                            />
                            <input
                              type="text"
                              value={f.name}
                              onChange={(e) => {
                                const newName = e.target.value;
                                updateDealersByUser((prev) =>
                                  prev.map((d) =>
                                    d.id === dealer.id
                                      ? {
                                          ...d,
                                          finances: d.finances.map((item) =>
                                            item.id === f.id
                                              ? { ...item, name: newName }
                                              : item
                                          ),
                                        }
                                      : d
                                  )
                                );
                              }}
                              className={`text-xs font-bold outline-none bg-transparent w-full ${
                                isNextCapital ? 'text-sky-900 dark:text-sky-200 font-extrabold' : 'text-slate-800 dark:text-slate-100'
                              }`}
                              placeholder="ชื่อไฟแนนซ์"
                            />
                          </div>

                          <span className="text-slate-300 dark:text-slate-600 font-semibold text-xs">=</span>

                          {/* Count Input */}
                          <div className="flex-1 max-w-[110px]">
                            <input
                              type="text"
                              value={f.count}
                              onChange={(e) =>
                                handleUpdateFinanceCount(dealer.id, f.id, e.target.value)
                              }
                              placeholder="0 หรือ 1A"
                              className={`w-full text-center px-2 py-1 rounded-lg text-xs font-bold border transition-all ${
                                f.count !== '0' && f.count !== ''
                                  ? 'bg-white dark:bg-slate-900 text-indigo-950 dark:text-sky-200 border-indigo-300 dark:border-sky-600 shadow-2xs ring-1 ring-indigo-200/50 dark:ring-sky-500/30'
                                  : 'bg-white/80 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                              }`}
                            />
                          </div>

                          {/* Quick shortcuts for fast input: 0, 1A, 2A, 1P, 1R */}
                          <div className="hidden sm:flex items-center gap-1">
                            {['0', '1A', '2A', '1P', '1R'].map((val) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light');
                                  handleUpdateFinanceCount(dealer.id, f.id, val);
                                }}
                                className={`text-[9.5px] px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                                  f.count === val
                                    ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                                    : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                {val}
                              </button>
                            ))}
                          </div>

                          {/* Delete finance row */}
                          <button
                            type="button"
                            onClick={() => handleRemoveFinance(dealer.id, f.id)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors ml-auto"
                            title="ลบแถวไฟแนนซ์นี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Add Finance Button / Quick Add to this Dealer */}
                  {addingFinanceToDealerId === dealer.id ? (
                    <div className="p-2.5 rounded-xl bg-violet-50/80 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-violet-900 dark:text-violet-200">
                          เลือกไฟแนนซ์ที่ต้องการเพิ่ม:
                        </span>
                        <button
                          type="button"
                          onClick={() => setAddingFinanceToDealerId(null)}
                          className="text-[10px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                        >
                          ยกเลิก
                        </button>
                      </div>

                      {/* Standard suggestions with all abbreviations */}
                      <div className="flex flex-wrap gap-1">
                        {[...STANDARD_FINANCES, ...OTHER_FINANCES]
                          .filter(
                            (finName) =>
                              !dealer.finances.some(
                                (df) => df.name.toLowerCase() === finName.toLowerCase()
                              )
                          )
                          .map((finName) => {
                            const desc = FINANCE_DESCRIPTIONS[finName];
                            return (
                              <button
                                key={finName}
                                type="button"
                                onClick={() => handleAddFinance(dealer.id, finName)}
                                title={desc ? `${finName} (${desc})` : finName}
                                className="text-[10px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 hover:bg-violet-600 hover:text-white text-violet-800 dark:text-violet-200 border border-violet-200 dark:border-violet-800/70 font-bold transition-all shadow-2xs hover:shadow-xs flex items-center gap-1 active:scale-95 cursor-pointer"
                              >
                                <span>+ {finName}</span>
                                {desc && (
                                  <span className="text-[8.5px] opacity-75 font-normal hidden sm:inline">
                                    ({desc})
                                  </span>
                                )}
                              </button>
                            );
                          })}
                      </div>

                      {/* Or type custom */}
                      <div className="flex items-center gap-1.5 pt-1">
                        <input
                          type="text"
                          value={customFinanceName}
                          onChange={(e) => setCustomFinanceName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleAddFinance(dealer.id, customFinanceName);
                            }
                          }}
                          placeholder="พิมพ์ชื่อไฟแนนซ์อื่นๆ แล้วกดเพิ่ม"
                          className="flex-1 px-2 py-1 rounded-lg text-xs border border-violet-200 dark:border-violet-800/70 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none font-medium"
                        />
                        <button
                          type="button"
                          onClick={() => handleAddFinance(dealer.id, customFinanceName)}
                          className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-2xs"
                        >
                          เพิ่ม
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setAddingFinanceToDealerId(dealer.id);
                        }}
                        className="text-[10.5px] font-semibold text-violet-700 dark:text-violet-300 hover:text-violet-900 dark:hover:text-violet-100 bg-violet-50 dark:bg-violet-950/60 hover:bg-violet-100/80 dark:hover:bg-violet-900/60 px-2.5 py-1 rounded-xl border border-violet-200 dark:border-violet-800/70 transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                      >
                        <Plus className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                        <span>เพิ่มไฟแนนซ์ในดีลเลอร์นี้</span>
                      </button>

                      {/* Mobile hint for status notation */}
                      <div className="flex sm:hidden items-center gap-1 text-[9px] text-slate-400 dark:text-slate-500">
                        <span>พิมพ์ เช่น 1A, 2A, 1P, 1R</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Action Row: + เพิ่ม Dealer & Re-sync */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleAddDealer()}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white text-xs font-bold shadow-xs shadow-violet-500/30 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>เพิ่ม Dealer ใหม่ (แสดงเฉพาะ NCAP)</span>
            </button>

            <button
              type="button"
              onClick={handleSyncFromSavedCases}
              className="text-[10.5px] font-semibold text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-100 px-2.5 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors cursor-pointer flex items-center gap-1"
              title="ดึงยอดเคสที่บันทึกในวันนี้มาซิงค์เข้าแถว NCAP และเพิ่มสาขาที่ยังขาดให้อัตโนมัติ"
            >
              <RefreshCw className="w-3 h-3" />
              <span>อัปเดตยอดจากเคสวันที่ {thaiFormattedDate}</span>
            </button>
          </div>

          {/* Live Preview Box with Alignment Controls (ปรับสีสว่างเหมือนกล่องขออนุมัติเคส DV) */}
          <div className="glass-panel-white p-3.5 rounded-2xl elevated-data-box border border-violet-200/90 dark:border-violet-800/60 bg-gradient-to-br from-violet-50/40 via-white to-white dark:from-violet-950/40 dark:via-slate-900/90 dark:to-slate-900/95 shadow-2xs space-y-3">
            {/* Header & Quick Action */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-violet-100 dark:border-violet-800/60">
              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  ตัวอย่างข้อความรายงานที่จะส่งเข้า LINE :
                </span>
              </div>

              {/* Quick Copy tiny button */}
              <button
                type="button"
                onClick={handleCopyText}
                className="text-[11px] font-bold text-violet-700 dark:text-violet-300 hover:text-violet-900 dark:hover:text-violet-100 flex items-center gap-1 hover:underline cursor-pointer bg-white/90 dark:bg-slate-800 hover:bg-violet-50 dark:hover:bg-slate-700 px-2.5 py-1 rounded-lg border border-violet-200 dark:border-violet-800/70 shadow-2xs transition-colors"
              >
                {isCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-700 dark:text-emerald-300 font-bold">คัดลอกแล้ว!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 text-violet-600 dark:text-violet-400" />
                    <span>คัดลอกด่วน</span>
                  </>
                )}
              </button>
            </div>

            {/* Style Selector Tabs */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
                  เลือกสไตล์การจัดแนว:
                </span>
                <span className="text-[10px] text-slate-400 dark:text-slate-500">
                  {formatOptions.style === 'modern_dots' && '• จุดไข่ปลาเชื่อมตัวเลขตรงดิ่ง (ยอดนิยม)'}
                  {formatOptions.style === 'tree' && '• แผนผังกิ่งไม้สวยงามเป็นระเบียบ'}
                  {formatOptions.style === 'spaced' && '• จัดคอลัมน์ด้วยช่องว่างตรงบรรทัด'}
                  {formatOptions.style === 'boxed' && '• ตารางกรอบสี่เหลี่ยมรอบดีลเลอร์'}
                  {formatOptions.style === 'simple_dots' && '• เรียบง่ายดั้งเดิม ตัวเลขเรียงตรงดิ่ง'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {[
                  { id: 'modern_dots', label: '✨ จุดตรงดิ่ง', sub: 'แนะนำ' },
                  { id: 'tree', label: '🌿 กิ่งผัง', sub: 'Tree' },
                  { id: 'spaced', label: '📋 เว้นวรรค', sub: 'Spaced' },
                  { id: 'boxed', label: '📦 กล่องตาราง', sub: 'Boxed' },
                  { id: 'simple_dots', label: '📝 เรียบง่าย', sub: 'Simple' },
                ].map((s) => {
                  const isActive = formatOptions.style === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        setFormatOptions((prev) => ({ ...prev, style: s.id as ReportStyle }));
                      }}
                      className={`px-2 py-1.5 rounded-xl text-xs font-bold transition-all text-center border cursor-pointer ${
                        isActive
                          ? 'bg-violet-600 text-white border-violet-600 shadow-xs shadow-violet-500/25 ring-2 ring-violet-200 dark:ring-violet-500/40'
                          : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="leading-tight">{s.label}</div>
                      <div
                        className={`text-[9px] font-normal ${
                          isActive ? 'text-violet-100' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {s.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Customization Options Bar */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-violet-100 dark:border-violet-800/60">
              {/* Separator toggle */}
              <div className="flex items-center rounded-lg bg-white dark:bg-slate-800 p-0.5 border border-violet-200 dark:border-violet-800/70 shadow-2xs">
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 px-1.5">คั่น:</span>
                <button
                  type="button"
                  onClick={() => setFormatOptions((prev) => ({ ...prev, separator: '=' }))}
                  className={`text-[10.5px] font-mono font-bold px-2 py-0.5 rounded-md transition-colors ${
                    formatOptions.separator === '='
                      ? 'bg-violet-600 text-white shadow-2xs font-extrabold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  =
                </button>
                <button
                  type="button"
                  onClick={() => setFormatOptions((prev) => ({ ...prev, separator: ':' }))}
                  className={`text-[10.5px] font-mono font-bold px-2 py-0.5 rounded-md transition-colors ${
                    formatOptions.separator === ':'
                      ? 'bg-violet-600 text-white shadow-2xs font-extrabold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  :
                </button>
              </div>

              {/* Pin Icon Toggle */}
              <label className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-violet-50/60 dark:hover:bg-slate-700 border border-violet-200/80 dark:border-violet-800/70 cursor-pointer text-[10.5px] text-slate-700 dark:text-slate-200 select-none shadow-2xs">
                <input
                  type="checkbox"
                  checked={formatOptions.includeDealerIcon}
                  onChange={(e) =>
                    setFormatOptions((prev) => ({ ...prev, includeDealerIcon: e.target.checked }))
                  }
                  className="rounded text-violet-600 focus:ring-violet-500 w-3 h-3"
                />
                <span>📍 ไอคอนดีลเลอร์</span>
              </label>

              {/* Grand Total Toggle */}
              <label className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-violet-50/60 dark:hover:bg-slate-700 border border-violet-200/80 dark:border-violet-800/70 cursor-pointer text-[10.5px] text-slate-700 dark:text-slate-200 select-none shadow-2xs">
                <input
                  type="checkbox"
                  checked={formatOptions.includeGrandTotal}
                  onChange={(e) =>
                    setFormatOptions((prev) => ({ ...prev, includeGrandTotal: e.target.checked }))
                  }
                  className="rounded text-violet-600 focus:ring-violet-500 w-3 h-3"
                />
                <span>📊 รวมทุกดีลเลอร์</span>
              </label>

              {/* Subtotal per dealer */}
              <label className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-violet-50/60 dark:hover:bg-slate-700 border border-violet-200/80 dark:border-violet-800/70 cursor-pointer text-[10.5px] text-slate-700 dark:text-slate-200 select-none shadow-2xs">
                <input
                  type="checkbox"
                  checked={formatOptions.includeSubtotal}
                  onChange={(e) =>
                    setFormatOptions((prev) => ({ ...prev, includeSubtotal: e.target.checked }))
                  }
                  className="rounded text-violet-600 focus:ring-violet-500 w-3 h-3"
                />
                <span>รวมรายดีลเลอร์</span>
              </label>

              {/* Unit 'เคส' */}
              <label className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-violet-50/60 dark:hover:bg-slate-700 border border-violet-200/80 dark:border-violet-800/70 cursor-pointer text-[10.5px] text-slate-700 dark:text-slate-200 select-none shadow-2xs">
                <input
                  type="checkbox"
                  checked={formatOptions.includeUnit}
                  onChange={(e) =>
                    setFormatOptions((prev) => ({ ...prev, includeUnit: e.target.checked }))
                  }
                  className="rounded text-violet-600 focus:ring-violet-500 w-3 h-3"
                />
                <span>หน่วย 'เคส'</span>
              </label>

              {/* Header Toggle */}
              <label className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-violet-50/60 dark:hover:bg-slate-700 border border-violet-200/80 dark:border-violet-800/70 cursor-pointer text-[10.5px] text-slate-700 dark:text-slate-200 select-none shadow-2xs">
                <input
                  type="checkbox"
                  checked={formatOptions.includeHeader}
                  onChange={(e) =>
                    setFormatOptions((prev) => ({ ...prev, includeHeader: e.target.checked }))
                  }
                  className="rounded text-violet-600 focus:ring-violet-500 w-3 h-3"
                />
                <span>หัวข้อวันที่/ผู้ส่ง</span>
              </label>

              {/* Code block toggle */}
              <label className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-violet-50/60 dark:hover:bg-slate-700 border border-violet-200/80 dark:border-violet-800/70 cursor-pointer text-[10.5px] text-slate-700 dark:text-slate-200 select-none shadow-2xs">
                <input
                  type="checkbox"
                  checked={formatOptions.useCodeBlock}
                  onChange={(e) =>
                    setFormatOptions((prev) => ({ ...prev, useCodeBlock: e.target.checked }))
                  }
                  className="rounded text-violet-600 focus:ring-violet-500 w-3 h-3"
                />
                <span>``` โค้ดบล็อก LINE</span>
              </label>
            </div>

            {/* Live Text Preview Box: ปรับสีสว่าง (Light Theme) เหมือนกล่องขออนุมัติเคส DV */}
            <div className="relative">
              <pre className="font-sans text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-100 select-text bg-white/95 dark:bg-slate-900/95 p-3.5 rounded-xl border border-violet-200/80 dark:border-slate-700 shadow-2xs max-h-[220px] overflow-y-auto">
                {generateReportText()}
              </pre>
            </div>
          </div>

          {groupPushSuccessMsg && (
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{groupPushSuccessMsg}</span>
            </div>
          )}

          {/* Primary Action Buttons: คัดลอก, ส่งเข้า LINE & ส่ง LINE Flex เข้ากลุ่ม */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleCopyText}
              className={`w-full py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs ${
                isCopied
                  ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                  : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200/90 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 shadow-slate-200/50 dark:shadow-slate-950/30'
              }`}
            >
              {isCopied ? (
                <>
                  <Check className="w-4 h-4 text-white" />
                  <span>คัดลอกรายงานเรียบร้อยแล้ว</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <span>คัดลอกข้อความรายงาน</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSendLine}
              className={`w-full py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs ${
                lineSentFeedback
                  ? 'bg-emerald-700 text-white shadow-emerald-700/30'
                  : 'bg-sky-600 hover:bg-sky-700 text-white shadow-sky-600/25'
              }`}
            >
              <Share2 className="w-4 h-4 text-white" />
              <span>
                {lineSentFeedback
                  ? 'คัดลอก & กำลังเปิด LINE...'
                  : 'คัดลอก & ส่งเข้า LINE'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium');
                setShowGroupPushModal(true);
              }}
              className="w-full py-2.5 px-3 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm bg-gradient-to-r from-[#06C755] to-emerald-600 hover:brightness-105 text-white shadow-[#06C755]/30 active:scale-95"
            >
              <Users className="w-4 h-4 text-white shrink-0" />
              <span>ส่ง LINE Flex เข้ากลุ่ม</span>
            </button>
          </div>
        </div>
      </CardModalOverlay>

      <LineReportGroupPushModal
        isOpen={showGroupPushModal}
        onClose={() => setShowGroupPushModal(false)}
        reportType="daily_report"
        details={dailyFlexDetails}
        fallbackReportText={generateReportText()}
        onSentSuccess={(groupLabel) => {
          setGroupPushSuccessMsg(`✓ ส่งรายงานประจำวันเข้ากลุ่ม "${groupLabel}" แล้ว`);
          window.setTimeout(() => setGroupPushSuccessMsg(''), 4500);
        }}
      />
    </>
  );
}
