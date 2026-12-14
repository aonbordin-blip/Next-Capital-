import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  MessageCircle,
  Send,
  Link2,
  Unlink,
  RefreshCw,
  Search,
  Check,
  Copy,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  UserPlus,
  Trash2,
  Sparkles,
  CalendarClock,
  ShieldCheck,
  LogIn,
  RotateCcw,
  Users,
  Pencil,
  Shield,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import { useModalTransition } from '../hooks/useModalTransition';
import { useFirebase } from '../contexts/FirebaseContext';
import { triggerHaptic } from '../utils/haptics';
import { formatBaht } from '../data/proposals';
import { MarqueeText } from './MarqueeText';
import {
  findCaseLinkedToLineUserId,
  getCustomerDisplayName,
  getLinkedLineCaseMap,
  getLocalTodayDateStr,
  getNineInstallmentSchedule,
  updateCaseLineLink,
  updateCaseLineNotified,
} from '../utils/savedCasesStorage';
import {
  areLineContactListsEqual,
  areLineGroupListsEqual,
  getLocalLineContacts,
  getLocalLineGroups,
  LINE_CONTACTS_UPDATED_EVENT,
  LINE_GROUPS_UPDATED_EVENT,
} from '../utils/lineContactsStorage';
import {
  buildDefaultLineMessageText,
  buildLineNotifyDetailsFromCase,
  deleteLineOaContact,
  deleteLineOaGroup,
  deletePersonalLineOaConfig,
  fetchLineOaContacts,
  fetchLineOaGroups,
  fetchLineOaStatus,
  filterUnlinkedLineContacts,
  getLastFollowersApiSupported,
  LineNotifyDetails,
  LineNotifyType,
  LineOaContactRecord,
  LineOaGroupRecord,
  LineOaStatus,
  lookupLineOaGroup,
  lookupLineOaProfile,
  refreshLineOaGroupSummary,
  REJECTION_REASON_PRESETS,
  rotatePersonalLineOaWebhook,
  savePersonalLineOaConfig,
  sendLineOaMessage,
  syncLineOaFollowers,
  updateLineOaGroupAlias,
} from '../utils/lineOaClient';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  caseRecord: SavedCaseRecord | null;
  quoteDetails?: LineNotifyDetails | null;
  initialTab?: 'link' | 'send';
  initialMessageType?: LineNotifyType;
  initialInstallmentNo?: number;
  initialDueDateText?: string;
  initialIsOverdue?: boolean;
  onCaseUpdated?: (updatedList: SavedCaseRecord[]) => void;
  onNotify: (msg: string) => void;
}

function formatRelativeThaiTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'เมื่อสักครู่';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม. ที่แล้ว`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} วันที่แล้ว`;
  const d = new Date(ts);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear() + 543}`;
}

function maskLineUserId(userId?: string): string {
  if (!userId || userId.length < 10) return userId || '';
  return `${userId.slice(0, 5)}••••${userId.slice(-4)}`;
}

function computeOverdueDaysFromIso(dueIso?: string, todayIso?: string): number {
  if (!dueIso || !todayIso || dueIso >= todayIso) return 0;
  const [dy, dm, dd] = dueIso.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  if (!dy || !dm || !dd || !ty || !tm || !td) return 0;
  const dueUtc = Date.UTC(dy, dm - 1, dd);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  return Math.max(0, Math.round((todayUtc - dueUtc) / 86400000));
}

function computeInitialComposerState(params: {
  caseRecord: SavedCaseRecord | null;
  quoteDetails: LineNotifyDetails | null;
  initialTab?: 'link' | 'send';
  initialMessageType: LineNotifyType;
  initialInstallmentNo?: number;
  initialDueDateText?: string;
  initialIsOverdue: boolean;
}) {
  const {
    caseRecord,
    quoteDetails,
    initialTab,
    initialMessageType,
    initialInstallmentNo,
    initialDueDateText,
    initialIsOverdue,
  } = params;

  const hasSendContext = Boolean(caseRecord || quoteDetails);
  const defaultTab: 'link' | 'send' =
    initialTab || (caseRecord?.lineUserId ? 'send' : 'link');
  const activeTab: 'link' | 'send' = hasSendContext ? defaultTab : 'link';
  const defaultRejReason =
    initialMessageType === 'rejection' ? REJECTION_REASON_PRESETS[0].text : '';
  const defaultRejOutcome = REJECTION_REASON_PRESETS[0].outcome;
  const useFlexDefault = initialMessageType !== 'custom';
  const effectiveIsOverdue = Boolean(initialIsOverdue || initialMessageType === 'overdue_notice');

  let modelCodeOverride = '';
  let bikeColorOverride = '';
  let dueDateText = initialDueDateText || '';
  let customText = '';
  let overdueDays = 0;

  if (caseRecord && effectiveIsOverdue) {
    const todayIso = getLocalTodayDateStr();
    const slots = getNineInstallmentSchedule(caseRecord);
    const targetNo = initialInstallmentNo || 1;
    const matchedSlot = slots.find((s) => s.installmentNo === targetNo);
    if (matchedSlot) {
      overdueDays = computeOverdueDaysFromIso(matchedSlot.isoDate, todayIso);
    }
  }

  if (quoteDetails) {
    const merged = caseRecord
      ? buildLineNotifyDetailsFromCase(caseRecord, {
          ...quoteDetails,
          isOverdue: effectiveIsOverdue,
          overdueDays: overdueDays > 0 ? overdueDays : undefined,
          rejectionReason: defaultRejReason || undefined,
          rejectionOutcome: initialMessageType === 'rejection' ? defaultRejOutcome : undefined,
        })
      : {
          ...quoteDetails,
          isOverdue: effectiveIsOverdue,
          overdueDays: overdueDays > 0 ? overdueDays : undefined,
          rejectionReason: defaultRejReason || undefined,
          rejectionOutcome: initialMessageType === 'rejection' ? defaultRejOutcome : undefined,
        };
    modelCodeOverride = merged.bikeModelCode?.trim() || '';
    bikeColorOverride = merged.bikeColor?.trim() || '';
    dueDateText = initialDueDateText || merged.firstDueDateText || '';
    customText = useFlexDefault ? '' : buildDefaultLineMessageText(initialMessageType, merged);
  } else if (caseRecord) {
    const baseDetails = buildLineNotifyDetailsFromCase(caseRecord, {
      installmentNo: initialInstallmentNo || 1,
      dueDateText: initialDueDateText || undefined,
      isOverdue: effectiveIsOverdue,
      overdueDays: overdueDays > 0 ? overdueDays : undefined,
      rejectionReason: defaultRejReason || undefined,
      rejectionOutcome: initialMessageType === 'rejection' ? defaultRejOutcome : undefined,
    });
    modelCodeOverride = baseDetails.bikeModelCode?.trim() || '';
    bikeColorOverride = baseDetails.bikeColor?.trim() || '';
    dueDateText = initialDueDateText || baseDetails.firstDueDateText || '';
    customText = useFlexDefault ? '' : buildDefaultLineMessageText(initialMessageType, baseDetails);
  }

  return {
    activeTab,
    messageType: initialMessageType,
    installmentNo: initialInstallmentNo || 1,
    dueDateText,
    modelCodeOverride,
    bikeColorOverride,
    isOverdue: effectiveIsOverdue,
    overdueDays,
    rejectionReason: defaultRejReason,
    rejectionOutcome: defaultRejOutcome,
    sendAsFlex: useFlexDefault,
    customText,
  };
}

export const LineOaModal: React.FC<Props> = ({
  isOpen,
  onClose,
  caseRecord,
  quoteDetails = null,
  initialTab,
  initialMessageType = 'payment_reminder',
  initialInstallmentNo,
  initialDueDateText,
  initialIsOverdue = false,
  onCaseUpdated,
  onNotify,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );
  const { user, isSigningIn, signInWithGoogle } = useFirebase();

  const initComposer = useMemo(
    () =>
      computeInitialComposerState({
        caseRecord,
        quoteDetails,
        initialTab,
        initialMessageType,
        initialInstallmentNo,
        initialDueDateText,
        initialIsOverdue: Boolean(initialIsOverdue),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [activeTab, setActiveTab] = useState<'link' | 'send'>(initComposer.activeTab);
  const [targetMode, setTargetMode] = useState<'user' | 'group'>(
    initComposer.messageType === 'dv_request' ? 'group' : 'user'
  );
  const [status, setStatus] = useState<LineOaStatus | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);

  const [contacts, setContacts] = useState<LineOaContactRecord[]>(() => getLocalLineContacts());
  const [isLoadingContacts, setIsLoadingContacts] = useState(false);
  const [isSyncingFollowers, setIsSyncingFollowers] = useState(false);
  const [followersSyncNote, setFollowersSyncNote] = useState('');
  const [contactsError, setContactsError] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [hubFilterMode, setHubFilterMode] = useState<'unlinked' | 'all' | 'linked'>('unlinked');
  const [visibleContactLimit, setVisibleContactLimit] = useState(30);
  const [casesRevision, setCasesRevision] = useState(0);
  const didInitMountRef = useRef(false);
  const didInitComposerRef = useRef(false);

  // Work Groups state (strictly separated from 1:1 customer contacts)
  const [groups, setGroups] = useState<LineOaGroupRecord[]>(() => getLocalLineGroups());
  const [isLoadingGroups, setIsLoadingGroups] = useState(false);
  const [groupsError, setGroupsError] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [selectedGroupTarget, setSelectedGroupTarget] = useState<LineOaGroupRecord | null>(null);
  const [showManualGroupLookup, setShowManualGroupLookup] = useState(false);
  const [manualGroupId, setManualGroupId] = useState('');
  const [manualGroupAlias, setManualGroupAlias] = useState('');
  const [isLookingUpGroup, setIsLookingUpGroup] = useState(false);
  const [editingAliasGroupId, setEditingAliasGroupId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [isSavingAlias, setIsSavingAlias] = useState(false);
  const [refreshingGroupId, setRefreshingGroupId] = useState<string | null>(null);
  const [hideCustomerPhone, setHideCustomerPhone] = useState<boolean>(true);

  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Personal LINE OA self-service connection states
  const [showPersonalForm, setShowPersonalForm] = useState(false);
  const [personalTokenInput, setPersonalTokenInput] = useState('');
  const [personalSecretInput, setPersonalSecretInput] = useState('');
  const [showPersonalToken, setShowPersonalToken] = useState(false);
  const [showPersonalSecret, setShowPersonalSecret] = useState(false);
  const [isSavingPersonalOa, setIsSavingPersonalOa] = useState(false);
  const [isRotatingWebhook, setIsRotatingWebhook] = useState(false);
  const [isDisconnectingPersonalOa, setIsDisconnectingPersonalOa] = useState(false);
  const [confirmDisconnectOa, setConfirmDisconnectOa] = useState(false);
  const [personalOaError, setPersonalOaError] = useState('');

  const [showManualLookup, setShowManualLookup] = useState(false);
  const [manualUserId, setManualUserId] = useState('');
  const [isLookingUpManual, setIsLookingUpManual] = useState(false);

  const [selectedQuoteRecipient, setSelectedQuoteRecipient] =
    useState<LineOaContactRecord | null>(null);

  // Message composer states
  const [messageType, setMessageType] = useState<LineNotifyType>(initComposer.messageType);
  const [installmentNo, setInstallmentNo] = useState<number>(initComposer.installmentNo);
  const [dueDateText, setDueDateText] = useState<string>(initComposer.dueDateText);
  const [modelCodeOverride, setModelCodeOverride] = useState<string>(initComposer.modelCodeOverride);
  const [bikeColorOverride, setBikeColorOverride] = useState<string>(initComposer.bikeColorOverride);
  const [isOverdue, setIsOverdue] = useState<boolean>(initComposer.isOverdue);
  const [overdueDays, setOverdueDays] = useState<number>(initComposer.overdueDays);
  const [rejectionReason, setRejectionReason] = useState<string>(initComposer.rejectionReason);
  const [rejectionOutcome, setRejectionOutcome] = useState<'pending' | 'rejected'>(
    initComposer.rejectionOutcome
  );
  const [sendAsFlex, setSendAsFlex] = useState<boolean>(initComposer.sendAsFlex);
  const [customText, setCustomText] = useState<string>(initComposer.customText);
  const [hasEditedCustomText, setHasEditedCustomText] = useState<boolean>(false);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendError, setSendError] = useState<string>('');

  const isLineConfigured = Boolean(status?.configured);
  const hasSendContext = Boolean(caseRecord || quoteDetails);
  const effectiveLineUserId = selectedQuoteRecipient?.userId || caseRecord?.lineUserId || '';
  const effectiveLineDisplayName =
    selectedQuoteRecipient?.displayName || caseRecord?.lineDisplayName || 'ลูกค้า LINE OA';
  const effectiveLinePictureUrl =
    selectedQuoteRecipient?.pictureUrl || caseRecord?.linePictureUrl;
  const activeGroupRecord = useMemo(() => {
    if (!selectedGroupTarget) return null;
    return groups.find((g) => g.groupId === selectedGroupTarget.groupId) || selectedGroupTarget;
  }, [groups, selectedGroupTarget]);
  const effectiveTargetId =
    targetMode === 'group' ? activeGroupRecord?.groupId || '' : effectiveLineUserId;
  const effectiveTargetDisplayName =
    targetMode === 'group'
      ? activeGroupRecord?.customAlias?.trim() ||
        activeGroupRecord?.groupName ||
        'กลุ่มงาน LINE OA'
      : effectiveLineDisplayName;
  const effectiveTargetPictureUrl =
    targetMode === 'group' ? activeGroupRecord?.pictureUrl : effectiveLinePictureUrl;

  const webhookUrl = useMemo(() => {
    const path = status?.webhookPath || '/api/line/webhook';
    if (typeof window === 'undefined') return path;
    return `${window.location.origin}${path}`;
  }, [status?.webhookPath]);
  const isPreviewHost =
    typeof window !== 'undefined' && window.location.hostname.includes('ais-dev-');

  const scheduleSlots = useMemo(() => {
    if (
      !isOpen ||
      !caseRecord ||
      activeTab !== 'send' ||
      (messageType !== 'payment_reminder' && messageType !== 'overdue_notice')
    ) {
      return [];
    }
    return getNineInstallmentSchedule(caseRecord);
  }, [isOpen, caseRecord, activeTab, messageType]);

  // Reset tab & composer when modal re-opens or target case changes (skipped on initial mount since useState already computed it)
  useEffect(() => {
    if (!isOpen) return;
    if (!didInitComposerRef.current) {
      didInitComposerRef.current = true;
      return;
    }
    const next = computeInitialComposerState({
      caseRecord,
      quoteDetails,
      initialTab,
      initialMessageType,
      initialInstallmentNo,
      initialDueDateText,
      initialIsOverdue: Boolean(initialIsOverdue),
    });
    setSelectedQuoteRecipient(null);
    setSelectedGroupTarget(null);
    setTargetMode(next.messageType === 'dv_request' ? 'group' : 'user');
    setHubFilterMode('unlinked');
    setVisibleContactLimit(30);
    setGroupSearch('');
    setGroupsError('');
    setEditingAliasGroupId(null);
    setAliasDraft('');
    setHideCustomerPhone(true);
    setActiveTab(next.activeTab);
    setMessageType(next.messageType);
    setInstallmentNo(next.installmentNo);
    setIsOverdue(next.isOverdue);
    setOverdueDays(next.overdueDays);
    setRejectionReason(next.rejectionReason);
    setRejectionOutcome(next.rejectionOutcome);
    setSendAsFlex(next.sendAsFlex);
    setHasEditedCustomText(false);
    setSendError('');
    setModelCodeOverride(next.modelCodeOverride);
    setBikeColorOverride(next.bikeColorOverride);
    setDueDateText(next.dueDateText);
    setCustomText(next.customText);
  }, [
    isOpen,
    caseRecord?.id,
    Boolean(quoteDetails),
    initialTab,
    initialMessageType,
    initialInstallmentNo,
    initialDueDateText,
    initialIsOverdue,
  ]);

  // Load status, contacts, and work groups on open
  const loadServerData = async (isCancelled?: () => boolean) => {
    setIsLoadingStatus(true);
    let latestStatus: LineOaStatus | null = null;
    try {
      const s = await fetchLineOaStatus();
      if (isCancelled?.()) return;
      latestStatus = s;
      setStatus(s);
      if (!s.configured) {
        setShowSetupGuide(true);
        if (user) {
          setShowPersonalForm(true);
        }
      }
    } catch {
      if (isCancelled?.()) return;
      setStatus(null);
    } finally {
      if (!isCancelled?.()) {
        setIsLoadingStatus(false);
      }
    }

    if (isCancelled?.()) return;

    if (!user || !latestStatus?.configured) {
      setContacts((prev) => (prev.length === 0 ? prev : []));
      setGroups((prev) => (prev.length === 0 ? prev : []));
      setContactsError('');
      setGroupsError('');
      return;
    }

    setIsLoadingContacts(true);
    setIsLoadingGroups(true);
    setContactsError('');
    setGroupsError('');

    const [contactsRes, groupsRes] = await Promise.allSettled([
      fetchLineOaContacts(),
      fetchLineOaGroups(),
    ]);

    if (isCancelled?.()) return;

    if (contactsRes.status === 'fulfilled') {
      const list = contactsRes.value;
      setContacts((prev) => (areLineContactListsEqual(prev, list) ? prev : list));
    } else {
      const cached = getLocalLineContacts();
      if (cached.length > 0) {
        setContacts((prev) => (areLineContactListsEqual(prev, cached) ? prev : cached));
      }
      setContactsError(
        contactsRes.reason instanceof Error
          ? contactsRes.reason.message
          : 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้'
      );
    }

    if (groupsRes.status === 'fulfilled') {
      const gList = groupsRes.value;
      setGroups((prev) => (areLineGroupListsEqual(prev, gList) ? prev : gList));
    } else {
      const cachedGroups = getLocalLineGroups();
      if (cachedGroups.length > 0) {
        setGroups((prev) => (areLineGroupListsEqual(prev, cachedGroups) ? prev : cachedGroups));
      }
      setGroupsError(
        groupsRes.reason instanceof Error
          ? groupsRes.reason.message
          : 'ไม่สามารถโหลดรายชื่อกลุ่มงาน LINE OA ได้'
      );
    }

    setIsLoadingContacts(false);
    setIsLoadingGroups(false);
  };

  const handleSyncFollowersFromLine = async () => {
    if (!user || isSyncingFollowers) return;
    triggerHaptic('light');
    setIsSyncingFollowers(true);
    setContactsError('');
    setFollowersSyncNote('');
    try {
      const res = await syncLineOaFollowers();
      setContacts(res.contacts);
      setCasesRevision((v) => v + 1);
      if (!res.followersApiSupported) {
        setFollowersSyncNote(
          'บัญชี LINE OA นี้เป็นบัญชีทั่วไป (ยังไม่รับรองโล่ห์น้ำเงิน/เขียว) LINE จึงปิด API ดึงรายชื่อผู้ติดตามย้อนหลังอัตโนมัติ — ให้ลูกค้าพิมพ์ทัก/ส่งสติกเกอร์มาใหม่ 1 ครั้งหลังเปิด Webhook รายชื่อจะเข้าทันทีและสำรองขึ้น Cloud ให้อัตโนมัติครับ'
        );
      } else if (res.addedCount > 0) {
        triggerHaptic('success');
        onNotify(`✓ ดึงผู้ติดตามใหม่จาก LINE OA เข้ามาเพิ่ม ${res.addedCount} ราย`);
      } else {
        onNotify(`ซิงค์ผู้ติดตาม LINE OA แล้ว (${res.totalFollowers} ราย · ข้อมูลเป็นปัจจุบัน)`);
      }
    } catch (err) {
      triggerHaptic('warning');
      setContactsError(
        err instanceof Error ? err.message : 'ไม่สามารถดึงรายชื่อผู้ติดตามจาก LINE OA ได้'
      );
    } finally {
      setIsSyncingFollowers(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setContactsError('');
    setGroupsError('');
    setFollowersSyncNote('');

    if (!didInitMountRef.current) {
      // contacts and groups were already read synchronously in useState initializers on first mount
      didInitMountRef.current = true;
    } else if (user) {
      const cached = getLocalLineContacts();
      if (cached.length > 0) {
        setContacts((prev) => (areLineContactListsEqual(prev, cached) ? prev : cached));
      }
      const cachedGroups = getLocalLineGroups();
      if (cachedGroups.length > 0) {
        setGroups((prev) => (areLineGroupListsEqual(prev, cachedGroups) ? prev : cachedGroups));
      }
      setCasesRevision((v) => v + 1);
    }

    // Defer remote status/contacts/groups/RTDB sync until after the 260ms opening glide finishes
    const fetchTimer = window.setTimeout(() => {
      if (!cancelled) {
        void loadServerData(() => cancelled);
      }
    }, 270);

    const handleSynced = () => setCasesRevision((v) => v + 1);
    const handleLineContactsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LineOaContactRecord[]>).detail;
      if (Array.isArray(detail)) {
        setContacts((prev) => (areLineContactListsEqual(prev, detail) ? prev : detail));
      }
    };
    const handleLineGroupsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LineOaGroupRecord[]>).detail;
      if (Array.isArray(detail)) {
        setGroups((prev) => (areLineGroupListsEqual(prev, detail) ? prev : detail));
      }
    };
    window.addEventListener('ncap-cases-synced', handleSynced);
    window.addEventListener(LINE_CONTACTS_UPDATED_EVENT, handleLineContactsUpdated);
    window.addEventListener(LINE_GROUPS_UPDATED_EVENT, handleLineGroupsUpdated);
    return () => {
      cancelled = true;
      window.clearTimeout(fetchTimer);
      window.removeEventListener('ncap-cases-synced', handleSynced);
      window.removeEventListener(LINE_CONTACTS_UPDATED_EVENT, handleLineContactsUpdated);
      window.removeEventListener(LINE_GROUPS_UPDATED_EVENT, handleLineGroupsUpdated);
    };
  }, [isOpen, user?.uid]);

  // Update preview default text when user changes message type / installment unless manually edited
  const currentDetails = useMemo<LineNotifyDetails>(() => {
    const trimmedCode = modelCodeOverride.trim() || undefined;
    const trimmedColor = bikeColorOverride.trim() || undefined;
    const trimmedReason = rejectionReason.trim() || undefined;
    const activeRejectionOutcome = messageType === 'rejection' ? rejectionOutcome : undefined;
    const effectiveOverdue = messageType === 'overdue_notice' ? true : isOverdue;
    const effectiveOverdueDays =
      messageType === 'overdue_notice' && overdueDays > 0 ? overdueDays : undefined;
    const shouldHidePhone = targetMode === 'group' ? hideCustomerPhone : false;
    if (quoteDetails) {
      const base = caseRecord
        ? buildLineNotifyDetailsFromCase(caseRecord, {
            installmentNo,
            dueDateText: dueDateText.trim() || undefined,
            isOverdue: effectiveOverdue,
            overdueDays: effectiveOverdueDays,
            rejectionReason: trimmedReason,
            rejectionOutcome: activeRejectionOutcome,
            ...quoteDetails,
            hideCustomerPhone: shouldHidePhone,
            bikeModelCode: trimmedCode,
            bikeColor: trimmedColor,
          })
        : {
            installmentNo,
            dueDateText: dueDateText.trim() || undefined,
            isOverdue: effectiveOverdue,
            overdueDays: effectiveOverdueDays,
            rejectionReason: trimmedReason,
            rejectionOutcome: activeRejectionOutcome,
            ...quoteDetails,
            hideCustomerPhone: shouldHidePhone,
            bikeModelCode: trimmedCode,
            bikeColor: trimmedColor,
          };
      return base;
    }
    if (!caseRecord) return {};
    return buildLineNotifyDetailsFromCase(caseRecord, {
      installmentNo,
      dueDateText: dueDateText.trim() || undefined,
      isOverdue: effectiveOverdue,
      overdueDays: effectiveOverdueDays,
      rejectionReason: trimmedReason,
      rejectionOutcome: activeRejectionOutcome,
      hideCustomerPhone: shouldHidePhone,
      bikeModelCode: trimmedCode,
      bikeColor: trimmedColor,
    });
  }, [
    caseRecord,
    quoteDetails,
    installmentNo,
    dueDateText,
    isOverdue,
    overdueDays,
    modelCodeOverride,
    bikeColorOverride,
    rejectionReason,
    rejectionOutcome,
    messageType,
    targetMode,
    hideCustomerPhone,
  ]);

  useEffect(() => {
    if (!hasSendContext || hasEditedCustomText) return;
    if (sendAsFlex && messageType !== 'custom') {
      setCustomText('');
      return;
    }
    setCustomText(buildDefaultLineMessageText(messageType, currentDetails));
  }, [hasSendContext, messageType, sendAsFlex, currentDetails, hasEditedCustomText]);

  const linkedLineCaseMap = useMemo(
    () => getLinkedLineCaseMap(),
    [isOpen, caseRecord?.id, caseRecord?.lineUserId, casesRevision]
  );

  const serverContactIdSet = useMemo(
    () => new Set(contacts.map((c) => c.userId)),
    [contacts]
  );

  const unlinkedContacts = useMemo(
    () => filterUnlinkedLineContacts(contacts, linkedLineCaseMap),
    [contacts, linkedLineCaseMap]
  );

  const linkedContacts = useMemo(() => {
    const byId = new Map<string, LineOaContactRecord>();
    for (const c of contacts) {
      if (c && c.userId && linkedLineCaseMap.has(c.userId)) {
        byId.set(c.userId, c);
      }
    }
    linkedLineCaseMap.forEach((savedCase, uid) => {
      if (!byId.has(uid)) {
        const custName = getCustomerDisplayName(savedCase);
        byId.set(uid, {
          userId: uid,
          displayName: savedCase.lineDisplayName?.trim() || custName || 'ลูกค้า LINE OA',
          pictureUrl: savedCase.linePictureUrl,
          lastEventType: 'manual',
          lastMessageText: `ผูกกับเคส: ${custName}`,
          lastInteractionAt: savedCase.lineLinkedAt || savedCase.updatedAt || 0,
          isFollowing: true,
        });
      }
    });
    return Array.from(byId.values()).sort((a, b) => b.lastInteractionAt - a.lastInteractionAt);
  }, [contacts, linkedLineCaseMap]);

  const allHubContacts = useMemo(() => {
    const byId = new Map<string, LineOaContactRecord>();
    for (const c of unlinkedContacts) {
      byId.set(c.userId, c);
    }
    for (const c of linkedContacts) {
      if (!byId.has(c.userId)) {
        byId.set(c.userId, c);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.lastInteractionAt - a.lastInteractionAt);
  }, [unlinkedContacts, linkedContacts]);

  const hiddenLinkedCount = linkedContacts.length;

  const activeHubMode: 'unlinked' | 'all' | 'linked' = hasSendContext ? 'unlinked' : hubFilterMode;

  const baseVisibleContacts = useMemo(() => {
    if (activeHubMode === 'all') return allHubContacts;
    if (activeHubMode === 'linked') return linkedContacts;
    return unlinkedContacts;
  }, [activeHubMode, allHubContacts, linkedContacts, unlinkedContacts]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return baseVisibleContacts;
    return baseVisibleContacts.filter((c) => {
      const linkedCase = linkedLineCaseMap.get(c.userId);
      const linkedCustomerName = linkedCase ? getCustomerDisplayName(linkedCase).toLowerCase() : '';
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.userId.toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q) ||
        linkedCustomerName.includes(q)
      );
    });
  }, [baseVisibleContacts, contactSearch, linkedLineCaseMap]);

  useEffect(() => {
    setVisibleContactLimit(30);
  }, [contactSearch, activeHubMode]);

  const visibleContacts = useMemo(
    () => filteredContacts.slice(0, visibleContactLimit),
    [filteredContacts, visibleContactLimit]
  );

  const joinedGroups = useMemo(() => groups.filter((g) => g.isJoined), [groups]);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) =>
        (g.customAlias || '').toLowerCase().includes(q) ||
        g.groupName.toLowerCase().includes(q) ||
        g.groupId.toLowerCase().includes(q) ||
        (g.lastMessageText || '').toLowerCase().includes(q)
    );
  }, [groups, groupSearch]);

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard?.writeText(webhookUrl);
      triggerHaptic('success');
      setCopiedWebhook(true);
      onNotify('✓ คัดลอก Webhook URL แล้ว');
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      onNotify('ไม่สามารถคัดลอกได้ กรุณาคัดลอกจากช่องข้อความ');
    }
  };

  const handleSavePersonalOa = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = personalTokenInput.trim();
    const secret = personalSecretInput.trim();
    if (!token || !secret) {
      setPersonalOaError('กรุณากรอกทั้ง Channel Access Token และ Channel Secret');
      return;
    }
    setPersonalOaError('');
    setIsSavingPersonalOa(true);
    try {
      const nextStatus = await savePersonalLineOaConfig({
        channelAccessToken: token,
        channelSecret: secret,
        previousStatus: status,
      });
      setStatus(nextStatus);
      setPersonalTokenInput('');
      setPersonalSecretInput('');
      setShowPersonalToken(false);
      setShowPersonalSecret(false);
      setShowPersonalForm(false);
      setConfirmDisconnectOa(false);
      triggerHaptic('success');
      onNotify(
        `✓ เชื่อมต่อ LINE OA "${nextStatus.botName || 'ส่วนตัว'}" เรียบร้อยแล้ว อย่าลืมนำ Webhook URL ด้านล่างไปวางใน LINE Developers Console`
      );
      await loadServerData();
    } catch (err) {
      triggerHaptic('warning');
      setPersonalOaError(
        err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่า LINE OA ส่วนตัวได้'
      );
    } finally {
      setIsSavingPersonalOa(false);
    }
  };

  const handleRotatePersonalWebhook = async () => {
    if (isRotatingWebhook) return;
    setPersonalOaError('');
    setIsRotatingWebhook(true);
    try {
      const nextStatus = await rotatePersonalLineOaWebhook();
      setStatus(nextStatus);
      triggerHaptic('success');
      onNotify('✓ รีเซ็ต Webhook URL ใหม่แล้ว กรุณานำลิงก์ใหม่ไปอัปเดตใน LINE Developers Console');
    } catch (err) {
      triggerHaptic('warning');
      setPersonalOaError(err instanceof Error ? err.message : 'ไม่สามารถรีเซ็ตลิงก์ Webhook ได้');
    } finally {
      setIsRotatingWebhook(false);
    }
  };

  const handleDisconnectPersonalOa = async () => {
    if (isDisconnectingPersonalOa) return;
    setPersonalOaError('');
    setIsDisconnectingPersonalOa(true);
    try {
      const nextStatus = await deletePersonalLineOaConfig();
      setStatus(nextStatus);
      setContacts([]);
      setGroups([]);
      setSelectedGroupTarget(null);
      setSelectedQuoteRecipient(null);
      setConfirmDisconnectOa(false);
      setShowPersonalForm(!nextStatus.configured);
      triggerHaptic('light');
      onNotify(
        nextStatus.canUseServerDefault
          ? 'ยกเลิก LINE OA ส่วนตัวแล้ว (สลับกลับไปใช้ OA หลักของระบบ)'
          : 'ยกเลิกการเชื่อมต่อ LINE OA ส่วนตัวแล้ว'
      );
      await loadServerData();
    } catch (err) {
      triggerHaptic('warning');
      setPersonalOaError(
        err instanceof Error ? err.message : 'ไม่สามารถยกเลิกการเชื่อมต่อ LINE OA ได้'
      );
    } finally {
      setIsDisconnectingPersonalOa(false);
    }
  };

  const handleSelectOrLinkContact = (contact: LineOaContactRecord) => {
    if (caseRecord) {
      const conflictCase = findCaseLinkedToLineUserId(contact.userId, caseRecord.id);
      if (conflictCase) {
        triggerHaptic('warning');
        const msg = `บัญชี LINE "${contact.displayName}" ถูกผูกไว้กับเคส "${getCustomerDisplayName(
          conflictCase
        )}" แล้ว กรุณายกเลิกการผูกจากเคสเดิมก่อนเพื่อป้องกันข้อมูลซ้ำ`;
        setContactsError(msg);
        onNotify(msg);
        return;
      }

      try {
        const updated = updateCaseLineLink(caseRecord.id, {
          lineUserId: contact.userId,
          lineDisplayName: contact.displayName,
          linePictureUrl: contact.pictureUrl,
        });
        triggerHaptic('success');
        setContactsError('');
        setSelectedQuoteRecipient(null);
        setCasesRevision((v) => v + 1);
        onCaseUpdated?.(updated);
        onNotify(`✓ ผูก LINE "${contact.displayName}" กับเคสเรียบร้อย`);
        setActiveTab('send');
      } catch (err) {
        triggerHaptic('warning');
        const msg = err instanceof Error ? err.message : 'ไม่สามารถผูกบัญชี LINE นี้ได้';
        setContactsError(msg);
        onNotify(msg);
      }
      return;
    }
    if (quoteDetails) {
      triggerHaptic('success');
      setContactsError('');
      setSelectedQuoteRecipient(contact);
      onNotify(`✓ เลือกผู้รับ LINE "${contact.displayName}" แล้ว`);
      setActiveTab('send');
    }
  };

  const handleUnlinkCase = () => {
    if (selectedQuoteRecipient && !caseRecord) {
      triggerHaptic('light');
      setSelectedQuoteRecipient(null);
      setActiveTab('link');
      return;
    }
    if (!caseRecord) return;
    triggerHaptic('light');
    const updated = updateCaseLineLink(caseRecord.id, null);
    setSelectedQuoteRecipient(null);
    setContactsError('');
    setCasesRevision((v) => v + 1);
    onCaseUpdated?.(updated);
    onNotify('ยกเลิกการผูก LINE OA กับเคสนี้แล้ว');
    setActiveTab('link');
  };

  const handleManualLookupAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualUserId.trim();
    if (!cleaned) return;
    setIsLookingUpManual(true);
    setContactsError('');
    try {
      const contact = await lookupLineOaProfile(cleaned);
      const conflictCase = findCaseLinkedToLineUserId(contact.userId, caseRecord?.id);
      if (conflictCase) {
        triggerHaptic('warning');
        const ownerName = getCustomerDisplayName(conflictCase);
        const msg = caseRecord
          ? `บัญชี LINE "${contact.displayName}" ถูกผูกไว้กับเคส "${ownerName}" แล้ว ไม่สามารถผูกซ้ำกับเคสอื่นได้ (หากต้องการย้าย กรุณายกเลิกการผูกจากเคสเดิมก่อน)`
          : `บัญชี LINE "${contact.displayName}" ถูกผูกไว้กับเคส "${ownerName}" เรียบร้อยแล้ว`;
        setContactsError(msg);
        onNotify(msg);
        return;
      }

      setContacts((prev) => [contact, ...prev.filter((c) => c.userId !== contact.userId)]);
      setManualUserId('');
      triggerHaptic('success');
      if (hasSendContext) {
        handleSelectOrLinkContact(contact);
      } else {
        onNotify(`✓ เพิ่มผู้ติดต่อ LINE "${contact.displayName}" เรียบร้อย`);
      }
    } catch (err) {
      triggerHaptic('warning');
      setContactsError(
        err instanceof Error ? err.message : 'ไม่สามารถดึงโปรไฟล์ LINE User ID นี้ได้'
      );
    } finally {
      setIsLookingUpManual(false);
    }
  };

  const handleDeleteContact = async (userId: string, name: string) => {
    try {
      triggerHaptic('light');
      const next = await deleteLineOaContact(userId);
      setContacts(next);
      onNotify(`ลบรายชื่อ "${name}" ออกจากรายการแคชแล้ว`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ลบรายชื่อไม่สำเร็จ');
    }
  };

  const handleSelectWorkGroup = (group: LineOaGroupRecord) => {
    triggerHaptic('success');
    setGroupsError('');
    setSelectedGroupTarget(group);
    setTargetMode('group');
    if (hasSendContext) {
      const label = group.customAlias?.trim() || group.groupName;
      onNotify(`✓ เลือกกลุ่ม "${label}" เป็นปลายทางแล้ว`);
      setActiveTab('send');
    }
  };

  const handleManualGroupLookupAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedId = manualGroupId.trim();
    if (!cleanedId) return;
    setIsLookingUpGroup(true);
    setGroupsError('');
    try {
      const group = await lookupLineOaGroup(cleanedId, manualGroupAlias.trim() || undefined);
      setGroups((prev) => [group, ...prev.filter((g) => g.groupId !== group.groupId)]);
      setManualGroupId('');
      setManualGroupAlias('');
      setShowManualGroupLookup(false);
      triggerHaptic('success');
      if (hasSendContext) {
        handleSelectWorkGroup(group);
      } else {
        onNotify(`✓ เพิ่มกลุ่มงาน "${group.customAlias || group.groupName}" เรียบร้อย`);
      }
    } catch (err) {
      triggerHaptic('warning');
      setGroupsError(
        err instanceof Error ? err.message : 'ไม่สามารถดึงข้อมูลกลุ่ม LINE ด้วย Group ID นี้ได้'
      );
    } finally {
      setIsLookingUpGroup(false);
    }
  };

  const handleSaveGroupAlias = async (groupId: string) => {
    if (isSavingAlias) return;
    setIsSavingAlias(true);
    setGroupsError('');
    try {
      const res = await updateLineOaGroupAlias(groupId, aliasDraft);
      setGroups(res.groups);
      if (selectedGroupTarget?.groupId === groupId) {
        setSelectedGroupTarget(res.group);
      }
      setEditingAliasGroupId(null);
      setAliasDraft('');
      triggerHaptic('success');
      onNotify(
        res.group.customAlias
          ? `✓ บันทึกชื่อเล่นกลุ่ม "${res.group.customAlias}" แล้ว`
          : '✓ ล้างชื่อเล่นกลุ่มแล้ว (ใช้ชื่อกลุ่ม LINE เดิม)'
      );
    } catch (err) {
      triggerHaptic('warning');
      setGroupsError(err instanceof Error ? err.message : 'แก้ไขชื่อเล่นกลุ่มไม่สำเร็จ');
    } finally {
      setIsSavingAlias(false);
    }
  };

  const handleRefreshGroupSummary = async (groupId: string) => {
    if (refreshingGroupId) return;
    setRefreshingGroupId(groupId);
    setGroupsError('');
    try {
      const res = await refreshLineOaGroupSummary(groupId);
      setGroups(res.groups);
      if (selectedGroupTarget?.groupId === groupId) {
        setSelectedGroupTarget(res.group);
      }
      triggerHaptic('light');
      onNotify(`✓ อัปเดตข้อมูลกลุ่ม "${res.group.customAlias || res.group.groupName}" แล้ว`);
    } catch (err) {
      triggerHaptic('warning');
      setGroupsError(err instanceof Error ? err.message : 'อัปเดตข้อมูลกลุ่มไม่สำเร็จ');
    } finally {
      setRefreshingGroupId(null);
    }
  };

  const handleDeleteGroup = async (groupId: string, name: string) => {
    try {
      triggerHaptic('light');
      const next = await deleteLineOaGroup(groupId);
      setGroups(next);
      if (selectedGroupTarget?.groupId === groupId) {
        setSelectedGroupTarget(null);
      }
      onNotify(`ลบกลุ่ม "${name}" ออกจากรายการแคชแล้ว`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ลบกลุ่มงานไม่สำเร็จ');
    }
  };

  const handleSelectScheduleSlot = (slotNo: number) => {
    const slot = scheduleSlots.find((s) => s.installmentNo === slotNo);
    setInstallmentNo(slotNo);
    if (slot) {
      const todayIso = getLocalTodayDateStr();
      const slotOverdue =
        slot.status !== 'paid' && (slot.status === 'unpaid' || slot.isoDate < todayIso);
      setDueDateText(slot.formattedFull);
      setIsOverdue(messageType === 'overdue_notice' ? true : slotOverdue);
      setOverdueDays(computeOverdueDaysFromIso(slot.isoDate, todayIso));
    }
    setHasEditedCustomText(false);
  };

  const handleSendMessage = async () => {
    if (!effectiveTargetId) {
      setActiveTab('link');
      return;
    }
    if (targetMode === 'group' && activeGroupRecord && !activeGroupRecord.isJoined) {
      setSendError('บอท LINE OA ไม่อยู่ในกลุ่มนี้แล้ว กรุณาเชิญบอทกลับเข้ากลุ่มก่อนส่งข้อความ');
      return;
    }
    if (messageType === 'custom' && !customText.trim()) {
      setSendError('กรุณาพิมพ์ข้อความที่ต้องการส่งเข้า LINE OA');
      return;
    }

    setIsSending(true);
    setSendError('');
    try {
      const res = await sendLineOaMessage({
        targetId: effectiveTargetId,
        lineUserId: effectiveTargetId,
        messageType,
        customText: customText.trim() || undefined,
        sendAsFlex: messageType === 'custom' ? false : sendAsFlex,
        details: currentDetails,
      });

      if (!res.ok) {
        triggerHaptic('warning');
        setSendError(res.error || 'ไม่สามารถส่งข้อความเข้า LINE OA ได้');
        return;
      }

      const summaryLabel =
        messageType === 'installment_quote'
          ? 'ส่งสรุปค่างวด (LINE Flex)'
          : messageType === 'payment_reminder'
          ? `แจ้งเตือนค่างวดที่ ${installmentNo}`
          : messageType === 'overdue_notice'
          ? `แจ้งเกินกำหนดชำระ งวดที่ ${installmentNo}`
          : messageType === 'approval'
          ? 'แจ้งผลอนุมัติ'
          : messageType === 'rejection'
          ? rejectionOutcome === 'pending'
            ? 'แจ้งรอการพิจารณา (ขอข้อมูลเพิ่ม)'
            : 'แจ้งผลไม่ผ่านอนุมัติ'
          : messageType === 'delivery'
          ? 'แจ้งนัดรับรถ / งวดแรก'
          : messageType === 'dv_request'
          ? 'ขออนุมัติเคส DV'
          : 'ส่งข้อความทั่วไป';

      // IMPORTANT: Only mark customer case notification when pushing 1:1 to that customer's linked lineUserId.
      // Never overwrite or stamp customer case links when sending into internal work groups.
      if (
        targetMode === 'user' &&
        caseRecord &&
        (!selectedQuoteRecipient || selectedQuoteRecipient.userId === caseRecord.lineUserId)
      ) {
        const updated = updateCaseLineNotified(caseRecord.id, summaryLabel);
        onCaseUpdated?.(updated);
      }
      triggerHaptic('success');
      onNotify(
        targetMode === 'group'
          ? `✓ ${summaryLabel} เข้ากลุ่ม "${effectiveTargetDisplayName}" เรียบร้อย`
          : `✓ ${summaryLabel} เข้า LINE "${effectiveTargetDisplayName}" เรียบร้อย`
      );
      onClose();
    } catch (err) {
      triggerHaptic('warning');
      setSendError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งข้อความ LINE OA');
    } finally {
      setIsSending(false);
    }
  };

  if (!shouldRender || typeof document === 'undefined') return null;

  const customerDisplayName = caseRecord ? getCustomerDisplayName(caseRecord) : '';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-modal-portal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isClosing) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/75 overflow-hidden overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative bg-white dark:bg-slate-900 rounded-3xl w-full max-w-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 flex flex-col shadow-2xl overflow-hidden border border-emerald-200/80 dark:border-emerald-800/60 my-auto ${sheetAnimClass}`}
      >
        <div className="h-[3px] w-full bg-gradient-to-r from-[#06C755] via-emerald-500 to-teal-500 shrink-0" />

        {/* Modal Header */}
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/70 dark:from-emerald-950/40 dark:via-slate-900 dark:to-teal-950/30 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#06C755] to-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-500/25 shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white min-w-0 truncate">
                  LINE OA Messaging
                </h3>
                {status && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${
                      status.configured
                        ? 'bg-emerald-100/90 text-emerald-800 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-amber-100/90 text-amber-800 border-amber-300 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-800'
                    }`}
                  >
                    {status.configured
                      ? status.mode === 'personal'
                        ? 'OA ส่วนตัวพร้อมใช้'
                        : 'OA ระบบพร้อมใช้'
                      : 'ยังไม่เชื่อมต่อ OA'}
                  </span>
                )}
              </div>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                <MarqueeText>
                  {quoteDetails
                    ? `สรุปค่างวด: ${quoteDetails.bikeModel || 'รถจักรยานยนต์'}${quoteDetails.bikeModelCode ? ` (${quoteDetails.bikeModelCode})` : ''} · ${formatBaht(quoteDetails.monthlyInstallment || 0)}/ด.`
                    : caseRecord
                    ? `ลูกค้า: คุณ${customerDisplayName} · ${caseRecord.bikeModelName || caseRecord.bikeModelCode || 'รถจักรยานยนต์'}${caseRecord.bikeModelName && caseRecord.bikeModelCode ? ` (${caseRecord.bikeModelCode})` : ''}`
                    : 'ศูนย์รับรายชื่อ Webhook & ตั้งค่า LINE Official Account'}
                </MarqueeText>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors shrink-0"
            aria-label="ปิดหน้าต่าง LINE OA"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {/* Webhook & Personal / System LINE OA Connection Accordion */}
          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setShowSetupGuide((v) => !v);
              }}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    status?.configured
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 block truncate">
                    {status?.hasPersonalConfig
                      ? `LINE OA ส่วนตัว: ${status.botName || 'เชื่อมต่อแล้ว'}`
                      : status?.configured
                      ? 'ตั้งค่า Webhook URL & เชื่อมต่อ LINE OA'
                      : 'เชื่อมต่อ LINE OA ของคุณ (Webhook & Token)'}
                  </span>
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block truncate">
                    {isLoadingStatus
                      ? 'กำลังตรวจสอบการเชื่อมต่อเซิร์ฟเวอร์...'
                      : status?.configured
                      ? status.lastWebhookError
                        ? `⚠️ Webhook ล่าสุดมีปัญหา: ${status.lastWebhookError}`
                        : status.lastWebhookReceivedAt
                        ? `${status.mode === 'personal' ? 'OA ส่วนตัว' : 'OA หลักของระบบ'} · รับ Webhook ล่าสุด ${formatRelativeThaiTime(status.lastWebhookReceivedAt)}`
                        : `${status.mode === 'personal' ? 'OA ส่วนตัวพร้อมใช้งาน' : 'OA หลักของระบบพร้อมใช้งาน'} · รอรับสัญญาณ Webhook`
                      : user
                      ? 'กรอก Channel Access Token และ Channel Secret ของ LINE OA คุณเพื่อเริ่มใช้งาน'
                      : 'เข้าสู่ระบบ Google เพื่อเชื่อมต่อ LINE OA ส่วนตัวของคุณ'}
                  </span>
                </div>
              </div>
              {showSetupGuide ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {showSetupGuide && (
              <div className="px-3.5 pb-3.5 pt-2.5 space-y-3 border-t border-slate-200/70 dark:border-slate-700/70 text-[11.5px]">
                {isPreviewHost && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    ⚠️ ขณะนี้คุณเปิดผ่านลิงก์ทดสอบ <strong>Preview (ais-dev-)</strong> ซึ่ง LINE ภายนอกส่ง Webhook เข้ามาไม่ได้ กรุณาเปิดจากลิงก์ที่ <strong>Publish</strong> แล้วค่อยคัดลอก Webhook URL ไปวางใน LINE Developers Console ครับ
                  </div>
                )}

                {/* Active Bot / Mode Summary Card */}
                {user && status?.configured && (
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-between gap-2.5 flex-wrap">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {status.botPictureUrl ? (
                        <img
                          src={status.botPictureUrl}
                          alt={status.botName || 'LINE Bot'}
                          className="w-9 h-9 rounded-full object-cover border border-emerald-300 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                          <MessageCircle className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            {status.hasPersonalConfig
                              ? status.botName || 'LINE OA ส่วนตัว'
                              : 'LINE OA หลักของระบบ (Server Default)'}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-bold ${
                              status.hasPersonalConfig
                                ? 'bg-emerald-600 text-white'
                                : 'bg-sky-600 text-white'
                            }`}
                          >
                            {status.hasPersonalConfig ? 'OA ส่วนตัว' : 'OA ระบบ'}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {status.botBasicId ? `${status.botBasicId} · ` : ''}
                          {status.tokenHint ? `Token: ${status.tokenHint}` : 'Token พร้อมใช้งาน'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPersonalOaError('');
                          setShowPersonalForm((v) => !v);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>
                          {status.hasPersonalConfig
                            ? showPersonalForm
                              ? 'ซ่อนฟอร์ม'
                              : 'เปลี่ยนคีย์ OA'
                            : showPersonalForm
                            ? 'ซ่อนฟอร์ม'
                            : 'ใช้ OA ส่วนตัว'}
                        </span>
                      </button>

                      {status.hasPersonalConfig && !confirmDisconnectOa && (
                        <button
                          type="button"
                          onClick={() => setConfirmDisconnectOa(true)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold text-[10.5px] cursor-pointer"
                        >
                          ยกเลิก OA ส่วนตัว
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {confirmDisconnectOa && status?.hasPersonalConfig && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                      {status.canUseServerDefault
                        ? 'ยืนยันลบคีย์ OA ส่วนตัว? (บัญชีแอดมินจะสลับกลับไปใช้ OA หลักของระบบ)'
                        : 'ยืนยันลบคีย์ LINE OA ส่วนตัวออกจากบัญชีนี้? รายชื่อที่รับจาก Webhook ของบอทนี้จะถูกล้างด้วย'}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnectOa(false)}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10.5px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        ยกเลิก
                      </button>
                      <button
                        type="button"
                        disabled={isDisconnectingPersonalOa}
                        onClick={() => void handleDisconnectPersonalOa()}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[10.5px] font-bold cursor-pointer"
                      >
                        {isDisconnectingPersonalOa ? 'กำลังลบ...' : 'ยืนยันลบคีย์'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Personal LINE OA Connection Form */}
                {user && (showPersonalForm || !status?.configured) && (
                  <form
                    onSubmit={(e) => void handleSavePersonalOa(e)}
                    className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-sky-200/90 dark:border-sky-800/70 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                          เชื่อมต่อ LINE OA ส่วนตัว ({user.email})
                        </span>
                      </div>
                      {status?.configured && (
                        <button
                          type="button"
                          onClick={() => setShowPersonalForm(false)}
                          className="text-[10.5px] font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          ปิด
                        </button>
                      )}
                    </div>

                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      นำ <strong>Channel Access Token (Long-lived)</strong> และ{' '}
                      <strong>Channel Secret</strong> จาก LINE Developers Console มากรอกที่นี่ ระบบจะเข้ารหัสเก็บแยกเฉพาะบัญชีของคุณและสร้าง Webhook URL ส่วนตัวให้ทันที
                    </p>

                    <div className="space-y-2">
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                          Channel Access Token (Long-lived)
                        </label>
                        <div className="relative">
                          <input
                            type={showPersonalToken ? 'text' : 'password'}
                            value={personalTokenInput}
                            onChange={(e) => setPersonalTokenInput(e.target.value)}
                            placeholder="วาง Channel Access Token ของ LINE OA คุณ..."
                            autoComplete="off"
                            className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-emerald-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPersonalToken((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                            aria-label="แสดง/ซ่อน Token"
                          >
                            {showPersonalToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                          Channel Secret
                        </label>
                        <div className="relative">
                          <input
                            type={showPersonalSecret ? 'text' : 'password'}
                            value={personalSecretInput}
                            onChange={(e) => setPersonalSecretInput(e.target.value)}
                            placeholder="วาง Channel Secret (ตัวอักษร/ตัวเลข 32 หลัก)..."
                            autoComplete="off"
                            className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-emerald-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPersonalSecret((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                            aria-label="แสดง/ซ่อน Secret"
                          >
                            {showPersonalSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    {personalOaError && (
                      <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{personalOaError}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-0.5">
                      <button
                        type="submit"
                        disabled={
                          isSavingPersonalOa ||
                          !personalTokenInput.trim() ||
                          !personalSecretInput.trim()
                        }
                        className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#06C755] to-emerald-600 hover:from-emerald-600 hover:to-teal-600 disabled:opacity-50 text-white font-extrabold text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        {isSavingPersonalOa ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>กำลังตรวจสอบกับ LINE...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>ตรวจสอบและบันทึก LINE OA</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {/* Per-User or System Webhook URL Box */}
                {status?.configured ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300">
                        {status.mode === 'personal'
                          ? 'Webhook URL ส่วนตัวของคุณ (นำไปวางใน LINE Developers Console)'
                          : 'Webhook URL หลักของระบบ (นำไปวางใน LINE Developers Console)'}
                      </span>
                      {status.hasPersonalConfig && (
                        <button
                          type="button"
                          disabled={isRotatingWebhook}
                          onClick={() => void handleRotatePersonalWebhook()}
                          className="text-[10.5px] font-bold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className={`w-3 h-3 ${isRotatingWebhook ? 'animate-spin' : ''}`} />
                          <span>รีเซ็ตลิงก์</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10.5px] text-sky-700 dark:text-sky-300 select-all overflow-hidden">
                        <MarqueeText>{webhookUrl}</MarqueeText>
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyWebhook}
                        className={`px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0 transition-all ${
                          copiedWebhook
                            ? 'bg-emerald-600 text-white'
                            : 'bg-sky-600 hover:bg-sky-700 text-white'
                        }`}
                      >
                        {copiedWebhook ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedWebhook ? 'คัดลอกแล้ว' : 'คัดลอก'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="px-3 py-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-200">
                    💡 หลังกรอกและบันทึก Token + Secret ด้านบน ระบบจะสร้าง <strong>Webhook URL ส่วนตัวเฉพาะบัญชีของคุณ</strong> ให้คัดลอกไปวางใน LINE Developers Console ทันทีครับ
                  </div>
                )}

                <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  <li>
                    เข้า <strong>LINE Developers Console &gt; Messaging API</strong> คัดลอก{' '}
                    <strong>Channel secret</strong> และออก <strong>Channel access token (Long-lived)</strong>
                  </li>
                  <li>
                    นำมากรอกบันทึกในกล่อง <strong>เชื่อมต่อ LINE OA ส่วนตัว</strong> ด้านบน (ระบบจะเข้ารหัสและตรวจสอบบอทให้อัตโนมัติ)
                  </li>
                  <li>
                    นำ <strong>Webhook URL</strong> ที่ได้ไปใส่ในช่อง Webhook URL ของ LINE แล้วกด <strong>Verify</strong> และเปิด <strong>Use webhook</strong>
                  </li>
                  <li>
                    เมื่อลูกค้าแอดเพื่อน ทักแชท หรือเชิญบอทเข้ากลุ่ม รายชื่อและกลุ่มงานจะแยกเก็บเฉพาะบัญชีของคุณทันที
                  </li>
                </ol>
              </div>
            )}
          </div>

          {/* Google Auth Gate */}
          {!user && (
            <div className="rounded-2xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/80 dark:bg-sky-950/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <p className="font-extrabold text-slate-900 dark:text-white">
                    กรุณาเข้าสู่ระบบ Google เพื่อดึงรายชื่อและส่งข้อความ LINE OA
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    ระบบจะยืนยันตัวตนเจ้าหน้าที่ก่อนเข้าถึงข้อมูลลูกค้าและสั่งส่งข้อความผ่าน LINE OA
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void signInWithGoogle()}
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}</span>
              </button>
            </div>
          )}

          {/* Linked / Selected LINE Recipient or Group Banner */}
          {hasSendContext && effectiveTargetId && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/35 p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                {effectiveTargetPictureUrl ? (
                  <img
                    src={effectiveTargetPictureUrl}
                    alt={effectiveTargetDisplayName}
                    loading="lazy"
                    decoding="async"
                    className="w-10 h-10 rounded-full object-cover border-2 border-[#06C755] shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[#06C755] text-white flex items-center justify-center font-black text-sm shrink-0">
                    {targetMode === 'group' ? <Users className="w-5 h-5" /> : 'L'}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-black text-slate-900 dark:text-white min-w-0 truncate">
                      {effectiveTargetDisplayName}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-white text-[9.5px] font-bold shrink-0 ${
                        targetMode === 'group' ? 'bg-sky-600' : 'bg-emerald-600'
                      }`}
                    >
                      {targetMode === 'group'
                        ? 'กลุ่มงาน'
                        : caseRecord?.lineUserId === effectiveLineUserId
                        ? 'ผูกแล้ว'
                        : 'ผู้รับที่เลือก'}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                    {targetMode === 'group' && activeGroupRecord ? (
                      <>
                        {activeGroupRecord.customAlias && activeGroupRecord.groupName
                          ? `${activeGroupRecord.groupName} · `
                          : ''}
                        {activeGroupRecord.isJoined ? 'อยู่ในกลุ่ม' : 'บอทไม่อยู่ในกลุ่ม'}
                        {activeGroupRecord.memberCount !== undefined
                          ? ` · ${activeGroupRecord.memberCount} คน`
                          : ''}
                      </>
                    ) : (
                      <span className="font-mono">
                        ID: {maskLineUserId(effectiveLineUserId)}
                        {caseRecord?.lineLastNotifiedAt && caseRecord?.lineUserId === effectiveLineUserId
                          ? ` · ส่งล่าสุด ${formatRelativeThaiTime(caseRecord.lineLastNotifiedAt)}`
                          : ''}
                      </span>
                    )}
                  </div>
                  {targetMode === 'user' &&
                    caseRecord?.lineLastNotifySummary &&
                    caseRecord?.lineUserId === effectiveLineUserId && (
                      <div className="text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300 truncate">
                        ล่าสุด: {caseRecord.lineLastNotifySummary}
                      </div>
                    )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                {activeTab === 'link' && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setActiveTab('send');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-[#06C755] hover:bg-emerald-600 text-white font-extrabold text-[11px] inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                  >
                    <Send className="w-3 h-3" />
                    <span>ไปหน้าส่งข้อความ</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setActiveTab('link');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-[11px] cursor-pointer"
                >
                  {targetMode === 'group' ? 'เปลี่ยนกลุ่ม' : 'เปลี่ยนผู้ติดต่อ'}
                </button>
                {targetMode === 'group' ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setSelectedGroupTarget(null);
                      setActiveTab('link');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    title="ล้างกลุ่มที่เลือก"
                  >
                    <Unlink className="w-3 h-3" />
                    <span>ล้าง</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleUnlinkCase}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    title={caseRecord ? 'ยกเลิกการผูก LINE OA กับเคสนี้' : 'ล้างผู้รับที่เลือก'}
                  >
                    <Unlink className="w-3 h-3" />
                    <span>{caseRecord ? 'ยกเลิกผูก' : 'ล้าง'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Mode Tabs (when a case or quote is active) */}
          {hasSendContext && (
            <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setActiveTab('link');
                }}
                className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === 'link'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>
                  {targetMode === 'group'
                    ? `เลือกกลุ่มงาน (${joinedGroups.length})`
                    : caseRecord
                    ? `เลือก/ผูกบัญชี LINE (${unlinkedContacts.length})`
                    : `เลือกผู้รับ LINE (${unlinkedContacts.length})`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setActiveTab('send');
                }}
                className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === 'send'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>{quoteDetails ? 'ส่งการ์ด LINE Flex' : 'ส่งแจ้งเตือนเข้า LINE OA'}</span>
              </button>
            </div>
          )}

          {/* TAB 1: LINK / CONTACTS & WORK GROUPS LIST */}
          {(!hasSendContext || activeTab === 'link') && (
            <div className="space-y-3">
              {/* Top Audience Switcher: 1:1 Customers vs Work Groups */}
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setTargetMode('user');
                  }}
                  className={`min-h-[44px] py-2 px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer tabular-nums ${
                    targetMode === 'user'
                      ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>ลูกค้า 1:1 ({allHubContacts.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setTargetMode('group');
                  }}
                  className={`min-h-[44px] py-2 px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer tabular-nums ${
                    targetMode === 'group'
                      ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>กลุ่มงาน ({groups.length})</span>
                </button>
              </div>

              {targetMode === 'group' ? (
                <div className="space-y-3">
                  {/* Group Search & Refresh */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <div className="relative flex-1 min-w-[180px]">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={groupSearch}
                        onChange={(e) => setGroupSearch(e.target.value)}
                        placeholder="ค้นหาชื่อกลุ่มงาน, ชื่อเล่น หรือ Group ID..."
                        className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isLoadingGroups}
                      onClick={() => {
                        triggerHaptic('light');
                        void loadServerData();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-sky-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isLoadingGroups ? 'animate-spin text-sky-600' : ''}`}
                      />
                      <span>รีเฟรช</span>
                    </button>
                  </div>

                  {groupsError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{groupsError}</span>
                    </div>
                  )}

                  {!user ? (
                    <div className="p-6 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                      กรุณาเข้าสู่ระบบ Google ด้านบนเพื่อดูรายชื่อกลุ่มงาน LINE OA
                    </div>
                  ) : isLoadingGroups && groups.length === 0 ? (
                    <div className="p-6 text-center rounded-2xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      กำลังโหลดรายชื่อกลุ่มงานจาก Webhook...
                    </div>
                  ) : filteredGroups.length === 0 ? (
                    groups.length === 0 ? (
                      <div className="p-4 rounded-2xl border border-sky-200/80 dark:border-sky-800/70 bg-sky-50/65 dark:bg-sky-950/30 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-xs font-extrabold text-slate-900 dark:text-white">
                              วิธีเชื่อมบอท LINE OA เข้ากลุ่มงานเฉพาะ (3 ขั้นตอน)
                            </h4>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                              ระบบแยกกลุ่มงานทีมงาน/ดีลเลอร์ออกจากรายชื่อลูกค้า 1:1 โดยอัตโนมัติ
                            </p>
                          </div>
                        </div>
                        <ol className="list-decimal list-inside space-y-1.5 text-[11px] text-slate-700 dark:text-slate-200 leading-relaxed">
                          <li>
                            เข้า <strong>LINE Official Account Manager &gt; ตั้งค่า &gt; ตั้งค่าการตอบกลับ</strong> แล้วเปิดสิทธิ์{' '}
                            <strong>&ldquo;อนุญาตให้บัญชีเข้าร่วมกลุ่มได้&rdquo;</strong>
                          </li>
                          <li>
                            เชิญบอท LINE OA เข้ากลุ่มไลน์ทีมงาน (เช่น กลุ่มอนุมัติ DV / กลุ่มดีลเลอร์) แล้วลองพิมพ์ข้อความในกลุ่ม 1 ครั้ง
                          </li>
                          <li>
                            กดปุ่ม <strong>รีเฟรช</strong> ด้านบน — กลุ่มจะปรากฏที่นี่อัตโนมัติพร้อมตั้งชื่อเล่นและส่งการ์ดเข้ากลุ่มได้ทันที
                          </li>
                        </ol>
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={handleCopyWebhook}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-700 text-sky-700 dark:text-sky-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedWebhook ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedWebhook ? 'คัดลอก Webhook URL แล้ว' : 'คัดลอก Webhook URL'}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-5 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                        ไม่พบกลุ่มงานที่ตรงกับคำค้นหา
                      </div>
                    )
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto overscroll-contain pr-1 [contain:layout_style]">
                      {filteredGroups.map((g) => {
                        const isChosen = activeGroupRecord?.groupId === g.groupId;
                        const displayTitle = g.customAlias?.trim() || g.groupName;
                        const isEditingThis = editingAliasGroupId === g.groupId;
                        const metaParts = [
                          g.customAlias?.trim() ? g.groupName : '',
                          g.isJoined ? 'อยู่ในกลุ่ม' : 'บอทไม่อยู่ในกลุ่ม',
                          g.memberCount !== undefined ? `${g.memberCount} คน` : '',
                          g.lastInteractionAt > 0 ? formatRelativeThaiTime(g.lastInteractionAt) : '',
                        ].filter(Boolean);

                        return (
                          <div
                            key={g.groupId}
                            className={`p-2.5 rounded-2xl border space-y-2 transition-colors ${
                              isChosen
                                ? 'bg-sky-50/80 dark:bg-sky-950/35 border-sky-300 dark:border-sky-700/80'
                                : 'bg-white dark:bg-slate-800/70 border-slate-200/90 dark:border-slate-700/80 hover:border-sky-300 dark:hover:border-sky-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2.5">
                              <div
                                onClick={
                                  hasSendContext && g.isJoined && !isEditingThis
                                    ? () => handleSelectWorkGroup(g)
                                    : undefined
                                }
                                className={`flex items-center gap-2.5 min-w-0 flex-1 ${
                                  hasSendContext && g.isJoined && !isEditingThis ? 'cursor-pointer' : ''
                                }`}
                              >
                                {g.pictureUrl ? (
                                  <img
                                    src={g.pictureUrl}
                                    alt={displayTitle}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                                    <Users className="w-5 h-5" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                                    {displayTitle}
                                  </div>
                                  <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                    {metaParts.join(' · ')}
                                  </div>
                                  {g.lastMessageText && (
                                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                                      {g.lastMessageText}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {hasSendContext && (
                                  <button
                                    type="button"
                                    disabled={!g.isJoined}
                                    onClick={() => handleSelectWorkGroup(g)}
                                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                                      isChosen
                                        ? 'bg-sky-600 hover:bg-sky-700 text-white'
                                        : 'bg-[#06C755] hover:bg-emerald-600 text-white shadow-2xs'
                                    }`}
                                  >
                                    {isChosen ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        <span>เลือกแล้ว · ส่งเลย</span>
                                      </>
                                    ) : (
                                      <span>เลือกกลุ่มนี้</span>
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditingThis) {
                                      setEditingAliasGroupId(null);
                                      setAliasDraft('');
                                    } else {
                                      setEditingAliasGroupId(g.groupId);
                                      setAliasDraft(g.customAlias || g.groupName);
                                    }
                                  }}
                                  className="p-2 rounded-xl text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/50 cursor-pointer transition-colors"
                                  title="ตั้ง/แก้ไขชื่อเล่นกลุ่ม"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {g.sourceType === 'group' && (
                                  <button
                                    type="button"
                                    disabled={refreshingGroupId === g.groupId}
                                    onClick={() => void handleRefreshGroupSummary(g.groupId)}
                                    className="p-2 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 cursor-pointer transition-colors disabled:opacity-50"
                                    title="อัปเดตชื่อกลุ่มและจำนวนสมาชิกจาก LINE"
                                  >
                                    <RefreshCw
                                      className={`w-3.5 h-3.5 ${
                                        refreshingGroupId === g.groupId ? 'animate-spin text-emerald-600' : ''
                                      }`}
                                    />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteGroup(g.groupId, displayTitle)}
                                  className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer transition-colors"
                                  title="ลบกลุ่มงานนี้ออกจากรายการ"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {isEditingThis && (
                              <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70">
                                <input
                                  type="text"
                                  value={aliasDraft}
                                  onChange={(e) => setAliasDraft(e.target.value)}
                                  placeholder="ตั้งชื่อเล่นกลุ่ม (เว้นว่างเพื่อใช้ชื่อ LINE เดิม)"
                                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-sky-500"
                                />
                                <button
                                  type="button"
                                  disabled={isSavingAlias}
                                  onClick={() => void handleSaveGroupAlias(g.groupId)}
                                  className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {isSavingAlias ? 'บันทึก...' : 'บันทึก'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAliasGroupId(null);
                                    setAliasDraft('');
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                                >
                                  ยกเลิก
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Collapsible Manual Group ID Input */}
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowManualGroupLookup((v) => !v)}
                      className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/50"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        <span>เพิ่มกลุ่มด้วย Group ID (C... / R...) ด้วยตนเอง</span>
                      </span>
                      {showManualGroupLookup ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {showManualGroupLookup && (
                      <form
                        onSubmit={handleManualGroupLookupAndAdd}
                        className="p-3 pt-1.5 space-y-2 border-t border-slate-200/70 dark:border-slate-700/70"
                      >
                        <input
                          type="text"
                          value={manualGroupId}
                          onChange={(e) => setManualGroupId(e.target.value)}
                          placeholder="กรอก Group ID (เช่น C1234567890abcdef1234567890abcdef)"
                          className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-sky-500"
                        />
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={manualGroupAlias}
                            onChange={(e) => setManualGroupAlias(e.target.value)}
                            placeholder="ชื่อเล่นกลุ่ม (ไม่บังคับ เช่น ทีมอนุมัติ DV)"
                            className="flex-1 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-900 dark:text-white outline-none focus:border-sky-500"
                          />
                          <button
                            type="submit"
                            disabled={!user || isLookingUpGroup || !manualGroupId.trim()}
                            className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-bold text-[11px] cursor-pointer shrink-0"
                          >
                            {isLookingUpGroup ? 'กำลังดึง...' : 'เพิ่มกลุ่ม'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              ) : (
                <>
              {/* Search & Refresh Row */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="ค้นหาชื่อโปรไฟล์ LINE, ข้อความล่าสุด หรือ User ID..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  {user && status?.configured && (
                    <button
                      type="button"
                      disabled={isSyncingFollowers || isLoadingContacts}
                      onClick={() => void handleSyncFollowersFromLine()}
                      title="ดึงรายชื่อผู้ติดตามจาก LINE Messaging API (สำหรับ OA ที่ยืนยันตัวตนแล้ว)"
                      className="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800/80 text-xs font-bold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Users className={`w-3.5 h-3.5 ${isSyncingFollowers ? 'animate-pulse' : ''}`} />
                      <span>{isSyncingFollowers ? 'กำลังซิงค์...' : 'ซิงค์ผู้ติดตาม'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isLoadingContacts}
                    onClick={() => {
                      triggerHaptic('light');
                      void loadServerData();
                    }}
                    className="px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingContacts ? 'animate-spin text-emerald-600' : ''}`} />
                    <span>รีเฟรช</span>
                  </button>
                </div>
              </div>

              {followersSyncNote && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 text-[11px] font-medium leading-relaxed flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>{followersSyncNote}</span>
                </div>
              )}

              {contactsError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{contactsError}</span>
                </div>
              )}

              {/* Webhook Hub Filter Toggle (Unlinked / All / Linked) */}
              {!hasSendContext && (
                <div className="grid grid-cols-3 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setHubFilterMode('unlinked');
                    }}
                    className={`py-2 px-2 rounded-xl text-[11px] font-extrabold inline-flex items-center justify-center gap-1 transition-all cursor-pointer tabular-nums ${
                      hubFilterMode === 'unlinked'
                        ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>ยังไม่ผูก ({unlinkedContacts.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setHubFilterMode('all');
                    }}
                    className={`py-2 px-2 rounded-xl text-[11px] font-extrabold inline-flex items-center justify-center gap-1 transition-all cursor-pointer tabular-nums ${
                      hubFilterMode === 'all'
                        ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>ทั้งหมด ({allHubContacts.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setHubFilterMode('linked');
                    }}
                    className={`py-2 px-2 rounded-xl text-[11px] font-extrabold inline-flex items-center justify-center gap-1 transition-all cursor-pointer tabular-nums ${
                      hubFilterMode === 'linked'
                        ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>ผูกแล้ว ({linkedContacts.length})</span>
                  </button>
                </div>
              )}

              {hasSendContext && hiddenLinkedCount > 0 && unlinkedContacts.length > 0 && (
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-0.5 tabular-nums">
                  แสดงเฉพาะบัญชีที่ยังไม่ได้ผูกกับเคส ({unlinkedContacts.length} ราย · ซ่อนที่ผูกแล้ว{' '}
                  {hiddenLinkedCount} รายเพื่อป้องกันการผูกซ้ำ)
                </p>
              )}

              {/* Contact List */}
              {!user ? (
                <div className="p-6 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                  กรุณาเข้าสู่ระบบ Google ด้านบนเพื่อดูรายชื่อลูกค้าที่ทักเข้ามาใน LINE OA
                </div>
              ) : isLoadingContacts && contacts.length === 0 && linkedContacts.length === 0 ? (
                <div className="p-6 text-center rounded-2xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  กำลังโหลดรายชื่อผู้ติดต่อจาก Webhook...
                </div>
              ) : filteredContacts.length === 0 ? (
                <div className="p-5 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 space-y-1.5">
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    {baseVisibleContacts.length === 0
                      ? activeHubMode === 'linked'
                        ? 'ยังไม่มีบัญชี LINE ที่ผูกกับเคส'
                        : activeHubMode === 'unlinked' && hiddenLinkedCount > 0
                        ? 'ลูกค้าที่ทักเข้ามาทั้งหมดถูกผูกกับเคสเรียบร้อยแล้ว'
                        : 'ยังไม่มีรายชื่อลูกค้าที่ทักเข้ามาผ่าน Webhook'
                      : 'ไม่พบรายชื่อที่ตรงกับคำค้นหา'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {baseVisibleContacts.length === 0 && activeHubMode === 'unlinked' && hiddenLinkedCount > 0
                      ? !hasSendContext
                        ? `ซ่อนรายชื่อที่ผูกบัญชีแล้ว ${hiddenLinkedCount} รายไว้ (แตะปุ่ม "ทั้งหมด" หรือ "ผูกแล้ว" ด้านบนเพื่อตรวจสอบรายชื่อทั้งหมดได้)`
                        : `ซ่อนรายชื่อที่ผูกบัญชีแล้ว ${hiddenLinkedCount} รายเพื่อป้องกันการผูกซ้ำ (หากยกเลิกการผูกในเคสเดิม รายชื่อจะกลับมาแสดงที่นี่อีกครั้ง)`
                      : 'เมื่อตั้งค่า Webhook เสร็จแล้ว ให้ลูกค้าแอดเพื่อนหรือส่งข้อความเข้ามาที่ LINE OA รายชื่อจะแสดงที่นี่โดยอัตโนมัติ'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto overscroll-contain pr-1 [contain:layout_style]">
                  {visibleContacts.map((c) => {
                    const isLinkedToThis = effectiveLineUserId === c.userId;
                    const linkedCase = linkedLineCaseMap.get(c.userId);
                    const linkedCustomerName = linkedCase ? getCustomerDisplayName(linkedCase) : '';
                    const isOnServerCache = serverContactIdSet.has(c.userId);
                    return (
                      <div
                        key={c.userId}
                        className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 transition-colors ${
                          isLinkedToThis || linkedCase
                            ? 'bg-emerald-50/75 dark:bg-emerald-950/35 border-emerald-300/90 dark:border-emerald-700/80'
                            : 'bg-white dark:bg-slate-800/70 border-slate-200/90 dark:border-slate-700/80 hover:border-emerald-300 dark:hover:border-emerald-700'
                        }`}
                      >
                        <div
                          onClick={hasSendContext ? () => handleSelectOrLinkContact(c) : undefined}
                          className={`flex items-center gap-2.5 min-w-0 flex-1 ${
                            hasSendContext ? 'cursor-pointer' : ''
                          }`}
                        >
                          {c.pictureUrl ? (
                            <img
                              src={c.pictureUrl}
                              alt={c.displayName}
                              loading="lazy"
                              decoding="async"
                              className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-black text-sm shrink-0">
                              {c.displayName.charAt(0) || 'L'}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span className="text-xs font-extrabold text-slate-900 dark:text-white max-w-full truncate">
                                {c.displayName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-bold shrink-0 ${
                                  c.isFollowing
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                                    : 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                                }`}
                              >
                                {c.isFollowing ? 'ติดตามอยู่' : 'บล็อก/เลิกติดตาม'}
                              </span>
                              {!hasSendContext && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-bold inline-flex items-center gap-0.5 shrink-0 ${
                                    linkedCase
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
                                  }`}
                                >
                                  {linkedCase ? (
                                    <>
                                      <CheckCircle2 className="w-2.5 h-2.5" />
                                      <span>ผูกแล้ว</span>
                                    </>
                                  ) : (
                                    <span>ยังไม่ผูก</span>
                                  )}
                                </span>
                              )}
                              {c.lastInteractionAt > 0 && (
                                <span className="text-[10px] text-slate-400 shrink-0">
                                  {formatRelativeThaiTime(c.lastInteractionAt)}
                                </span>
                              )}
                            </div>
                            {linkedCase && !hasSendContext && (
                              <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
                                เคส: {linkedCustomerName}
                                {linkedCase.bikeModelName ? ` · ${linkedCase.bikeModelName}` : ''}
                              </p>
                            )}
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {c.lastMessageText || maskLineUserId(c.userId)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {hasSendContext && (
                            <button
                              type="button"
                              onClick={() => handleSelectOrLinkContact(c)}
                              className={`px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                isLinkedToThis
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-[#06C755] hover:bg-emerald-600 text-white shadow-2xs'
                              }`}
                            >
                              {isLinkedToThis ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>{caseRecord ? 'ผูกแล้ว · ส่งเลย' : 'เลือกแล้ว · ส่งเลย'}</span>
                                </>
                              ) : (
                                <>
                                  <Link2 className="w-3 h-3" />
                                  <span>{caseRecord ? 'ผูกกับเคสนี้' : 'เลือกส่งรายนี้'}</span>
                                </>
                              )}
                            </button>
                          )}
                          {isOnServerCache && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteContact(c.userId, c.displayName)}
                              className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer transition-colors"
                              title="ลบรายชื่อนี้ออกจากแคช"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {filteredContacts.length > visibleContacts.length && (
                    <button
                      type="button"
                      onClick={() => setVisibleContactLimit((prev) => prev + 40)}
                      className="w-full py-2 rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/70 hover:bg-emerald-100/80 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-extrabold cursor-pointer transition-colors"
                    >
                      แสดงรายชื่อเพิ่ม (เหลืออีก {filteredContacts.length - visibleContacts.length} ราย)
                    </button>
                  )}
                </div>
              )}

              <div
                className={`px-3 py-2.5 rounded-xl border text-[10.5px] leading-relaxed space-y-1 ${
                  status?.cloudDbStatus === 'permission_denied'
                    ? 'bg-amber-50/85 dark:bg-amber-950/40 border-amber-200/90 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
                    : 'bg-sky-50/75 dark:bg-sky-950/35 border-sky-200/80 dark:border-sky-800/60 text-sky-900 dark:text-sky-200'
                }`}
              >
                {status?.cloudDbStatus === 'permission_denied' ? (
                  <p>
                    ⚠️ <strong>รอเปิดสิทธิ์ Cloud DB (Firestore):</strong> ขณะนี้เซิร์ฟเวอร์บันทึก Webhook ลงแคชชั่วคราวได้แล้ว แต่ยังรอสิทธิ์{' '}
                    <code className="font-mono font-bold">roles/datastore.user</code> ใน Google Cloud IAM เพื่อให้ลูกค้าที่ทักเข้ามาตอนปิดแอปถูกบันทึกลง Cloud ถาวรทันทีครับ
                  </p>
                ) : status?.cloudDbStatus === 'connected' ? (
                  <p>
                    ☁️ <strong>ระบบบันทึก Cloud อัตโนมัติพร้อมทำงาน:</strong> เมื่อลูกค้าแอดเพื่อนหรือทัก LINE OA (แม้ขณะปิดหน้าเว็บ) เซิร์ฟเวอร์จะบันทึกลง Cloud Firestore และซิงค์ขึ้นมาให้ผูกเคสได้ทันทีครับ
                  </p>
                ) : (
                  <p>
                    💡 <strong>ระบบสำรองรายชื่อ (Cloud Sync):</strong> เมื่อแอปเปิดอยู่ ระบบจะซิงค์รายชื่อที่รับผ่าน Webhook ขึ้น Google Cloud Sync ให้อัตโนมัติแม้ยังไม่ผูกเคสครับ
                  </p>
                )}
                <p>
                  • หากไม่มีรายชื่อขึ้น: ตรวจสอบว่า Webhook URL ใน LINE Developers Console ชี้มาที่ลิงก์หลักหลัง Publish ({isPreviewHost ? 'ตอนนี้คุณเปิดในโหมด Preview — ควรใช้ลิงก์ Publish เป็น Webhook หลัก' : 'ลิงก์ปัจจุบันนี้'}) และให้ลูกค้าส่งข้อความหรือสติกเกอร์มาใหม่อีก 1 ครั้ง (หรือกดปุ่ม &quot;ซิงค์ผู้ติดตาม&quot; สำหรับ OA ที่รับรองแล้ว) ครับ
                  {getLastFollowersApiSupported() === false
                    ? ' (OA บัญชีทั่วไปจะดึงรายชื่อย้อนหลังอัตโนมัติไม่ได้ ต้องรับจากแชท/แอดเพื่อนใหม่)'
                    : ''}
                </p>
              </div>

              {/* Collapsible Manual User ID Input */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowManualLookup((v) => !v)}
                  className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/50"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>ผูกด้วย LINE User ID (U...) ด้วยตนเอง</span>
                  </span>
                  {showManualLookup ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showManualLookup && (
                  <form
                    onSubmit={handleManualLookupAndAdd}
                    className="p-3 pt-1 flex items-center gap-2 border-t border-slate-200/70 dark:border-slate-700/70"
                  >
                    <input
                      type="text"
                      value={manualUserId}
                      onChange={(e) => setManualUserId(e.target.value)}
                      placeholder="เช่น U1234567890abcdef1234567890abcdef"
                      className="flex-1 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-sky-500"
                    />
                    <button
                      type="submit"
                      disabled={!user || isLookingUpManual || !manualUserId.trim()}
                      className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-bold text-[11px] cursor-pointer shrink-0"
                    >
                      {isLookingUpManual
                        ? 'กำลังดึง...'
                        : caseRecord
                        ? 'ดึงและผูกเคส'
                        : quoteDetails
                        ? 'ดึงและเลือกส่ง'
                        : 'ดึงโปรไฟล์'}
                    </button>
                  </form>
                )}
              </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: COMPOSE & SEND MESSAGE */}
          {hasSendContext && activeTab === 'send' && (
            <div className="space-y-3.5">
              {/* Destination Toggle at Send Time */}
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setTargetMode('user');
                    setSendError('');
                  }}
                  className={`min-h-[44px] py-2 px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    targetMode === 'user'
                      ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>ส่งให้ลูกค้า 1:1</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setTargetMode('group');
                    setSendError('');
                    if (!selectedGroupTarget && joinedGroups.length === 1) {
                      setSelectedGroupTarget(joinedGroups[0]);
                    }
                  }}
                  className={`min-h-[44px] py-2 px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer tabular-nums ${
                    targetMode === 'group'
                      ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>ส่งเข้ากลุ่มงาน ({joinedGroups.length})</span>
                </button>
              </div>

              {/* Group quick selector / PDPA guard when sending to a work group */}
              {targetMode === 'group' && (
                <div className="p-3 rounded-2xl bg-sky-50/75 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/60 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-sky-900 dark:text-sky-200">
                      กลุ่มงานปลายทาง
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('link')}
                      className="text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer"
                    >
                      จัดการ / ค้นหากลุ่ม
                    </button>
                  </div>
                  {joinedGroups.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {joinedGroups.slice(0, 8).map((g) => {
                        const isPicked = activeGroupRecord?.groupId === g.groupId;
                        return (
                          <button
                            key={g.groupId}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setSelectedGroupTarget(g);
                              setSendError('');
                            }}
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                              isPicked
                                ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-sky-200 dark:border-sky-800/70 hover:bg-sky-100/70'
                            }`}
                          >
                            {g.customAlias?.trim() || g.groupName}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  <label className="flex items-center gap-2 pt-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hideCustomerPhone}
                      onChange={(e) => setHideCustomerPhone(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <Shield className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>ซ่อนเบอร์โทรลูกค้าก่อนส่งเข้ากลุ่ม (PDPA)</span>
                  </label>
                </div>
              )}

              {!effectiveTargetId ? (
                <div className="p-5 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/35 text-center space-y-2.5">
                  <p className="text-xs font-extrabold text-amber-900 dark:text-amber-200">
                    {targetMode === 'group'
                      ? 'ยังไม่ได้เลือกกลุ่มงาน LINE OA ปลายทาง'
                      : caseRecord
                      ? 'เคสนี้ยังไม่ได้ผูกบัญชี LINE OA ของลูกค้า'
                      : 'กรุณาเลือกลูกค้า LINE OA ที่ต้องการส่งสรุปค่างวด'}
                  </p>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                    {targetMode === 'group'
                      ? 'กรุณาเชิญบอทเข้ากลุ่มงาน หรือเลือกกลุ่มจากแท็บ "กลุ่มงาน" ก่อนส่งข้อความ'
                      : 'กรุณาเลือกผู้ติดต่อ LINE OA ของลูกค้าก่อน จึงจะสามารถส่งข้อความเข้า LINE OA ได้'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('link')}
                    className="px-4 py-2 rounded-xl bg-[#06C755] hover:bg-emerald-600 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    {targetMode === 'group' ? <Users className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                    <span>{targetMode === 'group' ? 'ไปเลือกกลุ่มงาน LINE OA' : 'ไปเลือกบัญชี LINE OA'}</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Message Type Selector */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                      เลือกรูปแบบข้อความ
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {(
                        (quoteDetails && !caseRecord
                          ? [
                              { id: 'installment_quote', label: 'สรุปค่างวด (Flex)' },
                              { id: 'custom', label: 'ข้อความทั่วไป' },
                            ]
                          : [
                              { id: 'installment_quote', label: 'สรุปค่างวด' },
                              { id: 'payment_reminder', label: 'แจ้งเตือนค่างวด' },
                              { id: 'approval', label: 'แจ้งผลอนุมัติ' },
                              { id: 'rejection', label: 'แจ้งผลไม่ผ่าน' },
                              { id: 'delivery', label: 'แจ้งนัดรับรถ/งวดแรก' },
                              { id: 'overdue_notice', label: 'แจ้งเกินกำหนดชำระ' },
                              ...(currentDetails.dvTopics?.length || messageType === 'dv_request'
                                ? [{ id: 'dv_request', label: 'ขออนุมัติเคส DV' }]
                                : []),
                            ]) as { id: LineNotifyType; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            setMessageType(opt.id);
                            if (opt.id === 'rejection' && !rejectionReason.trim()) {
                              setRejectionReason(REJECTION_REASON_PRESETS[0].text);
                              setRejectionOutcome(REJECTION_REASON_PRESETS[0].outcome);
                            }
                            if (opt.id === 'overdue_notice') {
                              setIsOverdue(true);
                              if (caseRecord) {
                                const todayIso = getLocalTodayDateStr();
                                const slots = getNineInstallmentSchedule(caseRecord);
                                const currentSlot = slots.find(
                                  (s) => s.installmentNo === installmentNo
                                );
                                const firstOverdueSlot = slots.find(
                                  (s) =>
                                    s.status !== 'paid' &&
                                    (s.status === 'unpaid' || s.isoDate < todayIso)
                                );
                                const targetSlot =
                                  currentSlot &&
                                  currentSlot.status !== 'paid' &&
                                  (currentSlot.status === 'unpaid' ||
                                    currentSlot.isoDate < todayIso)
                                    ? currentSlot
                                    : firstOverdueSlot || currentSlot;
                                if (targetSlot) {
                                  setInstallmentNo(targetSlot.installmentNo);
                                  setDueDateText(targetSlot.formattedFull);
                                  setOverdueDays(
                                    computeOverdueDaysFromIso(targetSlot.isoDate, todayIso)
                                  );
                                }
                              }
                            }
                            setSendAsFlex(opt.id !== 'custom');
                            setHasEditedCustomText(false);
                            setSendError('');
                          }}
                          className={`px-2.5 py-2 rounded-xl text-[11px] font-extrabold border transition-all cursor-pointer ${
                            messageType === opt.id
                              ? opt.id === 'rejection' || opt.id === 'overdue_notice'
                                ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                                : 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Payment Reminder / Overdue Notice Installment Selector */}
                  {(messageType === 'payment_reminder' || messageType === 'overdue_notice') && (
                    <div
                      className={`p-2.5 sm:p-3 rounded-2xl border space-y-2.5 ${
                        messageType === 'overdue_notice'
                          ? 'bg-rose-50/75 dark:bg-rose-950/25 border-rose-200/80 dark:border-rose-800/60'
                          : 'bg-slate-50/90 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-700/80'
                      }`}
                    >
                      {scheduleSlots.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 min-w-0">
                              <CalendarClock
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  messageType === 'overdue_notice'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-sky-600 dark:text-sky-400'
                                }`}
                              />
                              <MarqueeText>
                                {messageType === 'overdue_notice'
                                  ? 'เลือกงวดที่เกินกำหนดชำระ (งวด 1–9)'
                                  : 'เลือกงวดที่ต้องการแจ้งเตือน (งวด 1–9)'}
                              </MarqueeText>
                            </span>
                            <span className="text-[9.5px] font-bold text-slate-400 dark:text-slate-500 shrink-0 whitespace-nowrap tabular-nums">
                              ✓ จ่าย · ! ค้าง
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                            {(() => {
                              const todayIso = getLocalTodayDateStr();
                              return scheduleSlots.map((slot) => {
                                const selected = installmentNo === slot.installmentNo;
                                const slotOverdue =
                                  slot.status !== 'paid' &&
                                  (slot.status === 'unpaid' || slot.isoDate < todayIso);
                                return (
                                  <button
                                    key={slot.installmentNo}
                                    type="button"
                                    onClick={() => handleSelectScheduleSlot(slot.installmentNo)}
                                    className={`px-2 py-1.5 rounded-xl border text-left transition-all duration-150 cursor-pointer active:scale-[0.97] min-w-0 ${
                                      selected
                                        ? messageType === 'overdue_notice'
                                          ? 'bg-gradient-to-br from-rose-600 to-rose-700 text-white border-rose-600 shadow-sm shadow-rose-600/25 ring-2 ring-rose-400/35'
                                          : 'bg-gradient-to-br from-sky-600 to-sky-700 text-white border-sky-600 shadow-sm shadow-sky-600/25 ring-2 ring-sky-400/35'
                                        : slot.status === 'paid'
                                        ? 'bg-emerald-50/90 hover:bg-emerald-100/80 text-emerald-800 border-emerald-200/90 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800/80'
                                        : slotOverdue
                                        ? 'bg-rose-50/90 hover:bg-rose-100/80 text-rose-800 border-rose-200/90 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800/80'
                                        : 'bg-white hover:bg-sky-50/60 text-slate-800 border-slate-200/90 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-100 dark:border-slate-700/80'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-[11px] font-black leading-tight tabular-nums whitespace-nowrap">
                                        งวด {slot.installmentNo}
                                      </span>
                                      {slot.status === 'paid' ? (
                                        <span
                                          className={`text-[10px] font-black leading-none px-1 py-0.5 rounded ${
                                            selected
                                              ? 'bg-white/20 text-white'
                                              : 'bg-emerald-100 dark:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300'
                                          }`}
                                        >
                                          ✓
                                        </span>
                                      ) : slotOverdue ? (
                                        <span
                                          className={`text-[10px] font-black leading-none px-1.5 py-0.5 rounded ${
                                            selected
                                              ? 'bg-white/25 text-white'
                                              : 'bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-300'
                                          }`}
                                        >
                                          !
                                        </span>
                                      ) : null}
                                    </div>
                                    <div
                                      className={`mt-0.5 text-[10px] font-semibold leading-tight tabular-nums ${
                                        selected
                                          ? messageType === 'overdue_notice'
                                            ? 'text-rose-100'
                                            : 'text-sky-100'
                                          : slot.status === 'paid'
                                          ? 'text-emerald-700/85 dark:text-emerald-300/85'
                                          : slotOverdue
                                          ? 'text-rose-700/85 dark:text-rose-300/85'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      <MarqueeText>{slot.formattedShort}</MarqueeText>
                                    </div>
                                  </button>
                                );
                              });
                            })()}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-12 gap-2">
                        <div className="col-span-4 sm:col-span-3">
                          <label className="block text-[10.5px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            งวดที่
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={currentDetails.totalTerms || 72}
                            value={installmentNo}
                            onChange={(e) => {
                              setInstallmentNo(Math.max(1, Number(e.target.value) || 1));
                              setHasEditedCustomText(false);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-sky-500 tabular-nums"
                          />
                        </div>
                        <div className="col-span-8 sm:col-span-5">
                          <label className="block text-[10.5px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            วันครบกำหนดชำระ
                          </label>
                          <input
                            type="text"
                            value={dueDateText}
                            onChange={(e) => {
                              setDueDateText(e.target.value);
                              setHasEditedCustomText(false);
                            }}
                            placeholder="เช่น 2 ธ.ค. 2569"
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-sky-500"
                          />
                        </div>
                        <div className="col-span-12 sm:col-span-4 flex items-end">
                          {messageType === 'overdue_notice' ? (
                            <div className="w-full">
                              <label className="block text-[10.5px] font-bold text-rose-700 dark:text-rose-300 mb-1">
                                เกินกำหนด (วัน · เว้นว่างได้)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={999}
                                value={overdueDays > 0 ? overdueDays : ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setOverdueDays(raw ? Math.max(0, Math.round(Number(raw) || 0)) : 0);
                                  setHasEditedCustomText(false);
                                }}
                                placeholder="เช่น 5"
                                className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 text-xs font-bold text-rose-700 dark:text-rose-300 outline-none focus:border-rose-500 tabular-nums"
                              />
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setIsOverdue((v) => !v);
                                setHasEditedCustomText(false);
                              }}
                              className={`w-full py-1.5 px-2.5 rounded-xl border text-[11px] font-extrabold cursor-pointer transition-all ${
                                isOverdue
                                  ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {isOverdue ? 'สถานะ: ค้างชำระ (!)' : 'สถานะ: แจ้งเตือนปกติ'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Rejection Reason Selector (Manual Only, Polite & Constructive Presets) */}
                  {messageType === 'rejection' && (
                    <div className="p-3 rounded-2xl bg-rose-50/75 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/60 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-rose-900 dark:text-rose-200 leading-snug min-w-0">
                          เลือกเหตุผล / แนวทางแจ้งลูกค้าอย่างสุภาพ
                        </span>
                        <span className="text-[9.5px] font-bold px-2 py-0.5 rounded-md bg-rose-100/90 dark:bg-rose-900/50 text-rose-700 dark:text-rose-200 shrink-0 whitespace-nowrap">
                          ส่งเอง · ไม่อัตโนมัติ
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
                        {REJECTION_REASON_PRESETS.map((preset) => {
                          const isSelected = rejectionReason.trim() === preset.text;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                triggerHaptic('light');
                                setRejectionReason(preset.text);
                                setRejectionOutcome(preset.outcome);
                                setHasEditedCustomText(false);
                              }}
                              className={`px-2 py-2 sm:px-2.5 sm:py-1.5 rounded-xl sm:rounded-lg text-[10.5px] leading-tight font-bold border transition-all cursor-pointer text-center flex items-center justify-center ${
                                isSelected
                                  ? preset.outcome === 'pending'
                                    ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                                    : 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-rose-200/90 dark:border-rose-800/70 hover:bg-rose-100/70 dark:hover:bg-rose-900/40'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 shrink-0">
                          ผลการพิจารณา:
                        </span>
                        <div className="grid grid-cols-2 gap-1.5 flex-1 sm:flex-initial">
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setRejectionOutcome('rejected');
                              setHasEditedCustomText(false);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer text-center whitespace-nowrap ${
                              rejectionOutcome === 'rejected'
                                ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            ยังไม่ผ่านการอนุมัติ
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setRejectionOutcome('pending');
                              setHasEditedCustomText(false);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer text-center whitespace-nowrap ${
                              rejectionOutcome === 'pending'
                                ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            รอการพิจารณา
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 leading-snug min-w-0">
                            ข้อความเหตุผลและคำแนะนำที่จะส่งให้ลูกค้า (แก้ไขเพิ่มเติมได้)
                          </label>
                          {rejectionReason && (
                            <button
                              type="button"
                              onClick={() => {
                                setRejectionReason('');
                                setHasEditedCustomText(false);
                              }}
                              className="text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer shrink-0 whitespace-nowrap"
                            >
                              ล้างเหตุผล
                            </button>
                          )}
                        </div>
                        <textarea
                          rows={3}
                          value={rejectionReason}
                          onChange={(e) => {
                            setRejectionReason(e.target.value);
                            setHasEditedCustomText(false);
                          }}
                          placeholder="เลือกเหตุผลด้านบน หรือพิมพ์เหตุผลพร้อมคำแนะนำสุภาพ เช่น แนะนำเพิ่มเงินดาวน์ / ยื่นเอกสารรายได้เพิ่มเติม..."
                          className="w-full p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 text-xs font-medium text-slate-900 dark:text-white leading-relaxed outline-none focus:border-rose-500"
                        />
                      </div>
                    </div>
                  )}

                  {/* Model Code & Color Quick Fields (for Flex Card & Text) */}
                  {messageType !== 'custom' && (
                    <div className="px-3 py-2.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300">
                          รหัสรุ่นรถ (แสดงในการ์ด LINE)
                        </label>
                        <input
                          type="text"
                          value={modelCodeOverride}
                          onChange={(e) => {
                            setModelCodeOverride(e.target.value.toUpperCase());
                            setHasEditedCustomText(false);
                          }}
                          placeholder="เช่น NHX125S 2TH (เว้นว่างได้)"
                          className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300">
                          สีของตัวรถ (แสดงในการ์ด LINE)
                        </label>
                        <input
                          type="text"
                          value={bikeColorOverride}
                          onChange={(e) => {
                            setBikeColorOverride(e.target.value);
                            setHasEditedCustomText(false);
                          }}
                          placeholder="เช่น ขาว, ดำด้าน (เว้นว่างได้)"
                          className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-fuchsia-500"
                        />
                      </div>
                    </div>
                  )}

                  {/* Flex Card Toggle & Visual Preview */}
                  {messageType !== 'custom' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/60 text-xs">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <MarqueeText className="flex-1 min-w-0 font-bold text-emerald-900 dark:text-emerald-200">
                            {sendAsFlex
                              ? `ส่งเป็น การ์ด LINE Flex Message (${formatBaht(currentDetails.monthlyInstallment || 0)}/ด.)`
                              : 'ส่งเป็น ข้อความตัวอักษรธรรมดา'}
                          </MarqueeText>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSendAsFlex((v) => !v)}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-700 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer shrink-0"
                        >
                          {sendAsFlex ? 'เปลี่ยนเป็นข้อความล้วน' : 'ใช้การ์ด Flex'}
                        </button>
                      </div>

                      {sendAsFlex && (
                        (() => {
                          const customerName = currentDetails.customerName?.trim() || 'คุณลูกค้า';
                          const bikeModel = currentDetails.bikeModel?.trim() || 'รถจักรยานยนต์';
                          const bikeModelCode = currentDetails.bikeModelCode?.trim() || '';
                          const bikeColor = currentDetails.bikeColor?.trim() || '';
                          const monthlyVal = Math.round(currentDetails.monthlyInstallment || 0).toLocaleString('th-TH');
                          const totalTermsVal = Math.max(1, Math.round(currentDetails.totalTerms || 36));
                          const years = Math.floor(totalTermsVal / 12);
                          const remMonths = totalTermsVal % 12;
                          const termDurationLabel =
                            years > 0 && remMonths > 0
                              ? `${years} ปี ${remMonths} เดือน`
                              : years > 0
                              ? `${years} ปี`
                              : `${totalTermsVal} เดือน`;
                          const officerFooter = currentDetails.officerName
                            ? `เจ้าหน้าที่ผู้ดูแล: ${currentDetails.officerName}${
                                currentDetails.officerPhone ? ` (${currentDetails.officerPhone})` : ''
                              }`
                            : null;
                          const trimmedNote = customText.trim();

                          if (messageType === 'overdue_notice') {
                            const inst = Math.max(
                              1,
                              Math.round(installmentNo || currentDetails.installmentNo || 1)
                            );
                            const dueText =
                              dueDateText.trim() ||
                              currentDetails.dueDateText ||
                              currentDetails.firstDueDateText ||
                              'วันที่ 2 ของเดือน';
                            return (
                              <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                                <div className="p-4 bg-[#BE123C] text-white">
                                  <div className="text-[10px] font-bold text-[#FFE4E6]">
                                    NEXT CAPITAL · แจ้งเกินกำหนดชำระ
                                  </div>
                                  <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                                    แจ้งเตือนค่างวดเกินกำหนดชำระ
                                  </div>
                                </div>

                                <div className="p-4 bg-white space-y-2.5 text-xs tabular-nums">
                                  <div className="rounded-xl p-3 text-center border border-[#FECDD3] bg-[#FFF1F2]">
                                    <span className="text-[10.5px] font-bold text-[#9F1239] block">
                                      ค่างวดเกินกำหนดชำระ · งวดที่ {inst} / {totalTermsVal}
                                    </span>
                                    <span className="text-[20px] font-extrabold text-[#BE123C] block mt-0.5 leading-tight">
                                      ฿{monthlyVal} บาท
                                    </span>
                                    <span className="text-[11px] font-bold text-[#9F1239] block mt-0.5">
                                      กำหนดชำระ: {dueText}
                                    </span>
                                    {overdueDays > 0 && (
                                      <span className="text-[11px] font-extrabold text-[#BE123C] block mt-0.5">
                                        เกินกำหนดชำระ: {overdueDays} วัน
                                      </span>
                                    )}
                                  </div>

                                  <div className="border-t border-slate-100 pt-2 space-y-2">
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        คุณ{customerName}
                                      </span>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                      <span className="font-bold text-[#1E293B] text-right">
                                        {bikeModel}
                                      </span>
                                    </div>
                                    {bikeModelCode && (
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                        <span className="font-bold text-[#0F172A] text-right">
                                          {bikeModelCode}
                                        </span>
                                      </div>
                                    )}
                                    {bikeColor && (
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">สีรถ</span>
                                        <span className="font-bold text-[#0F172A] text-right">
                                          {bikeColor}
                                        </span>
                                      </div>
                                    )}
                                    {currentDetails.dealerName && (
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">ร้านตัวแทน</span>
                                        <span className="text-[#334155] text-right">
                                          {currentDetails.dealerName}
                                        </span>
                                      </div>
                                    )}
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">งวดที่ค้างชำระ</span>
                                      <span className="font-bold text-[#BE123C] text-right">
                                        งวดที่ {inst} / {totalTermsVal}
                                      </span>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">กำหนดชำระเดิม</span>
                                      <span className="font-bold text-[#1E293B] text-right">
                                        {dueText}
                                      </span>
                                    </div>
                                    {overdueDays > 0 && (
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">เกินกำหนดชำระ</span>
                                        <span className="font-bold text-[#BE123C] text-right">
                                          {overdueDays} วัน
                                        </span>
                                      </div>
                                    )}
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ยอดค่างวดต่อเดือน</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {monthlyVal} บาท
                                      </span>
                                    </div>
                                  </div>

                                  <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-[11px] text-[#334155] leading-relaxed">
                                    รบกวนดำเนินการชำระยอดค่างวดโดยเร็ว และส่งสลิปการโอนกลับทางแชทนี้ได้เลยครับ หากชำระแล้วต้องขออภัยมา ณ ที่นี้
                                  </div>

                                  {trimmedNote && (
                                    <div className="pt-2.5 mt-2.5 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {trimmedNote}
                                    </div>
                                  )}
                                </div>

                                <div className="px-3 py-3 text-center text-[10.5px] bg-[#FFF1F2] text-[#9F1239]">
                                  {officerFooter || 'สอบถามยอดหรือส่งสลิปการโอน ติดต่อทางแชทนี้ได้ทันทีครับ'}
                                </div>
                              </div>
                            );
                          }

                          if (messageType === 'payment_reminder') {
                            const inst = Math.max(1, Math.round(installmentNo || currentDetails.installmentNo || 1));
                            const dueText = dueDateText.trim() || currentDetails.dueDateText || 'วันที่ 2 ของเดือน';
                            return (
                              <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                                <div
                                  className={`p-4 text-white ${
                                    isOverdue ? 'bg-[#E11D48]' : 'bg-[#0284C7]'
                                  }`}
                                >
                                  <div className="text-[10px] font-bold text-[#E0F2FE]">
                                    NEXT CAPITAL · MOTOLEASE
                                  </div>
                                  <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                                    {isOverdue ? 'แจ้งเตือนค่างวดค้างชำระ' : 'แจ้งเตือนกำหนดชำระค่างวด'}
                                  </div>
                                </div>

                                <div className="p-4 bg-white space-y-2 text-xs tabular-nums">
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                                    <span className="font-bold text-[#0F172A] text-right">
                                      คุณ{customerName}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                    <span className="text-[#1E293B] text-right">
                                      {bikeModel}
                                    </span>
                                  </div>
                                  {bikeModelCode && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeModelCode}
                                      </span>
                                    </div>
                                  )}
                                  {bikeColor && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">สีรถ</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeColor}
                                      </span>
                                    </div>
                                  )}
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">งวดที่ชำระ</span>
                                    <span className="font-bold text-[#0369A1] text-right">
                                      งวดที่ {inst} / {totalTermsVal}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">วันครบกำหนด</span>
                                    <span
                                      className={`font-bold text-right ${
                                        isOverdue ? 'text-[#BE123C]' : 'text-[#0F172A]'
                                      }`}
                                    >
                                      {dueText}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ค่างวดต่อเดือน</span>
                                    <span className="font-bold text-[#047857] text-right">
                                      {monthlyVal} บาท
                                    </span>
                                  </div>

                                  {trimmedNote && (
                                    <div className="pt-2.5 mt-2.5 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {trimmedNote}
                                    </div>
                                  )}
                                </div>

                                <div className="px-3 py-3 text-center text-[10.5px] text-[#64748B] bg-[#F8FAFC]">
                                  {officerFooter || 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)'}
                                </div>
                              </div>
                            );
                          }

                          if (messageType === 'approval') {
                            const approvalFinanceNum =
                              currentDetails.vehicleFinanceAmount ?? currentDetails.financeAmount ?? 0;
                            return (
                              <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                                <div className="p-4 bg-[#059669] text-white">
                                  <div className="text-[10px] font-bold text-[#D1FAE5]">
                                    NEXT CAPITAL · แจ้งผลอนุมัติ
                                  </div>
                                  <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                                    ผ่านการอนุมัติสินเชื่อแล้ว
                                  </div>
                                </div>

                                <div className="p-4 bg-white space-y-2 text-xs tabular-nums">
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                                    <span className="font-bold text-[#0F172A] text-right">
                                      คุณ{customerName}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ผลการพิจารณา</span>
                                    <span className="font-bold text-[#059669] text-right">
                                      อนุมัติสินเชื่อแล้ว ✓
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                    <span className="font-bold text-[#1E293B] text-right">
                                      {bikeModel}
                                    </span>
                                  </div>
                                  {bikeModelCode && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeModelCode}
                                      </span>
                                    </div>
                                  )}
                                  {bikeColor && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">สีรถ</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeColor}
                                      </span>
                                    </div>
                                  )}
                                  {currentDetails.dealerName && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ร้านตัวแทน</span>
                                      <span className="text-[#334155] text-right">
                                        {currentDetails.dealerName}
                                      </span>
                                    </div>
                                  )}
                                  {currentDetails.downAmount !== undefined && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">เงินดาวน์</span>
                                      <span className="text-[#334155] text-right">
                                        {Math.round(currentDetails.downAmount || 0).toLocaleString('th-TH')} บาท
                                      </span>
                                    </div>
                                  )}
                                  {approvalFinanceNum > 0 && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ยอดจัดไฟแนนซ์</span>
                                      <span className="font-bold text-[#0369A1] text-right">
                                        {Math.round(approvalFinanceNum).toLocaleString('th-TH')} บาท
                                      </span>
                                    </div>
                                  )}
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ค่างวดต่อเดือน</span>
                                    <span className="font-bold text-[#047857] text-right">
                                      {monthlyVal} บาท ({totalTermsVal} งวด)
                                    </span>
                                  </div>
                                  {currentDetails.approvalDateText && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">วันที่อนุมัติ</span>
                                      <span className="text-[#475569] text-right">
                                        {currentDetails.approvalDateText}
                                      </span>
                                    </div>
                                  )}

                                  {trimmedNote && (
                                    <div className="pt-2.5 mt-2.5 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {trimmedNote}
                                    </div>
                                  )}
                                </div>

                                <div className="px-3 py-3 text-center text-[10.5px] bg-[#F0FDF4] text-[#166534]">
                                  {officerFooter || 'สามารถติดต่อร้านตัวแทนเพื่อนัดวันรับรถได้เลยครับ'}
                                </div>
                              </div>
                            );
                          }

                          if (messageType === 'rejection') {
                            const isPendingOutcome = rejectionOutcome === 'pending';
                            const reasonText =
                              rejectionReason.trim() ||
                              'ผลการตรวจสอบข้อมูลเครดิตยังไม่ผ่านเกณฑ์การพิจารณาของบริษัทในขณะนี้';
                            return (
                              <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                                <div className="p-4 bg-[#475569] text-white">
                                  <div className="text-[10px] font-bold text-[#E2E8F0]">
                                    NEXT CAPITAL · แจ้งผลการพิจารณา
                                  </div>
                                  <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                                    แจ้งผลการพิจารณาสินเชื่อ
                                  </div>
                                </div>

                                <div className="p-4 bg-white space-y-2 text-xs tabular-nums">
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                                    <span className="font-bold text-[#0F172A] text-right">
                                      คุณ{customerName}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ผลการพิจารณา</span>
                                    <span
                                      className={`font-bold text-right ${
                                        isPendingOutcome ? 'text-[#D97706]' : 'text-[#BE123C]'
                                      }`}
                                    >
                                      {isPendingOutcome ? 'รอการพิจารณา' : 'ยังไม่ผ่านการอนุมัติ'}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                    <span className="font-bold text-[#1E293B] text-right">
                                      {bikeModel}
                                    </span>
                                  </div>
                                  {bikeModelCode && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeModelCode}
                                      </span>
                                    </div>
                                  )}
                                  {bikeColor && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">สีรถ</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeColor}
                                      </span>
                                    </div>
                                  )}
                                  {currentDetails.dealerName && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ร้านตัวแทน</span>
                                      <span className="text-[#334155] text-right">
                                        {currentDetails.dealerName}
                                      </span>
                                    </div>
                                  )}

                                  <div
                                    className={`p-3 rounded-xl border space-y-1 mt-2 ${
                                      isPendingOutcome
                                        ? 'bg-[#FFFBEB] border-[#FDE68A]'
                                        : 'bg-[#FFF1F2] border-[#FECDD3]'
                                    }`}
                                  >
                                    <span
                                      className={`text-[10px] font-bold block ${
                                        isPendingOutcome ? 'text-[#B45309]' : 'text-[#9F1239]'
                                      }`}
                                    >
                                      เหตุผลประกอบการพิจารณา / แนวทางเพิ่มเติม
                                    </span>
                                    <p className="text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {reasonText}
                                    </p>
                                  </div>

                                  {trimmedNote && (
                                    <div className="pt-2.5 mt-2.5 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {trimmedNote}
                                    </div>
                                  )}
                                </div>

                                <div className="px-3 py-3 text-center text-[10.5px] bg-[#F8FAFC] text-[#475569]">
                                  {officerFooter ||
                                    'ขอขอบคุณที่ไว้วางใจ Next Capital หากต้องการปรึกษาแนวทางเพิ่มเติมทักแชทได้เลยครับ'}
                                </div>
                              </div>
                            );
                          }

                          if (messageType === 'delivery') {
                            const deliveryText = currentDetails.deliveryDateText?.trim() || '-';
                            const firstDueText = currentDetails.firstDueDateText?.trim() || 'วันที่ 2 ของเดือน';
                            return (
                              <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                                <div className="p-4 bg-[#0D9488] text-white">
                                  <div className="text-[10px] font-bold text-[#CCFBF1]">
                                    NEXT CAPITAL · ข้อมูลรับรถ
                                  </div>
                                  <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                                    สรุปวันรับรถและกำหนดชำระ
                                  </div>
                                </div>

                                <div className="p-4 bg-white space-y-2 text-xs tabular-nums">
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                                    <span className="font-bold text-[#0F172A] text-right">
                                      คุณ{customerName}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                    <span className="font-bold text-[#1E293B] text-right">
                                      {bikeModel}
                                    </span>
                                  </div>
                                  {bikeModelCode && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeModelCode}
                                      </span>
                                    </div>
                                  )}
                                  {bikeColor && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">สีรถ</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeColor}
                                      </span>
                                    </div>
                                  )}
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">วันที่รับรถ</span>
                                    <span className="font-bold text-[#0F766E] text-right">
                                      {deliveryText}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ชำระงวดแรก</span>
                                    <span className="font-bold text-[#0369A1] text-right">
                                      {firstDueText}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ค่างวดต่อเดือน</span>
                                    <span className="font-bold text-[#047857] text-right">
                                      {monthlyVal} บาท ({totalTermsVal} งวด)
                                    </span>
                                  </div>

                                  {trimmedNote && (
                                    <div className="pt-2.5 mt-2.5 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {trimmedNote}
                                    </div>
                                  )}
                                </div>

                                <div className="px-3 py-3 text-center text-[10.5px] bg-[#F0FDFA] text-[#115E59]">
                                  {officerFooter || 'ขอบคุณที่ไว้วางใจ Next Capital ครับ'}
                                </div>
                              </div>
                            );
                          }

                          if (messageType === 'dv_request') {
                            const dvTopics = currentDetails.dvTopics || [];
                            const dvNcb = currentDetails.dvNcb?.trim() || 'Normal';
                            const dvOccupation = currentDetails.dvOccupation?.trim() || '-';
                            const dvIncome = currentDetails.dvIncome?.trim() || '-';
                            const dvFinancialDocs = currentDetails.dvFinancialDocs?.trim() || '-';
                            const dvDownText =
                              currentDetails.dvDownPaymentText?.trim() ||
                              (currentDetails.downAmount !== undefined
                                ? `${Math.round(currentDetails.downAmount).toLocaleString('th-TH')} บาท`
                                : '-');
                            const dvRemark = currentDetails.dvRemark?.trim() || '';
                            const dvCk =
                              currentDetails.dvCk?.trim() || currentDetails.officerName?.trim() || '-';
                            const dvYodRate = currentDetails.dvYodRate?.trim() || '-';
                            const shownPhone =
                              currentDetails.hideCustomerPhone ? '' : currentDetails.customerPhone?.trim() || '';

                            return (
                              <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                                <div className="p-4 bg-[#047857] text-white">
                                  <div className="text-[10px] font-bold text-[#D1FAE5]">
                                    NEXT CAPITAL · ขออนุมัติเคส DV
                                  </div>
                                  <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                                    คุณ{customerName}
                                  </div>
                                  <div className="text-[11px] text-[#A7F3D0] mt-0.5">
                                    {bikeModel}
                                    {bikeColor ? ` สี${bikeColor}` : ''}
                                    {bikeModelCode ? ` (${bikeModelCode})` : ''}
                                  </div>
                                </div>

                                <div className="p-4 bg-white space-y-2.5 text-xs tabular-nums">
                                  <div className="rounded-xl p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] space-y-1">
                                    <span className="text-[10px] font-bold text-[#047857] block">
                                      หัวข้อขออนุมัติ DV
                                    </span>
                                    {dvTopics.length > 0 ? (
                                      dvTopics.map((t, i) => (
                                        <div key={i} className="text-xs font-bold text-[#065F46]">
                                          {dvTopics.length > 1 ? `${i + 1}. ` : ''}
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
                                        คุณ{customerName}
                                      </span>
                                    </div>
                                    {shownPhone && (
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">เบอร์โทร</span>
                                        <span className="text-[#334155] text-right">{shownPhone}</span>
                                      </div>
                                    )}
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">NCB</span>
                                      <span className="font-bold text-[#0369A1] text-right">{dvNcb}</span>
                                    </div>
                                    {currentDetails.dealerName && (
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">Dealer</span>
                                        <span className="text-[#334155] text-right">
                                          {currentDetails.dealerName}
                                        </span>
                                      </div>
                                    )}
                                    <div className="border-t border-slate-100 pt-1.5 space-y-1.5">
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                                        <span className="font-bold text-[#1E293B] text-right">
                                          {bikeModel}
                                        </span>
                                      </div>
                                      {bikeModelCode && (
                                        <div className="flex items-baseline justify-between gap-3">
                                          <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                          <span className="font-bold text-[#0F172A] text-right">
                                            {bikeModelCode}
                                          </span>
                                        </div>
                                      )}
                                      {bikeColor && (
                                        <div className="flex items-baseline justify-between gap-3">
                                          <span className="text-[#64748B] shrink-0">สีรถ</span>
                                          <span className="font-bold text-[#0F172A] text-right">
                                            {bikeColor}
                                          </span>
                                        </div>
                                      )}
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">เงินดาวน์</span>
                                        <span className="font-bold text-[#047857] text-right">
                                          {dvDownText}
                                        </span>
                                      </div>
                                    </div>
                                    <div className="border-t border-slate-100 pt-1.5 space-y-1.5">
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">อาชีพ</span>
                                        <span className="text-[#1E293B] text-right">{dvOccupation}</span>
                                      </div>
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">รายได้</span>
                                        <span className="font-bold text-[#0F172A] text-right">{dvIncome}</span>
                                      </div>
                                      <div className="flex items-baseline justify-between gap-3">
                                        <span className="text-[#64748B] shrink-0">เอกสารการเงิน</span>
                                        <span className="text-[#1E293B] text-right">{dvFinancialDocs}</span>
                                      </div>
                                    </div>
                                  </div>

                                  {dvRemark && (
                                    <div className="rounded-xl p-2.5 bg-[#FFFBEB] border border-[#FDE68A] space-y-0.5">
                                      <span className="text-[10px] font-bold text-[#B45309] block">
                                        หมายเหตุ
                                      </span>
                                      <p className="text-xs text-[#78350F] whitespace-pre-wrap">
                                        {dvRemark}
                                      </p>
                                    </div>
                                  )}

                                  <div className="border-t border-slate-100 pt-1.5 space-y-1">
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">CK</span>
                                      <span className="font-bold text-[#0F172A] text-right">{dvCk}</span>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">YOD1-9%</span>
                                      <span className="font-bold text-[#B45309] text-right">
                                        {dvYodRate}
                                      </span>
                                    </div>
                                  </div>

                                  {trimmedNote && (
                                    <div className="pt-2 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                      {trimmedNote}
                                    </div>
                                  )}
                                </div>

                                <div className="px-3 py-3 text-center text-[10.5px] font-bold bg-[#ECFDF5] text-[#065F46]">
                                  ผู้ตรวจสอบ (CK): {dvCk}
                                </div>
                              </div>
                            );
                          }

                          // installment_quote (default)
                          const vehiclePriceNum = Number(currentDetails.vehiclePrice || 0);
                          const downNum = Number(currentDetails.downAmount || 0);
                          const vehicleFinanceNum = Number(
                            currentDetails.vehicleFinanceAmount ?? Math.max(0, vehiclePriceNum - downNum)
                          );
                          const insuranceNum = Number(currentDetails.insuranceTotalWithVat || 0);
                          const proposalCode = currentDetails.proposalCode?.trim() || '';
                          const downPctText =
                            typeof currentDetails.downPercent === 'number' &&
                            Number.isFinite(currentDetails.downPercent)
                              ? ` (${currentDetails.downPercent.toFixed(1)}%)`
                              : '';
                          return (
                            <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                              <div className="p-4 bg-[#0284C7] text-white">
                                <div className="text-[10px] font-bold text-[#E0F2FE]">
                                  {proposalCode
                                    ? `NEXT CAPITAL · สรุปค่างวด (${proposalCode})`
                                    : 'NEXT CAPITAL · ใบสรุปค่างวด'}
                                </div>
                                <div className="text-[15px] font-bold text-white mt-1 leading-snug break-words">
                                  {bikeModel}
                                </div>
                              </div>

                              <div className="p-4 bg-white space-y-4 text-xs">
                                <div className="rounded-[14px] p-3.5 text-center border border-[#BAE6FD] bg-[#F0F9FF]">
                                  <span className="text-[10px] font-bold text-[#0369A1] block">
                                    ค่างวดต่อเดือน (รวม VAT 7%)
                                  </span>
                                  <span className="text-[22px] font-bold text-[#0C4A6E] block mt-1 tabular-nums leading-tight">
                                    ฿{monthlyVal} / เดือน
                                  </span>
                                  <span className="text-xs font-bold text-[#0284C7] block mt-1">
                                    ผ่อนชำระ {totalTermsVal} งวด ({termDurationLabel})
                                  </span>
                                </div>

                                <div className="space-y-2 text-xs tabular-nums">
                                  {currentDetails.customerName && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        คุณ{customerName}
                                      </span>
                                    </div>
                                  )}
                                  {currentDetails.bikeModelCode && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {currentDetails.bikeModelCode}
                                      </span>
                                    </div>
                                  )}
                                  {bikeColor && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">สีรถ</span>
                                      <span className="font-bold text-[#0F172A] text-right">
                                        {bikeColor}
                                      </span>
                                    </div>
                                  )}
                                  {currentDetails.dealerName && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ร้านตัวแทน</span>
                                      <span className="text-[#334155] text-right">
                                        {currentDetails.dealerName}
                                      </span>
                                    </div>
                                  )}
                                  {vehiclePriceNum > 0 && (
                                    <div className="flex items-baseline justify-between gap-3">
                                      <span className="text-[#64748B] shrink-0">ราคารถเงินสด</span>
                                      <span className="text-[#1E293B] text-right">
                                        {Math.round(vehiclePriceNum).toLocaleString('th-TH')} บาท
                                      </span>
                                    </div>
                                  )}
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">เงินดาวน์{downPctText}</span>
                                    <span className="font-bold text-[#0F172A] text-right">
                                      {Math.round(downNum).toLocaleString('th-TH')} บาท
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ยอดจัดไฟแนนซ์</span>
                                    <span className="font-bold text-[#0369A1] text-right">
                                      {Math.round(vehicleFinanceNum).toLocaleString('th-TH')} บาท
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[#64748B] shrink-0">ข้อมูลประกัน</span>
                                    <span
                                      className={`text-right ${
                                        insuranceNum > 0
                                          ? 'font-bold text-[#0F766E]'
                                          : 'text-[#64748B]'
                                      }`}
                                    >
                                      {insuranceNum > 0
                                        ? currentDetails.insurancePlanName || 'ประกันภัย PA'
                                        : currentDetails.insurancePlanName || 'ไม่รับประกันภัย'}
                                    </span>
                                  </div>
                                </div>

                                {trimmedNote && (
                                  <div className="pt-2.5 mt-2.5 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                                    {trimmedNote}
                                  </div>
                                )}
                              </div>

                              <div className="px-3 py-3 text-center text-[10.5px] bg-[#F8FAFC] text-[#475569]">
                                {officerFooter || 'สอบถามข้อมูลเพิ่มเติมติดต่อเจ้าหน้าที่ได้ทันทีครับ'}
                              </div>
                            </div>
                          );
                        })()
                      )}
                    </div>
                  )}

                  {/* Message / Note Textarea */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        {messageType === 'custom'
                          ? 'ข้อความที่ต้องการส่งเข้า LINE OA'
                          : sendAsFlex
                          ? 'หมายเหตุเพิ่มเติมท้ายการ์ด LINE (เว้นว่างได้)'
                          : 'ข้อความที่ต้องการส่ง (แก้ไขได้)'}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setHasEditedCustomText(false);
                          setCustomText(
                            sendAsFlex && messageType !== 'custom'
                              ? ''
                              : buildDefaultLineMessageText(messageType, currentDetails)
                          );
                        }}
                        className="text-[10.5px] font-bold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>
                          {sendAsFlex && messageType !== 'custom'
                            ? 'ล้างหมายเหตุ'
                            : 'รีเซ็ตข้อความตัวอย่าง'}
                        </span>
                      </button>
                    </div>
                    <textarea
                      rows={sendAsFlex && messageType !== 'custom' ? 2 : 3}
                      value={customText}
                      onChange={(e) => {
                        setHasEditedCustomText(true);
                        setCustomText(e.target.value);
                      }}
                      placeholder={
                        sendAsFlex && messageType !== 'custom'
                          ? 'พิมพ์หมายเหตุเพิ่มเติมถึงลูกค้า (ถ้ามี) เช่น เงื่อนไขโปรโมชัน หรือส่งสลิปทางแชทนี้ได้เลยครับ...'
                          : 'พิมพ์ข้อความแจ้งเตือนลูกค้า...'
                      }
                      className="w-full p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white leading-relaxed outline-none focus:border-emerald-500"
                    />
                    <p className="text-[10px] text-slate-400 dark:text-slate-500">
                      หมายเหตุ: เพื่อความปลอดภัยข้อมูลส่วนบุคคล ระบบจะไม่ส่งเลขบัตรประชาชน 13 หลักหรือที่อยู่ตามบัตรผ่านแชท
                    </p>
                  </div>

                  {sendError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{sendError}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs cursor-pointer"
          >
            ปิด
          </button>
          {hasSendContext && activeTab === 'send' && effectiveTargetId && (
            <button
              type="button"
              disabled={!user || isSending || !isLineConfigured}
              onClick={() => void handleSendMessage()}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#06C755] to-emerald-600 hover:from-emerald-600 hover:to-teal-600 disabled:opacity-50 text-white font-extrabold text-xs shadow-sm shadow-emerald-500/25 inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            >
              {isSending ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>กำลังส่ง LINE OA...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{targetMode === 'group' ? 'ส่งเข้ากลุ่ม LINE OA ทันที' : 'ส่งเข้า LINE OA ทันที'}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
