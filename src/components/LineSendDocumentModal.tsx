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
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import { useModalTransition } from '../hooks/useModalTransition';
import { useFirebase } from '../contexts/FirebaseContext';
import { triggerHaptic } from '../utils/haptics';
import { updateCaseLineLink, updateCaseLineNotified } from '../utils/savedCasesStorage';
import {
  buildDefaultDocumentNoteText,
  fetchLineOaContacts,
  fetchLineOaStatus,
  LineDocumentType,
  LineNotifyDetails,
  LineOaContactRecord,
  LineOaStatus,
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
  caseRecord = null,
  details,
  onCaseUpdated,
  onSentSuccess,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );
  const { user, isSigningIn, signInWithGoogle } = useFirebase();

  const [status, setStatus] = useState<LineOaStatus | null>(null);
  const [contacts, setContacts] = useState<LineOaContactRecord[]>([]);
  const [isLoadingContacts, setIsLoadingContacts] = useState(false);
  const [contactsError, setContactsError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [showPicker, setShowPicker] = useState(false);
  const [selectedContact, setSelectedContact] = useState<LineOaContactRecord | null>(null);
  const [showManualLookup, setShowManualLookup] = useState(false);
  const [manualUserId, setManualUserId] = useState('');
  const [isLookingUpManual, setIsLookingUpManual] = useState(false);
  const [linkToCase, setLinkToCase] = useState(true);

  const [attachSummaryCard, setAttachSummaryCard] = useState(true);
  const [customNote, setCustomNote] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string>('');

  const effectiveRecipientId = selectedContact?.userId || caseRecord?.lineUserId || '';
  const effectiveDisplayName =
    selectedContact?.displayName || caseRecord?.lineDisplayName || 'ลูกค้า LINE OA';
  const effectivePictureUrl = selectedContact?.pictureUrl || caseRecord?.linePictureUrl;
  const isUsingCaseLinked = Boolean(caseRecord?.lineUserId && !selectedContact);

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
    setSelectedContact(null);
    setShowPicker(!caseRecord?.lineUserId);
    setShowManualLookup(false);
    setManualUserId('');
    setSearchQuery('');
    setLinkToCase(true);
    setAttachSummaryCard(true);
    setSendError('');
    setCustomNote(buildDefaultDocumentNoteText(docType, details));
  }, [isOpen, caseRecord?.id, caseRecord?.lineUserId, docType]);

  // Fetch status
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetchLineOaStatus()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch(() => {
        if (active) setStatus(null);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const loadContacts = async () => {
    if (!user) return;
    setIsLoadingContacts(true);
    setContactsError('');
    try {
      const list = await fetchLineOaContacts();
      setContacts(list);
    } catch (err) {
      setContactsError(
        err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อผู้ติดต่อ LINE OA ได้'
      );
    } finally {
      setIsLoadingContacts(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !user) return;
    if (showPicker || !caseRecord?.lineUserId) {
      void loadContacts();
    }
  }, [isOpen, user, showPicker, caseRecord?.lineUserId]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.userId.toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q)
    );
  }, [contacts, searchQuery]);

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

  const executeSend = async (sendSummaryOnly = false) => {
    if (!user) {
      setSendError('กรุณาเข้าสู่ระบบ Google ก่อนส่งเอกสารเข้า LINE OA');
      return;
    }
    if (!effectiveRecipientId) {
      setSendError('กรุณาเลือกลูกค้า LINE OA ที่ต้องการรับเอกสาร');
      setShowPicker(true);
      return;
    }
    if (!sendSummaryOnly && (!imageBlob || isPreparingImage)) {
      setSendError('กรุณารอสักครู่ ระบบกำลังสร้างไฟล์รูปภาพเอกสาร');
      return;
    }

    setIsSending(true);
    setSendError('');
    triggerHaptic('medium');

    try {
      const mergedDetails: LineNotifyDetails = {
        ...details,
        ...(docNumber ? { docNumber } : {}),
      };

      const res = await sendLineOaDocumentImage({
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

      let latestList: SavedCaseRecord[] | undefined;
      if (caseRecord) {
        if (selectedContact && linkToCase) {
          latestList = updateCaseLineLink(caseRecord.id, {
            lineUserId: selectedContact.userId,
            lineDisplayName: selectedContact.displayName,
            linePictureUrl: selectedContact.pictureUrl,
          });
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
        sendSummaryOnly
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
      onClick={(e) => {
        if (e.target === e.currentTarget && !isClosing && !isSending) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-[80] flex items-center justify-center p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-slate-950/75 overflow-y-auto overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-white rounded-3xl w-full max-w-xl max-h-[calc(100dvh-1.25rem)] min-h-0 flex flex-col shadow-2xl border border-emerald-200/80 overflow-hidden my-auto ${sheetAnimClass}`}
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black truncate">
                ส่งเอกสารเข้า LINE OA
              </h3>
              <p className="text-[11px] text-emerald-100 truncate">
                {docTitle}
                {docNumber ? ` • ${docNumber}` : ''}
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

          {/* Document Thumbnail Preview */}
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

          {/* Recipient Section */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Link2 className="w-4 h-4 text-emerald-600" />
                <span>ผู้รับเอกสาร (บัญชี LINE OA ลูกค้า)</span>
              </span>

              {effectiveRecipientId && (
                <button
                  type="button"
                  onClick={() => setShowPicker((v) => !v)}
                  className="text-[11px] font-bold text-sky-700 hover:text-sky-900 cursor-pointer"
                >
                  {showPicker ? 'ซ่อนรายชื่อ' : 'เปลี่ยนผู้รับ'}
                </button>
              )}
            </div>

            {effectiveRecipientId ? (
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <div className="flex items-center gap-2.5 min-w-0">
                  {effectivePictureUrl ? (
                    <img
                      src={effectivePictureUrl}
                      alt={effectiveDisplayName}
                      className="w-9 h-9 rounded-full object-cover border border-emerald-300 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                      LINE
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-black text-slate-900 truncate flex items-center gap-1.5">
                      <span className="truncate">{effectiveDisplayName}</span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 shrink-0">
                        {isUsingCaseLinked ? 'ผูกกับเคสแล้ว' : 'เลือกผู้รับแล้ว'}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-500">
                      ID: {maskLineUserId(effectiveRecipientId)}
                    </div>
                  </div>
                </div>
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-[11.5px] text-amber-900">
                {caseRecord
                  ? 'เคสนี้ยังไม่ได้ผูกบัญชี LINE OA — กรุณาเลือกลูกค้าจากรายชื่อด้านล่างเพื่อส่งเอกสาร'
                  : 'กรุณาเลือกลูกค้า LINE OA ที่ต้องการส่งเอกสารให้'}
              </div>
            )}

            {/* Checkbox to save LINE link back to saved case when picking new contact */}
            {caseRecord && selectedContact && selectedContact.userId !== caseRecord.lineUserId && (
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

            {/* Contact Picker */}
            {showPicker && user && (
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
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

                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {isLoadingContacts ? (
                    <div className="py-5 text-center text-xs text-slate-500">
                      กำลังโหลดรายชื่อลูกค้า LINE OA...
                    </div>
                  ) : filteredContacts.length === 0 ? (
                    <div className="py-5 text-center text-xs text-slate-500 px-3">
                      {contacts.length === 0
                        ? 'ยังไม่มีรายชื่อลูกค้าทัก LINE OA (ให้ลูกค้าทักแชท/เพิ่มเพื่อน OA ก่อน หรือกรอก User ID)'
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
                                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 font-bold text-xs flex items-center justify-center shrink-0">
                                {c.displayName.slice(0, 2)}
                              </div>
                            )}
                            <div className="min-w-0">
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
              </div>
            )}
          </div>

          {/* Options & Custom Note */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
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

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                ข้อความแจ้งลูกค้าเพิ่มเติม (แก้ไขได้ตามต้องการ):
              </label>
              <textarea
                rows={2}
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="พิมพ์ข้อความแจ้งลูกค้าเพิ่มเติม..."
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500 focus:bg-white resize-none"
              />
            </div>
          </div>

          {/* Error Box + Fallback Action */}
          {sendError && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{sendError}</span>
              </div>
              {effectiveRecipientId && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void executeSend(true)}
                    disabled={isSending}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    ส่งเฉพาะการ์ดสรุป (LINE Flex) แทน
                  </button>
                </div>
              )}
            </div>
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
            onClick={() => void executeSend(false)}
            disabled={
              isSending ||
              isPreparingImage ||
              !imageBlob ||
              !user ||
              !effectiveRecipientId
            }
            className="flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-md shadow-emerald-600/25 cursor-pointer disabled:opacity-50 transition-all active:scale-95"
          >
            {isSending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>กำลังส่งเข้า LINE OA...</span>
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
