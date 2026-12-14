import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  FileCheck2,
  Share2,
  Copy,
  Check,
  Plus,
  Trash2,
  RefreshCw,
  User,
  Bike,
  Building2,
  Briefcase,
  Wallet,
  FileSpreadsheet,
  Coins,
  ShieldCheck,
  Percent,
  ChevronDown,
  ChevronUp,
  Sparkles,
  ExternalLink,
  MessageSquareText,
  HelpCircle,
  Tag,
  Shield,
  X,
  ArrowUpRight,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Database,
  BookmarkCheck,
  Search,
  Clock,
  RotateCcw,
  AlertCircle,
  Cloud,
  Palette,
  Users,
  Send,
  LogIn,
  Loader2,
} from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import { CardModalOverlay } from './CardModalOverlay';
import { useModalTransition } from '../hooks/useModalTransition';
import { MarqueeText } from './MarqueeText';
import { DvRequestStatus, ProposalKey, SavedDvRequestRecord } from '../types';
import {
  resolveEligibilityTierKey,
  evaluateCustomerEligibility,
  formatTenureThai,
  ACE_FULL_NOTE,
} from '../data/eligibilityCriteria';
import { useFirebase } from '../contexts/FirebaseContext';
import { sanitizeDvRequestId } from '../utils/dvCasesStorage';
import { BIKE_COLOR_PRESETS } from '../utils/savedCasesStorage';
import {
  areLineGroupListsEqual,
  getLocalLineGroups,
  LINE_GROUPS_UPDATED_EVENT,
} from '../utils/lineContactsStorage';
import {
  fetchLineOaGroups,
  fetchLineOaStatus,
  LineNotifyDetails,
  LineOaGroupRecord,
  LineOaStatus,
  sendLineOaMessage,
} from '../utils/lineOaClient';

interface DvGroupPushTarget {
  customerName: string;
  ncb: string;
  dealer: string;
  topics: string[];
  bikeModel: string;
  bikeCode: string;
  bikeColor?: string;
  downPayment: string;
  occupation: string;
  income: string;
  financialDocs: string;
  remark: string;
  ck: string;
  yodRate: string;
  dvMessage: string;
}

export interface DvTopicItem {
  code: string;
  label: string;
  category: string;
  description?: string;
}

// 18 Official DV Topics from the guidelines image (IMG_20261021_221905)
export const DV_TOPICS: DvTopicItem[] = [
  { code: 'A1', label: 'อายุตัว', category: 'คุณสมบัติผู้ขอสินเชื่อ (A)' },
  { code: 'A2', label: 'อายุงานไม่ผ่าน', category: 'คุณสมบัติผู้ขอสินเชื่อ (A)' },
  { code: 'A4', label: 'รายได้ไม่ผ่าน', category: 'คุณสมบัติผู้ขอสินเชื่อ (A)' },
  { code: 'A6', label: 'ระยะเวลาพักอาศัยไม่ผ่าน', category: 'คุณสมบัติผู้ขอสินเชื่อ (A)' },
  { code: 'B1', label: 'กำลังผ่อนมอเตอร์ไซค์<6เดือน', category: 'ภาระหนี้ / เครดิต (B)' },
  { code: 'B2', label: 'มีประวัติยื่น Leasing ภายใน3เดือน', category: 'ภาระหนี้ / เครดิต (B)' },
  { code: 'B3', label: 'มีประวัติค้างชำระรถจักรยานยนต์', category: 'ภาระหนี้ / เครดิต (B)' },
  { code: 'B5', label: 'มีประวัติค้างชำระสินเชื่อที่พักอาศัย', category: 'ภาระหนี้ / เครดิต (B)' },
  { code: 'G1', label: 'ซื้อแทนบุคคลอื่น', category: 'พฤติกรรมการซื้อ (G)' },
  { code: 'J2', label: 'ผลการSVR ไม่สมบูรณ์', category: 'ผลการตรวจสอบ (J)' },
  { code: 'J9', label: 'MRR/DSR เกินกว่าที่กำหนด', category: 'ผลการตรวจสอบ (J)' },
  { code: 'J12', label: 'ผลการตรวจสอบผิดปกติ', category: 'ผลการตรวจสอบ (J)' },
  { code: 'X1', label: 'ลดยอดจัดน้อยกว่าเงื่อนไข 5%', category: 'เงื่อนไขยอดจัด / เครดิต (X)' },
  { code: 'X2', label: 'ลดยอดจัดน้อยกว่าเงื่อนไข 10%', category: 'เงื่อนไขยอดจัด / เครดิต (X)' },
  { code: 'X3', label: 'Quata DV', category: 'เงื่อนไขยอดจัด / เครดิต (X)' },
  { code: 'X4', label: 'ไม่สามารถลดยอดจัดได้ตามเงื่อนไขกำหนด', category: 'เงื่อนไขยอดจัด / เครดิต (X)' },
  { code: 'X5', label: 'กลุ่มลูกค้าเสี่ยง', category: 'เงื่อนไขยอดจัด / เครดิต (X)' },
  { code: 'X6', label: 'Reject By Credit', category: 'เงื่อนไขยอดจัด / เครดิต (X)' },
];

// Exact NCB options as requested
export const NCB_OPTIONS = ['Normal', 'Not Found', 'Default 1', 'Default 2'] as const;

// Exact Financial Documents options as requested
export const FINANCIAL_DOCS_OPTIONS = [
  'สลิปเงินเดือน',
  'หนังสือรับรองเงินเดือน',
  'Statement 4 เดือน',
  'Statement 6 เดือน',
  'ไม่มีเอกสาร',
] as const;

interface DvApprovalCardProps {
  customerName: string;
  bikeModelName: string;
  bikeModelCode?: string;
  bikeColor?: string;
  downPaymentDisplay: string;
  financeAmount: number;
  monthlyInstallment?: number;
  term?: number;
  officerName?: string;
  officerCode?: string;
  officerDisplay?: string;
  dealerName?: string;
  proposalKey?: ProposalKey;
  downPercent?: number;
  hasPaInsurance?: boolean;
  customerAge?: string;
  customerWorkMonths?: string;
  customerIncome?: string;
  customerResidenceMonths?: string;
  customerOccupation?: string;
  isAceCustomer?: boolean;
  onUpdateCustomerName?: (name: string) => void;
  onUpdateDealerName?: (dealer: string) => void;
  className?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

export function DvApprovalCard({
  customerName,
  bikeModelName,
  bikeModelCode,
  bikeColor,
  downPaymentDisplay,
  financeAmount: _financeAmount,
  monthlyInstallment: _monthlyInstallment,
  term: _term,
  officerName,
  officerCode,
  officerDisplay,
  dealerName,
  proposalKey,
  downPercent,
  hasPaInsurance,
  customerAge,
  customerWorkMonths,
  customerIncome,
  customerResidenceMonths,
  customerOccupation,
  isAceCustomer,
  onUpdateCustomerName,
  onUpdateDealerName,
  className = '',
  isExpanded: controlledExpanded,
  onToggleExpand,
}: DvApprovalCardProps) {
  // Determine default officer label for CK
  const resolvedOfficer = useMemo(() => {
    if (officerName && officerCode) {
      return `${officerName} (${officerCode})`;
    }
    return officerName || officerDisplay || 'บดินทร์ (6683)';
  }, [officerName, officerCode, officerDisplay]);

  const activeTierKey = useMemo(
    () => resolveEligibilityTierKey(proposalKey, bikeModelName, bikeModelCode),
    [proposalKey, bikeModelName, bikeModelCode]
  );

  const eligibilityEval = useMemo(
    () =>
      evaluateCustomerEligibility(
        activeTierKey,
        {
          age: customerAge,
          workMonths: customerWorkMonths,
          income: customerIncome,
          residenceMonths: customerResidenceMonths,
          occupation: customerOccupation,
          isAce: isAceCustomer,
        },
        {
          downPercent,
          hasPaInsurance,
          proposalKey,
        }
      ),
    [
      activeTierKey,
      customerAge,
      customerWorkMonths,
      customerIncome,
      customerResidenceMonths,
      customerOccupation,
      isAceCustomer,
      downPercent,
      hasPaInsurance,
      proposalKey,
    ]
  );

  const formattedLinkedIncome = useMemo(() => {
    const raw = customerIncome?.replace(/,/g, '').trim() || '';
    if (!raw) return '';
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      return `${num.toLocaleString('th-TH')} บาท/เดือน`;
    }
    return customerIncome?.trim() || '';
  }, [customerIncome]);

  const linkedRemarkLine = useMemo(() => {
    const parts: string[] = [];
    if (customerAge?.trim()) parts.push(`อายุ ${customerAge.trim()} ปี`);
    if (customerWorkMonths?.trim()) {
      parts.push(`อายุงาน ${formatTenureThai(customerWorkMonths) || `${customerWorkMonths.trim()} เดือน`}`);
    }
    if (customerResidenceMonths?.trim()) {
      parts.push(`พักอาศัย ${formatTenureThai(customerResidenceMonths) || `${customerResidenceMonths.trim()} เดือน`}`);
    }
    if (isAceCustomer) parts.push('ACE (เขียน NCB / ห้ามขาย PA / ดาวน์ 10% ขึ้น / ≤150CC)');
    return parts.join(' | ');
  }, [customerAge, customerWorkMonths, customerResidenceMonths, isAceCustomer]);

  // Form states
  const [dvCustomerName, setDvCustomerName] = useState<string>(customerName || 'คุณลูกค้า');
  const [topics, setTopics] = useState<string[]>(['A1 : อายุตัว']);
  const hasUserEditedTopicsRef = React.useRef<boolean>(false);
  const prevAutoTopicCodesRef = React.useRef<string[]>([]);
  const prevAutoRemarkRef = React.useRef<string>(linkedRemarkLine || '');
  const [activeTopicIndexForModal, setActiveTopicIndexForModal] = useState<number | null>(null);
  const [ncb, setNcb] = useState<string>('Normal');
  const [dealer, setDealer] = useState<string>(() => {
    if (dealerName && dealerName.trim() !== '') return dealerName;
    try {
      return localStorage.getItem('ncap_dv_dealer') ?? '';
    } catch {
      return '';
    }
  });

  const [bikeModel, setBikeModel] = useState<string>(bikeModelName || 'Honda Wave 110i');
  const [bikeCode, setBikeCode] = useState<string>(bikeModelCode || '');
  const [dvBikeColor, setDvBikeColor] = useState<string>(bikeColor || '');
  const [occupation, setOccupation] = useState<string>(
    customerOccupation?.trim() || 'พนักงานประจำ / โรงงาน'
  );
  const [income, setIncome] = useState<string>(formattedLinkedIncome || '18,000 บาท/เดือน');
  const [financialDocs, setFinancialDocs] = useState<string>('สลิปเงินเดือน');
  const [downPayment, setDownPayment] = useState<string>(downPaymentDisplay || '0 บาท (ฟรีดาวน์)');
  const [remark, setRemark] = useState<string>(linkedRemarkLine || '');
  const [ck, setCk] = useState<string>(resolvedOfficer);
  const [yodRate, setYodRate] = useState<string>('หัก 3%');

  // UI state
  const [internalIsExpanded, setInternalIsExpanded] = useState<boolean>(false);
  const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalIsExpanded;

  const handleToggle = () => {
    triggerHaptic('light');
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setInternalIsExpanded(!internalIsExpanded);
    }
  };

  const [showAllTopicsModal, setShowAllTopicsModal] = useState<boolean>(false);
  const {
    shouldRender: shouldRenderTopicsModal,
    isClosing: isClosingTopicsModal,
    backdropAnimClass: topicsBackdropAnimClass,
    sheetAnimClass: topicsSheetAnimClass,
  } = useModalTransition(showAllTopicsModal, () => {
    setShowAllTopicsModal(false);
    setActiveTopicIndexForModal(null);
  });
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [lineSentFeedback, setLineSentFeedback] = useState<boolean>(false);

  // Saved DV Requests (Firebase Realtime Database)
  const {
    user: firebaseUser,
    isSigningIn,
    signInWithGoogle,
    dvRequests,
    saveDvRequest,
    updateDvRequestStatus,
    removeDvRequest,
  } = useFirebase();
  const [modalTab, setModalTab] = useState<'form' | 'saved'>('form');
  const [editingDvId, setEditingDvId] = useState<string | null>(null);
  const [isSavingDv, setIsSavingDv] = useState<boolean>(false);
  const [dvSaveFeedback, setDvSaveFeedback] = useState<{
    type: 'cloud' | 'local' | 'error';
    text: string;
  } | null>(null);
  const [savedSearch, setSavedSearch] = useState<string>('');
  const [savedStatusFilter, setSavedStatusFilter] = useState<'all' | DvRequestStatus>('all');
  const [confirmDeleteDvId, setConfirmDeleteDvId] = useState<string | null>(null);
  const [copiedSavedDvId, setCopiedSavedDvId] = useState<string | null>(null);

  // Direct LINE OA Work Group Push Modal state
  const [dvGroupPushTarget, setDvGroupPushTarget] = useState<DvGroupPushTarget | null>(null);
  const {
    shouldRender: shouldRenderGroupPushModal,
    isClosing: isClosingGroupPushModal,
    backdropAnimClass: groupPushBackdropClass,
    sheetAnimClass: groupPushSheetClass,
  } = useModalTransition(Boolean(dvGroupPushTarget), () => setDvGroupPushTarget(null));
  const [lineGroups, setLineGroups] = useState<LineOaGroupRecord[]>(() => getLocalLineGroups());
  const [lineStatus, setLineStatus] = useState<LineOaStatus | null>(null);
  const [isLoadingLineGroups, setIsLoadingLineGroups] = useState(false);
  const [lineGroupsError, setLineGroupsError] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [dvSendAsFlex, setDvSendAsFlex] = useState<boolean>(true);
  const [dvGroupNote, setDvGroupNote] = useState<string>('');
  const [isSendingToGroup, setIsSendingToGroup] = useState<boolean>(false);
  const [groupSendError, setGroupSendError] = useState<string>('');
  const [groupSendSuccessMsg, setGroupSendSuccessMsg] = useState<string>('');

  // Sync with main app customer name when changed externally
  useEffect(() => {
    if (customerName && customerName.trim() !== '') {
      setDvCustomerName(customerName);
    }
  }, [customerName]);

  // Sync bike model name
  useEffect(() => {
    if (bikeModelName) {
      setBikeModel(bikeModelName);
    }
  }, [bikeModelName]);

  // Sync bike model code
  useEffect(() => {
    if (bikeModelCode !== undefined) {
      setBikeCode(bikeModelCode);
    }
  }, [bikeModelCode]);

  // Sync vehicle color
  useEffect(() => {
    if (bikeColor !== undefined) {
      setDvBikeColor(bikeColor);
    }
  }, [bikeColor]);

  // Sync down payment
  useEffect(() => {
    if (downPaymentDisplay) {
      setDownPayment(downPaymentDisplay);
    }
  }, [downPaymentDisplay]);

  // Automatically sync officer name to CK whenever officer changes
  useEffect(() => {
    if (resolvedOfficer) {
      setCk(resolvedOfficer);
    }
  }, [resolvedOfficer]);

  // Sync dealer name when changed externally (e.g., from Home page)
  useEffect(() => {
    if (dealerName !== undefined) {
      setDealer(dealerName);
    }
  }, [dealerName]);

  // Sync customer income from Customer Info card
  useEffect(() => {
    if (formattedLinkedIncome) {
      setIncome(formattedLinkedIncome);
    }
  }, [formattedLinkedIncome]);

  // Sync customer occupation from Customer Info card
  useEffect(() => {
    if (customerOccupation && customerOccupation.trim() !== '') {
      setOccupation(customerOccupation.trim());
    }
  }, [customerOccupation]);

  // Auto-sync linked customer profile (อายุ, อายุงาน, พักอาศัย, ACE) into DV remark without wiping manual text
  useEffect(() => {
    const prevAuto = prevAutoRemarkRef.current;
    if (linkedRemarkLine === prevAuto) return;

    setRemark((currentRemark) => {
      const cleaned = currentRemark
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => {
          if (!line) return false;
          if (prevAuto && line === prevAuto.trim()) return false;
          if (linkedRemarkLine && line === linkedRemarkLine.trim()) return false;
          return true;
        })
        .join('\n');
      if (!linkedRemarkLine) return cleaned;
      return cleaned ? `${linkedRemarkLine}\n${cleaned}` : linkedRemarkLine;
    });
    prevAutoRemarkRef.current = linkedRemarkLine;
  }, [linkedRemarkLine]);

  // Auto-sync failing criteria (A1/A2/A4/A6) into DV topics
  useEffect(() => {
    const failedList = eligibilityEval.failedTopics;
    const failedCodes = failedList.map((f) => f.code);
    const prevCodes = prevAutoTopicCodesRef.current;

    const codesKey = failedCodes.join(',');
    const prevKey = prevCodes.join(',');
    if (codesKey === prevKey) return;

    setTopics((prevTopics) => {
      if (!hasUserEditedTopicsRef.current && failedList.length > 0) {
        return failedList.map((f) => f.dvTopic);
      }

      // Remove topics that were auto-added previously and are no longer failing
      const removedCodes = prevCodes.filter((c) => !failedCodes.includes(c as 'A1' | 'A2' | 'A4' | 'A6'));
      let next = prevTopics.filter(
        (t) => !removedCodes.some((code) => t.trim().startsWith(code))
      );

      // Add newly failed topics if not already selected
      failedList.forEach((f) => {
        if (!next.some((t) => t.trim().startsWith(f.code))) {
          next.push(f.dvTopic);
        }
      });

      next = next.filter((t) => t.trim() !== '');
      return next.length > 0 ? next : ['A1 : อายุตัว'];
    });

    prevAutoTopicCodesRef.current = failedCodes;
  }, [eligibilityEval.failedTopics]);

  // Persist dealer name and sync back to parent
  const handleDealerChange = (val: string) => {
    setDealer(val);
    try {
      localStorage.setItem('ncap_dv_dealer', val);
    } catch {
      // ignore
    }
    onUpdateDealerName?.(val);
  };

  // Re-sync all fields from current calculation & customer eligibility info
  const handleSyncFromCurrent = () => {
    triggerHaptic('medium');
    setDvCustomerName(customerName || 'คุณลูกค้า');
    if (dealerName !== undefined) setDealer(dealerName);
    setBikeModel(bikeModelName || 'Honda Wave 110i');
    setBikeCode(bikeModelCode || '');
    setDvBikeColor(bikeColor || '');
    setDownPayment(downPaymentDisplay || '0 บาท (ฟรีดาวน์)');
    setCk(resolvedOfficer);
    if (formattedLinkedIncome) setIncome(formattedLinkedIncome);
    if (customerOccupation?.trim()) setOccupation(customerOccupation.trim());

    if (eligibilityEval.failedTopics.length > 0) {
      const autoTopics = eligibilityEval.failedTopics.map((f) => f.dvTopic);
      setTopics(autoTopics);
      prevAutoTopicCodesRef.current = eligibilityEval.failedTopics.map((f) => f.code);
    }
    if (linkedRemarkLine) {
      setRemark((curr) => {
        const prevAuto = prevAutoRemarkRef.current;
        const rest = curr
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => {
            if (!line) return false;
            if (prevAuto && line === prevAuto.trim()) return false;
            if (line === linkedRemarkLine.trim()) return false;
            return true;
          })
          .join('\n');
        prevAutoRemarkRef.current = linkedRemarkLine;
        return rest ? `${linkedRemarkLine}\n${rest}` : linkedRemarkLine;
      });
    }
  };

  // Topic handlers
  const handleAddTopic = (initialValue?: string) => {
    triggerHaptic('light');
    hasUserEditedTopicsRef.current = true;
    const unused = DV_TOPICS.find((t) => !topics.some((item) => item.startsWith(t.code)));
    const newTopicVal = initialValue || (unused ? `${unused.code} : ${unused.label}` : '');
    setTopics((prev) => [...prev, newTopicVal]);
  };

  const handleRemoveTopic = (index: number) => {
    triggerHaptic('medium');
    hasUserEditedTopicsRef.current = true;
    setTopics((prev) => {
      if (prev.length <= 1) return [''];
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleTopicChange = (index: number, value: string) => {
    hasUserEditedTopicsRef.current = true;
    setTopics((prev) => {
      const copy = [...prev];
      copy[index] = value;
      return copy;
    });
  };

  const handleSelectTopic = (item: DvTopicItem, index?: number) => {
    triggerHaptic('light');
    hasUserEditedTopicsRef.current = true;
    const topicString = `${item.code} : ${item.label}`;
    if (typeof index === 'number' && index >= 0 && index < topics.length) {
      handleTopicChange(index, topicString);
    } else if (activeTopicIndexForModal !== null && activeTopicIndexForModal < topics.length) {
      handleTopicChange(activeTopicIndexForModal, topicString);
    } else {
      setTopics((prev) => [...prev, topicString]);
    }
    setShowAllTopicsModal(false);
    setActiveTopicIndexForModal(null);
  };

  /*
    Exact Template Requested:
    ขออนุมัติเคส DV
    ชื่อลูกค้า :
    NCB : 
    Dealer : 
    หัวข้อ :  
    รุ่นรถ : 
    รหัสรุ่นรถ :
    อาชีพ : 
    รายได้ : 
    เอกสารการเงิน : 
    เงินดาวน์ : 
    หมายเหตุ : 

    CK : 
    YOD1-9%
  */
  const generateDvText = (): string => {
    const activeTopics = topics.map((t) => t.trim()).filter(Boolean);
    const topicsLine =
      activeTopics.length === 0
        ? '📌 หัวข้อ : -'
        : activeTopics.length === 1
        ? `📌 หัวข้อ : ${activeTopics[0]}`
        : ['📌 หัวข้อ :', ...activeTopics.map((t) => `  • ${t}`)].join('\n');

    const remarkText = remark.trim();
    const remarkBlock = remarkText
      ? remarkText.includes('\n')
        ? `📝 หมายเหตุ :\n${remarkText}`
        : `📝 หมายเหตุ : ${remarkText}`
      : '📝 หมายเหตุ : -';

    const lines = [
      '📋 ขออนุมัติเคส DV',
      '━━━━━━━━━━━━━━━━━━━━',
      `👤 ชื่อลูกค้า : ${dvCustomerName || '-'}`,
      `🛡️ NCB : ${ncb || '-'}`,
      `🏪 Dealer : ${dealer || '-'}`,
      topicsLine,
      '──────────────',
      '🏍️ ข้อมูลรถ & เงินดาวน์',
      `• รุ่นรถ : ${bikeModel || '-'}`,
      `• รหัสรุ่นรถ : ${bikeCode || '-'}`,
      `• สีรถ : ${dvBikeColor.trim() || '-'}`,
      `• เงินดาวน์ : ${downPayment || '-'}`,
      '──────────────',
      '💼 ข้อมูลอาชีพ & การเงิน',
      `• อาชีพ : ${occupation || '-'}`,
      `• รายได้ : ${income || '-'}`,
      `• เอกสารการเงิน : ${financialDocs || '-'}`,
      '──────────────',
      remarkBlock,
      '━━━━━━━━━━━━━━━━━━━━',
      `👨‍💼 CK : ${ck || '-'}`,
      `📊 YOD1-9% : ${yodRate || '-'}`,
    ];
    return lines.join('\n');
  };

  const handleCopyText = async () => {
    triggerHaptic('success');
    const text = generateDvText();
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
    const text = generateDvText();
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

  const refreshDvLineGroups = async () => {
    if (!firebaseUser) return;
    setIsLoadingLineGroups(true);
    setLineGroupsError('');
    try {
      const status = await fetchLineOaStatus();
      setLineStatus(status);
      if (status.authChecked && !status.configured) {
        setLineGroups([]);
        return;
      }
      const list = await fetchLineOaGroups();
      setLineGroups((prev) => (areLineGroupListsEqual(prev, list) ? prev : list));
      const joined = list.filter((g) => g.isJoined);
      if (joined.length === 1 && !selectedGroupId) {
        setSelectedGroupId(joined[0].groupId);
      }
    } catch (err) {
      const cached = getLocalLineGroups();
      if (cached.length > 0) setLineGroups(cached);
      setLineGroupsError(
        err instanceof Error
          ? err.message
          : 'ไม่สามารถโหลดรายชื่อกลุ่มงาน LINE OA ได้'
      );
    } finally {
      setIsLoadingLineGroups(false);
    }
  };

  useEffect(() => {
    if (!dvGroupPushTarget) return;
    const cached = getLocalLineGroups();
    if (cached.length > 0) {
      setLineGroups((prev) => (areLineGroupListsEqual(prev, cached) ? prev : cached));
      const joined = cached.filter((g) => g.isJoined);
      if (joined.length === 1 && !selectedGroupId) {
        setSelectedGroupId(joined[0].groupId);
      }
    }
    if (firebaseUser) {
      void refreshDvLineGroups();
    }
    const handleGroupsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LineOaGroupRecord[]>).detail;
      if (Array.isArray(detail)) {
        setLineGroups((prev) => (areLineGroupListsEqual(prev, detail) ? prev : detail));
      }
    };
    window.addEventListener(LINE_GROUPS_UPDATED_EVENT, handleGroupsUpdated);
    return () => {
      window.removeEventListener(LINE_GROUPS_UPDATED_EVENT, handleGroupsUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(dvGroupPushTarget), firebaseUser?.uid]);

  const openDvGroupPushFromForm = () => {
    triggerHaptic('light');
    setGroupSendError('');
    setGroupSearch('');
    setDvSendAsFlex(true);
    setDvGroupNote('');
    setDvGroupPushTarget({
      customerName: dvCustomerName.trim() || 'คุณลูกค้า',
      ncb: ncb || 'Normal',
      dealer: dealer.trim(),
      topics: topics.map((t) => t.trim()).filter(Boolean),
      bikeModel: bikeModel.trim() || 'รถจักรยานยนต์',
      bikeCode: bikeCode.trim(),
      bikeColor: dvBikeColor.trim() || undefined,
      downPayment: downPayment.trim() || '-',
      occupation: occupation.trim() || '-',
      income: income.trim() || '-',
      financialDocs: financialDocs || '-',
      remark: remark.trim(),
      ck: ck.trim() || '-',
      yodRate: yodRate.trim() || '-',
      dvMessage: generateDvText(),
    });
  };

  const openDvGroupPushFromSaved = (item: SavedDvRequestRecord) => {
    triggerHaptic('light');
    setGroupSendError('');
    setGroupSearch('');
    setDvSendAsFlex(true);
    setDvGroupNote('');
    const fallbackText =
      item.dvMessage ||
      [
        '📋 ขออนุมัติเคส DV',
        '━━━━━━━━━━━━━━━━━━━━',
        `👤 ชื่อลูกค้า : ${item.customerName || '-'}`,
        `🛡️ NCB : ${item.ncb || 'Normal'}`,
        `🏪 Dealer : ${item.dealer || '-'}`,
        `📌 หัวข้อ : ${item.topics?.join(', ') || '-'}`,
        '──────────────',
        `• รุ่นรถ : ${item.bikeModel || '-'}`,
        `• รหัสรุ่นรถ : ${item.bikeCode || '-'}`,
        `• สีรถ : ${item.bikeColor || '-'}`,
        `• เงินดาวน์ : ${item.downPayment || '-'}`,
        '──────────────',
        `• อาชีพ : ${item.occupation || '-'}`,
        `• รายได้ : ${item.income || '-'}`,
        `• เอกสารการเงิน : ${item.financialDocs || '-'}`,
        `📝 หมายเหตุ : ${item.remark || '-'}`,
        '━━━━━━━━━━━━━━━━━━━━',
        `👨‍💼 CK : ${item.ck || '-'}`,
        `📊 YOD1-9% : ${item.yodRate || '-'}`,
      ].join('\n');
    setDvGroupPushTarget({
      customerName: item.customerName?.trim() || 'คุณลูกค้า',
      ncb: item.ncb || 'Normal',
      dealer: item.dealer || '',
      topics: Array.isArray(item.topics) ? item.topics : [],
      bikeModel: item.bikeModel || 'รถจักรยานยนต์',
      bikeCode: item.bikeCode || '',
      bikeColor: item.bikeColor || undefined,
      downPayment: item.downPayment || '-',
      occupation: item.occupation || '-',
      income: item.income || '-',
      financialDocs: item.financialDocs || '-',
      remark: item.remark || '',
      ck: item.ck || '-',
      yodRate: item.yodRate || '-',
      dvMessage: fallbackText,
    });
  };

  const handleConfirmSendDvToGroup = async () => {
    if (!dvGroupPushTarget || isSendingToGroup) return;
    if (!firebaseUser) {
      setGroupSendError('กรุณาเข้าสู่ระบบ Google ก่อนส่งเข้ากลุ่ม LINE OA');
      return;
    }
    const targetGroup = lineGroups.find((g) => g.groupId === selectedGroupId);
    if (!targetGroup) {
      setGroupSendError('กรุณาเลือกกลุ่มงาน LINE OA ปลายทาง');
      return;
    }
    if (!targetGroup.isJoined) {
      setGroupSendError('บอท LINE OA ไม่อยู่ในกลุ่มนี้แล้ว กรุณาเชิญบอทกลับเข้ากลุ่มก่อนส่ง');
      return;
    }

    setIsSendingToGroup(true);
    setGroupSendError('');
    triggerHaptic('medium');
    try {
      const details: LineNotifyDetails = {
        customerName: dvGroupPushTarget.customerName,
        bikeModel: dvGroupPushTarget.bikeModel,
        bikeModelCode: dvGroupPushTarget.bikeCode || undefined,
        bikeColor: dvGroupPushTarget.bikeColor || undefined,
        dealerName: dvGroupPushTarget.dealer || undefined,
        dvTopics: dvGroupPushTarget.topics,
        dvNcb: dvGroupPushTarget.ncb,
        dvOccupation: dvGroupPushTarget.occupation,
        dvIncome: dvGroupPushTarget.income,
        dvFinancialDocs: dvGroupPushTarget.financialDocs,
        dvDownPaymentText: dvGroupPushTarget.downPayment,
        dvRemark: dvGroupPushTarget.remark || undefined,
        dvCk: dvGroupPushTarget.ck,
        dvYodRate: dvGroupPushTarget.yodRate,
        hideCustomerPhone: true,
      };
      const textPayload = dvSendAsFlex
        ? dvGroupNote.trim() || undefined
        : dvGroupNote.trim() || dvGroupPushTarget.dvMessage;

      const res = await sendLineOaMessage({
        targetId: targetGroup.groupId,
        lineUserId: targetGroup.groupId,
        messageType: 'dv_request',
        sendAsFlex: dvSendAsFlex,
        customText: textPayload,
        details,
      });

      if (!res.ok) {
        triggerHaptic('warning');
        setGroupSendError(res.error || 'ไม่สามารถส่งเคส DV เข้ากลุ่ม LINE OA ได้');
        return;
      }

      const groupLabel = targetGroup.customAlias?.trim() || targetGroup.groupName;
      triggerHaptic('success');
      setDvGroupPushTarget(null);
      setGroupSendSuccessMsg(`✓ ส่งเคส DV คุณ${dvGroupPushTarget.customerName} เข้ากลุ่ม "${groupLabel}" แล้ว`);
      window.setTimeout(() => setGroupSendSuccessMsg(''), 4500);
    } catch (err) {
      triggerHaptic('warning');
      setGroupSendError(
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งเข้ากลุ่ม LINE OA'
      );
    } finally {
      setIsSendingToGroup(false);
    }
  };

  const handleSaveDvToDatabase = async () => {
    triggerHaptic('medium');
    setIsSavingDv(true);
    setDvSaveFeedback(null);
    const now = Date.now();
    const existing = editingDvId ? dvRequests.find((r) => r.id === editingDvId) : undefined;
    const record: SavedDvRequestRecord = {
      id: existing ? existing.id : sanitizeDvRequestId(),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      customerName: dvCustomerName.trim() || 'คุณลูกค้า',
      topics: topics.map((t) => t.trim()).filter(Boolean),
      ncb: ncb || 'Normal',
      dealer: dealer.trim(),
      bikeModel: bikeModel.trim(),
      bikeCode: bikeCode.trim(),
      bikeColor: dvBikeColor.trim() || undefined,
      occupation: occupation.trim(),
      income: income.trim(),
      financialDocs: financialDocs || 'สลิปเงินเดือน',
      downPayment: downPayment.trim(),
      remark: remark.trim(),
      ck: ck.trim(),
      yodRate: yodRate.trim(),
      dvMessage: generateDvText(),
      status: existing?.status || 'pending',
      proposalKey,
      financeAmount: _financeAmount,
      monthlyInstallment: _monthlyInstallment,
      term: _term,
      customerAge,
      customerWorkMonths,
      customerIncome,
      customerResidenceMonths,
      isAceCustomer,
    };

    try {
      const res = await saveDvRequest(record);
      setEditingDvId(record.id);
      triggerHaptic('success');
      if (res.savedToCloud) {
        setDvSaveFeedback({
          type: 'cloud',
          text: existing
            ? 'อัปเดตข้อมูลเคสขอ DV แล้ว ✓'
            : 'บันทึกข้อมูลลูกค้าขอ DV แล้ว ✓',
        });
      } else if (res.error) {
        setDvSaveFeedback({
          type: 'error',
          text: `บันทึกในเครื่องแล้ว แต่ซิงก์ขึ้น Cloud ไม่สำเร็จ: ${res.error}`,
        });
      } else {
        setDvSaveFeedback({
          type: 'local',
          text: 'บันทึกในเครื่องแล้ว (เข้าสู่ระบบด้วย Google เพื่อซิงก์ขึ้น Cloud)',
        });
      }
    } finally {
      setIsSavingDv(false);
    }
  };

  const handleLoadSavedDv = (item: SavedDvRequestRecord) => {
    triggerHaptic('selection');
    setEditingDvId(item.id);
    setDvCustomerName(item.customerName || 'คุณลูกค้า');
    hasUserEditedTopicsRef.current = true;
    setTopics(item.topics.length > 0 ? item.topics : ['A1 : อายุตัว']);
    setNcb(item.ncb || 'Normal');
    setDealer(item.dealer || '');
    setBikeModel(item.bikeModel || '');
    setBikeCode(item.bikeCode || '');
    setDvBikeColor(item.bikeColor || '');
    setOccupation(item.occupation || '');
    setIncome(item.income || '');
    setFinancialDocs(item.financialDocs || 'สลิปเงินเดือน');
    setDownPayment(item.downPayment || '');
    prevAutoRemarkRef.current = linkedRemarkLine || '';
    setRemark(item.remark || '');
    setCk(item.ck || resolvedOfficer);
    setYodRate(item.yodRate || 'หัก 3%');
    setDvSaveFeedback(null);
    setModalTab('form');
  };

  const handleStartNewDvForm = () => {
    triggerHaptic('light');
    setEditingDvId(null);
    hasUserEditedTopicsRef.current = false;
    setDvSaveFeedback(null);
    handleSyncFromCurrent();
  };

  const filteredSavedDvRequests = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    return dvRequests.filter((item) => {
      if (savedStatusFilter !== 'all' && item.status !== savedStatusFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        item.customerName,
        item.bikeModel,
        item.bikeCode,
        item.bikeColor || '',
        item.dealer,
        item.occupation,
        item.remark,
        ...item.topics,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [dvRequests, savedSearch, savedStatusFilter]);

  const formatSavedDateTime = (ts: number): string => {
    try {
      return new Intl.DateTimeFormat('th-TH', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return '';
    }
  };

  const OCCUPATION_PRESETS = [
    'พนักงานประจำ / โรงงาน',
    'ค้าขาย / ธุรกิจส่วนตัว',
    'ไรเดอร์ / ขับรถรับจ้าง',
    'รับจ้างทั่วไป',
    'ข้าราชการ / รัฐวิสาหกิจ',
    'เกษตรกร',
  ];

  const INCOME_PRESETS = [
    '15,000 บาท/เดือน',
    '18,000 บาท/เดือน',
    '20,000 - 25,000 บาท/เดือน',
    '30,000+ บาท/เดือน',
  ];


  // Group topics by category for select dropdown
  const groupedTopics = useMemo(() => {
    const groups: Record<string, DvTopicItem[]> = {};
    DV_TOPICS.forEach((item) => {
      if (!groups[item.category]) {
        groups[item.category] = [];
      }
      groups[item.category].push(item);
    });
    return groups;
  }, []);

  return (
    <>
      <div
        id="dv-approval-section"
        data-card-id="dv"
        data-card-toggle="true"
        onClick={handleToggle}
        className={`glass-card-primary rounded-[24px] p-3 sm:p-4 h-full flex flex-col justify-between relative overflow-hidden elevated-data-box border shadow-md cursor-pointer select-none transition-all dark:bg-slate-900/90 dark:bg-gradient-to-br dark:from-slate-900 dark:via-emerald-950/45 dark:to-sky-950/55 ${
          isExpanded
            ? 'border-emerald-400 ring-2 ring-emerald-400/40 dark:border-emerald-500'
            : 'border-sky-200/80 hover:border-emerald-300 dark:border-emerald-800/60 dark:hover:border-emerald-600'
        } ${className}`}
      >
        {/* Top Gradient Header Accent Bar */}
        <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-teal-400 via-emerald-500 to-sky-500 opacity-95" />

        <div className="flex flex-col justify-between gap-2 h-full">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl sm:rounded-2xl bg-gradient-to-br from-emerald-500 via-teal-500 to-sky-600 flex items-center justify-center text-white shadow-xs shadow-emerald-500/30 shrink-0">
                <FileCheck2 className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-white" />
              </div>
              <h3 className="font-extrabold text-[11.5px] sm:text-sm text-slate-800 dark:text-slate-100 leading-tight min-w-0 flex-1">
                <MarqueeText>ขออนุมัติ DV</MarqueeText>
              </h3>
            </div>
            <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-300 shrink-0 shadow-2xs">
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="inline-block max-w-full text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-emerald-100/90 text-emerald-800 border border-emerald-200/80 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700/70">
                <MarqueeText fitContent>Dealer Verification</MarqueeText>
              </span>
              {dvRequests.length > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200 dark:bg-sky-900/60 dark:text-sky-200 dark:border-sky-700/70 tabular-nums">
                  บันทึก {dvRequests.length}
                </span>
              )}
              {eligibilityEval.failedTopics.length > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[9.5px] font-extrabold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-300 dark:bg-rose-900/60 dark:text-rose-200 dark:border-rose-700/70">
                  {eligibilityEval.failedTopics.map((f) => f.code).join(', ')}
                </span>
              )}
            </div>
            <MarqueeText className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
              {eligibilityEval.failedTopics.length > 0
                ? `ดึงเงื่อนไขขอ DV อัตโนมัติ (${eligibilityEval.failedTopics.length} หัวข้อ)`
                : dvRequests.length > 0
                ? `บันทึกแล้ว ${dvRequests.length} เคส • กดเพื่อดูหรือส่งขอ DV`
                : 'กรอกฟอร์มส่งขออนุมัติ LINE อัตโนมัติ'}
            </MarqueeText>
          </div>
        </div>
      </div>

      {/* Popup Modal for Expanded DV Form */}
      <CardModalOverlay
        isOpen={isExpanded}
        onClose={handleToggle}
        accentBarClass="bg-gradient-to-r from-teal-400 via-emerald-500 to-sky-500"
      >
        {/* Sticky Modal Header matching QuotationModal */}
        <div className="shrink-0 px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/95 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="p-2 sm:p-2.5 bg-gradient-to-br from-emerald-500 via-teal-500 to-sky-600 text-white rounded-2xl shadow-md shadow-emerald-500/20 flex-shrink-0">
              <FileCheck2 className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100 leading-tight min-w-0">
                  <MarqueeText fitContent>ขออนุมัติเคส DV</MarqueeText>
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100/90 text-emerald-800 border border-emerald-200/80 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700/70 shrink-0">
                  Dealer Verification
                </span>
              </div>
              <MarqueeText className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                ดึงชื่อลูกค้า, รุ่นรถ, และชื่อเจ้าหน้าที่ (CK) อัตโนมัติ พร้อมส่งออกเข้า LINE ทันที
              </MarqueeText>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSyncFromCurrent}
              className="p-1.5 sm:px-2.5 rounded-xl bg-white hover:bg-sky-50 text-slate-600 hover:text-sky-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:hover:text-sky-300 dark:border-slate-700 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
              title="ดึงข้อมูลลูกค้า รุ่นรถ เงินดาวน์ และเจ้าหน้าที่ล่าสุด"
            >
              <RefreshCw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span className="hidden sm:inline text-[10.5px]">ดึงข้อมูลล่าสุด</span>
            </button>
            <button
              type="button"
              onClick={handleToggle}
              className="p-1.5 sm:p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors cursor-pointer flex-shrink-0 -mr-1"
              title="ปิดหน้าต่าง"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Segmented Tab Switcher: Form vs Saved DV Requests */}
        <div className="shrink-0 px-3 sm:px-5 py-2 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-2">
          <div className="flex-1 grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setModalTab('form');
              }}
              className={`py-1.5 px-2.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                modalTab === 'form'
                  ? 'bg-white text-emerald-800 shadow-2xs border border-emerald-200/80 dark:bg-slate-900 dark:text-emerald-300 dark:border-emerald-700/70'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
              <MarqueeText fitContent>แบบฟอร์มขอ DV</MarqueeText>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setModalTab('saved');
              }}
              className={`py-1.5 px-2.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                modalTab === 'saved'
                  ? 'bg-white text-sky-900 shadow-2xs border border-sky-200/80 dark:bg-slate-900 dark:text-sky-300 dark:border-sky-700/70'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <MarqueeText fitContent>รายการที่บันทึก</MarqueeText>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-extrabold tabular-nums ${
                  modalTab === 'saved'
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                }`}
              >
                {dvRequests.length}
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="overflow-y-auto flex-1 min-h-0 overscroll-contain p-3 sm:p-5 bg-slate-50/60 dark:bg-slate-950/75 space-y-4">
          {modalTab === 'saved' ? (
            <div className="space-y-3">
              {/* Cloud Status + Search Bar */}
              <div className="p-3 rounded-2xl bg-white dark:bg-slate-900/90 border border-sky-200/80 dark:border-sky-800/60 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    <Cloud className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    {firebaseUser ? (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        ซิงก์ Realtime Database อัตโนมัติ ({firebaseUser.email})
                      </span>
                    ) : (
                      <span className="text-amber-800 dark:text-amber-300">
                        ยังไม่เข้าสู่ระบบ Google (ข้อมูลเก็บไว้ในเครื่อง)
                      </span>
                    )}
                  </div>
                  {!firebaseUser && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('medium');
                        void signInWithGoogle();
                      }}
                      disabled={isSigningIn}
                      className="text-[10.5px] font-bold px-2.5 py-1 rounded-xl bg-sky-600 hover:bg-sky-700 text-white cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={savedSearch}
                    onChange={(e) => setSavedSearch(e.target.value)}
                    placeholder="ค้นหาชื่อลูกค้า, รุ่นรถ, ดีลเลอร์ หรือหัวข้อ DV..."
                    className="w-full glass-input-field rounded-xl pl-8 pr-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { key: 'all', label: `ทั้งหมด (${dvRequests.length})` },
                      {
                        key: 'pending',
                        label: `รออนุมัติ (${dvRequests.filter((r) => r.status === 'pending').length})`,
                      },
                      {
                        key: 'approved',
                        label: `อนุมัติแล้ว (${dvRequests.filter((r) => r.status === 'approved').length})`,
                      },
                      {
                        key: 'rejected',
                        label: `ไม่ผ่าน (${dvRequests.filter((r) => r.status === 'rejected').length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        setSavedStatusFilter(f.key);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border transition-all cursor-pointer tabular-nums ${
                        savedStatusFilter === f.key
                          ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                          : 'bg-slate-50 hover:bg-sky-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700/80 dark:text-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Saved DV Requests List */}
              {filteredSavedDvRequests.length === 0 ? (
                <div className="p-8 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 text-center space-y-2">
                  <Database className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    {dvRequests.length === 0
                      ? 'ยังไม่มีลูกค้าขอ DV ที่บันทึกไว้'
                      : 'ไม่พบรายการที่ตรงกับคำค้นหา'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dvRequests.length === 0
                      ? 'กรอกข้อมูลในแท็บ "แบบฟอร์มขอ DV" แล้วกดปุ่มบันทึกข้อมูลลูกค้าขอ DV เพื่อกลับมาดูภายหลังได้เลย'
                      : 'ลองเปลี่ยนคำค้นหาหรือตัวกรองสถานะด้านบน'}
                  </p>
                  {dvRequests.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setModalTab('form')}
                      className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>ไปหน้ากรอกแบบฟอร์มขอ DV</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredSavedDvRequests.map((item) => {
                    const isDeleting = confirmDeleteDvId === item.id;
                    const isItemCopied = copiedSavedDvId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <h4 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 min-w-0 flex-1">
                                <MarqueeText>{item.customerName}</MarqueeText>
                              </h4>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                                  item.status === 'approved'
                                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700/70'
                                    : item.status === 'rejected'
                                    ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-900/60 dark:text-rose-200 dark:border-rose-700/70'
                                    : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700/70'
                                }`}
                              >
                                {item.status === 'approved'
                                  ? 'อนุมัติแล้ว'
                                  : item.status === 'rejected'
                                  ? 'ไม่ผ่าน'
                                  : 'รออนุมัติ DV'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5 min-w-0">
                              <Clock className="w-3 h-3 shrink-0" />
                              <MarqueeText className="flex-1 min-w-0">
                                อัปเดต {formatSavedDateTime(item.updatedAt)}
                                {item.dealer ? ` • ${item.dealer}` : ''}
                              </MarqueeText>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {(
                              [
                                { val: 'pending', label: 'รอ' },
                                { val: 'approved', label: 'ผ่าน' },
                                { val: 'rejected', label: 'ไม่ผ่าน' },
                              ] as const
                            ).map((st) => (
                              <button
                                key={st.val}
                                type="button"
                                onClick={() => {
                                  triggerHaptic('selection');
                                  void updateDvRequestStatus(item.id, st.val);
                                }}
                                className={`px-2 py-1 rounded-lg text-[9.5px] font-bold border transition-all cursor-pointer ${
                                  item.status === st.val
                                    ? st.val === 'approved'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : st.val === 'rejected'
                                      ? 'bg-rose-600 text-white border-rose-600'
                                      : 'bg-amber-500 text-white border-amber-500'
                                    : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700'
                                }`}
                              >
                                {st.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-50/90 dark:bg-slate-800/70 p-2.5 rounded-xl border border-slate-100 dark:border-slate-700/80">
                          <div className="min-w-0">
                            <MarqueeText>
                              <span className="text-slate-400 dark:text-slate-400">รุ่นรถ: </span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {item.bikeModel || '-'}
                                {item.bikeColor ? ` (สี${item.bikeColor})` : ''}
                              </span>
                            </MarqueeText>
                          </div>
                          <div className="min-w-0">
                            <MarqueeText>
                              <span className="text-slate-400 dark:text-slate-400">เงินดาวน์: </span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {item.downPayment || '-'}
                              </span>
                            </MarqueeText>
                          </div>
                          <div className="min-w-0">
                            <MarqueeText>
                              <span className="text-slate-400 dark:text-slate-400">รายได้: </span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {item.income || '-'}
                              </span>
                            </MarqueeText>
                          </div>
                          <div className="min-w-0">
                            <MarqueeText>
                              <span className="text-slate-400 dark:text-slate-400">NCB: </span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">{item.ncb || '-'}</span>
                            </MarqueeText>
                          </div>
                        </div>

                        {item.topics.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap">
                            {item.topics.map((t, i) => (
                              <span
                                key={`${item.id}-t-${i}`}
                                className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200/80 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-800/70"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}

                        {item.remark && (
                          <p className="text-[11px] text-slate-600 dark:text-amber-100 bg-amber-50/60 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/60 rounded-xl px-2.5 py-1.5 whitespace-pre-line">
                            {item.remark}
                          </p>
                        )}

                        {!item.bikeModel &&
                          !item.downPayment &&
                          !item.income &&
                          !item.dealer &&
                          item.topics.length === 0 &&
                          !item.dvMessage && (
                            <div className="p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 text-[10.5px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              <span className="leading-relaxed">
                                รายการเก่านี้เคยถูกระบบซิงก์เวอร์ชันก่อนเขียนทับข้อมูลรายละเอียดออก (ระบบแก้ไขจุดนี้ให้ถาวรแล้ว) สามารถกด <strong>&quot;เปิดดู / แก้ไข&quot;</strong> เพื่อกรอกใหม่หรือกดลบรายการนี้ได้เลยครับ
                              </span>
                            </div>
                          )}

                        <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleLoadSavedDv(item)}
                              className="px-2.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 dark:bg-sky-950/70 dark:hover:bg-sky-900/80 dark:text-sky-200 dark:border-sky-800/70 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>เปิดดู / แก้ไข</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                triggerHaptic('success');
                                const textToCopy =
                                  item.dvMessage ||
                                  [
                                    '📋 ขออนุมัติเคส DV',
                                    `👤 ชื่อลูกค้า : ${item.customerName || '-'}`,
                                    `🛡️ NCB : ${item.ncb || '-'}`,
                                    `🏪 Dealer : ${item.dealer || '-'}`,
                                    `• รุ่นรถ : ${item.bikeModel || '-'}`,
                                    `• เงินดาวน์ : ${item.downPayment || '-'}`,
                                    `• รายได้ : ${item.income || '-'}`,
                                  ].join('\n');
                                try {
                                  await navigator.clipboard.writeText(textToCopy);
                                  setCopiedSavedDvId(item.id);
                                  setTimeout(() => setCopiedSavedDvId(null), 2000);
                                } catch {
                                  // ignore
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              {isItemCopied ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  <span className="text-emerald-700 dark:text-emerald-300">คัดลอกแล้ว</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>คัดลอก</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('success');
                                const textToShare =
                                  item.dvMessage ||
                                  [
                                    '📋 ขออนุมัติเคส DV',
                                    `👤 ชื่อลูกค้า : ${item.customerName || '-'}`,
                                    `🛡️ NCB : ${item.ncb || '-'}`,
                                    `🏪 Dealer : ${item.dealer || '-'}`,
                                    `• รุ่นรถ : ${item.bikeModel || '-'}`,
                                    `• เงินดาวน์ : ${item.downPayment || '-'}`,
                                    `• รายได้ : ${item.income || '-'}`,
                                  ].join('\n');
                                const lineUrl = `https://line.me/R/msg/text/?${encodeURIComponent(
                                  textToShare
                                )}`;
                                window.open(lineUrl, '_blank', 'noopener,noreferrer');
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Share2 className="w-3 h-3" />
                              <span>LINE</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openDvGroupPushFromSaved(item)}
                              className="px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                              title="ส่งเข้ากลุ่มงาน LINE OA อัตโนมัติ"
                            >
                              <Users className="w-3 h-3" />
                              <span>ส่งเข้ากลุ่ม LINE OA</span>
                            </button>
                          </div>

                          {isDeleting ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('medium');
                                  setConfirmDeleteDvId(null);
                                  if (editingDvId === item.id) setEditingDvId(null);
                                  void removeDvRequest(item.id);
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                              >
                                ยืนยันลบ
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDvId(null)}
                                className="px-2 py-1.5 rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                              >
                                ยกเลิก
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDvId(item.id)}
                              className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 dark:bg-rose-950/60 dark:hover:bg-rose-900/80 dark:text-rose-300 dark:border-rose-800/70 cursor-pointer transition-colors"
                              title="ลบรายการนี้"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <>
              {editingDvId && (
                <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200 dark:bg-sky-950/60 dark:border-sky-800/70 flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-sky-900 dark:text-sky-200">
                    กำลังแก้ไขเคสที่บันทึกไว้: {dvCustomerName}
                  </span>
                  <button
                    type="button"
                    onClick={handleStartNewDvForm}
                    className="text-[10.5px] font-bold px-2.5 py-1 rounded-xl bg-white hover:bg-sky-100 text-sky-800 border border-sky-200 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-sky-300 dark:border-sky-700/70 cursor-pointer"
                  >
                    + สร้างเคสใหม่จากข้อมูลปัจจุบัน
                  </button>
                </div>
              )}

              {/* Linked Customer Eligibility Status Banner */}
              <div
                className={`p-3 rounded-2xl border shadow-2xs space-y-2 ${
                  eligibilityEval.failedTopics.length > 0 || eligibilityEval.aceWarnings.length > 0
                    ? 'bg-gradient-to-r from-rose-50/90 via-amber-50/70 to-white border-rose-200 dark:from-rose-950/60 dark:via-amber-950/40 dark:to-slate-900/90 dark:border-rose-800/70'
                    : eligibilityEval.hasAnyInput
                    ? 'bg-gradient-to-r from-emerald-50/90 via-teal-50/60 to-white border-emerald-200 dark:from-emerald-950/60 dark:via-teal-950/40 dark:to-slate-900/90 dark:border-emerald-800/70'
                    : 'bg-gradient-to-r from-sky-50/80 to-white border-sky-200/80 dark:from-sky-950/60 dark:to-slate-900/90 dark:border-sky-800/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span className="text-[11px] font-extrabold text-slate-800 dark:text-slate-100">
                      ลิงก์ข้อมูลลูกค้า & เกณฑ์: {eligibilityEval.tier.shortTitle}
                    </span>
                    <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white shrink-0">
                      {eligibilityEval.tier.salesChannel}
                    </span>
                    {isAceCustomer && (
                      <span className="text-[9.5px] font-extrabold px-1.5 py-0.5 rounded bg-amber-500 text-white shrink-0">
                        ACE
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleSyncFromCurrent}
                    className="text-[10px] font-bold px-2.5 py-1 rounded-xl bg-white hover:bg-sky-50 text-sky-700 border border-sky-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-sky-300 dark:border-sky-700/70 shadow-2xs flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>ซิงค์ข้อมูลลูกค้าเข้า DV</span>
                  </button>
                </div>

                {eligibilityEval.hasAnyInput ? (
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold ${
                        eligibilityEval.fieldStatus.age === 'fail'
                          ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800/70'
                          : eligibilityEval.fieldStatus.age === 'pass'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800/70'
                          : 'bg-white text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      {eligibilityEval.fieldStatus.age === 'fail' ? (
                        <XCircle className="w-3 h-3" />
                      ) : eligibilityEval.fieldStatus.age === 'pass' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : null}
                      อายุ: {customerAge?.trim() ? `${customerAge} ปี` : '-'} (เกณฑ์ {eligibilityEval.tier.ageLabel})
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold ${
                        eligibilityEval.fieldStatus.workMonths === 'fail'
                          ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800/70'
                          : eligibilityEval.fieldStatus.workMonths === 'pass'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800/70'
                          : 'bg-white text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      {eligibilityEval.fieldStatus.workMonths === 'fail' ? (
                        <XCircle className="w-3 h-3" />
                      ) : eligibilityEval.fieldStatus.workMonths === 'pass' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : null}
                      อายุงาน: {customerWorkMonths?.trim() ? formatTenureThai(customerWorkMonths, true) : '-'} (≥{eligibilityEval.tier.workMonthsLabel})
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold ${
                        eligibilityEval.fieldStatus.income === 'fail'
                          ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800/70'
                          : eligibilityEval.fieldStatus.income === 'pass'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800/70'
                          : 'bg-white text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      {eligibilityEval.fieldStatus.income === 'fail' ? (
                        <XCircle className="w-3 h-3" />
                      ) : eligibilityEval.fieldStatus.income === 'pass' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : null}
                      รายได้: {customerIncome?.trim() ? Number(customerIncome).toLocaleString('th-TH') : '-'} (≥{eligibilityEval.tier.incomeLabel})
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold ${
                        eligibilityEval.fieldStatus.residenceMonths === 'fail'
                          ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800/70'
                          : eligibilityEval.fieldStatus.residenceMonths === 'pass'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800/70'
                          : 'bg-white text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      {eligibilityEval.fieldStatus.residenceMonths === 'fail' ? (
                        <XCircle className="w-3 h-3" />
                      ) : eligibilityEval.fieldStatus.residenceMonths === 'pass' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : null}
                      พักอาศัย: {customerResidenceMonths?.trim() ? formatTenureThai(customerResidenceMonths, true) : '-'} (≥{eligibilityEval.tier.residenceLabel})
                    </span>
                  </div>
                ) : (
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    สามารถกรอก อายุ / อายุงาน / รายได้ / ระยะเวลาพักอาศัย ในกล่อง "ข้อมูลลูกค้า" หน้าโฮมเพจ เพื่อดึงและเทียบเกณฑ์ขอ DV อัตโนมัติ
                  </p>
                )}

                {(isAceCustomer || proposalKey === 'aec') && (
                  <div className="text-[10px] font-bold text-amber-900 bg-amber-100/70 border border-amber-300 dark:text-amber-200 dark:bg-amber-950/50 dark:border-amber-800/70 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                    <span>{ACE_FULL_NOTE}</span>
                  </div>
                )}
              </div>

              {/* Main 2-Column Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* COLUMN 1 (Left) */}
                <div className="space-y-3.5">
                  {/* 1. ชื่อลูกค้า (Auto-populated) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-blue border border-sky-100/90 dark:border-sky-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        <span>ชื่อลูกค้า</span>
                      </label>
                      <span className="text-[9px] text-sky-700 bg-sky-50 border border-sky-200/70 dark:text-sky-300 dark:bg-sky-950/70 dark:border-sky-800/70 px-1.5 py-0.5 rounded font-semibold">
                        ดึงอัตโนมัติ
                      </span>
                    </div>
                    <input
                      type="text"
                      value={dvCustomerName}
                      onChange={(e) => {
                        setDvCustomerName(e.target.value);
                        if (onUpdateCustomerName) {
                          onUpdateCustomerName(e.target.value);
                        }
                      }}
                      placeholder="ระบุชื่อ-นามสกุลลูกค้า"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                  </div>

                  {/* 2. หัวข้อ (รองรับหลายหัวข้อ + ปุ่มเพิ่มหัวข้อ + ตัดทางลัดออก) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-purple border border-indigo-100/90 dark:border-indigo-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                          หัวข้อขออนุมัติ DV
                        </label>
                        {topics.length > 1 && (
                          <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-200 font-bold tabular-nums">
                            {topics.length} ข้อ
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTopicIndexForModal(null);
                          setShowAllTopicsModal(true);
                        }}
                        className="text-[9.5px] text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-200 dark:text-indigo-300 dark:hover:text-indigo-100 dark:bg-indigo-950/70 dark:hover:bg-indigo-900/80 dark:border-indigo-800/70 px-2 py-0.5 rounded-lg font-semibold transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                      >
                        <Tag className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                        <span>ดูตาราง 18 หัวข้อ</span>
                      </button>
                    </div>

                    {/* Topic Rows */}
                    <div className="space-y-2.5">
                      {topics.map((itemTopic, idx) => {
                        const matchedCode =
                          DV_TOPICS.find((t) => itemTopic.startsWith(t.code))?.code || '';
                        return (
                          <div
                            key={idx}
                            className="p-2 sm:p-2.5 rounded-xl bg-indigo-50/40 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-800/60 space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1">
                                <span className="w-4 h-4 rounded-full bg-indigo-200/80 text-indigo-800 dark:bg-indigo-900/80 dark:text-indigo-200 flex items-center justify-center text-[9px] font-extrabold tabular-nums">
                                  {idx + 1}
                                </span>
                                <span>หัวข้อที่ {idx + 1}</span>
                              </span>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTopicIndexForModal(idx);
                                    setShowAllTopicsModal(true);
                                  }}
                                  className="text-[9px] text-indigo-600 hover:text-indigo-800 dark:text-indigo-300 dark:hover:text-indigo-100 px-1.5 py-0.5 rounded hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
                                  title="เลือกจากตาราง 18 ข้อ"
                                >
                                  เลือกจากตาราง
                                </button>
                                {topics.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveTopic(idx)}
                                    className="text-[9.5px] text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 p-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer flex items-center gap-0.5"
                                    title="ลบหัวข้อนี้"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Dropdown Select from 18 codes */}
                            <select
                              value={matchedCode}
                              onChange={(e) => {
                                const found = DV_TOPICS.find((t) => t.code === e.target.value);
                                if (found) {
                                  handleTopicChange(idx, `${found.code} : ${found.label}`);
                                }
                              }}
                              className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-bold text-indigo-950 dark:text-indigo-100 bg-white/95 dark:bg-slate-900 border border-indigo-200/90 dark:border-indigo-800/70 dark:[color-scheme:dark] cursor-pointer shadow-2xs"
                            >
                              <option value="" disabled>
                                -- เลือกหัวข้อที่ {idx + 1} (18 รหัส) --
                              </option>
                              {Object.entries(groupedTopics).map(([groupName, items]) => (
                                <optgroup key={groupName} label={`📌 ${groupName}`}>
                                  {items.map((item) => (
                                    <option key={item.code} value={item.code}>
                                      {item.code} : {item.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>

                    {/* Add Topic Button */}
                    <button
                      type="button"
                      onClick={() => handleAddTopic()}
                      className="mt-2.5 w-full py-2 px-3 rounded-xl border border-dashed border-indigo-300 hover:border-indigo-500 bg-indigo-50/60 hover:bg-indigo-100/70 text-indigo-700 dark:border-indigo-700/80 dark:hover:border-indigo-500 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 dark:text-indigo-300 text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-[0.99] cursor-pointer shadow-2xs"
                    >
                      <Plus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>เพิ่มหัวข้อขออนุมัติ DV</span>
                    </button>
                  </div>

                  {/* 3. NCB (Only 4 options: Normal, Not Found, Default 1, Default 2) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-emerald border border-emerald-100/90 dark:border-emerald-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>NCB (เครดิตบูโร)</span>
                      </label>
                      <span className="text-[9px] text-emerald-700 bg-emerald-50 border border-emerald-200/80 dark:text-emerald-300 dark:bg-emerald-950/70 dark:border-emerald-800/70 px-1.5 py-0.5 rounded font-semibold">
                        4 ตัวเลือก
                      </span>
                    </div>

                    {/* Text input */}
                    <input
                      type="text"
                      value={ncb}
                      onChange={(e) => setNcb(e.target.value)}
                      placeholder="Normal / Not Found / Default 1 / Default 2"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 mb-2"
                    />

                    {/* 4 Exact Button Options */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {NCB_OPTIONS.map((opt) => {
                        const isSelected = ncb.trim().toLowerCase() === opt.toLowerCase();
                        let activeStyles = 'bg-emerald-600 text-white border-emerald-600 shadow-2xs';
                        let inactiveStyles =
                          'bg-white hover:bg-emerald-50 text-emerald-800 border-emerald-200/80 dark:bg-slate-800/90 dark:hover:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60';

                        if (opt === 'Not Found') {
                          activeStyles = 'bg-amber-500 text-white border-amber-500 shadow-2xs';
                          inactiveStyles =
                            'bg-white hover:bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-slate-800/90 dark:hover:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60';
                        } else if (opt === 'Default 1') {
                          activeStyles = 'bg-orange-500 text-white border-orange-500 shadow-2xs';
                          inactiveStyles =
                            'bg-white hover:bg-orange-50 text-orange-800 border-orange-200/80 dark:bg-slate-800/90 dark:hover:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800/60';
                        } else if (opt === 'Default 2') {
                          activeStyles = 'bg-rose-600 text-white border-rose-600 shadow-2xs';
                          inactiveStyles =
                            'bg-white hover:bg-rose-50 text-rose-800 border-rose-200/80 dark:bg-slate-800/90 dark:hover:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/60';
                        }

                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setNcb(opt);
                            }}
                            className={`text-[10px] py-1.5 px-2 rounded-xl border font-bold transition-all text-center cursor-pointer ${
                              isSelected ? activeStyles : inactiveStyles
                            }`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 4. Dealer */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box border border-sky-100/90 dark:border-sky-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Dealer (ชื่อร้านตัวแทนจำหน่าย)</span>
                      </label>
                      <span className="text-[9px] text-slate-500 bg-slate-100 dark:text-slate-300 dark:bg-slate-800 px-1.5 py-0.5 rounded font-medium">
                        จำค่าอัตโนมัติ
                      </span>
                    </div>
                    <input
                      type="text"
                      value={dealer}
                      onChange={(e) => handleDealerChange(e.target.value)}
                      placeholder="เช่น สหพานิช, ฮอนด้าแสงชัย, ดีลเลอร์ กทม."
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                  </div>

                  {/* 5. อาชีพ */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box border border-sky-100/90 dark:border-sky-800/50 shadow-2xs">
                    <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-1">
                      <Briefcase className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>อาชีพ</span>
                    </label>
                    <input
                      type="text"
                      value={occupation}
                      onChange={(e) => setOccupation(e.target.value)}
                      placeholder="เช่น พนักงานประจำ, ค้าขาย, ไรเดอร์"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 mb-1.5"
                    />
                    <div className="flex flex-wrap gap-1">
                      {OCCUPATION_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            setOccupation(p);
                          }}
                          className={`text-[9.5px] px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                            occupation === p
                              ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                              : 'bg-white hover:bg-indigo-50 text-slate-600 border-slate-200/80 dark:bg-slate-800/90 dark:hover:bg-indigo-950/60 dark:text-slate-300 dark:border-slate-700 font-medium'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 6. เอกสารการเงิน */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-blue border border-sky-100/90 dark:border-sky-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>เอกสารการเงิน</span>
                      </label>
                      <span className="text-[9px] text-blue-700 bg-blue-50 border border-blue-200/80 dark:text-blue-300 dark:bg-blue-950/70 dark:border-blue-800/70 px-1.5 py-0.5 rounded font-semibold">
                        5 ตัวเลือก
                      </span>
                    </div>
                    <input
                      type="text"
                      value={financialDocs}
                      onChange={(e) => setFinancialDocs(e.target.value)}
                      placeholder="เลือกหรือพิมพ์เอกสารการเงิน"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 mb-1.5"
                    />
                    <div className="flex flex-wrap gap-1">
                      {FINANCIAL_DOCS_OPTIONS.map((doc) => {
                        const isSelected = financialDocs === doc;
                        return (
                          <button
                            key={doc}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setFinancialDocs(doc);
                            }}
                            className={`text-[9.5px] px-2 py-1 rounded-lg border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-blue-600 text-white border-blue-600 font-bold shadow-2xs'
                                : 'bg-white hover:bg-blue-50 text-slate-700 border-slate-200/80 dark:bg-slate-800/90 dark:hover:bg-blue-950/60 dark:text-slate-300 dark:border-slate-700 font-medium'
                            }`}
                          >
                            {doc}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* COLUMN 2 (Right) */}
                <div className="space-y-3.5">
                  {/* 7. รุ่นรถ (Auto-populated) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-blue border border-sky-100/90 dark:border-sky-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Bike className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        <span>รุ่นรถ</span>
                      </label>
                      <span className="text-[9px] text-sky-700 bg-sky-50 border border-sky-200/70 dark:text-sky-300 dark:bg-sky-950/70 dark:border-sky-800/70 px-1.5 py-0.5 rounded font-semibold">
                        ดึงอัตโนมัติ
                      </span>
                    </div>
                    <input
                      type="text"
                      value={bikeModel}
                      onChange={(e) => setBikeModel(e.target.value)}
                      placeholder="ระบุชื่อรุ่นรถ เช่น Honda Wave 110i"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                  </div>

                  {/* 7.1 รหัสรุ่นรถ */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-indigo border border-indigo-100/90 dark:border-indigo-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>รหัสรุ่นรถ</span>
                      </label>
                      <span className="text-[9px] text-indigo-700 bg-indigo-50 border border-indigo-200/70 dark:text-indigo-300 dark:bg-indigo-950/70 dark:border-indigo-800/70 px-1.5 py-0.5 rounded font-semibold">
                        ดึงอัตโนมัติ
                      </span>
                    </div>
                    <input
                      type="text"
                      value={bikeCode}
                      onChange={(e) => setBikeCode(e.target.value)}
                      placeholder="ระบุรหัสรุ่นรถ เช่น AFS110"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                  </div>

                  {/* 7.2 สีของตัวรถ */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-purple border border-fuchsia-100/90 dark:border-fuchsia-800/50 shadow-2xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Palette className="w-3.5 h-3.5 text-fuchsia-600 dark:text-fuchsia-400" />
                        <span>สีของตัวรถ</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        {dvBikeColor && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setDvBikeColor('');
                            }}
                            className="text-[9.5px] px-1.5 py-0.5 rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-300 dark:hover:bg-rose-950/50 cursor-pointer"
                          >
                            ล้าง
                          </button>
                        )}
                        <span className="text-[9px] text-fuchsia-700 bg-fuchsia-50 border border-fuchsia-200/70 dark:text-fuchsia-300 dark:bg-fuchsia-950/70 dark:border-fuchsia-800/70 px-1.5 py-0.5 rounded font-semibold">
                          ดึงอัตโนมัติ
                        </span>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={dvBikeColor}
                      onChange={(e) => setDvBikeColor(e.target.value)}
                      placeholder="ระบุสีตัวรถ เช่น ขาว, ดำด้าน, แดง-ดำ"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                    <div className="flex flex-wrap gap-1">
                      {BIKE_COLOR_PRESETS.map((preset) => {
                        const active = dvBikeColor.trim() === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              triggerHaptic('selection');
                              setDvBikeColor(active ? '' : preset);
                            }}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                              active
                                ? 'bg-fuchsia-600 text-white border-fuchsia-600 shadow-2xs'
                                : 'bg-white hover:bg-fuchsia-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:hover:bg-fuchsia-950/50 dark:text-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 8. เงินดาวน์ (Auto-populated) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-emerald border border-emerald-100/90 dark:border-emerald-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Coins className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>เงินดาวน์</span>
                      </label>
                      <span className="text-[9px] text-emerald-700 bg-emerald-50 border border-emerald-200/70 dark:text-emerald-300 dark:bg-emerald-950/70 dark:border-emerald-800/70 px-1.5 py-0.5 rounded font-semibold">
                        ดึงจากค่างวด
                      </span>
                    </div>
                    <input
                      type="text"
                      value={downPayment}
                      onChange={(e) => setDownPayment(e.target.value)}
                      placeholder="เช่น 0 บาท (ฟรีดาวน์ 0%) หรือ 10,000 บาท (15%)"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                  </div>

                  {/* 9. หมายเหตุ (วางไว้ใต้เงินดาวน์โดยตรง) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-amber border border-amber-200/90 dark:border-amber-800/60 bg-gradient-to-br from-amber-50/40 via-white to-white dark:from-amber-950/35 dark:via-slate-900 dark:to-slate-900 shadow-2xs">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <MessageSquareText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span>หมายเหตุ</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        {remark && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setRemark('');
                            }}
                            className="text-[9.5px] px-2 py-0.5 rounded-lg text-amber-700 hover:text-amber-950 hover:bg-amber-100/70 border border-amber-300/60 dark:text-amber-300 dark:hover:text-amber-100 dark:hover:bg-amber-900/40 dark:border-amber-700/60 transition-colors cursor-pointer"
                            title="ล้างหมายเหตุ"
                          >
                            ล้างข้อมูล
                          </button>
                        )}
                        <span className="text-[9px] text-amber-800 bg-amber-100/80 border border-amber-300/70 dark:text-amber-200 dark:bg-amber-950/70 dark:border-amber-800/70 px-1.5 py-0.5 rounded font-semibold">
                          ข้อมูลเพิ่มเติม
                        </span>
                      </div>
                    </div>
                    <textarea
                      value={remark}
                      onChange={(e) => setRemark(e.target.value)}
                      rows={3}
                      placeholder="ระบุข้อมูลเพิ่มเติม เช่น มีผู้ค้ำประกัน, ที่อยู่จัดส่งเอกสาร หรือเงื่อนไขพิเศษ"
                      className="w-full glass-input-field px-3 py-2 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 leading-relaxed min-h-[78px] resize-y outline-none transition-all focus:ring-1 focus:ring-amber-500/40"
                    />
                  </div>

                  {/* 10. รายได้ */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box border border-sky-100/90 dark:border-sky-800/50 shadow-2xs">
                    <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-1">
                      <Wallet className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      <span>รายได้</span>
                    </label>
                    <input
                      type="text"
                      value={income}
                      onChange={(e) => setIncome(e.target.value)}
                      placeholder="เช่น 18,000 บาท/เดือน"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 mb-1.5"
                    />
                    <div className="flex flex-wrap gap-1">
                      {INCOME_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            setIncome(p);
                          }}
                          className={`text-[9.5px] px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                            income === p
                              ? 'bg-teal-600 text-white border-teal-600 font-bold'
                              : 'bg-white hover:bg-teal-50 text-slate-600 border-slate-200/80 dark:bg-slate-800/90 dark:hover:bg-teal-950/60 dark:text-slate-300 dark:border-slate-700 font-medium'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 11. CK (ดึงเอาชื่อเจ้าหน้าที่มาอัตโนมัติ) */}
                  <div className="glass-panel-white p-3 rounded-2xl elevated-data-box elevated-box-teal border border-teal-100/90 dark:border-teal-800/50 shadow-2xs">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                        <span>CK (เจ้าหน้าที่ตรวจสอบ / ผู้เสนอราคา)</span>
                      </label>
                    </div>
                    <input
                      type="text"
                      value={ck}
                      onChange={(e) => setCk(e.target.value)}
                      placeholder="ชื่อเจ้าหน้าที่ตรวจสอบ เช่น บดินทร์ (6683)"
                      className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                    />
                    <p className="text-[9.5px] text-slate-500 dark:text-slate-400 mt-1">
                      ดึงจากข้อมูลผู้เสนอราคา ({resolvedOfficer}) สามารถแก้ไขหรือพิมพ์เพิ่มเติมได้
                    </p>
                  </div>
                </div>
              </div>

              {/* 12. YOD1-9% (Span Full Width) */}
              <div className="glass-panel-white p-3.5 rounded-2xl elevated-data-box elevated-box-amber border border-amber-200/80 dark:border-amber-800/50 shadow-2xs">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Percent className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>YOD1-9%</span>
                  </label>
                </div>
                <input
                  type="text"
                  value={yodRate}
                  onChange={(e) => setYodRate(e.target.value)}
                  placeholder="เช่น หัก 3%, หัก 5% หรือระบุเงื่อนไข"
                  className="w-full glass-input-field px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
                />
              </div>

              {/* Live LINE Message Preview Box */}
              <div className="mt-3 p-3.5 rounded-2xl bg-gradient-to-br from-emerald-50/80 via-teal-50/40 to-sky-50/60 dark:from-emerald-950/50 dark:via-teal-950/40 dark:to-sky-950/50 border border-emerald-200/80 dark:border-emerald-800/60 shadow-2xs">
                <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-emerald-200/70 dark:border-emerald-800/60 text-[11px]">
                  <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#06c755] animate-pulse shrink-0" />
                    <span>ตัวอย่างข้อความขออนุมัติเคส DV ที่จะส่งเข้า LINE :</span>
                  </span>
                  <span className="text-[10px] text-emerald-800 bg-white/90 border border-emerald-200/80 dark:text-emerald-300 dark:bg-slate-900 dark:border-emerald-800/70 font-semibold px-2.5 py-0.5 rounded-full shadow-2xs whitespace-nowrap shrink-0 tabular-nums">
                    {generateDvText().length} ตัวอักษร
                  </span>
                </div>
                <pre className="font-sans text-[11.5px] leading-[1.6] whitespace-pre-wrap text-slate-800 dark:text-slate-100 select-text bg-white/95 dark:bg-slate-900/95 p-3.5 rounded-xl border border-emerald-200/70 dark:border-emerald-800/60 shadow-2xs">
                  {generateDvText()}
                </pre>
              </div>

              {/* Save to Firebase Realtime Database Section */}
              <div className="pt-2 space-y-2">
                <button
                  type="button"
                  onClick={handleSaveDvToDatabase}
                  disabled={isSavingDv}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-600 via-blue-600 to-indigo-600 hover:from-sky-700 hover:to-indigo-700 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm shadow-sky-500/25 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-60"
                >
                  {isSavingDv ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>กำลังบันทึกข้อมูล...</span>
                    </>
                  ) : editingDvId ? (
                    <>
                      <BookmarkCheck className="w-4 h-4" />
                      <span>อัปเดตข้อมูลลูกค้าขอ DV</span>
                    </>
                  ) : (
                    <>
                      <Database className="w-4 h-4" />
                      <span>บันทึกข้อมูลลูกค้าขอ DV</span>
                    </>
                  )}
                </button>

                {dvSaveFeedback && (
                  <div
                    className={`p-2.5 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 flex-wrap ${
                      dvSaveFeedback.type === 'cloud'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-800/70 dark:text-emerald-200'
                        : dvSaveFeedback.type === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/60 dark:border-rose-800/70 dark:text-rose-200'
                        : 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/60 dark:border-amber-800/70 dark:text-amber-200'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0 flex-1">
                      {dvSaveFeedback.type === 'cloud' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{dvSaveFeedback.text}</span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!firebaseUser && (
                        <button
                          type="button"
                          onClick={() => void signInWithGoogle()}
                          className="px-2.5 py-1 rounded-lg bg-sky-600 text-white text-[10.5px] font-bold cursor-pointer"
                        >
                          เข้าสู่ระบบ Google
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setModalTab('saved')}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-current/25 text-[10.5px] font-bold cursor-pointer"
                      >
                        ดูรายการที่บันทึก ({dvRequests.length}) →
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {groupSendSuccessMsg && (
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{groupSendSuccessMsg}</span>
                </div>
              )}

              {/* Action Buttons: ปุ่มคัดลอกข้อความ ส่ง Line และส่งเข้ากลุ่ม LINE OA */}
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 w-full">
                {/* Copy Text Button */}
                <button
                  type="button"
                  onClick={handleCopyText}
                  className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[145px] justify-center px-3.5 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100/90 text-sky-900 border border-sky-200/90 dark:bg-sky-950/70 dark:hover:bg-sky-900/80 dark:text-sky-200 dark:border-sky-800/70 text-xs font-bold flex items-center gap-1.5 shadow-2xs hover:shadow-xs transition-all active:scale-95 cursor-pointer"
                >
                  {isCopied ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-700 dark:text-emerald-300 font-bold">คัดลอกเรียบร้อย!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                      <span>คัดลอกข้อความ</span>
                    </>
                  )}
                </button>

                {/* Send to LINE (Personal Share URL) Button */}
                <button
                  type="button"
                  onClick={handleSendLine}
                  className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[130px] justify-center px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 via-[#06c755] to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm shadow-emerald-500/30 transition-all active:scale-95 cursor-pointer"
                >
                  {lineSentFeedback ? (
                    <>
                      <Check className="w-4 h-4 text-white" />
                      <span>กำลังเปิด LINE!</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-4 h-4 text-white" />
                      <span>ส่ง Line</span>
                      <ExternalLink className="w-3 h-3 text-emerald-200" />
                    </>
                  )}
                </button>

                {/* Send directly into LINE OA Work Group */}
                <button
                  type="button"
                  onClick={openDvGroupPushFromForm}
                  className="min-h-[44px] w-full sm:w-auto sm:min-w-[175px] justify-center px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-700 hover:to-indigo-700 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm shadow-sky-600/25 transition-all active:scale-95 cursor-pointer"
                >
                  <Users className="w-4 h-4 text-white" />
                  <span>ส่งเข้ากลุ่ม LINE OA</span>
                </button>
              </div>
            </>
          )}
        </div>
      </CardModalOverlay>

      {/* Modal: View All 18 DV Topics Grid */}
      {shouldRenderTopicsModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            data-modal-portal="true"
            className={`fixed inset-0 z-[60] bg-slate-950/65 flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain ${topicsBackdropAnimClass}`}
            onClick={(e) => {
              if (e.target === e.currentTarget && !isClosingTopicsModal) {
                setShowAllTopicsModal(false);
                setActiveTopicIndexForModal(null);
              }
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-4 sm:p-5 shadow-2xl border border-indigo-100 dark:border-indigo-800/60 max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 flex flex-col overflow-hidden my-auto ${topicsSheetAnimClass}`}
            >
              <div className="shrink-0 flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-indigo-100 dark:bg-indigo-950/80 flex items-center justify-center text-indigo-700 dark:text-indigo-300">
                    <Tag className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-extrabold text-sm text-slate-800 dark:text-slate-100">
                      ตารางหัวข้อขออนุมัติ DV (ทั้งหมด 18 หัวข้อ)
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeTopicIndexForModal !== null
                        ? `คลิกเลือกเพื่อใส่แทนใน "หัวข้อที่ ${activeTopicIndexForModal + 1}" หรือกด "+ เพิ่ม" เป็นหัวข้อใหม่`
                        : 'คลิกเพื่อเลือกหัวข้อที่ต้องการ หรือกดปุ่ม "+ เพิ่ม" เพื่อเพิ่มลงในรายการ'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowAllTopicsModal(false);
                    setActiveTopicIndexForModal(null);
                  }}
                  className="w-7 h-7 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 flex items-center justify-center text-xs font-bold cursor-pointer transition-colors"
                >
                  ✕
                </button>
              </div>

              <div className="overflow-y-auto overscroll-contain py-3 space-y-4 flex-1 min-h-0 pr-1">
                {Object.entries(groupedTopics).map(([category, items]) => (
                  <div key={category} className="space-y-1.5">
                    <h5 className="text-[11px] font-bold text-slate-600 dark:text-slate-300 px-1 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                      {category}
                    </h5>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {items.map((item) => {
                        const isSelected = topics.some((t) => t.startsWith(item.code));
                        return (
                          <div
                            key={item.code}
                            className={`p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'bg-indigo-50/80 border-indigo-300 text-indigo-950 dark:bg-indigo-950/70 dark:border-indigo-700 dark:text-indigo-100 font-semibold shadow-2xs'
                                : 'bg-slate-50/70 hover:bg-white hover:border-indigo-200 text-slate-700 border-slate-200/80 dark:bg-slate-800/70 dark:hover:bg-slate-800 dark:hover:border-indigo-700/80 dark:text-slate-200 dark:border-slate-700 font-medium'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                              <span
                                className={`text-[11px] font-mono px-2 py-0.5 rounded-md font-bold shrink-0 ${
                                  isSelected
                                    ? 'bg-indigo-600 text-white'
                                    : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/80 dark:text-indigo-200'
                                }`}
                              >
                                {item.code}
                              </span>
                              <MarqueeText className="text-xs">{item.label}</MarqueeText>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSelectTopic(item, activeTopicIndexForModal ?? undefined)}
                                className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-all cursor-pointer shadow-2xs active:scale-95"
                              >
                                {activeTopicIndexForModal !== null
                                  ? `ใส่ข้อที่ ${activeTopicIndexForModal + 1}`
                                  : 'เลือก'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  handleAddTopic(`${item.code} : ${item.label}`);
                                  setShowAllTopicsModal(false);
                                  setActiveTopicIndexForModal(null);
                                }}
                                className="text-[10px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-slate-900 dark:hover:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-700/70 transition-all cursor-pointer flex items-center gap-0.5 active:scale-95"
                                title="เพิ่มเป็นหัวข้อใหม่"
                              >
                                <Plus className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                                <span>เพิ่ม</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="shrink-0 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  เลือกแล้ว {topics.filter((t) => t.trim()).length} หัวข้อ
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowAllTopicsModal(false);
                    setActiveTopicIndexForModal(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Push DV Case Directly Into LINE OA Work Group */}
      {shouldRenderGroupPushModal &&
        dvGroupPushTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            data-modal-portal="true"
            className={`fixed inset-0 z-[85] bg-slate-950/75 flex items-center justify-center p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-hidden overscroll-contain ${groupPushBackdropClass}`}
            onClick={(e) => {
              if (e.target === e.currentTarget && !isClosingGroupPushModal && !isSendingToGroup) {
                setDvGroupPushTarget(null);
              }
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`bg-white dark:bg-slate-900 rounded-3xl w-full max-w-xl max-h-[calc(100dvh-1.25rem)] min-h-0 flex flex-col shadow-2xl border border-sky-200/80 dark:border-sky-800/60 overflow-hidden my-auto ${groupPushSheetClass}`}
            >
              <div className="shrink-0 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-teal-700 via-emerald-700 to-sky-700 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm sm:text-base font-black truncate">
                      ส่งเคส DV เข้ากลุ่ม LINE OA
                    </h3>
                    <p className="text-[11px] text-sky-100 truncate">
                      คุณ{dvGroupPushTarget.customerName} · {dvGroupPushTarget.bikeModel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSendingToGroup}
                  onClick={() => setDvGroupPushTarget(null)}
                  className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50"
                  aria-label="ปิดหน้าต่าง"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-3.5 bg-slate-50/70 dark:bg-slate-900">
                {!firebaseUser ? (
                  <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs text-sky-900 dark:text-sky-100 space-y-0.5">
                      <p className="font-extrabold">กรุณาเข้าสู่ระบบ Google ก่อนส่งเข้ากลุ่ม LINE OA</p>
                      <p className="text-[11px] text-sky-700 dark:text-sky-300">
                        ระบบจะใช้ LINE OA ที่เชื่อมต่อไว้ในบัญชีของคุณเพื่อดึงรายชื่อกลุ่มงานและสั่งส่งข้อความ
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isSigningIn}
                      onClick={() => void signInWithGoogle()}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}</span>
                    </button>
                  </div>
                ) : lineStatus?.authChecked && !lineStatus.configured ? (
                  <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-extrabold">ยังไม่ได้เชื่อมต่อ LINE OA ในบัญชีนี้</p>
                      <p className="text-[11px] font-medium leading-relaxed">
                        กรุณากดปุ่ม <strong>LINE OA</strong> ที่หน้าหลักเพื่อกรอก Channel Access Token และ Channel Secret ของ LINE OA คุณก่อนส่งเคส DV เข้ากลุ่ม
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Format Toggle: Flex Card vs Standard DV Text */}
                    <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setDvSendAsFlex(true);
                          setDvGroupNote('');
                        }}
                        className={`min-h-[44px] py-2 px-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          dvSendAsFlex
                            ? 'bg-gradient-to-r from-[#06C755] to-emerald-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>การ์ด LINE Flex ขออนุมัติ DV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setDvSendAsFlex(false);
                          setDvGroupNote(dvGroupPushTarget.dvMessage);
                        }}
                        className={`min-h-[44px] py-2 px-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          !dvSendAsFlex
                            ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                        }`}
                      >
                        <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                        <span>ข้อความมาตรฐาน DV</span>
                      </button>
                    </div>

                    {/* Work Group Picker */}
                    <div className="bg-white dark:bg-slate-800/70 rounded-2xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                          <span>เลือกกลุ่มงานปลายทาง</span>
                        </span>
                        <button
                          type="button"
                          disabled={isLoadingLineGroups}
                          onClick={() => void refreshDvLineGroups()}
                          className="min-h-[34px] px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-sky-50 dark:bg-slate-900 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${isLoadingLineGroups ? 'animate-spin' : ''}`} />
                          <span>รีเฟรช</span>
                        </button>
                      </div>

                      {lineGroups.length > 0 && (
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={groupSearch}
                            onChange={(e) => setGroupSearch(e.target.value)}
                            placeholder="ค้นหาชื่อกลุ่มงาน..."
                            className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-sky-500"
                          />
                        </div>
                      )}

                      {lineGroupsError && (
                        <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
                          {lineGroupsError}
                        </div>
                      )}

                      {(() => {
                        const q = groupSearch.trim().toLowerCase();
                        const filtered = q
                          ? lineGroups.filter(
                              (g) =>
                                (g.customAlias || '').toLowerCase().includes(q) ||
                                g.groupName.toLowerCase().includes(q) ||
                                g.groupId.toLowerCase().includes(q)
                            )
                          : lineGroups;

                        if (isLoadingLineGroups && lineGroups.length === 0) {
                          return (
                            <div className="py-5 text-center text-xs text-slate-500">
                              กำลังโหลดรายชื่อกลุ่มงาน LINE OA...
                            </div>
                          );
                        }
                        if (lineGroups.length === 0) {
                          return (
                            <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 text-[11px] text-slate-700 dark:text-slate-200 space-y-1.5">
                              <p className="font-extrabold text-slate-900 dark:text-white">
                                ยังไม่พบกลุ่มงาน LINE OA ในระบบ
                              </p>
                              <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                                <li>เปิดสิทธิ์ &ldquo;อนุญาตให้บัญชีเข้าร่วมกลุ่มได้&rdquo; ใน LINE OA Manager</li>
                                <li>เชิญบอทเข้ากลุ่มทีมงาน DV แล้วพิมพ์ทักในกลุ่ม 1 ข้อความ</li>
                                <li>กดปุ่ม &ldquo;รีเฟรช&rdquo; ด้านบนเพื่อให้กลุ่มขึ้นให้เลือกทันที</li>
                              </ol>
                            </div>
                          );
                        }
                        if (filtered.length === 0) {
                          return (
                            <div className="py-4 text-center text-xs text-slate-500">
                              ไม่พบกลุ่มงานที่ตรงกับคำค้นหา
                            </div>
                          );
                        }
                        return (
                          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700/70 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                            {filtered.map((g) => {
                              const isPicked = selectedGroupId === g.groupId;
                              const title = g.customAlias?.trim() || g.groupName;
                              const meta = [
                                g.customAlias?.trim() ? g.groupName : '',
                                g.isJoined ? 'อยู่ในกลุ่ม' : 'บอทไม่อยู่ในกลุ่ม',
                                g.memberCount !== undefined ? `${g.memberCount} คน` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ');
                              return (
                                <button
                                  key={g.groupId}
                                  type="button"
                                  disabled={!g.isJoined}
                                  onClick={() => {
                                    triggerHaptic('light');
                                    setSelectedGroupId(g.groupId);
                                    setGroupSendError('');
                                  }}
                                  className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                                    isPicked
                                      ? 'bg-sky-50 dark:bg-sky-950/50'
                                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {g.pictureUrl ? (
                                      <img
                                        src={g.pictureUrl}
                                        alt={title}
                                        className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                                      />
                                    ) : (
                                      <div className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                                        <Users className="w-4 h-4" />
                                      </div>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                        {title}
                                      </div>
                                      <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                        {meta}
                                      </div>
                                    </div>
                                  </div>
                                  {isPicked ? (
                                    <Check className="w-4 h-4 text-sky-600 shrink-0" />
                                  ) : (
                                    <span className="text-[10.5px] font-bold text-sky-700 px-2 py-0.5 rounded-lg bg-sky-50 border border-sky-200 shrink-0">
                                      เลือก
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Preview (1:1 with LINE OA output) */}
                    {dvSendAsFlex ? (
                      <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                        <div className="p-4 bg-[#047857] text-white">
                          <div className="text-[10px] font-bold text-[#D1FAE5]">
                            NEXT CAPITAL · ขออนุมัติเคส DV
                          </div>
                          <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                            คุณ{dvGroupPushTarget.customerName}
                          </div>
                          <div className="text-[11px] text-[#A7F3D0] mt-0.5">
                            {dvGroupPushTarget.bikeModel}
                            {dvGroupPushTarget.bikeColor ? ` สี${dvGroupPushTarget.bikeColor}` : ''}
                            {dvGroupPushTarget.bikeCode ? ` (${dvGroupPushTarget.bikeCode})` : ''}
                          </div>
                        </div>

                        <div className="p-4 bg-white space-y-2.5 text-xs tabular-nums">
                          <div className="rounded-xl p-3 bg-[#ECFDF5] border border-[#A7F3D0] space-y-1">
                            <span className="text-[10px] font-bold text-[#047857] block">
                              หัวข้อขออนุมัติ DV
                            </span>
                            {dvGroupPushTarget.topics.length > 0 ? (
                              dvGroupPushTarget.topics.map((t, i) => (
                                <div key={i} className="text-xs font-bold text-[#065F46]">
                                  {dvGroupPushTarget.topics.length > 1 ? `${i + 1}. ` : ''}
                                  {t}
                                </div>
                              ))
                            ) : (
                              <div className="text-xs text-[#065F46]">-</div>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                              <span className="font-bold text-[#0F172A] text-right">
                                คุณ{dvGroupPushTarget.customerName}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">NCB</span>
                              <span className="font-bold text-[#0369A1] text-right">
                                {dvGroupPushTarget.ncb || 'Normal'}
                              </span>
                            </div>
                            {dvGroupPushTarget.dealer && (
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#64748B] shrink-0">Dealer</span>
                                <span className="text-[#334155] text-right">
                                  {dvGroupPushTarget.dealer}
                                </span>
                              </div>
                            )}

                            <div className="border-t border-slate-100 pt-1.5 space-y-1.5">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                <span className="font-bold text-[#1E293B] text-right">
                                  {dvGroupPushTarget.bikeModel}
                                </span>
                              </div>
                              {dvGroupPushTarget.bikeCode && (
                                <div className="flex items-baseline justify-between gap-3">
                                  <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                  <span className="font-bold text-[#0F172A] text-right">
                                    {dvGroupPushTarget.bikeCode}
                                  </span>
                                </div>
                              )}
                              {dvGroupPushTarget.bikeColor && (
                                <div className="flex items-baseline justify-between gap-3">
                                  <span className="text-[#64748B] shrink-0">สีรถ</span>
                                  <span className="font-bold text-[#0F172A] text-right">
                                    {dvGroupPushTarget.bikeColor}
                                  </span>
                                </div>
                              )}
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#64748B] shrink-0">เงินดาวน์</span>
                                <span className="font-bold text-[#047857] text-right">
                                  {dvGroupPushTarget.downPayment || '-'}
                                </span>
                              </div>
                            </div>

                            <div className="border-t border-slate-100 pt-1.5 space-y-1.5">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#64748B] shrink-0">อาชีพ</span>
                                <span className="text-[#1E293B] text-right">
                                  {dvGroupPushTarget.occupation || '-'}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#64748B] shrink-0">รายได้</span>
                                <span className="font-bold text-[#0F172A] text-right">
                                  {dvGroupPushTarget.income || '-'}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#64748B] shrink-0">เอกสารการเงิน</span>
                                <span className="text-[#1E293B] text-right">
                                  {dvGroupPushTarget.financialDocs || '-'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {dvGroupPushTarget.remark?.trim() && (
                            <div className="rounded-[10px] p-2.5 bg-[#FFFBEB] border border-[#FDE68A] space-y-0.5">
                              <span className="text-[10px] font-bold text-[#B45309] block">
                                หมายเหตุ
                              </span>
                              <p className="text-xs text-[#78350F] whitespace-pre-wrap">
                                {dvGroupPushTarget.remark.trim()}
                              </p>
                            </div>
                          )}

                          <div className="border-t border-slate-100 pt-1.5 space-y-1">
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">CK</span>
                              <span className="font-bold text-[#0F172A] text-right">
                                {dvGroupPushTarget.ck || '-'}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">YOD1-9%</span>
                              <span className="font-bold text-[#B45309] text-right">
                                {dvGroupPushTarget.yodRate || '-'}
                              </span>
                            </div>
                          </div>

                          {dvGroupNote.trim() && (
                            <div className="pt-2 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                              {dvGroupNote.trim()}
                            </div>
                          )}
                        </div>

                        <div className="px-3 py-3 text-center text-[10.5px] font-bold bg-[#ECFDF5] text-[#065F46]">
                          ผู้ตรวจสอบ (CK): {dvGroupPushTarget.ck || '-'}
                        </div>
                      </div>
                    ) : null}

                    {/* Note / Message Editor */}
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        {dvSendAsFlex
                          ? 'หมายเหตุเพิ่มเติมท้ายการ์ด (เว้นว่างได้):'
                          : 'ข้อความขออนุมัติเคส DV (แก้ไขก่อนส่งได้):'}
                      </label>
                      <textarea
                        rows={dvSendAsFlex ? 2 : 7}
                        value={dvGroupNote}
                        onChange={(e) => setDvGroupNote(e.target.value)}
                        placeholder={
                          dvSendAsFlex
                            ? 'พิมพ์หมายเหตุสั้นๆ ถึงทีมงาน (ถ้ามี)...'
                            : 'ข้อความขออนุมัติเคส DV...'
                        }
                        className="w-full p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-sky-500 font-medium leading-relaxed"
                      />
                    </div>

                    {groupSendError && (
                      <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{groupSendError}</span>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  disabled={isSendingToGroup}
                  onClick={() => setDvGroupPushTarget(null)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={
                    isSendingToGroup ||
                    !firebaseUser ||
                    !lineStatus?.configured ||
                    !selectedGroupId
                  }
                  onClick={() => void handleConfirmSendDvToGroup()}
                  className="min-h-[44px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#06C755] via-emerald-600 to-teal-600 hover:brightness-105 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-emerald-600/25 cursor-pointer disabled:opacity-50 transition-all active:scale-95"
                >
                  {isSendingToGroup ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>กำลังส่งเข้ากลุ่ม...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>ส่งเข้ากลุ่ม LINE OA ทันที</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
