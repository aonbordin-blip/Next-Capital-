import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Send,
  Users,
  CalendarDays,
  AlertCircle,
  Link2,
  Sparkles,
  RefreshCw,
  LogIn,
  MessageCircle,
  Filter,
} from 'lucide-react';
import { SavedCaseRecord } from '../types';
import { useModalTransition } from '../hooks/useModalTransition';
import { useFirebase } from '../contexts/FirebaseContext';
import { triggerHaptic } from '../utils/haptics';
import { formatBaht } from '../data/proposals';
import { MarqueeText } from './MarqueeText';
import {
  getCustomerDisplayName,
  getLocalTodayDateStr,
  getNineInstallmentSchedule,
  InstallmentDueSlot,
  updateCaseLineNotified,
} from '../utils/savedCasesStorage';
import {
  buildDefaultLineMessageText,
  buildLineNotifyDetailsFromCase,
  fetchLineOaStatus,
  LineBatchSendItem,
  LineBatchSendResultItem,
  LineOaStatus,
  resolveCaseBikeModelCode,
  sendLineOaBatchMessages,
} from '../utils/lineOaClient';

export interface LineGroupCohortOption {
  monthKey: string;
  firstDueLabelShort: string;
  firstDueLabelLong: string;
  cycleRangeText: string;
  records: SavedCaseRecord[];
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  groups: LineGroupCohortOption[];
  initialGroupKey: string;
  onOpenSingleLineLink: (record: SavedCaseRecord) => void;
  onCasesUpdated: (updatedList: SavedCaseRecord[]) => void;
  onNotify: (msg: string) => void;
}

type GroupTargetMode = 'auto' | number;

interface ResolvedRecipientRow {
  record: SavedCaseRecord;
  customerName: string;
  bikeModel: string;
  bikeModelCode: string;
  monthlyInstallment: number;
  targetSlot: InstallmentDueSlot;
  isPaidTarget: boolean;
  isOverdueTarget: boolean;
  isDueSoonTarget: boolean;
  isLinked: boolean;
}

function addDaysIso(isoDate: string, days: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2] + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const LineGroupNotifyModal: React.FC<Props> = ({
  isOpen,
  onClose,
  groups,
  initialGroupKey,
  onOpenSingleLineLink,
  onCasesUpdated,
  onNotify,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );
  const { user, isSigningIn, signInWithGoogle, signOut } = useFirebase();

  const [selectedGroupKey, setSelectedGroupKey] = useState<string>(initialGroupKey || 'ALL');
  const [targetMode, setTargetMode] = useState<GroupTargetMode>(1);
  const [skipPaid, setSkipPaid] = useState<boolean>(true);
  const [sendAsFlex, setSendAsFlex] = useState<boolean>(true);
  const [groupNoteText, setGroupNoteText] = useState<string>(
    'สามารถชำระค่างวดและส่งสลิปผ่านแชทนี้ได้เลยครับ'
  );
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});

  const [status, setStatus] = useState<LineOaStatus | null>(null);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendError, setSendError] = useState<string>('');
  const [sendResults, setSendResults] = useState<Record<string, LineBatchSendResultItem>>({});

  const isAdminBlocked = Boolean(user && status?.authChecked && status.isAdmin === false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedGroupKey(initialGroupKey || (groups[0]?.monthKey ?? 'ALL'));
    setTargetMode(initialGroupKey && initialGroupKey !== 'ALL' ? 1 : 'auto');
    setSkipPaid(true);
    setSendAsFlex(true);
    setSendError('');
    setSendResults({});
  }, [isOpen, initialGroupKey]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void fetchLineOaStatus()
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {
        if (active) setStatus(null);
      });
    return () => {
      active = false;
    };
  }, [isOpen, user?.uid]);

  const activeGroupMeta = useMemo(() => {
    if (selectedGroupKey === 'ALL') return null;
    return groups.find((g) => g.monthKey === selectedGroupKey) || null;
  }, [groups, selectedGroupKey]);

  const activeRecords = useMemo(() => {
    if (selectedGroupKey === 'ALL') {
      const seen = new Set<string>();
      const list: SavedCaseRecord[] = [];
      groups.forEach((g) => {
        g.records.forEach((r) => {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            list.push(r);
          }
        });
      });
      return list;
    }
    return activeGroupMeta?.records || [];
  }, [groups, selectedGroupKey, activeGroupMeta]);

  const todayIso = getLocalTodayDateStr();
  const plus7Iso = useMemo(() => addDaysIso(todayIso, 7), [todayIso]);

  const recipientRows: ResolvedRecipientRow[] = useMemo(() => {
    return activeRecords.map((record) => {
      const schedule = getNineInstallmentSchedule(record);
      let targetSlot: InstallmentDueSlot;
      if (targetMode === 'auto') {
        targetSlot =
          schedule.find((s) => s.status !== 'paid' && (s.status === 'unpaid' || s.isoDate < todayIso)) ||
          schedule.find((s) => s.status !== 'paid' && s.isoDate >= todayIso && s.isoDate <= plus7Iso) ||
          schedule.find((s) => s.status !== 'paid') ||
          schedule[0];
      } else {
        targetSlot =
          schedule.find((s) => s.installmentNo === targetMode) || schedule[0];
      }

      const isPaidTarget = targetSlot.status === 'paid';
      const isOverdueTarget =
        !isPaidTarget && (targetSlot.status === 'unpaid' || targetSlot.isoDate < todayIso);
      const isDueSoonTarget =
        !isPaidTarget &&
        !isOverdueTarget &&
        targetSlot.isoDate >= todayIso &&
        targetSlot.isoDate <= plus7Iso;

      return {
        record,
        customerName: getCustomerDisplayName(record),
        bikeModel:
          record.bikeModelName?.trim() ||
          (record.bikeModelCode ? `รุ่น ${record.bikeModelCode}` : 'รถจักรยานยนต์'),
        bikeModelCode: resolveCaseBikeModelCode(record) || '',
        monthlyInstallment: Math.round(record.snapshot?.monthlyInstallment || 0),
        targetSlot,
        isPaidTarget,
        isOverdueTarget,
        isDueSoonTarget,
        isLinked: Boolean(record.lineUserId),
      };
    });
  }, [activeRecords, targetMode, todayIso, plus7Iso]);

  // Auto-select eligible linked recipients whenever group / targetMode / skipPaid / linkage updates
  useEffect(() => {
    if (!isOpen) return;
    const next: Record<string, boolean> = {};
    recipientRows.forEach((row) => {
      if (row.isLinked && (!skipPaid || !row.isPaidTarget)) {
        next[row.record.id] = true;
      }
    });
    setSelectedIds(next);
    setSendResults({});
    setSendError('');
  }, [isOpen, selectedGroupKey, targetMode, skipPaid, activeRecords]);

  const linkedRows = useMemo(
    () => recipientRows.filter((r) => r.isLinked),
    [recipientRows]
  );

  const visibleRows = useMemo(
    () => (skipPaid ? recipientRows.filter((r) => !r.isPaidTarget) : recipientRows),
    [recipientRows, skipPaid]
  );

  const selectedRows = useMemo(
    () =>
      visibleRows.filter(
        (r) => r.isLinked && Boolean(selectedIds[r.record.id])
      ),
    [visibleRows, selectedIds]
  );

  const unlinkedCount = recipientRows.length - linkedRows.length;

  const sampleRow = selectedRows[0] || visibleRows[0] || recipientRows[0] || null;
  const samplePreviewText = useMemo(() => {
    if (!sampleRow) return '';
    const details = buildLineNotifyDetailsFromCase(sampleRow.record, {
      installmentNo: sampleRow.targetSlot.installmentNo,
      dueDateText: sampleRow.targetSlot.formattedFull,
      isOverdue: sampleRow.isOverdueTarget,
    });
    const baseText = buildDefaultLineMessageText('payment_reminder', details);
    return groupNoteText.trim() ? `${baseText}\n${groupNoteText.trim()}` : baseText;
  }, [sampleRow, groupNoteText]);

  const toggleAllVisibleLinked = (checked: boolean) => {
    triggerHaptic('light');
    const next: Record<string, boolean> = { ...selectedIds };
    visibleRows.forEach((row) => {
      if (row.isLinked) {
        next[row.record.id] = checked;
      }
    });
    setSelectedIds(next);
  };

  const handleSendGroup = async () => {
    if (selectedRows.length === 0) return;
    setIsSending(true);
    setSendError('');

    try {
      const note = groupNoteText.trim();
      const items: LineBatchSendItem[] = selectedRows.map((row) => {
        const details = buildLineNotifyDetailsFromCase(row.record, {
          installmentNo: row.targetSlot.installmentNo,
          dueDateText: row.targetSlot.formattedFull,
          isOverdue: row.isOverdueTarget,
        });
        const messageText = sendAsFlex
          ? note || undefined
          : note
          ? `${buildDefaultLineMessageText('payment_reminder', details)}\n${note}`
          : buildDefaultLineMessageText('payment_reminder', details);

        return {
          caseId: row.record.id,
          lineUserId: row.record.lineUserId || '',
          messageType: 'payment_reminder',
          customText: messageText,
          sendAsFlex,
          details,
        };
      });

      const res = await sendLineOaBatchMessages(items);
      if (!res.ok && res.results.length === 0) {
        triggerHaptic('warning');
        setSendError(res.error || 'ส่งข้อความแจ้งเตือนกลุ่มไม่สำเร็จ');
        return;
      }

      const resultMap: Record<string, LineBatchSendResultItem> = {};
      let latestList: SavedCaseRecord[] | null = null;
      const groupTitle = activeGroupMeta
        ? `กลุ่มงวดแรก ${activeGroupMeta.firstDueLabelShort}`
        : 'แจ้งเตือนกลุ่ม';

      res.results.forEach((r) => {
        resultMap[r.caseId] = r;
        if (r.ok && r.caseId) {
          const matchedRow = selectedRows.find((sr) => sr.record.id === r.caseId);
          const instNo = matchedRow?.targetSlot.installmentNo || 1;
          latestList = updateCaseLineNotified(
            r.caseId,
            `แจ้งเตือนกลุ่มงวดที่ ${instNo} (${groupTitle})`
          );
        }
      });

      setSendResults(resultMap);
      if (latestList) {
        onCasesUpdated(latestList);
      }

      if (res.failedCount === 0) {
        triggerHaptic('success');
        onNotify(`✓ ส่งแจ้งเตือนกลุ่ม LINE OA สำเร็จ ${res.sentCount} ราย`);
      } else {
        triggerHaptic('warning');
        setSendError(
          `ส่งสำเร็จ ${res.sentCount} ราย, ไม่สำเร็จ ${res.failedCount} ราย (ดูรายละเอียดที่รายชื่อด้านล่าง)`
        );
        onNotify(`ส่ง LINE กลุ่มสำเร็จ ${res.sentCount}/${res.total} ราย`);
      }
    } catch (err) {
      triggerHaptic('warning');
      setSendError(
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งข้อความแจ้งเตือนกลุ่ม'
      );
    } finally {
      setIsSending(false);
    }
  };

  if (!shouldRender || typeof document === 'undefined') return null;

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
      className={`fixed inset-0 z-[72] flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/70 backdrop-blur-xs overflow-y-auto overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative bg-white dark:bg-slate-900 rounded-3xl w-full max-w-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 flex flex-col shadow-2xl overflow-hidden border border-emerald-200/80 dark:border-emerald-800/60 my-auto ${sheetAnimClass}`}
      >
        <div className="h-[3px] w-full bg-gradient-to-r from-[#06C755] via-emerald-500 to-sky-500 shrink-0" />

        {/* Header */}
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-50/90 via-white to-sky-50/80 dark:from-emerald-950/40 dark:via-slate-900 dark:to-sky-950/30 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#06C755] to-sky-600 text-white flex items-center justify-center shadow-md shadow-emerald-500/20 shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white min-w-0 flex-1">
                  <MarqueeText>ส่งแจ้งเตือนค่างวดแบบเป็นกลุ่ม (LINE OA)</MarqueeText>
                </h3>
                {status && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${
                      status.configured
                        ? 'bg-emerald-100/90 text-emerald-800 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-amber-100/90 text-amber-800 border-amber-300 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-800'
                    }`}
                  >
                    {status.configured ? 'พร้อมส่ง' : 'รอตั้งค่า Secrets'}
                  </span>
                )}
              </div>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                <MarqueeText>
                  {activeGroupMeta
                    ? `กลุ่มงวดแรก ${activeGroupMeta.firstDueLabelLong} · ${activeGroupMeta.records.length} ราย (ผูก LINE ${linkedRows.length} ราย)`
                    : `ทุกกลุ่มงวดแรก · รวม ${activeRecords.length} ราย (ผูก LINE ${linkedRows.length} ราย)`}
                </MarqueeText>
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors shrink-0 disabled:opacity-50"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-3.5">
          {isAdminBlocked && (
            <div className="rounded-2xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/85 dark:bg-rose-950/40 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5 min-w-0">
                  <p className="font-extrabold text-rose-900 dark:text-rose-100">
                    สงวนสิทธิ์การส่งแจ้งเตือนกลุ่ม LINE OA เฉพาะแอดมินของระบบเท่านั้น
                  </p>
                  <p className="text-[11px] text-rose-800/90 dark:text-rose-200/90 break-words">
                    บัญชี <strong className="font-bold">{user?.email}</strong> ไม่ได้รับอนุญาตให้สั่งส่งข้อความผ่าน LINE OA ของร้าน
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
                >
                  ออกจากระบบ
                </button>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void signInWithGoogle()}
                  className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'สลับไปใช้บัญชีแอดมิน'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Google Auth Gate */}
          {!user && (
            <div className="rounded-2xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/80 dark:bg-sky-950/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <p className="font-extrabold text-slate-900 dark:text-white">
                    กรุณาเข้าสู่ระบบ Google ก่อนส่งแจ้งเตือนกลุ่ม LINE OA
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    ระบบจะยืนยันตัวตนเจ้าหน้าที่ก่อนส่งแจ้งเตือนลูกค้าในกลุ่ม
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void signInWithGoogle()}
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}</span>
              </button>
            </div>
          )}

          {/* Step 1: Group Cohort Selector */}
          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <CalendarDays className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>เลือกกลุ่มกำหนดชำระงวดแรก</span>
              </span>
              <span className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                เลือกส่ง {selectedRows.length} / {recipientRows.length} ราย
              </span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setSelectedGroupKey('ALL');
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 transition-all ${
                  selectedGroupKey === 'ALL'
                    ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                }`}
              >
                ทุกกลุ่ม ({groups.reduce((s, g) => s + g.records.length, 0)})
              </button>
              {groups.map((g) => {
                const isActive = selectedGroupKey === g.monthKey;
                const linkedInGroup = g.records.filter((r) => Boolean(r.lineUserId)).length;
                return (
                  <button
                    key={g.monthKey}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setSelectedGroupKey(g.monthKey);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 transition-all ${
                      isActive
                        ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                    }`}
                  >
                    งวดแรก {g.firstDueLabelShort} ({linkedInGroup}/{g.records.length})
                  </button>
                );
              })}
            </div>

            {/* Step 2: Target Installment Selector */}
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/70 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                  <Filter className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>งวดที่ต้องการแจ้งเตือน</span>
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipPaid}
                    onChange={(e) => setSkipPaid(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <span>ข้ามรายที่ชำระงวดนี้แล้ว</span>
                </label>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setTargetMode('auto');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border whitespace-nowrap cursor-pointer shrink-0 transition-all ${
                    targetMode === 'auto'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  อัตโนมัติ (งวดค้าง/ถัดไป)
                </button>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setTargetMode(n);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold border whitespace-nowrap cursor-pointer shrink-0 transition-all ${
                      targetMode === n
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    งวด {n}{n === 1 ? ' (แรก)' : ''}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Step 3: Flex Toggle & Group Note */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/75 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/60 text-xs">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <MarqueeText className="flex-1 min-w-0 font-bold text-emerald-900 dark:text-emerald-200">
                  {sendAsFlex
                    ? 'ส่งเป็น การ์ด LINE Flex Message (แยกข้อมูลตามรายบุคคลอัตโนมัติ)'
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

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                {sendAsFlex
                  ? 'หมายเหตุเพิ่มเติมท้ายการ์ด LINE (ส่งเหมือนกันทุกคนในกลุ่ม · เว้นว่างได้)'
                  : 'ข้อความเพิ่มเติมท้ายแจ้งเตือน'}
              </label>
              <textarea
                rows={2}
                value={groupNoteText}
                onChange={(e) => setGroupNoteText(e.target.value)}
                placeholder="เช่น สามารถชำระค่างวดและส่งสลิปผ่านแชทนี้ได้เลยครับ"
                className="w-full p-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white leading-relaxed outline-none focus:border-emerald-500"
              />
            </div>

            {sampleRow && (
              <div className="space-y-1.5">
                <span className="text-[10px] font-extrabold text-sky-700 dark:text-sky-300 block px-0.5">
                  ตัวอย่างข้อความที่จะส่งให้ คุณ{sampleRow.customerName} (งวด {sampleRow.targetSlot.installmentNo} · {sampleRow.targetSlot.formattedFull})
                </span>
                {sendAsFlex ? (
                  <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white text-xs">
                    <div
                      className={`p-3.5 text-white ${
                        sampleRow.isOverdueTarget ? 'bg-[#E11D48]' : 'bg-[#0284C7]'
                      }`}
                    >
                      <div className="text-[10px] font-bold text-[#E0F2FE]">
                        NEXT CAPITAL · MOTOLEASE
                      </div>
                      <div className="text-[14px] font-bold text-white mt-1 leading-snug">
                        {sampleRow.isOverdueTarget ? 'แจ้งเตือนค่างวดค้างชำระ' : 'แจ้งเตือนกำหนดชำระค่างวด'}
                      </div>
                    </div>
                    <div className="p-3.5 bg-white space-y-1.5 text-xs tabular-nums">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[#64748B] shrink-0">ลูกค้า</span>
                        <span className="font-bold text-[#0F172A] text-right">
                          คุณ{sampleRow.customerName}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[#64748B] shrink-0">รุ่นรถ</span>
                        <span className="text-[#1E293B] text-right">{sampleRow.bikeModel}</span>
                      </div>
                      {sampleRow.bikeModelCode && (
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-[#64748B] shrink-0">รหัสรุ่น</span>
                          <span className="font-bold text-[#0F172A] text-right">
                            {sampleRow.bikeModelCode}
                          </span>
                        </div>
                      )}
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[#64748B] shrink-0">งวดที่ชำระ</span>
                        <span className="font-bold text-[#0369A1] text-right">
                          งวดที่ {sampleRow.targetSlot.installmentNo} / {sampleRow.record.term}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[#64748B] shrink-0">วันครบกำหนด</span>
                        <span
                          className={`font-bold text-right ${
                            sampleRow.isOverdueTarget ? 'text-[#BE123C]' : 'text-[#0F172A]'
                          }`}
                        >
                          {sampleRow.targetSlot.formattedFull}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[#64748B] shrink-0">ค่างวดต่อเดือน</span>
                        <span className="font-bold text-[#047857] text-right">
                          {sampleRow.monthlyInstallment.toLocaleString('th-TH')} บาท
                        </span>
                      </div>
                      {groupNoteText.trim() && (
                        <div className="pt-2 mt-2 border-t border-slate-200 text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                          {groupNoteText.trim()}
                        </div>
                      )}
                    </div>
                    <div className="px-3 py-2.5 text-center text-[10.5px] text-[#64748B] bg-[#F8FAFC]">
                      {sampleRow.record.officerName?.trim()
                        ? `เจ้าหน้าที่ผู้ดูแล: ${sampleRow.record.officerName.trim()}`
                        : 'บมจ. เน็กซ์ แคปปิตอล (Next Capital)'}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-2.5 text-[11px]">
                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                      {samplePreviewText}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Step 4: Recipient List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                รายชื่อลูกค้าในกลุ่ม ({visibleRows.length} ราย)
              </span>
              <div className="flex items-center gap-1.5">
                {unlinkedCount > 0 && (
                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 px-2 py-0.5 rounded-full">
                    ยังไม่ผูก LINE {unlinkedCount} ราย
                  </span>
                )}
                {linkedRows.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleAllVisibleLinked(true)}
                      className="px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-bold cursor-pointer"
                    >
                      เลือกทั้งหมด
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleAllVisibleLinked(false)}
                      className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[10.5px] font-bold cursor-pointer"
                    >
                      ไม่เลือก
                    </button>
                  </>
                )}
              </div>
            </div>

            {visibleRows.length === 0 ? (
              <div className="p-5 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                {recipientRows.length === 0
                  ? 'ไม่มีรายชื่อลูกค้าในกลุ่มนี้'
                  : 'ลูกค้าทุกคนในกลุ่มชำระงวดนี้ครบแล้ว (ลองปิดตัวกรอง "ข้ามรายที่ชำระงวดนี้แล้ว" เพื่อดูทั้งหมด)'}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {visibleRows.map((row) => {
                  const isChecked = row.isLinked && Boolean(selectedIds[row.record.id]);
                  const sendRes = sendResults[row.record.id];

                  return (
                    <div
                      key={row.record.id}
                      className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 transition-all ${
                        sendRes?.ok
                          ? 'bg-emerald-50/90 dark:bg-emerald-950/45 border-emerald-300 dark:border-emerald-700'
                          : sendRes && !sendRes.ok
                          ? 'bg-rose-50/90 dark:bg-rose-950/45 border-rose-300 dark:border-rose-700'
                          : isChecked
                          ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-300/90 dark:border-emerald-800'
                          : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80'
                      }`}
                    >
                      <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={!row.isLinked || isSending}
                          checked={isChecked}
                          onChange={(e) => {
                            triggerHaptic('selection');
                            setSelectedIds((prev) => ({
                              ...prev,
                              [row.record.id]: e.target.checked,
                            }));
                          }}
                          className="mt-1 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-40 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <MarqueeText className="flex-1 min-w-0 text-xs font-extrabold text-slate-900 dark:text-white">
                              {row.customerName}
                            </MarqueeText>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-bold shrink-0 ${
                                row.isPaidTarget
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                                  : row.isOverdueTarget
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                                  : row.isDueSoonTarget
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
                                  : 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-300'
                              }`}
                            >
                              งวด {row.targetSlot.installmentNo} · {row.targetSlot.formattedShort}
                              {row.isPaidTarget
                                ? ' (ชำระแล้ว)'
                                : row.isOverdueTarget
                                ? ' (ค้างชำระ)'
                                : ''}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                            <MarqueeText>
                              {row.bikeModel} · {formatBaht(row.monthlyInstallment)}/ด.
                              {row.isLinked && (
                                <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                  {' '}
                                  · LINE: {row.record.lineDisplayName || 'ผูกแล้ว'}
                                </span>
                              )}
                            </MarqueeText>
                          </div>
                          {sendRes && (
                            <div
                              className={`text-[10px] font-bold mt-0.5 ${
                                sendRes.ok
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {sendRes.ok ? '✓ ส่งเข้า LINE OA แล้ว' : `✗ ${sendRes.error || 'ส่งไม่สำเร็จ'}`}
                            </div>
                          )}
                        </div>
                      </label>

                      {!row.isLinked ? (
                        <button
                          type="button"
                          onClick={() => onOpenSingleLineLink(row.record)}
                          className="px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Link2 className="w-3 h-3" />
                          <span>ผูก LINE</span>
                        </button>
                      ) : row.record.linePictureUrl ? (
                        <img
                          src={row.record.linePictureUrl}
                          alt={row.record.lineDisplayName || row.customerName}
                          className="w-8 h-8 rounded-full object-cover border border-[#06C755] shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-[#06C755]/15 text-[#06C755] flex items-center justify-center shrink-0">
                          <MessageCircle className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {sendError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{sendError}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            ส่งเฉพาะรายที่ผูก LINE OA และติ๊กเลือกเท่านั้น ({selectedRows.length} ราย)
          </span>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={isSending}
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              ปิด
            </button>
            <button
              type="button"
              disabled={!user || isAdminBlocked || isSending || selectedRows.length === 0 || !status?.hasToken}
              onClick={() => void handleSendGroup()}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#06C755] to-emerald-600 hover:from-emerald-600 hover:to-teal-600 disabled:opacity-50 text-white font-extrabold text-xs shadow-sm shadow-emerald-500/25 inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            >
              {isSending ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>กำลังส่ง {selectedRows.length} ราย...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>ส่งแจ้งเตือนกลุ่ม ({selectedRows.length} ราย)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
