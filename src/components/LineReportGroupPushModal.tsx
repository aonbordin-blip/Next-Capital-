import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Users,
  Send,
  RefreshCw,
  Search,
  Check,
  Sparkles,
  MessageSquareText,
  AlertCircle,
  LogIn,
  Loader2,
  BarChart3,
  ClipboardCheck,
} from 'lucide-react';
import { useModalTransition } from '../hooks/useModalTransition';
import { useFirebase } from '../contexts/FirebaseContext';
import { triggerHaptic } from '../utils/haptics';
import {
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

export type ReportGroupPushType = 'daily_report' | 'period_closing';

interface LineReportGroupPushModalProps {
  isOpen: boolean;
  onClose: () => void;
  reportType: ReportGroupPushType;
  details: LineNotifyDetails;
  fallbackReportText: string;
  onSentSuccess?: (groupLabel: string) => void;
}

export const LineReportGroupPushModal: React.FC<LineReportGroupPushModalProps> = ({
  isOpen,
  onClose,
  reportType,
  details,
  fallbackReportText,
  onSentSuccess,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );
  const { user: firebaseUser, isSigningIn, signInWithGoogle } = useFirebase();

  const [sendAsFlex, setSendAsFlex] = useState<boolean>(true);
  const [noteOrText, setNoteOrText] = useState<string>('');
  const [lineStatus, setLineStatus] = useState<LineOaStatus | null>(null);
  const [lineGroups, setLineGroups] = useState<LineOaGroupRecord[]>(() => getLocalLineGroups());
  const [isLoadingGroups, setIsLoadingGroups] = useState<boolean>(false);
  const [groupsError, setGroupsError] = useState<string>('');
  const [groupSearch, setGroupSearch] = useState<string>('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendError, setSendError] = useState<string>('');

  const refreshLineGroups = async () => {
    setIsLoadingGroups(true);
    setGroupsError('');
    try {
      const list = await fetchLineOaGroups();
      setLineGroups(list);
      setSelectedGroupId((prev) => {
        if (prev && list.some((g) => g.groupId === prev && g.isJoined)) return prev;
        return list.find((g) => g.isJoined)?.groupId || '';
      });
    } catch (err) {
      setGroupsError(
        err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อกลุ่มงาน LINE OA ได้'
      );
    } finally {
      setIsLoadingGroups(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSendAsFlex(true);
    setNoteOrText('');
    setGroupSearch('');
    setSendError('');
    setGroupsError('');

    const cached = getLocalLineGroups();
    if (cached.length > 0) {
      setLineGroups(cached);
      setSelectedGroupId((prev) => {
        if (prev && cached.some((g) => g.groupId === prev && g.isJoined)) return prev;
        return cached.find((g) => g.isJoined)?.groupId || '';
      });
    }

    void fetchLineOaStatus()
      .then((s) => {
        setLineStatus(s);
        if (s.authChecked && !s.configured) {
          setLineGroups([]);
          setSelectedGroupId('');
        } else if (firebaseUser && s.configured) {
          void refreshLineGroups();
        }
      })
      .catch(() => setLineStatus(null));
  }, [isOpen, firebaseUser?.uid]);

  useEffect(() => {
    const handleGroupsUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<LineOaGroupRecord[] | { groups?: LineOaGroupRecord[] }>).detail;
      if (Array.isArray(detail)) {
        setLineGroups(detail);
      } else if (Array.isArray(detail?.groups)) {
        setLineGroups(detail.groups);
      } else {
        setLineGroups(getLocalLineGroups());
      }
    };
    window.addEventListener(LINE_GROUPS_UPDATED_EVENT, handleGroupsUpdated);
    return () => window.removeEventListener(LINE_GROUPS_UPDATED_EVENT, handleGroupsUpdated);
  }, []);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return lineGroups;
    return lineGroups.filter(
      (g) =>
        (g.customAlias || '').toLowerCase().includes(q) ||
        g.groupName.toLowerCase().includes(q) ||
        g.groupId.toLowerCase().includes(q)
    );
  }, [lineGroups, groupSearch]);

  const handleConfirmSend = async () => {
    if (!firebaseUser) {
      setSendError('กรุณาเข้าสู่ระบบด้วย Google ก่อนส่งเข้ากลุ่ม LINE OA');
      return;
    }
    const targetGroup = lineGroups.find((g) => g.groupId === selectedGroupId && g.isJoined);
    if (!targetGroup) {
      setSendError('กรุณาเลือกกลุ่มงาน LINE OA ปลายทางที่บอทยังอยู่ในกลุ่ม');
      return;
    }

    setIsSending(true);
    setSendError('');
    triggerHaptic('medium');

    try {
      const textPayload = sendAsFlex
        ? noteOrText.trim() || undefined
        : noteOrText.trim() || fallbackReportText;

      const res = await sendLineOaMessage({
        targetId: targetGroup.groupId,
        lineUserId: targetGroup.groupId,
        messageType: reportType,
        sendAsFlex,
        customText: textPayload,
        details,
      });

      if (!res.ok) {
        triggerHaptic('warning');
        setSendError(res.error || 'ไม่สามารถส่งรายงานเข้ากลุ่ม LINE OA ได้');
        return;
      }

      const groupLabel = targetGroup.customAlias?.trim() || targetGroup.groupName;
      triggerHaptic('success');
      onSentSuccess?.(groupLabel);
      onClose();
    } catch (err) {
      triggerHaptic('warning');
      setSendError(
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งเข้ากลุ่ม LINE OA'
      );
    } finally {
      setIsSending(false);
    }
  };

  if (!shouldRender || typeof document === 'undefined') return null;

  const isDaily = reportType === 'daily_report';
  const dailyDealers = Array.isArray(details.dailyDealers) ? details.dailyDealers : [];
  const dailyDateText = details.dailyReportDateText?.trim() || '-';
  const dailyTotalCases = details.dailyTotalCases ?? 0;
  const dailyNcapTotal = dailyDealers.reduce((sum, d) => {
    const ncapSum = d.finances.reduce((acc, f) => {
      if (!/ncap|next/i.test(f.name)) return acc;
      const m = String(f.count || '0').match(/\d+/);
      return acc + (m ? parseInt(m[0], 10) : 0);
    }, 0);
    return sum + ncapSum;
  }, 0);
  const dailyNcapPct =
    dailyTotalCases > 0 ? Math.round((dailyNcapTotal / dailyTotalCases) * 100) : 0;

  const closingPeriodLabel = details.closingPeriodLabel?.trim() || '-';
  const closingOfficerTag =
    details.closingOfficerTag?.trim() || details.officerName?.trim() || 'เจ้าหน้าที่';
  const closingApprove = details.closingApproveCount ?? 0;
  const closingDelivered = details.closingDeliveredCount ?? 0;
  const closingPendingNames = Array.isArray(details.closingPendingNames)
    ? details.closingPendingNames
    : [];
  const closingPendingCount = details.closingPendingCount ?? closingPendingNames.length;
  const closingDenominator =
    closingApprove > 0 ? closingApprove : closingDelivered + closingPendingCount;
  const closingDeliveryPct =
    closingDenominator > 0
      ? Math.min(100, Math.round((closingDelivered / closingDenominator) * 100))
      : 0;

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
      className={`fixed inset-0 z-[85] flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/75 overflow-hidden overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative bg-white dark:bg-slate-900 rounded-3xl w-full max-w-lg max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 flex flex-col shadow-2xl overflow-hidden border border-teal-200/80 dark:border-teal-800/60 my-auto ${sheetAnimClass}`}
      >
        <div
          className={`shrink-0 px-4 sm:px-5 py-3.5 text-white flex items-center justify-between gap-2.5 ${
            isDaily
              ? 'bg-gradient-to-r from-teal-700 via-emerald-700 to-sky-700'
              : 'bg-gradient-to-r from-sky-700 via-blue-700 to-teal-600'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
              {isDaily ? <BarChart3 className="w-5 h-5" /> : <ClipboardCheck className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                {isDaily ? 'ส่งรายงานประจำวันเข้ากลุ่ม LINE OA' : 'ส่งสรุปยอดปิดเข้ากลุ่ม LINE OA'}
              </h3>
              <p className="text-[11px] text-sky-100 truncate">
                {isDaily
                  ? `วันที่ ${dailyDateText} · ${dailyDealers.length} ดีลเลอร์ · รวม ${dailyTotalCases} เคส`
                  : `งวด ${closingPeriodLabel} · Approve ${closingApprove} · ยกยอด ${closingPendingCount}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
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
                  กรุณากดปุ่ม <strong>LINE OA</strong> บนแถบเมนูด้านบนเพื่อกรอก Channel Access Token และ Channel Secret ของ LINE OA คุณก่อนส่งรายงานเข้ากลุ่ม
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Format Toggle: Flex Card vs Standard Text */}
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setSendAsFlex(true);
                    setNoteOrText('');
                  }}
                  className={`min-h-[44px] py-2 px-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    sendAsFlex
                      ? 'bg-gradient-to-r from-[#06C755] to-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>การ์ด LINE Flex</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setSendAsFlex(false);
                    setNoteOrText(fallbackReportText);
                  }}
                  className={`min-h-[44px] py-2 px-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    !sendAsFlex
                      ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                  <span>ข้อความรายงาน</span>
                </button>
              </div>

              {/* Work Group Picker */}
              <div className="bg-white dark:bg-slate-800/70 rounded-2xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <span>เลือกกลุ่มงานปลายทาง</span>
                  </span>
                  <button
                    type="button"
                    disabled={isLoadingGroups}
                    onClick={() => void refreshLineGroups()}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-teal-50 dark:bg-slate-900 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isLoadingGroups ? 'animate-spin' : ''}`} />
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
                      className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-teal-500"
                    />
                  </div>
                )}

                {groupsError && (
                  <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
                    {groupsError}
                  </div>
                )}

                {isLoadingGroups && lineGroups.length === 0 ? (
                  <div className="py-5 text-center text-xs text-slate-500">
                    กำลังโหลดรายชื่อกลุ่มงาน LINE OA...
                  </div>
                ) : lineGroups.length === 0 ? (
                  <div className="p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/60 text-[11px] text-slate-700 dark:text-slate-200 space-y-1.5">
                    <p className="font-extrabold text-slate-900 dark:text-white">
                      ยังไม่พบกลุ่มงาน LINE OA ในระบบ
                    </p>
                    <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                      <li>เปิดสิทธิ์ &ldquo;อนุญาตให้บัญชีเข้าร่วมกลุ่มได้&rdquo; ใน LINE OA Manager</li>
                      <li>เชิญบอทเข้ากลุ่มทีมงานแล้วพิมพ์ทักในกลุ่ม 1 ข้อความ</li>
                      <li>กดปุ่ม &ldquo;รีเฟรช&rdquo; ด้านบนเพื่อให้กลุ่มขึ้นให้เลือกทันที</li>
                    </ol>
                  </div>
                ) : filteredGroups.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-500">
                    ไม่พบกลุ่มงานที่ตรงกับคำค้นหา
                  </div>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700/70 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                    {filteredGroups.map((g) => {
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
                            setSendError('');
                          }}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            isPicked
                              ? 'bg-teal-50 dark:bg-teal-950/50'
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
                              <div className="w-8 h-8 rounded-full bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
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
                            <Check className="w-4 h-4 text-teal-600 shrink-0" />
                          ) : (
                            <span className="text-[10.5px] font-bold text-teal-700 px-2 py-0.5 rounded-lg bg-teal-50 border border-teal-200 shrink-0">
                              เลือก
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Flex Live Visual Preview (1:1 with LINE OA output) */}
              {sendAsFlex && isDaily && (
                <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-[#F8FAFC] text-xs">
                  <div className="px-3.5 py-3 bg-[#E6F9F5] space-y-1.5 border-b border-[#CCFBF1]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-[#0F766E] tracking-wide">
                        NEXT CAPITAL · DAILY REPORT
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#0D9488] text-white text-[10px] font-bold shrink-0">
                        วันที่ {dailyDateText}
                      </span>
                    </div>
                    <div className="text-[14.5px] font-bold text-[#0F172A] leading-snug">
                      รายงานยอดประจำวัน
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-full bg-white border border-[#99F6E4] text-[#0F766E] text-[10px] font-bold">
                        รวม {dailyTotalCases} เคส
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#E0F2FE] border border-[#BAE6FD] text-[#0369A1] text-[10px] font-bold">
                        NCAP {dailyNcapTotal} ({dailyNcapPct}%)
                      </span>
                      <span className="text-[11px] font-bold text-[#475569]">
                        {dailyDealers.length} ดีลเลอร์
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 bg-[#F8FAFC] space-y-2 text-xs tabular-nums">
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                      {dailyDealers.slice(0, 6).map((d, idx) => {
                        const sub = d.subtotal ?? 0;
                        const hasCases = sub > 0;

                        return (
                          <div
                            key={`${d.dealerName}-${idx}`}
                            className={`rounded-xl overflow-hidden bg-white border ${
                              hasCases ? 'border-[#99F6E4]' : 'border-[#E2E8F0]'
                            }`}
                          >
                            <div
                              className={`px-2.5 py-1.5 border-b flex items-center gap-2 ${
                                hasCases
                                  ? 'bg-[#F0FDFA] border-[#CCFBF1]'
                                  : 'bg-[#F8FAFC] border-[#E2E8F0]'
                              }`}
                            >
                              <span
                                className={`w-1 h-3.5 rounded-full shrink-0 ${
                                  hasCases ? 'bg-[#0D9488]' : 'bg-[#94A3B8]'
                                }`}
                              />
                              <span className="font-bold text-[#0F172A] text-xs truncate">
                                {d.dealerName}
                              </span>
                            </div>

                            <div className="p-2">
                              {d.finances.length === 0 ? (
                                <div className="text-[10.5px] text-[#94A3B8]">
                                  ยังไม่มีรายการไฟแนนซ์
                                </div>
                              ) : (
                                <div className="grid grid-cols-2 gap-1.5">
                                  {d.finances.map((f, fIdx) => {
                                    const isNcap = /ncap|next/i.test(f.name);
                                    const trimmedCount = f.count.trim();
                                    const isZero =
                                      trimmedCount === '0' ||
                                      trimmedCount === '-' ||
                                      trimmedCount === '0 เคส';
                                    const badgeText = isZero
                                      ? '0'
                                      : /^\d+$/.test(trimmedCount)
                                      ? `${trimmedCount} เคส`
                                      : trimmedCount;

                                    const tileCls = isNcap
                                      ? isZero
                                        ? 'bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]'
                                        : 'bg-[#E0F2FE] border-[#38BDF8] text-[#0369A1]'
                                      : isZero
                                      ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                                      : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F172A]';

                                    const badgeCls = isNcap
                                      ? isZero
                                        ? 'bg-[#E0F2FE] text-[#0284C7]'
                                        : 'bg-[#0369A1] text-white'
                                      : isZero
                                      ? 'bg-[#E2E8F0] text-[#475569]'
                                      : 'bg-[#047857] text-white';

                                    return (
                                      <div
                                        key={`${f.name}-${fIdx}`}
                                        className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border min-w-0 ${tileCls}`}
                                      >
                                        <span
                                          className={`text-[11px] leading-tight truncate ${
                                            isNcap || !isZero ? 'font-bold' : 'font-medium'
                                          }`}
                                        >
                                          {isNcap ? `★ ${f.name}` : f.name}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 leading-none ${badgeCls}`}
                                        >
                                          {badgeText}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {dailyDealers.length > 6 && (
                        <div className="text-center text-[10.5px] text-slate-500">
                          ...แสดงตัวอย่าง 6 จาก {dailyDealers.length} ดีลเลอร์ (ส่งจริงครบทั้งหมด)
                        </div>
                      )}
                    </div>

                    {noteOrText.trim() && (
                      <div className="rounded-[10px] p-2 bg-[#FFFBEB] border border-[#FDE68A] space-y-0.5">
                        <span className="text-[10px] font-bold text-[#B45309] block">หมายเหตุ</span>
                        <p className="text-xs text-[#78350F] whitespace-pre-wrap">
                          {noteOrText.trim()}
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="px-3 py-2 text-center text-[10.5px] font-bold text-[#0F766E] bg-[#F0FDFA]">
                    {details.officerName?.trim()
                      ? `ผู้รายงาน: ${details.officerName.trim()}`
                      : 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)'}
                  </div>
                </div>
              )}

              {sendAsFlex && !isDaily && (
                <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-[#F8FAFC] text-xs">
                  <div className="p-4 bg-[#EAF5FF] space-y-1.5 border-b border-[#BAE6FD]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-[#0369A1] tracking-wide">
                        NEXT CAPITAL · PERIOD CLOSING
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#0284C7] text-white text-[10px] font-bold shrink-0">
                        สรุปยอดปิด
                      </span>
                    </div>
                    <div className="text-[15px] font-bold text-[#0F172A] leading-snug">
                      สรุปปิดยอด {closingPeriodLabel}
                    </div>
                    <div className="text-[11px] font-bold text-[#0369A1]">
                      เจ้าหน้าที่: {closingOfficerTag}
                    </div>
                  </div>
                  <div className="p-3.5 bg-[#F8FAFC] space-y-3 text-xs tabular-nums">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-xl p-2.5 bg-white border border-[#7DD3FC] text-center">
                        <div className="text-[10px] font-bold text-[#0369A1]">Approve</div>
                        <div className="text-lg font-extrabold text-[#0C4A6E] leading-tight mt-0.5">
                          {closingApprove}
                        </div>
                        <div className="text-[9.5px] text-[#0284C7]">เคส</div>
                      </div>
                      <div className="rounded-xl p-2.5 bg-[#ECFDF5] border border-[#6EE7B7] text-center">
                        <div className="text-[10px] font-bold text-[#047857]">รับรถแล้ว</div>
                        <div className="text-lg font-extrabold text-[#064E3B] leading-tight mt-0.5">
                          {closingDelivered}
                        </div>
                        <div className="text-[9.5px] text-[#059669]">คัน</div>
                      </div>
                      <div className="rounded-xl p-2.5 bg-[#FFFBEB] border border-[#FCD34D] text-center">
                        <div className="text-[10px] font-bold text-[#B45309]">ยกยอด</div>
                        <div className="text-lg font-extrabold text-[#78350F] leading-tight mt-0.5">
                          {closingPendingCount}
                        </div>
                        <div className="text-[9.5px] text-[#D97706]">คัน</div>
                      </div>
                    </div>

                    <div className="rounded-xl p-3 bg-white border border-[#E2E8F0] space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-bold text-[#334155]">
                          อัตราการรับรถ (ปิดส่งมอบ)
                        </span>
                        <span className="text-xs font-bold text-[#047857]">
                          {closingDeliveryPct}% ({closingDelivered}/{closingDenominator})
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                        {closingDeliveryPct > 0 && (
                          <div
                            className="h-full rounded-full bg-[#059669]"
                            style={{ width: `${Math.max(6, Math.min(100, closingDeliveryPct))}%` }}
                          />
                        )}
                      </div>
                    </div>

                    {closingPendingNames.length > 0 ? (
                      <div className="rounded-[14px] overflow-hidden bg-white border border-[#FCD34D]">
                        <div className="px-3 py-2.5 bg-[#FFFBEB] border-b border-[#FDE68A] flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#92400E]">
                            ⏳ รายชื่อยกยอด / รอรับรถ
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-[#D97706] text-white text-[10px] font-bold shrink-0">
                            {closingPendingCount} ราย
                          </span>
                        </div>
                        <div className="p-3 space-y-2 max-h-40 overflow-y-auto">
                          {closingPendingNames.map((name, idx) => (
                            <div
                              key={`${name}-${idx}`}
                              className="flex items-center gap-2 text-xs font-bold text-[#0F172A]"
                            >
                              <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#FCD34D] text-[#B45309] text-[10px] font-bold shrink-0">
                                {idx + 1}
                              </span>
                              <span className="truncate">{name}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl p-3 bg-[#ECFDF5] border border-[#6EE7B7] text-center text-xs font-bold text-[#065F46]">
                        🎉 รับรถครบแล้ว ไม่มีเคสยกยอด
                      </div>
                    )}

                    {noteOrText.trim() && (
                      <div className="rounded-[10px] p-2.5 bg-[#FFFBEB] border border-[#FDE68A] space-y-0.5">
                        <span className="text-[10px] font-bold text-[#B45309] block">หมายเหตุ</span>
                        <p className="text-xs text-[#78350F] whitespace-pre-wrap">
                          {noteOrText.trim()}
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="px-3 py-2.5 text-center text-[10.5px] font-bold text-[#0369A1] bg-[#F0F9FF]">
                    เจ้าหน้าที่: {closingOfficerTag} · Next Capital
                  </div>
                </div>
              )}

              {/* Note / Editable Text */}
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {sendAsFlex
                    ? 'หมายเหตุเพิ่มเติมท้ายการ์ด (เว้นว่างได้):'
                    : 'ข้อความรายงานที่จะส่งเข้ากลุ่ม (แก้ไขก่อนส่งได้):'}
                </label>
                <textarea
                  rows={sendAsFlex ? 2 : 7}
                  value={noteOrText}
                  onChange={(e) => setNoteOrText(e.target.value)}
                  placeholder={
                    sendAsFlex
                      ? 'พิมพ์หมายเหตุสั้นๆ ถึงทีมงาน (ถ้ามี)...'
                      : 'ข้อความรายงาน...'
                  }
                  className="w-full p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-teal-500 font-medium leading-relaxed"
                />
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

        <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={
              isSending ||
              !firebaseUser ||
              !lineStatus?.configured ||
              !selectedGroupId
            }
            onClick={() => void handleConfirmSend()}
            className="min-h-[44px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#06C755] via-emerald-600 to-teal-600 hover:brightness-105 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-emerald-600/25 cursor-pointer disabled:opacity-50 transition-all active:scale-95"
          >
            {isSending ? (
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
  );
};
