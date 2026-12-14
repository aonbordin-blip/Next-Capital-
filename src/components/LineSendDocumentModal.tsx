import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  MessageCircle,
  Send,
  RefreshCw,
  Search,
  Check,
  AlertCircle,
  CheckCircle2,
  UserPlus,
  LogIn,
  FileImage,
  Sparkles,
  Loader2,
  Link2,
  Users,
  Shield,
  Download,
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import { useModalTransition } from '../hooks/useModalTransition';
import { useFirebase } from '../contexts/FirebaseContext';
import { triggerHaptic } from '../utils/haptics';
import { MarqueeText } from './MarqueeText';
import {
  findCaseLinkedToLineUserId,
  getCustomerDisplayName,
  getLinkedLineCaseMap,
  updateCaseLineLink,
  updateCaseLineNotified,
} from '../utils/savedCasesStorage';
import {
  areLineGroupListsEqual,
  getLocalLineContacts,
  getLocalLineGroups,
  LINE_CONTACTS_UPDATED_EVENT,
  LINE_GROUPS_UPDATED_EVENT,
} from '../utils/lineContactsStorage';
import {
  buildDefaultDocumentNoteText,
  fetchLineOaContacts,
  fetchLineOaGroups,
  fetchLineOaStatus,
  filterUnlinkedLineContacts,
  LineDocumentType,
  LineNotifyDetails,
  LineOaContactRecord,
  LineOaGroupRecord,
  LineOaStatus,
  lookupLineOaGroup,
  lookupLineOaProfile,
  sendLineOaDocumentImage,
} from '../utils/lineOaClient';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  docType: LineDocumentType;
  docTitle: string;
  docNumber?: string;
  imageBlob: Blob | null;
  isPreparingImage: boolean;
  prepareError?: string;
  initialMode?: 'image_and_flex' | 'flex_only';
  caseRecord?: SavedCaseRecord | null;
  details: LineNotifyDetails;
  onCaseUpdated?: (updatedList: SavedCaseRecord[]) => void;
  onSentSuccess?: (msg: string) => void;
}

function maskLineUserId(userId?: string): string {
  if (!userId || userId.length < 10) return userId || '';
  return `${userId.slice(0, 5)}••••${userId.slice(-4)}`;
}

function formatDocSizeKb(blob: Blob | null): string {
  if (!blob) return '';
  const kb = Math.round(blob.size / 1024);
  if (kb >= 1024) {
    return `${(kb / 1024).toFixed(2)} MB`;
  }
  return `${kb} KB`;
}

export const LineSendDocumentModal: React.FC<Props> = ({
  isOpen,
  onClose,
  docType,
  docTitle,
  docNumber,
  imageBlob,
  isPreparingImage,
  prepareError = '',
  initialMode = 'image_and_flex',
  caseRecord = null,
  details,
  onCaseUpdated,
  onSentSuccess,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );
  const { user, isSigningIn, signInWithGoogle, signOut } = useFirebase();

  const [status, setStatus] = useState<LineOaStatus | null>(null);
  const [targetMode, setTargetMode] = useState<'user' | 'group'>('user');
  const [contacts, setContacts] = useState<LineOaContactRecord[]>(() => getLocalLineContacts());
  const [isLoadingContacts, setIsLoadingContacts] = useState(false);
  const [contactsError, setContactsError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [casesRevision, setCasesRevision] = useState(0);

  const [groups, setGroups] = useState<LineOaGroupRecord[]>(() => getLocalLineGroups());
  const [isLoadingGroups, setIsLoadingGroups] = useState(false);
  const [groupsError, setGroupsError] = useState('');
  const [groupSearchQuery, setGroupSearchQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<LineOaGroupRecord | null>(null);
  const [manualGroupId, setManualGroupId] = useState('');
  const [hideCustomerPhone, setHideCustomerPhone] = useState<boolean>(true);

  const [showPicker, setShowPicker] = useState(false);
  const [selectedContact, setSelectedContact] = useState<LineOaContactRecord | null>(null);
  const [showManualLookup, setShowManualLookup] = useState(false);
  const [manualUserId, setManualUserId] = useState('');
  const [isLookingUpManual, setIsLookingUpManual] = useState(false);
  const [linkToCase, setLinkToCase] = useState(true);

  const [sendMode, setSendMode] = useState<'image_and_flex' | 'flex_only'>(initialMode);
  const [attachSummaryCard, setAttachSummaryCard] = useState(true);
  const [customNote, setCustomNote] = useState('');
  const [hasEditedNote, setHasEditedNote] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const isDevPreviewHost =
    typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');

  const handleDownloadDocumentImage = () => {
    if (!imageBlob) return;
    const url = URL.createObjectURL(imageBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docNumber || docType || 'document'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    triggerHaptic('success');
  };

  const isAdminBlocked = Boolean(user && status?.authChecked && status.isAdmin === false);
  const activeGroupRecord = useMemo(() => {
    if (!selectedGroup) return null;
    return groups.find((g) => g.groupId === selectedGroup.groupId) || selectedGroup;
  }, [groups, selectedGroup]);

  const effectiveRecipientId =
    targetMode === 'group'
      ? activeGroupRecord?.groupId || ''
      : selectedContact?.userId || caseRecord?.lineUserId || '';
  const effectiveDisplayName =
    targetMode === 'group'
      ? activeGroupRecord?.customAlias?.trim() || activeGroupRecord?.groupName || 'กลุ่มงาน LINE OA'
      : selectedContact?.displayName || caseRecord?.lineDisplayName || 'ลูกค้า LINE OA';
  const effectivePictureUrl =
    targetMode === 'group'
      ? activeGroupRecord?.pictureUrl
      : selectedContact?.pictureUrl || caseRecord?.linePictureUrl;
  const isUsingCaseLinked = Boolean(targetMode === 'user' && caseRecord?.lineUserId && !selectedContact);

  // Build object URL for image thumbnail preview cleanly
  useEffect(() => {
    if (!imageBlob) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(imageBlob);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [imageBlob]);

  // Reset modal state on open
  useEffect(() => {
    if (!isOpen) return;
    setTargetMode('user');
    setSelectedContact(null);
    setSelectedGroup(null);
    setShowPicker(!caseRecord?.lineUserId);
    setShowManualLookup(false);
    setManualUserId('');
    setManualGroupId('');
    setSearchQuery('');
    setGroupSearchQuery('');
    setContactsError('');
    setGroupsError('');
    setHideCustomerPhone(true);
    setCasesRevision((v) => v + 1);
    setLinkToCase(true);
    setSendMode(initialMode);
    setAttachSummaryCard(true);
    setHasEditedNote(false);
    setSendError('');
    setCustomNote(
      initialMode === 'flex_only' ? '' : buildDefaultDocumentNoteText(docType, details)
    );
  }, [isOpen, caseRecord?.id, caseRecord?.lineUserId, docType, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const handleSynced = () => setCasesRevision((v) => v + 1);
    const handleContactsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LineOaContactRecord[]>).detail;
      if (Array.isArray(detail)) {
        setContacts(detail);
        setCasesRevision((v) => v + 1);
      }
    };
    const handleGroupsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LineOaGroupRecord[]>).detail;
      if (Array.isArray(detail)) {
        setGroups((prev) => (areLineGroupListsEqual(prev, detail) ? prev : detail));
      }
    };
    window.addEventListener('ncap-cases-synced', handleSynced);
    window.addEventListener(LINE_CONTACTS_UPDATED_EVENT, handleContactsUpdated);
    window.addEventListener(LINE_GROUPS_UPDATED_EVENT, handleGroupsUpdated);
    return () => {
      window.removeEventListener('ncap-cases-synced', handleSynced);
      window.removeEventListener(LINE_CONTACTS_UPDATED_EVENT, handleContactsUpdated);
      window.removeEventListener(LINE_GROUPS_UPDATED_EVENT, handleGroupsUpdated);
    };
  }, [isOpen]);

  // Fetch status (deferred past 180ms opening animation)
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const timer = window.setTimeout(() => {
      fetchLineOaStatus()
        .then((res) => {
          if (active) setStatus(res);
        })
        .catch(() => {
          if (active) setStatus(null);
        });
    }, 270);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, user?.uid]);

  const loadContacts = async () => {
    if (!user || status?.isAdmin === false) return;
    setIsLoadingContacts(true);
    setContactsError('');
    try {
      const list = await fetchLineOaContacts();
      setContacts(list);
      setCasesRevision((v) => v + 1);
    } catch (err) {
      const cached = getLocalLineContacts();
      if (cached.length > 0) {
        setContacts(cached);
      } else {
        setContacts([]);
      }
      setContactsError(
        err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้'
      );
    } finally {
      setIsLoadingContacts(false);
    }
  };

  const loadGroups = async () => {
    if (!user || status?.isAdmin === false) return;
    setIsLoadingGroups(true);
    setGroupsError('');
    try {
      const list = await fetchLineOaGroups();
      setGroups((prev) => (areLineGroupListsEqual(prev, list) ? prev : list));
    } catch (err) {
      const cached = getLocalLineGroups();
      if (cached.length > 0) {
        setGroups(cached);
      } else {
        setGroups([]);
      }
      setGroupsError(
        err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อกลุ่มงาน LINE OA ได้'
      );
    } finally {
      setIsLoadingGroups(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !user) return;
    if (status?.isAdmin === false) {
      setContacts([]);
      setGroups([]);
      setContactsError('');
      setGroupsError('');
      return;
    }
    if (status?.authChecked) {
      if (showPicker || !caseRecord?.lineUserId) {
        void loadContacts();
      }
      void loadGroups();
    }
  }, [isOpen, user, status?.authChecked, status?.isAdmin, showPicker, caseRecord?.lineUserId]);

  const linkedLineCaseMap = useMemo(
    () => getLinkedLineCaseMap(),
    [isOpen, caseRecord?.id, caseRecord?.lineUserId, casesRevision]
  );

  const unlinkedContacts = useMemo(
    () => filterUnlinkedLineContacts(contacts, linkedLineCaseMap),
    [contacts, linkedLineCaseMap]
  );

  const hiddenLinkedCount = useMemo(
    () => contacts.filter((c) => linkedLineCaseMap.has(c.userId)).length,
    [contacts, linkedLineCaseMap]
  );

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return unlinkedContacts;
    return unlinkedContacts.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.userId.toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q)
    );
  }, [unlinkedContacts, searchQuery]);

  const joinedGroups = useMemo(() => groups.filter((g) => g.isJoined), [groups]);

  const filteredGroups = useMemo(() => {
    const q = groupSearchQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) =>
        (g.customAlias || '').toLowerCase().includes(q) ||
        g.groupName.toLowerCase().includes(q) ||
        g.groupId.toLowerCase().includes(q) ||
        (g.lastMessageText || '').toLowerCase().includes(q)
    );
  }, [groups, groupSearchQuery]);

  if (!shouldRender) return null;

  const handleManualLookup = async () => {
    const uid = manualUserId.trim();
    if (!uid) {
      setContactsError('กรุณากรอก LINE User ID ของลูกค้า');
      return;
    }
    setIsLookingUpManual(true);
    setContactsError('');
    try {
      const profile = await lookupLineOaProfile(uid);
      if (caseRecord) {
        const conflictCase = findCaseLinkedToLineUserId(profile.userId, caseRecord.id);
        if (conflictCase) {
          triggerHaptic('warning');
          setContactsError(
            `บัญชี LINE "${profile.displayName}" ถูกผูกไว้กับเคส "${getCustomerDisplayName(
              conflictCase
            )}" แล้ว ไม่สามารถผูกซ้ำกับเคสอื่นได้`
          );
          return;
        }
      }
      setContacts((prev) => [profile, ...prev.filter((c) => c.userId !== profile.userId)]);
      setSelectedContact(profile);
      setShowPicker(false);
      setShowManualLookup(false);
      setManualUserId('');
      triggerHaptic('success');
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'ไม่พบข้อมูลบัญชี LINE นี้');
    } finally {
      setIsLookingUpManual(false);
    }
  };

  const handleManualGroupLookup = async () => {
    const gid = manualGroupId.trim();
    if (!gid) {
      setGroupsError('กรุณากรอก Group ID ของกลุ่มไลน์ (เช่น C...)');
      return;
    }
    setIsLookingUpManual(true);
    setGroupsError('');
    try {
      const group = await lookupLineOaGroup(gid);
      setGroups((prev) => [group, ...prev.filter((g) => g.groupId !== group.groupId)]);
      setSelectedGroup(group);
      setShowPicker(false);
      setShowManualLookup(false);
      setManualGroupId('');
      triggerHaptic('success');
    } catch (err) {
      setGroupsError(err instanceof Error ? err.message : 'ไม่พบข้อมูลกลุ่ม LINE นี้');
    } finally {
      setIsLookingUpManual(false);
    }
  };

  const executeSend = async (sendSummaryOnly = false) => {
    if (!user) {
      setSendError('กรุณาเข้าสู่ระบบ Google ก่อนส่งเอกสารเข้า LINE OA');
      return;
    }
    if (!effectiveRecipientId) {
      setSendError(
        targetMode === 'group'
          ? 'กรุณาเลือกกลุ่มงาน LINE OA ปลายทางที่ต้องการรับเอกสาร'
          : 'กรุณาเลือกลูกค้า LINE OA ที่ต้องการรับเอกสาร'
      );
      setShowPicker(true);
      return;
    }
    if (targetMode === 'group' && activeGroupRecord && !activeGroupRecord.isJoined) {
      setSendError('บอท LINE OA ไม่อยู่ในกลุ่มนี้แล้ว กรุณาเชิญบอทกลับเข้ากลุ่มก่อนส่งเอกสาร');
      return;
    }
    if (!sendSummaryOnly && (!imageBlob || isPreparingImage)) {
      setSendError('กรุณารอสักครู่ ระบบกำลังสร้างไฟล์รูปภาพเอกสาร');
      return;
    }

    if (targetMode === 'user' && caseRecord && selectedContact && linkToCase) {
      const conflictCase = findCaseLinkedToLineUserId(selectedContact.userId, caseRecord.id);
      if (conflictCase) {
        triggerHaptic('warning');
        setSendError(
          `บัญชี LINE "${selectedContact.displayName}" ถูกผูกไว้กับเคส "${getCustomerDisplayName(
            conflictCase
          )}" แล้ว ไม่สามารถผูกซ้ำกับเคสนี้ได้`
        );
        return;
      }
    }

    setIsSending(true);
    setSendError('');
    triggerHaptic('medium');

    try {
      const mergedDetails: LineNotifyDetails = {
        ...details,
        ...(docNumber ? { docNumber } : {}),
        hideCustomerPhone: targetMode === 'group' ? hideCustomerPhone : false,
      };

      const res = await sendLineOaDocumentImage({
        targetId: effectiveRecipientId,
        lineUserId: effectiveRecipientId,
        docType,
        imageBlob: sendSummaryOnly ? null : imageBlob,
        customText: customNote.trim(),
        attachSummaryCard,
        sendSummaryOnly,
        details: mergedDetails,
      });

      if (!res.ok) {
        setSendError(res.error || 'ส่งเอกสารเข้า LINE OA ไม่สำเร็จ');
        triggerHaptic('warning');
        return;
      }

      // Strictly preserve customer case LINE bindings & notification state when sending to work groups
      if (targetMode === 'user' && caseRecord) {
        let latestList: SavedCaseRecord[] | undefined;
        if (selectedContact && linkToCase) {
          latestList = updateCaseLineLink(caseRecord.id, {
            lineUserId: selectedContact.userId,
            lineDisplayName: selectedContact.displayName,
            linePictureUrl: selectedContact.pictureUrl,
          });
          setCasesRevision((v) => v + 1);
        }
        const labelPrefix =
          docType === 'approval_cert'
            ? 'ส่งใบแจ้งผลอนุมัติ (ชั่วคราว)'
            : docType === 'quotation'
            ? 'ส่งใบเสนอราคา'
            : 'ส่งเอกสารประกันภัย PA';
        latestList = updateCaseLineNotified(
          caseRecord.id,
          `${labelPrefix}${docNumber ? ` (${docNumber})` : ''}`
        );
        if (latestList) {
          onCaseUpdated?.(latestList);
        }
      }

      triggerHaptic('success');
      onSentSuccess?.(
        targetMode === 'group'
          ? sendSummaryOnly
            ? `✓ ส่งการ์ดสรุป${docTitle}เข้ากลุ่ม "${effectiveDisplayName}" ทาง LINE OA แล้ว`
            : `✓ ส่งรูป${docTitle}เข้ากลุ่ม "${effectiveDisplayName}" ทาง LINE OA แล้ว`
          : sendSummaryOnly
          ? `✓ ส่งการ์ดสรุป${docTitle}ให้คุณ ${effectiveDisplayName} ทาง LINE OA แล้ว`
          : `✓ ส่งรูป${docTitle}ให้คุณ ${effectiveDisplayName} ทาง LINE OA แล้ว`
      );
      onClose();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งเอกสารเข้า LINE OA');
      triggerHaptic('warning');
    } finally {
      setIsSending(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-modal-portal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isClosing && !isSending) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-[80] flex items-center justify-center p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-slate-950/75 overflow-hidden overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-white rounded-3xl w-full max-w-xl max-h-[calc(100dvh-1.25rem)] min-h-0 flex flex-col shadow-2xl border border-emerald-200/80 overflow-hidden my-auto ${sheetAnimClass}`}
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-base font-black">
                <MarqueeText>ส่งเอกสารเข้า LINE OA</MarqueeText>
              </h3>
              <p className="text-[11px] text-emerald-100">
                <MarqueeText>
                  {docTitle}
                  {docNumber ? ` • ${docNumber}` : ''}
                </MarqueeText>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSending}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            title="ปิดหน้าต่าง"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4 bg-slate-50/70">
          {isAdminBlocked ? (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1 min-w-0">
                  <p className="font-extrabold">สงวนสิทธิ์การส่งเอกสารผ่าน LINE OA เฉพาะแอดมินเท่านั้น</p>
                  <p className="text-[11px] text-rose-800 leading-relaxed break-words">
                    บัญชี <strong className="font-bold">{user?.email}</strong> ไม่มีสิทธิ์ใช้งาน LINE OA ของร้าน กรุณาสลับไปใช้บัญชีแอดมินที่ได้รับอนุญาต
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold cursor-pointer"
                >
                  ออกจากระบบ
                </button>
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  disabled={isSigningIn}
                  className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'สลับไปใช้บัญชีแอดมิน'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
          {/* Configuration / Auth Warning */}
          {status && !status.configured && (
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">ยังไม่ได้ตั้งค่าคีย์ LINE OA บนเซิร์ฟเวอร์</p>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  กรุณาเพิ่ม LINE_CHANNEL_ACCESS_TOKEN และ LINE_CHANNEL_SECRET ใน Settings &gt; Secrets
                </p>
              </div>
            </div>
          )}

          {!user && (
            <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-3 flex-wrap">
              <div className="text-xs text-sky-900">
                <p className="font-bold">กรุณาเข้าสู่ระบบ Google เพื่อส่งเอกสารเข้า LINE OA</p>
                <p className="text-[11px] text-sky-700 mt-0.5">
                  ระบบตรวจสอบสิทธิ์ก่อนเชื่อมต่อกับ LINE Messaging API
                </p>
              </div>
              <button
                type="button"
                onClick={signInWithGoogle}
                disabled={isSigningIn}
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}</span>
              </button>
            </div>
          )}

          {/* Send Mode Selector (Flex Card vs Image + Flex) */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-200/75 border border-slate-200">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setSendMode('flex_only');
                if (!hasEditedNote) setCustomNote('');
              }}
              className={`py-2 px-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                sendMode === 'flex_only'
                  ? 'bg-gradient-to-r from-[#06C755] to-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <MarqueeText fitContent>ส่งการ์ด LINE Flex</MarqueeText>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setSendMode('image_and_flex');
                if (!hasEditedNote) setCustomNote(buildDefaultDocumentNoteText(docType, details));
              }}
              className={`py-2 px-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer min-w-0 ${
                sendMode === 'image_and_flex'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileImage className="w-3.5 h-3.5 shrink-0" />
              <MarqueeText fitContent>ส่งรูปเอกสาร + การ์ด</MarqueeText>
            </button>
          </div>

          {/* Preview Area: Live LINE Flex Card Preview OR Document PNG Thumbnail */}
          {sendMode === 'flex_only' ? (
            docType === 'quotation' ? (
              (() => {
                const customerNameVal = details.customerName?.trim() || 'คุณลูกค้า';
                const customerPhoneVal =
                  targetMode === 'group' && hideCustomerPhone
                    ? ''
                    : details.customerPhone?.trim() || '';
                const bikeModelVal = details.bikeModel?.trim() || 'รถจักรยานยนต์';
                const bikeModelCodeVal = details.bikeModelCode?.trim() || '';
                const bikeColorVal = details.bikeColor?.trim() || '';
                const dealerVal = details.dealerName?.trim() || '';
                const docDateVal = details.docDateText?.trim() || '';
                const proposalCodeVal = details.proposalCode?.trim() || '';
                const rateDisplayVal = (details.rateDisplayText?.trim() || '')
                  .replace(/\s*\[\s*กำหนดเอง\s*\]/gi, '')
                  .replace(/\s*\(\s*กำหนดเอง\s*\)/gi, '')
                  .trim();
                const rateMatch = rateDisplayVal.match(/^([^\(\[]+?)\s*([\(\[].*)$/);
                const ratePrimaryVal = rateMatch ? rateMatch[1].trim() : rateDisplayVal;
                const rateNoteVal = rateMatch ? rateMatch[2].trim() : '';
                const rawPlan = details.insurancePlanName?.trim() || '';
                const compactPaPlan =
                  rawPlan && rawPlan !== 'ไม่รับประกันภัย'
                    ? rawPlan
                        .replace(/\(\s*คุ้มครอง\s*(\d+\s*ปี)\s*\)/g, '($1)')
                        .replace(/\s+/g, ' ')
                        .trim()
                    : '';
                const officerVal = details.officerName?.trim() || '';
                const totalTermsVal = Math.max(1, Math.round(details.totalTerms || 36));
                const years = Math.floor(totalTermsVal / 12);
                const remMonths = totalTermsVal % 12;
                const termDurationLabel =
                  years > 0 && remMonths > 0
                    ? `${years} ปี ${remMonths} เดือน`
                    : years > 0
                    ? `${years} ปี`
                    : `${totalTermsVal} เดือน`;

                const fmtInt = (n?: number) => Math.round(Number(n || 0)).toLocaleString('th-TH');
                const fmtDec = (n?: number) =>
                  Number(n || 0).toLocaleString('th-TH', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  });

                const vehiclePriceNum = Number(details.vehiclePrice || 0);
                const downNum = Number(details.downAmount || 0);
                const vehicleFinanceNum = Number(
                  details.vehicleFinanceAmount ?? Math.max(0, vehiclePriceNum - downNum)
                );
                const totalFinanceNum = Number(details.financeAmount || vehicleFinanceNum || 0);
                const insBaseNum = Number(details.insuranceBasePremium || 0);
                const insVatNum = Number(details.insuranceVat || 0);
                const insTotalNum = Number(details.insuranceTotalWithVat || 0);
                const monthlyIntNum = Number(details.monthlyInterest || 0);
                const totalIntNum = Number(details.totalInterest || 0);
                const totalBeforeVatNum = Number(details.totalBeforeVat || 0);
                const vatAmountNum = Number(details.vatAmount || 0);
                const totalWithVatNum = Number(details.totalWithVat || 0);
                const downPctStr =
                  typeof details.downPercent === 'number' && Number.isFinite(details.downPercent)
                    ? ` (${details.downPercent.toFixed(1)}%)`
                    : '';
                const trimmedNote = customNote.trim();

                return (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[11px] font-extrabold text-blue-700 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>ตัวอย่างการ์ด LINE Flex ใบเสนอราคา (ตรงกับที่ลูกค้าได้รับ)</span>
                      </span>
                    </div>

                    <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                      {/* Flex Header */}
                      <div className="p-4 bg-[#1D4ED8] text-white">
                        <div className="text-[10px] font-bold text-[#DBEAFE]">
                          Next Capital
                        </div>
                        <div className="text-[15px] font-bold text-white mt-1 leading-snug">
                          ใบเสนอราคาเช่าซื้อรถจักรยานยนต์
                        </div>
                        {(docNumber || docDateVal) && (
                          <div className="text-[10.5px] text-[#BFDBFE] mt-1">
                            {docNumber ? `เลขที่ ${docNumber}` : ''}
                            {docNumber && docDateVal ? ' · ' : ''}
                            {docDateVal}
                          </div>
                        )}
                      </div>

                      {/* Flex Body */}
                      <div className="p-3.5 bg-white space-y-3 text-xs tabular-nums">
                        {/* Monthly Highlight */}
                        <div className="rounded-[14px] p-3 text-center border border-[#BFDBFE] bg-[#EFF6FF]">
                          <span className="text-[10px] font-bold text-[#1D4ED8] block">
                            ค่างวดผ่อนชำระต่อเดือน (รวม VAT 7%)
                          </span>
                          <span className="text-[22px] font-bold text-[#1E3A8A] block mt-0.5 leading-tight">
                            ฿{fmtInt(details.monthlyInstallment)} / เดือน
                          </span>
                          <span className="text-[11.5px] font-bold text-[#2563EB] block mt-0.5">
                            ระยะเวลาผ่อน {totalTermsVal} งวด ({termDurationLabel})
                          </span>
                        </div>

                        {/* Customer & Vehicle Card */}
                        <div className="rounded-xl p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                            <span className="font-bold text-[#0F172A] text-right">
                              คุณ{customerNameVal}
                            </span>
                          </div>
                          {customerPhoneVal && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">เบอร์โทร</span>
                              <span className="text-[#334155] text-right">{customerPhoneVal}</span>
                            </div>
                          )}
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                            <span className="font-bold text-[#1D4ED8] text-right">{bikeModelVal}</span>
                          </div>
                          {bikeModelCodeVal && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                              <span className="font-bold text-[#0F172A] text-right">
                                {bikeModelCodeVal}
                              </span>
                            </div>
                          )}
                          {bikeColorVal && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">สีรถ</span>
                              <span className="font-bold text-[#0F172A] text-right">
                                {bikeColorVal}
                              </span>
                            </div>
                          )}
                          {proposalCodeVal && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">รหัสข้อเสนอ</span>
                              <span className="font-bold text-[#0F172A] text-right">
                                {proposalCodeVal}
                              </span>
                            </div>
                          )}
                          {dealerVal && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#64748B] shrink-0">ร้านตัวแทน</span>
                              <span className="text-[#334155] text-right">{dealerVal}</span>
                            </div>
                          )}
                        </div>

                        {/* Breakdown Table */}
                        <div className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-3 pb-1 border-b border-slate-200 text-[10.5px] font-bold text-[#475569]">
                            <span>รายการ</span>
                            <span>จำนวนเงิน (บาท)</span>
                          </div>
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[#334155]">1. ราคาตัวรถ</span>
                            <span className="font-bold text-[#0F172A] text-right shrink-0">
                              {fmtInt(vehiclePriceNum)} บ.
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[#334155]">2. เงินดาวน์{downPctStr}</span>
                            <span className="font-bold text-[#047857] text-right shrink-0">
                              - {fmtInt(downNum)} บ.
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[#1E293B]">3. ยอดจัดเฉพาะตัวรถ</span>
                            <span className="font-bold text-[#0F172A] text-right shrink-0">
                              {fmtInt(vehicleFinanceNum)} บ.
                            </span>
                          </div>

                          {insTotalNum > 0 ? (
                            <>
                              {insBaseNum > 0 && (
                                <div className="flex items-baseline justify-between gap-2 text-[11px] text-[#1D4ED8]">
                                  <span>
                                    {compactPaPlan
                                      ? `• ประกัน PA ${compactPaPlan}`
                                      : '• เบี้ยประกัน PA'}
                                  </span>
                                  <span className="text-right shrink-0">+{fmtInt(insBaseNum)} บ.</span>
                                </div>
                              )}
                              {insVatNum > 0 && (
                                <div className="flex items-baseline justify-between gap-2 text-[11px] text-[#1D4ED8]">
                                  <span>• VAT 7% ประกันภัย</span>
                                  <span className="text-right shrink-0">+{fmtDec(insVatNum)} บ.</span>
                                </div>
                              )}
                              <div className="flex items-baseline justify-between gap-2 text-[11px] font-bold text-[#1D4ED8]">
                                <span>
                                  {insBaseNum > 0
                                    ? '+ เบี้ยประกันรวม VAT 7%'
                                    : `+ ประกัน PA ${compactPaPlan || ''}`.trim()}
                                </span>
                                <span className="text-right shrink-0">+{fmtDec(insTotalNum)} บ.</span>
                              </div>
                            </>
                          ) : (
                            <div className="flex items-baseline justify-between gap-2 text-[11px] text-[#64748B]">
                              <span>• ประกันภัย PA</span>
                              <span className="text-right shrink-0">ไม่รับประกันภัย</span>
                            </div>
                          )}

                          <div className="flex items-baseline justify-between gap-3">
                            <span className="font-semibold text-[#1E40AF]">4. ยอดจัดไฟแนนซ์รวม</span>
                            <span className="font-bold text-[#1E40AF] text-right shrink-0">
                              {fmtDec(totalFinanceNum)} บ.
                            </span>
                          </div>
                          {ratePrimaryVal && (
                            <div className="space-y-0.5">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#334155]">5. อัตราดอกเบี้ย</span>
                                <span className="font-bold text-[#1D4ED8] text-right shrink-0">
                                  {ratePrimaryVal}
                                </span>
                              </div>
                              {rateNoteVal && (
                                <div className="text-[10.5px] text-[#64748B] text-right">
                                  {rateNoteVal}
                                </div>
                              )}
                            </div>
                          )}
                          {monthlyIntNum > 0 && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#334155]">6. ดอกเบี้ยรายเดือน</span>
                              <span className="text-[#0F172A] text-right shrink-0">
                                {fmtDec(monthlyIntNum)} บ.
                              </span>
                            </div>
                          )}
                          {totalIntNum > 0 && (
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#334155]">
                                7. ดอกเบี้ยรวม ({totalTermsVal} งวด)
                              </span>
                              <span className="text-[#0F172A] text-right shrink-0">
                                {fmtDec(totalIntNum)} บ.
                              </span>
                            </div>
                          )}
                          {totalWithVatNum > 0 && (
                            <>
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-[#1E293B]">8. ยอดรวมทั้งสัญญา</span>
                                <span className="font-bold text-[#0F172A] text-right shrink-0">
                                  {fmtDec(totalWithVatNum)} บ.
                                </span>
                              </div>
                              {totalBeforeVatNum > 0 && (
                                <div className="flex items-baseline justify-between gap-3 text-[10.5px] text-[#64748B]">
                                  <span>• ยอดรวมก่อน VAT</span>
                                  <span className="text-right shrink-0">
                                    {fmtDec(totalBeforeVatNum)} บ.
                                  </span>
                                </div>
                              )}
                              {vatAmountNum > 0 && (
                                <div className="flex items-baseline justify-between gap-3 text-[10.5px] text-[#64748B]">
                                  <span>• ภาษีมูลค่าเพิ่ม 7%</span>
                                  <span className="text-right shrink-0">
                                    {fmtDec(vatAmountNum)} บ.
                                  </span>
                                </div>
                              )}
                            </>
                          )}
                          <div className="pt-1.5 mt-1 border-t border-[#BFDBFE] flex items-baseline justify-between gap-3 font-bold text-[#1D4ED8]">
                            <span>ค่างวด/เดือน (รวม VAT 7%)</span>
                            <span className="text-right shrink-0">
                              {fmtInt(details.monthlyInstallment)} บ./เดือน
                            </span>
                          </div>
                        </div>

                        {trimmedNote && (
                          <div className="pt-2 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                            {trimmedNote}
                          </div>
                        )}
                      </div>

                      {/* Flex Footer */}
                      <div className="px-3 py-2.5 text-center bg-[#EFF6FF] space-y-0.5">
                        <div className="text-[10.5px] font-bold text-[#1E40AF]">
                          {officerVal
                            ? `ผู้เสนอราคา: ${officerVal}`
                            : 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)'}
                        </div>
                        <div className="text-[10px] text-[#475569]">
                          * ยอดจริงอาจเปลี่ยนแปลงตามผลการอนุมัติสินเชื่อ Next Capital
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 text-xs text-slate-600 flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  พร้อมส่งการ์ดสรุปข้อมูล <strong className="text-slate-900">{docTitle}</strong>{' '}
                  รูปแบบ LINE Flex Message ให้ลูกค้าทันที
                </span>
              </div>
            )
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <FileImage className="w-4 h-4 text-emerald-600" />
                  <span>ตัวอย่างรูปเอกสารที่จะส่งให้ลูกค้า</span>
                </span>
                {imageBlob && (
                  <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                    PNG • {formatDocSizeKb(imageBlob)}
                  </span>
                )}
              </div>

              {isPreparingImage ? (
                <div className="h-36 rounded-xl bg-slate-100 border border-dashed border-slate-300 flex flex-col items-center justify-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                  <span className="font-semibold">กำลังสร้างรูปภาพเอกสารความละเอียดสูง...</span>
                </div>
              ) : prepareError ? (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{prepareError}</span>
                </div>
              ) : previewUrl ? (
                <div className="rounded-xl bg-slate-100 border border-slate-200 p-2 flex justify-center max-h-52 overflow-hidden">
                  <img
                    src={previewUrl}
                    alt={docTitle}
                    className="max-h-48 w-auto object-contain rounded-lg shadow-xs border border-slate-200 bg-white"
                  />
                </div>
              ) : null}
            </div>
          )}

          {/* Recipient Section */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-3">
            {/* Audience Switcher: 1:1 Customer vs Work Group */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setTargetMode('user');
                  setSendError('');
                  setShowPicker(!caseRecord?.lineUserId && !selectedContact);
                }}
                className={`min-h-[44px] py-1.5 px-2.5 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  targetMode === 'user'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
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
                  if (!selectedGroup && joinedGroups.length === 1) {
                    setSelectedGroup(joinedGroups[0]);
                    setShowPicker(false);
                  } else {
                    setShowPicker(!selectedGroup);
                  }
                }}
                className={`min-h-[44px] py-1.5 px-2.5 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer tabular-nums ${
                  targetMode === 'group'
                    ? 'bg-white text-sky-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>ส่งเข้ากลุ่มงาน ({joinedGroups.length})</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                {targetMode === 'group' ? (
                  <Users className="w-4 h-4 text-sky-600" />
                ) : (
                  <Link2 className="w-4 h-4 text-emerald-600" />
                )}
                <span>
                  {targetMode === 'group'
                    ? 'กลุ่มงานปลายทาง (กลุ่ม LINE OA)'
                    : 'ผู้รับเอกสาร (บัญชี LINE OA ลูกค้า)'}
                </span>
              </span>

              {effectiveRecipientId && (
                <button
                  type="button"
                  onClick={() => setShowPicker((v) => !v)}
                  className="text-[11px] font-bold text-sky-700 hover:text-sky-900 cursor-pointer"
                >
                  {showPicker
                    ? 'ซ่อนรายชื่อ'
                    : targetMode === 'group'
                    ? 'เปลี่ยนกลุ่ม'
                    : 'เปลี่ยนผู้รับ'}
                </button>
              )}
            </div>

            {effectiveRecipientId ? (
              <div
                className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border ${
                  targetMode === 'group'
                    ? 'bg-sky-50/70 border-sky-200'
                    : 'bg-emerald-50/70 border-emerald-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {effectivePictureUrl ? (
                    <img
                      src={effectivePictureUrl}
                      alt={effectiveDisplayName}
                      className={`w-9 h-9 rounded-full object-cover border shrink-0 ${
                        targetMode === 'group' ? 'border-sky-300' : 'border-emerald-300'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-9 h-9 rounded-full text-white font-black text-xs flex items-center justify-center shrink-0 ${
                        targetMode === 'group' ? 'bg-sky-600' : 'bg-emerald-600'
                      }`}
                    >
                      {targetMode === 'group' ? <Users className="w-4 h-4" /> : 'LINE'}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-black text-slate-900 flex items-center gap-1.5 min-w-0">
                      <MarqueeText fitContent className="min-w-0 flex-1">
                        {effectiveDisplayName}
                      </MarqueeText>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border shrink-0 ${
                          targetMode === 'group'
                            ? 'bg-sky-100 text-sky-800 border-sky-300'
                            : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        }`}
                      >
                        {targetMode === 'group'
                          ? 'กลุ่มงาน'
                          : isUsingCaseLinked
                          ? 'ผูกกับเคสแล้ว'
                          : 'เลือกผู้รับแล้ว'}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-slate-500 truncate">
                      {targetMode === 'group' && activeGroupRecord ? (
                        <>
                          {activeGroupRecord.customAlias?.trim()
                            ? `${activeGroupRecord.groupName} · `
                            : ''}
                          {activeGroupRecord.isJoined ? 'อยู่ในกลุ่ม' : 'บอทไม่อยู่ในกลุ่ม'}
                          {activeGroupRecord.memberCount !== undefined
                            ? ` · ${activeGroupRecord.memberCount} คน`
                            : ''}
                        </>
                      ) : (
                        <MarqueeText>
                          <span className="font-mono">ID: {maskLineUserId(effectiveRecipientId)}</span>
                        </MarqueeText>
                      )}
                    </div>
                  </div>
                </div>
                <CheckCircle2
                  className={`w-5 h-5 shrink-0 ${
                    targetMode === 'group' ? 'text-sky-600' : 'text-emerald-600'
                  }`}
                />
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-[11.5px] text-amber-900">
                {targetMode === 'group'
                  ? 'กรุณาเลือกกลุ่มงาน LINE OA จากรายชื่อด้านล่าง (เชิญบอทเข้ากลุ่มก่อนแล้วกดรีเฟรช)'
                  : caseRecord
                  ? 'เคสนี้ยังไม่ได้ผูกบัญชี LINE OA — กรุณาเลือกลูกค้าจากรายชื่อด้านล่างเพื่อส่งเอกสาร'
                  : 'กรุณาเลือกลูกค้า LINE OA ที่ต้องการส่งเอกสารให้'}
              </div>
            )}

            {/* PDPA phone masking toggle when sending to work groups */}
            {targetMode === 'group' && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideCustomerPhone}
                  onChange={(e) => setHideCustomerPhone(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <Shield className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>ซ่อนเบอร์โทรลูกค้าก่อนส่งเข้ากลุ่ม (PDPA)</span>
              </label>
            )}

            {/* Checkbox to save LINE link back to saved case ONLY when picking a 1:1 customer */}
            {targetMode === 'user' &&
              caseRecord &&
              selectedContact &&
              selectedContact.userId !== caseRecord.lineUserId && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={linkToCase}
                    onChange={(e) => setLinkToCase(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>บันทึกผูกบัญชี LINE นี้ไว้ในเคสลูกค้าด้วย (ครั้งหน้าส่งได้ทันที)</span>
                </label>
              )}

            {/* Picker (1:1 Contacts OR Work Groups) */}
            {showPicker && user && (
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                {targetMode === 'group' ? (
                  <>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={groupSearchQuery}
                          onChange={(e) => setGroupSearchQuery(e.target.value)}
                          placeholder="ค้นหาชื่อกลุ่มงาน / ชื่อเล่น..."
                          className="w-full min-h-[38px] pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-sky-500 focus:bg-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadGroups()}
                        disabled={isLoadingGroups}
                        className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-50"
                        title="รีเฟรชรายชื่อกลุ่ม"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isLoadingGroups ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowManualLookup((v) => !v)}
                        className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
                        title="เพิ่มด้วย Group ID"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span className="hidden xs:inline">ใส่ Group ID</span>
                      </button>
                    </div>

                    {showManualLookup && (
                      <div className="flex items-center gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                        <input
                          type="text"
                          value={manualGroupId}
                          onChange={(e) => setManualGroupId(e.target.value)}
                          placeholder="กรอก Group ID (เช่น C1234abcd...)"
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => void handleManualGroupLookup()}
                          disabled={isLookingUpManual}
                          className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isLookingUpManual ? 'กำลังค้น...' : 'ดึงข้อมูล'}
                        </button>
                      </div>
                    )}

                    {groupsError && (
                      <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
                        {groupsError}
                      </div>
                    )}

                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                      {isLoadingGroups && groups.length === 0 ? (
                        <div className="py-5 text-center text-xs text-slate-500">
                          กำลังโหลดรายชื่อกลุ่มงาน LINE OA...
                        </div>
                      ) : filteredGroups.length === 0 ? (
                        <div className="py-5 text-center text-xs text-slate-500 px-3">
                          {groups.length === 0
                            ? 'ยังไม่มีรายชื่อกลุ่มงาน — เปิดสิทธิ์ "อนุญาตให้บัญชีเข้าร่วมกลุ่มได้" ใน LINE OA Manager แล้วเชิญบอทเข้ากลุ่มและพิมพ์ทัก 1 ครั้งครับ'
                            : 'ไม่พบกลุ่มงานที่ตรงกับคำค้นหา'}
                        </div>
                      ) : (
                        filteredGroups.map((g) => {
                          const isChosen = effectiveRecipientId === g.groupId;
                          const displayTitle = g.customAlias?.trim() || g.groupName;
                          return (
                            <button
                              key={g.groupId}
                              type="button"
                              disabled={!g.isJoined}
                              onClick={() => {
                                setGroupsError('');
                                setSelectedGroup(g);
                                setShowPicker(false);
                                triggerHaptic('light');
                              }}
                              className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                                isChosen ? 'bg-sky-50' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {g.pictureUrl ? (
                                  <img
                                    src={g.pictureUrl}
                                    alt={displayTitle}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 font-bold text-xs flex items-center justify-center shrink-0">
                                    <Users className="w-4 h-4" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-bold text-slate-900 truncate">
                                    {displayTitle}
                                  </div>
                                  <div className="text-[10.5px] text-slate-500 truncate tabular-nums">
                                    {[
                                      g.customAlias?.trim() ? g.groupName : '',
                                      g.isJoined ? 'อยู่ในกลุ่ม' : 'บอทไม่อยู่ในกลุ่ม',
                                      g.memberCount !== undefined ? `${g.memberCount} คน` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </div>
                                </div>
                              </div>
                              {isChosen ? (
                                <Check className="w-4 h-4 text-sky-600 shrink-0" />
                              ) : (
                                <span className="text-[10.5px] font-bold text-sky-700 px-2 py-0.5 rounded-lg bg-sky-50 border border-sky-200 shrink-0">
                                  เลือก
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </>
                ) : (
                  <>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ค้นหาชื่อลูกค้า LINE OA..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500 focus:bg-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadContacts()}
                    disabled={isLoadingContacts}
                    className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-50"
                    title="รีเฟรชรายชื่อ"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isLoadingContacts ? 'animate-spin' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualLookup((v) => !v)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
                    title="เพิ่มด้วย LINE User ID"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span className="hidden xs:inline">ใส่ User ID</span>
                  </button>
                </div>

                {showManualLookup && (
                  <div className="flex items-center gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    <input
                      type="text"
                      value={manualUserId}
                      onChange={(e) => setManualUserId(e.target.value)}
                      placeholder="กรอก LINE User ID (เช่น U1234abcd...)"
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleManualLookup()}
                      disabled={isLookingUpManual}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {isLookingUpManual ? 'กำลังค้น...' : 'ดึงข้อมูล'}
                    </button>
                  </div>
                )}

                {contactsError && (
                  <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
                    {contactsError}
                  </div>
                )}

                {hiddenLinkedCount > 0 && unlinkedContacts.length > 0 && (
                  <p className="text-[10.5px] font-medium text-slate-500 px-0.5 tabular-nums">
                    แสดงเฉพาะบัญชีที่ยังไม่ได้ผูกกับเคส ({unlinkedContacts.length} ราย · ซ่อนที่ผูกแล้ว{' '}
                    {hiddenLinkedCount} รายเพื่อป้องกันซ้ำ)
                  </p>
                )}

                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {isLoadingContacts ? (
                    <div className="py-5 text-center text-xs text-slate-500">
                      กำลังโหลดรายชื่อลูกค้า LINE OA...
                    </div>
                  ) : filteredContacts.length === 0 ? (
                    <div className="py-5 text-center text-xs text-slate-500 px-3">
                      {unlinkedContacts.length === 0
                        ? hiddenLinkedCount > 0
                          ? `ลูกค้าที่ทักเข้ามาทั้งหมดถูกผูกกับเคสแล้ว (ซ่อนที่ผูกแล้ว ${hiddenLinkedCount} รายเพื่อป้องกันการผูกซ้ำ)`
                          : 'ยังไม่มีรายชื่อลูกค้าทัก LINE OA (ให้ลูกค้าทักแชท/เพิ่มเพื่อน OA ก่อน หรือกรอก User ID)'
                        : 'ไม่พบรายชื่อที่ตรงกับคำค้นหา'}
                    </div>
                  ) : (
                    filteredContacts.map((c) => {
                      const isChosen = effectiveRecipientId === c.userId;
                      return (
                        <button
                          key={c.userId}
                          type="button"
                          onClick={() => {
                            if (caseRecord) {
                              const conflictCase = findCaseLinkedToLineUserId(
                                c.userId,
                                caseRecord.id
                              );
                              if (conflictCase) {
                                triggerHaptic('warning');
                                setContactsError(
                                  `บัญชี LINE "${c.displayName}" ถูกผูกไว้กับเคส "${getCustomerDisplayName(
                                    conflictCase
                                  )}" แล้ว ไม่สามารถผูกซ้ำได้`
                                );
                                return;
                              }
                            }
                            setContactsError('');
                            setSelectedContact(c);
                            setShowPicker(false);
                            triggerHaptic('light');
                          }}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            isChosen ? 'bg-emerald-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {c.pictureUrl ? (
                              <img
                                src={c.pictureUrl}
                                alt={c.displayName}
                                loading="lazy"
                                decoding="async"
                                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 font-bold text-xs flex items-center justify-center shrink-0">
                                {c.displayName.slice(0, 2)}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {c.displayName}
                              </div>
                              <div className="text-[10.5px] text-slate-500 truncate">
                                {c.lastMessageText || maskLineUserId(c.userId)}
                              </div>
                            </div>
                          </div>
                          {isChosen ? (
                            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <span className="text-[10.5px] font-bold text-emerald-700 px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 shrink-0">
                              เลือก
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Options & Custom Note */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
            {sendMode === 'image_and_flex' && (
              <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  <span>แนบการ์ดสรุปข้อมูลสวยๆ (LINE Flex) คู่กับรูปเอกสาร</span>
                </span>
                <input
                  type="checkbox"
                  checked={attachSummaryCard}
                  onChange={(e) => setAttachSummaryCard(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {sendMode === 'flex_only'
                  ? 'หมายเหตุเพิ่มเติมท้ายการ์ด LINE Flex (เว้นว่างได้):'
                  : 'ข้อความแจ้งลูกค้าเพิ่มเติม (แก้ไขได้ตามต้องการ):'}
              </label>
              <textarea
                rows={2}
                value={customNote}
                onChange={(e) => {
                  setHasEditedNote(true);
                  setCustomNote(e.target.value);
                }}
                placeholder={
                  sendMode === 'flex_only'
                    ? 'พิมพ์หมายเหตุเพิ่มเติมถึงลูกค้า (ถ้ามี)...'
                    : 'พิมพ์ข้อความแจ้งลูกค้าเพิ่มเติม...'
                }
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500 focus:bg-white resize-none"
              />
            </div>
          </div>

          {sendMode === 'image_and_flex' && isDevPreviewHost && !sendError && (
            <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                ขณะนี้ใช้งานผ่านลิงก์ Preview (ais-dev) ซึ่งปิดกั้นไม่ให้เซิร์ฟเวอร์ LINE ดึงรูปภาพจากภายนอก หากต้องการส่งให้ลูกค้าเห็นในแชทแนะนำให้ใช้ <strong>"ส่งการ์ด LINE Flex"</strong> หรือเปิดใช้งานผ่านลิงก์สาธารณะหลัง Publish
              </span>
            </div>
          )}

          {/* Error Box + Fallback Action */}
          {sendError && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{sendError}</span>
              </div>
              {effectiveRecipientId && sendMode === 'image_and_flex' && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {imageBlob && (
                    <button
                      type="button"
                      onClick={handleDownloadDocumentImage}
                      disabled={isSending}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>บันทึกรูป PNG ลงเครื่อง</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void executeSend(true)}
                    disabled={isSending}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    ส่งเฉพาะการ์ดสรุป (LINE Flex) แทน
                  </button>
                </div>
              )}
            </div>
          )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-200 bg-white flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSending}
            className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            ยกเลิก
          </button>

          <button
            type="button"
            onClick={() => void executeSend(sendMode === 'flex_only')}
            disabled={
              isSending ||
              isAdminBlocked ||
              (sendMode === 'image_and_flex' && (isPreparingImage || !imageBlob)) ||
              !user ||
              !effectiveRecipientId
            }
            className="flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#06C755] via-emerald-600 to-teal-600 hover:brightness-105 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-md shadow-emerald-600/25 cursor-pointer disabled:opacity-50 transition-all active:scale-95"
          >
            {isSending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>กำลังส่งเข้า LINE OA...</span>
              </>
            ) : sendMode === 'flex_only' ? (
              <>
                <Sparkles className="w-4 h-4" />
                <span>ส่งการ์ด LINE Flex ทันที</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>ส่งเอกสารเข้า LINE OA</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
