import React, { useEffect, useState } from 'react';
import { X, CheckCircle2, AlertCircle, Pencil } from 'lucide-react';
import { PROPOSALS_UPDATED_EVENT, getProposalList } from '../data/proposals';
import { ProposalDefinition, ProposalKey } from '../types';
import { NextCapitalLogo } from './NextCapitalLogo';
import { useModalTransition } from '../hooks/useModalTransition';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  selectedKey: ProposalKey;
  onSelectProposal: (key: ProposalKey) => void;
  onManageProposals?: (editKey?: ProposalKey) => void;
}

export const ProposalInfoModal: React.FC<Props> = ({
  isOpen,
  onClose,
  selectedKey,
  onSelectProposal,
  onManageProposals,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );
  const [proposals, setProposals] = useState<ProposalDefinition[]>(() => getProposalList());

  useEffect(() => {
    const syncList = () => setProposals(getProposalList());
    syncList();
    window.addEventListener(PROPOSALS_UPDATED_EVENT, syncList);
    return () => window.removeEventListener(PROPOSALS_UPDATED_EVENT, syncList);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setProposals(getProposalList());
    }
  }, [isOpen]);

  if (!shouldRender) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isClosing) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/65 overflow-y-auto overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-3xl w-full max-w-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 my-auto flex flex-col shadow-2xl overflow-hidden ${sheetAnimClass}`}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 shadow-2xs border border-slate-200/80 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden">
              <NextCapitalLogo size={28} className="flex items-center justify-center" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">
                เงื่อนไขข้อเสนอ Next Capital (Proposals)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                เกณฑ์การคำนวณและอัตราดอกเบี้ยเช่าซื้อตามประกาศ บมจ. เน็กซ์ แคปปิตอล
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content list */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4">
          {proposals.map((p) => {
            const isSelected = p.key === selectedKey;
            const rateMode = p.rateMode || 'flat_by_term';
            return (
              <div
                key={p.key}
                onClick={() => {
                  onSelectProposal(p.key);
                  onClose();
                }}
                className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                  isSelected
                    ? 'border-indigo-500 dark:border-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/50 ring-2 ring-indigo-500/20'
                    : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/70 hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-sm'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-800 dark:text-slate-100 text-sm">{p.name}</span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-100/80 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-transparent dark:border-indigo-800/70 font-mono">
                        {p.code}
                      </span>
                      {isSelected && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-transparent dark:border-emerald-800/70">
                          <CheckCircle2 className="w-3.5 h-3.5" /> เลือกอยู่
                        </span>
                      )}
                      {(p.isCustom || p.isModified) && (
                        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          · {p.isCustom ? 'กำหนดเอง' : 'แก้ไขแล้ว'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{p.category}</p>
                  </div>

                  {onManageProposals && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose();
                        onManageProposals(p.key);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-700 dark:hover:text-sky-300 hover:bg-slate-100 dark:hover:bg-slate-700/70 shrink-0 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>แก้ไข</span>
                    </button>
                  )}
                </div>

                <div className="mt-3 text-xs text-slate-600 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-900/70 p-3 rounded-xl border border-slate-100 dark:border-slate-700/70 space-y-2 tabular-nums">
                  <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 flex-wrap">
                    <span>ระยะเวลาผ่อนที่รองรับ:</span>
                    <span className="text-indigo-600 dark:text-indigo-300 font-semibold">
                      {p.validTerms.join(', ')} งวด
                    </span>
                  </div>

                  {rateMode === 'annual_down_amount' && (
                    <div className="text-[11px] space-y-1 text-slate-600 dark:text-slate-300 pt-1">
                      <div className="font-medium text-slate-700 dark:text-slate-200">คิดดอกเบี้ยตามยอดดาวน์:</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                        <div>• ดาวน์ ≥ 35,000 บ.: 6.75%/ปี</div>
                        <div>• ดาวน์ ≥ 25,000 บ.: 7.00%/ปี</div>
                        <div>• ดาวน์ ≥ 20,000 บ.: 7.25%/ปี</div>
                        <div>• ดาวน์ ≥ 15,000 บ.: 7.50%/ปี</div>
                        <div>• ดาวน์ &lt; 15,000 บ.: 9.00%/ปี</div>
                      </div>
                    </div>
                  )}

                  {rateMode === 'annual_down_percent' && (
                    <div className="text-[11px] space-y-1 text-slate-600 dark:text-slate-300 pt-1">
                      <div className="font-medium text-slate-700 dark:text-slate-200">คิดดอกเบี้ยตาม % เงินดาวน์:</div>
                      <div className="space-y-0.5">
                        <div>• ดาวน์ ≥ 20%: ผ่อน ≤48 งวด = 5.00%/ปี, ผ่อน 60 งวด = 5.50%/ปี</div>
                        <div>• ดาวน์ ≥ 15%: ผ่อน ≤48 งวด = 5.50%/ปี, ผ่อน 60 งวด = 6.00%/ปี</div>
                        <div>• ดาวน์ &lt; 15%: 7.00%/ปี</div>
                      </div>
                    </div>
                  )}

                  {rateMode === 'annual_uniform' && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                      • อัตราดอกเบี้ยคงที่ {(p.uniformAnnualRate ?? 6.5).toFixed(2)}% ต่อปี
                    </div>
                  )}

                  {rateMode === 'flat_uniform' && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                      • อัตราดอกเบี้ย {(p.uniformMonthlyRate ?? 1.1).toFixed(2)}% ต่อเดือน
                      {p.conditionNote ? ` (${p.conditionNote})` : ''}
                    </div>
                  )}

                  {rateMode === 'flat_by_term' && p.flatRatesByTerm && (
                    <div className="text-[11px] grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-slate-600 dark:text-slate-300 pt-1">
                      {p.validTerms.map((t) => {
                        const r = p.flatRatesByTerm?.[t] ?? p.uniformMonthlyRate ?? 1.08;
                        return <div key={t}>• {t} งวด: {r.toFixed(2)}%/เดือน</div>;
                      })}
                    </div>
                  )}

                  {p.minInterestRule && p.minInterestRule > 0 && (
                    <div className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1 pt-0.5">
                      <AlertCircle className="w-3.5 h-3.5" /> ดอกเบี้ยขั้นต่ำตลอดสัญญา {p.minInterestRule.toLocaleString('th-TH')} บาท
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer info */}
        <div className="shrink-0 p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex justify-between items-center gap-2 flex-wrap">
          <span>สูตรคำนวณ: ค่างวด = (ยอดจัด + ดอกเบี้ย + VAT 7%) ÷ จำนวนงวด</span>
          <div className="flex items-center gap-2 ml-auto">
            {onManageProposals && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onManageProposals();
                }}
                className="px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-semibold text-xs transition-all cursor-pointer"
              >
                เพิ่ม / แก้ไขข้อเสนอ
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-medium text-xs shadow-sm transition-all shrink-0 cursor-pointer"
            >
              ปิดหน้าต่าง
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
