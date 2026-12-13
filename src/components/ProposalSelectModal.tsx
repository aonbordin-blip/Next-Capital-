import React, { useEffect, useState } from 'react';
import {
  X,
  Layers,
  Plus,
  Pencil,
  ArrowLeft,
  Check,
  RotateCcw,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import {
  ALL_SUPPORTED_PROPOSAL_TERMS,
  PROPOSALS_UPDATED_EVENT,
  deleteCustomProposal,
  getProposalByKey,
  getProposalList,
  isBuiltinProposalKey,
  resetBuiltinProposal,
  upsertProposalDefinition,
} from '../data/proposals';
import {
  DownMode,
  ProposalDefinition,
  ProposalKey,
  ProposalRateMode,
  ProposalRoundingMode,
} from '../types';
import { useModalTransition } from '../hooks/useModalTransition';
import { MarqueeText } from './MarqueeText';
import { triggerHaptic } from '../utils/haptics';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  selectedKey: ProposalKey;
  onSelectProposal: (key: ProposalKey) => void;
  onProposalsChanged?: (
    action: 'saved' | 'deleted' | 'reset',
    affectedKey: ProposalKey,
    serializedJson: string
  ) => void;
  initialEditKey?: ProposalKey | null;
  initialCreateMode?: boolean;
}

interface ProposalFormState {
  key?: ProposalKey;
  name: string;
  code: string;
  category: string;
  defaultDownMode: DownMode;
  defaultDownValue: string;
  validTerms: number[];
  rateMode: ProposalRateMode;
  uniformMonthlyRate: string;
  uniformAnnualRate: string;
  flatRatesByTerm: Record<number, string>;
  minInterestRule: string;
  roundingMode: ProposalRoundingMode;
  eligibilityTier: 'small_bike' | 'top_small' | 'medium_bike';
  conditionNote: string;
  isAceDefault: boolean;
  isBuiltin: boolean;
  isModified: boolean;
}

const DEFAULT_TERM_RATES: Record<number, string> = {
  12: '1.06',
  18: '1.07',
  24: '1.07',
  30: '1.08',
  36: '1.09',
  42: '1.10',
  48: '1.11',
  60: '1.11',
};

function buildInitialFormState(prop?: ProposalDefinition | null): ProposalFormState {
  if (!prop) {
    return {
      name: '',
      code: '',
      category: '',
      defaultDownMode: 'amount',
      defaultDownValue: '5000',
      validTerms: [12, 18, 24, 30, 36, 42, 48],
      rateMode: 'flat_uniform',
      uniformMonthlyRate: '1.09',
      uniformAnnualRate: '6.50',
      flatRatesByTerm: { ...DEFAULT_TERM_RATES },
      minInterestRule: '',
      roundingMode: 'next_capital_05',
      eligibilityTier: 'small_bike',
      conditionNote: '',
      isAceDefault: false,
      isBuiltin: false,
      isModified: false,
    };
  }

  const termRateStrings: Record<number, string> = { ...DEFAULT_TERM_RATES };
  if (prop.flatRatesByTerm) {
    for (const [k, v] of Object.entries(prop.flatRatesByTerm)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        termRateStrings[Number(k)] = v.toString();
      }
    }
  }

  const effectiveRateMode: ProposalRateMode =
    prop.rateMode ||
    (prop.key === 'vespa'
      ? 'annual_down_amount'
      : prop.key === 'honda_yamaha'
      ? 'annual_down_percent'
      : prop.key === 'fazzio'
      ? 'flat_uniform'
      : 'flat_by_term');

  return {
    key: prop.key,
    name: prop.name,
    code: prop.code,
    category: prop.category || '',
    defaultDownMode: prop.defaultDownMode,
    defaultDownValue: String(prop.defaultDownValue ?? 5000),
    validTerms: prop.validTerms.length > 0 ? [...prop.validTerms] : [12, 18, 24, 30, 36, 42, 48],
    rateMode: effectiveRateMode,
    uniformMonthlyRate: String(prop.uniformMonthlyRate ?? 1.09),
    uniformAnnualRate: String(prop.uniformAnnualRate ?? 6.5),
    flatRatesByTerm: termRateStrings,
    minInterestRule: prop.minInterestRule && prop.minInterestRule > 0 ? String(prop.minInterestRule) : '',
    roundingMode: prop.roundingMode || (prop.key === 'honda_yamaha' ? 'standard_integer' : 'next_capital_05'),
    eligibilityTier:
      prop.eligibilityTier ||
      (prop.key === 'honda_yamaha'
        ? 'medium_bike'
        : prop.key === 'top_small' || prop.key === 'vespa'
        ? 'top_small'
        : 'small_bike'),
    conditionNote: prop.conditionNote || '',
    isAceDefault: Boolean(prop.isAceDefault || prop.key === 'aec'),
    isBuiltin: isBuiltinProposalKey(prop.key),
    isModified: Boolean(prop.isModified),
  };
}

function summarizeProposalRate(prop: ProposalDefinition): string {
  const mode = prop.rateMode;
  if (mode === 'annual_down_amount') return '6.75% - 9.00%/ปี';
  if (mode === 'annual_down_percent') return '5.00% - 7.00%/ปี';
  if (mode === 'annual_uniform') {
    return `${(prop.uniformAnnualRate ?? 6.5).toFixed(2)}%/ปี`;
  }
  if (mode === 'flat_uniform') {
    return `${(prop.uniformMonthlyRate ?? 1.1).toFixed(2)}%/ด.`;
  }
  const map = prop.flatRatesByTerm || {};
  const vals = prop.validTerms
    .map((t) => map[t])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (vals.length > 0) {
    const minR = Math.min(...vals);
    const maxR = Math.max(...vals);
    return minR === maxR ? `${minR.toFixed(2)}%/ด.` : `${minR.toFixed(2)}-${maxR.toFixed(2)}%/ด.`;
  }
  return '';
}

export const ProposalSelectModal: React.FC<Props> = ({
  isOpen,
  onClose,
  selectedKey,
  onSelectProposal,
  onProposalsChanged,
  initialEditKey = null,
  initialCreateMode = false,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );

  const [proposals, setProposals] = useState<ProposalDefinition[]>(() => getProposalList());
  const [viewMode, setViewMode] = useState<'list' | 'form'>('list');
  const [formState, setFormState] = useState<ProposalFormState>(() => buildInitialFormState(null));
  const [formError, setFormError] = useState<string>('');
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [fillAllRateInput, setFillAllRateInput] = useState<string>('1.09');

  useEffect(() => {
    const syncList = () => setProposals(getProposalList());
    syncList();
    window.addEventListener(PROPOSALS_UPDATED_EVENT, syncList);
    return () => window.removeEventListener(PROPOSALS_UPDATED_EVENT, syncList);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setViewMode('list');
      setFormError('');
      setConfirmDelete(false);
      return;
    }
    setProposals(getProposalList());
    if (initialCreateMode) {
      setFormState(buildInitialFormState(null));
      setViewMode('form');
      setFormError('');
      setConfirmDelete(false);
    } else if (initialEditKey) {
      const target = getProposalByKey(initialEditKey);
      setFormState(buildInitialFormState(target));
      setViewMode('form');
      setFormError('');
      setConfirmDelete(false);
    } else {
      setViewMode('list');
      setFormError('');
      setConfirmDelete(false);
    }
  }, [isOpen, initialCreateMode, initialEditKey]);

  if (!shouldRender) return null;

  const openCreateForm = () => {
    triggerHaptic('light');
    setFormState(buildInitialFormState(null));
    setFormError('');
    setConfirmDelete(false);
    setViewMode('form');
  };

  const openEditForm = (prop: ProposalDefinition) => {
    triggerHaptic('light');
    setFormState(buildInitialFormState(prop));
    setFormError('');
    setConfirmDelete(false);
    setViewMode('form');
  };

  const handleToggleTerm = (termVal: number) => {
    triggerHaptic('light');
    setFormState((prev) => {
      const exists = prev.validTerms.includes(termVal);
      if (exists && prev.validTerms.length <= 1) {
        return prev;
      }
      const nextTerms = exists
        ? prev.validTerms.filter((t) => t !== termVal)
        : [...prev.validTerms, termVal].sort((a, b) => a - b);
      const nextRates = { ...prev.flatRatesByTerm };
      if (!exists && nextRates[termVal] === undefined) {
        nextRates[termVal] = prev.uniformMonthlyRate || '1.09';
      }
      return {
        ...prev,
        validTerms: nextTerms,
        flatRatesByTerm: nextRates,
      };
    });
  };

  const handleApplyFillAllTermRates = () => {
    const val = parseFloat(fillAllRateInput);
    if (!Number.isFinite(val) || val < 0 || val > 25) {
      setFormError('กรุณาระบุอัตราดอกเบี้ยต่อเดือนที่ถูกต้อง (0 - 25%)');
      return;
    }
    setFormError('');
    const formatted = val.toString();
    setFormState((prev) => {
      const updated = { ...prev.flatRatesByTerm };
      for (const t of prev.validTerms) {
        updated[t] = formatted;
      }
      return { ...prev, flatRatesByTerm: updated };
    });
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const parsedDownVal = parseFloat(formState.defaultDownValue);
    if (!Number.isFinite(parsedDownVal) || parsedDownVal < 0) {
      setFormError('กรุณาระบุค่าเงินดาวน์เริ่มต้นเป็นตัวเลขที่ถูกต้อง');
      return;
    }

    const parsedUniformMonthly = parseFloat(formState.uniformMonthlyRate);
    if (
      formState.rateMode === 'flat_uniform' &&
      (!Number.isFinite(parsedUniformMonthly) || parsedUniformMonthly < 0 || parsedUniformMonthly > 25)
    ) {
      setFormError('กรุณาระบุอัตราดอกเบี้ยต่อเดือนให้ถูกต้อง (0 - 25%)');
      return;
    }

    const parsedUniformAnnual = parseFloat(formState.uniformAnnualRate);
    if (
      formState.rateMode === 'annual_uniform' &&
      (!Number.isFinite(parsedUniformAnnual) || parsedUniformAnnual < 0 || parsedUniformAnnual > 50)
    ) {
      setFormError('กรุณาระบุอัตราดอกเบี้ยต่อปีให้ถูกต้อง (0 - 50%)');
      return;
    }

    const flatRatesNumMap: Record<number, number> = {};
    if (formState.rateMode === 'flat_by_term') {
      for (const t of formState.validTerms) {
        const parsed = parseFloat(formState.flatRatesByTerm[t] ?? formState.uniformMonthlyRate ?? '1.09');
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 25) {
          setFormError(`กรุณาระบุอัตราดอกเบี้ยสำหรับ ${t} งวด ให้ถูกต้อง`);
          return;
        }
        flatRatesNumMap[t] = Number(parsed.toFixed(4));
      }
    }

    const parsedMinInterest = formState.minInterestRule.trim()
      ? parseFloat(formState.minInterestRule)
      : 0;

    const result = upsertProposalDefinition({
      key: formState.key,
      name: formState.name,
      code: formState.code,
      category: formState.category,
      defaultDownMode: formState.defaultDownMode,
      defaultDownValue: parsedDownVal,
      validTerms: formState.validTerms,
      rateMode: formState.rateMode,
      flatRatesByTerm: formState.rateMode === 'flat_by_term' ? flatRatesNumMap : undefined,
      uniformMonthlyRate: Number.isFinite(parsedUniformMonthly) ? parsedUniformMonthly : 1.09,
      uniformAnnualRate: Number.isFinite(parsedUniformAnnual) ? parsedUniformAnnual : 6.5,
      minInterestRule: Number.isFinite(parsedMinInterest) && parsedMinInterest > 0 ? parsedMinInterest : 0,
      roundingMode: formState.roundingMode,
      eligibilityTier: formState.eligibilityTier,
      conditionNote: formState.conditionNote,
      isAceDefault: formState.isAceDefault,
    });

    if (!result.ok) {
      setFormError(result.error);
      return;
    }

    triggerHaptic('medium');
    setProposals(getProposalList());
    onProposalsChanged?.('saved', result.proposal.key, result.serializedJson);
    setViewMode('list');
  };

  const handleDeleteCurrent = () => {
    if (!formState.key || formState.isBuiltin) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const deletedKey = formState.key;
    const res = deleteCustomProposal(deletedKey);
    if (res.ok) {
      triggerHaptic('medium');
      setProposals(getProposalList());
      onProposalsChanged?.('deleted', deletedKey, res.serializedJson);
      setViewMode('list');
      setConfirmDelete(false);
    }
  };

  const handleResetBuiltin = () => {
    if (!formState.key || !isBuiltinProposalKey(formState.key)) return;
    const targetKey = formState.key;
    const res = resetBuiltinProposal(targetKey);
    triggerHaptic('medium');
    setProposals(getProposalList());
    onProposalsChanged?.('reset', targetKey, res.serializedJson);
    setViewMode('list');
  };

  const isEditing = Boolean(formState.key);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/65 overflow-y-auto overscroll-contain ${backdropAnimClass}`}
      onClick={() => {
        if (!isClosing) onClose();
      }}
    >
      <div
        className={`bg-white dark:bg-slate-900 rounded-3xl w-full ${
          viewMode === 'form' ? 'max-w-lg' : 'max-w-md'
        } max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 flex flex-col shadow-2xl border border-slate-200 dark:border-slate-700/80 overflow-hidden my-auto transition-[max-width] duration-200 ${sheetAnimClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/70">
          {viewMode === 'list' ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 rounded-lg shrink-0">
                  <Layers className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                    เลือกประเภทข้อเสนอ (Proposal)
                  </h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    แตะเพื่อเลือกใช้ หรือกดไอคอนดินสอเพื่อแก้ไข
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-[11px] font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มข้อเสนอ</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700 active:scale-95 rounded-full transition-all cursor-pointer"
                  title="ปิด (Close)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('list');
                    setFormError('');
                    setConfirmDelete(false);
                  }}
                  className="p-1.5 -ml-1 text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer shrink-0"
                  title="กลับหน้ารายการ"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h2 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                    {isEditing ? `แก้ไขข้อเสนอ: ${formState.name || ''}` : 'เพิ่มประเภทข้อเสนอใหม่'}
                  </h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {formState.isBuiltin
                      ? 'ปรับแต่งชื่อ รหัส ดอกเบี้ย หรือจำนวนงวด (คืนค่าเดิมได้ทุกเมื่อ)'
                      : 'กำหนดชื่อ รหัสข้อเสนอ เงินดาวน์ และอัตราดอกเบี้ยเองได้'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700 active:scale-95 rounded-full transition-all cursor-pointer shrink-0"
                title="ปิด (Close)"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Body */}
        {viewMode === 'list' ? (
          <>
            <div className="p-3 space-y-1.5 flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {proposals.map((prop) => {
                const isSelected = selectedKey === prop.key;
                const rateSummary = summarizeProposalRate(prop);

                return (
                  <div
                    key={prop.key}
                    className={`flex items-stretch rounded-xl transition-all border overflow-hidden ${
                      isSelected
                        ? 'bg-blue-50/90 dark:bg-blue-950/60 border-blue-300 dark:border-blue-700 text-blue-950 dark:text-blue-100 shadow-xs'
                        : 'bg-white dark:bg-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800 border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProposal(prop.key);
                        onClose();
                      }}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2.5 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <div
                          className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center flex-shrink-0 transition-colors ${
                            isSelected
                              ? 'border-blue-700 dark:border-blue-500 bg-blue-700 dark:bg-blue-500 text-white'
                              : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                          }`}
                        >
                          {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <MarqueeText
                            className={`text-xs ${isSelected ? 'font-bold' : 'font-semibold'}`}
                          >
                            {prop.name}
                          </MarqueeText>
                          {(prop.isCustom || prop.isModified || rateSummary) && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {[
                                rateSummary,
                                prop.isCustom
                                  ? 'กำหนดเอง'
                                  : prop.isModified
                                  ? 'แก้ไขแล้ว'
                                  : undefined,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                      </div>

                      <span
                        className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap flex-shrink-0 tabular-nums ${
                          isSelected
                            ? 'bg-blue-700 dark:bg-blue-600 text-white border-blue-700 dark:border-blue-500 shadow-2xs'
                            : 'bg-slate-100 dark:bg-slate-900 text-blue-700 dark:text-blue-300 border-slate-200/80 dark:border-slate-700'
                        }`}
                      >
                        {prop.code}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditForm(prop);
                      }}
                      aria-label={`แก้ไข ${prop.name}`}
                      title={`แก้ไข ${prop.name}`}
                      className={`px-2.5 min-w-[40px] flex items-center justify-center border-l transition-colors cursor-pointer shrink-0 ${
                        isSelected
                          ? 'border-blue-200 dark:border-blue-800 text-blue-700 dark:text-sky-300 hover:bg-blue-100/80 dark:hover:bg-blue-900/60'
                          : 'border-slate-100 dark:border-slate-700/80 text-slate-400 hover:text-blue-700 dark:hover:text-sky-300 hover:bg-slate-100/80 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="shrink-0 px-4 py-2 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 text-center text-[10px] text-slate-500 dark:text-slate-400">
              แสดงแบบกะทัดรัด · เลือกได้ {proposals.length} ประเภทข้อเสนอ · กด + เพิ่มข้อเสนอ หรือรูปดินสอเพื่อแก้ไข
            </div>
          </>
        ) : (
          <form onSubmit={handleSaveForm} className="flex-1 min-h-0 flex flex-col">
            <div className="p-4 space-y-3.5 flex-1 min-h-0 overflow-y-auto overscroll-contain text-xs">
              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-[11px] font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Name & Code */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ชื่อประเภทข้อเสนอ *
                  </label>
                  <input
                    type="text"
                    value={formState.name}
                    onChange={(e) => setFormState((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="เช่น โปรพิเศษ Wave / รถไฟฟ้า EV"
                    maxLength={120}
                    className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    รหัสข้อเสนอ *
                  </label>
                  <input
                    type="text"
                    value={formState.code}
                    onChange={(e) => setFormState((prev) => ({ ...prev, code: e.target.value }))}
                    placeholder="เช่น MS.MTS.0082/2568"
                    maxLength={60}
                    className="w-full font-mono rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-bold outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    required
                  />
                </div>
              </div>

              {/* Category */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                  หมวดหมู่ / รุ่นรถที่รองรับ
                </label>
                <input
                  type="text"
                  value={formState.category}
                  onChange={(e) => setFormState((prev) => ({ ...prev, category: e.target.value }))}
                  placeholder="เช่น รถครอบครัว 110-125cc หรือ สกู๊ตเตอร์ไฟฟ้า"
                  maxLength={160}
                  className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>

              {/* Default Down Payment */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    รูปแบบเงินดาวน์เริ่มต้น
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() =>
                        setFormState((prev) => ({
                          ...prev,
                          defaultDownMode: 'amount',
                          defaultDownValue:
                            prev.defaultDownMode === 'percent' ? '5000' : prev.defaultDownValue,
                        }))
                      }
                      className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        formState.defaultDownMode === 'amount'
                          ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-sky-300 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      บาท (฿)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFormState((prev) => ({
                          ...prev,
                          defaultDownMode: 'percent',
                          defaultDownValue:
                            prev.defaultDownMode === 'amount' ? '15' : prev.defaultDownValue,
                        }))
                      }
                      className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        formState.defaultDownMode === 'percent'
                          ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-sky-300 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      เปอร์เซ็นต์ (%)
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    ค่าเงินดาวน์เริ่มต้น ({formState.defaultDownMode === 'percent' ? '%' : 'บาท'})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formState.defaultDownValue}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, defaultDownValue: e.target.value }))
                    }
                    className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-bold tabular-nums outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Valid Terms */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  จำนวนงวดผ่อนที่รองรับ (แตะเลือกได้หลายงวด)
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {ALL_SUPPORTED_PROPOSAL_TERMS.map((t) => {
                    const active = formState.validTerms.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleToggleTerm(t)}
                        className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer tabular-nums ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-300'
                        }`}
                      >
                        {t} งวด
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Interest Rate Mode */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  รูปแบบอัตราดอกเบี้ย
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFormState((prev) => ({ ...prev, rateMode: 'flat_uniform' }))}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      formState.rateMode === 'flat_uniform'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    คงที่ %/เดือน
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormState((prev) => ({ ...prev, rateMode: 'flat_by_term' }))}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      formState.rateMode === 'flat_by_term'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    แยกตามงวด %/ด.
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormState((prev) => ({ ...prev, rateMode: 'annual_uniform' }))}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      formState.rateMode === 'annual_uniform'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    คงที่ %/ปี
                  </button>
                </div>

                {(formState.key === 'vespa' || formState.key === 'honda_yamaha') && (
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((prev) => ({
                        ...prev,
                        rateMode:
                          prev.key === 'vespa' ? 'annual_down_amount' : 'annual_down_percent',
                      }))
                    }
                    className={`w-full py-1.5 px-3 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      formState.rateMode === 'annual_down_amount' ||
                      formState.rateMode === 'annual_down_percent'
                        ? 'bg-purple-600 text-white border-purple-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    ใช้ขั้นบันไดตามเงินดาวน์เดิม ({formState.key === 'vespa' ? 'Vespa/Lambretta' : '250-399 CC'})
                  </button>
                )}

                {formState.rateMode === 'flat_uniform' && (
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300 font-semibold mb-1">
                      อัตราดอกเบี้ยต่อเดือน (% ต่อเดือน)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="25"
                      step="0.001"
                      value={formState.uniformMonthlyRate}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, uniformMonthlyRate: e.target.value }))
                      }
                      placeholder="เช่น 1.09"
                      className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-bold tabular-nums outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                  </div>
                )}

                {formState.rateMode === 'annual_uniform' && (
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300 font-semibold mb-1">
                      อัตราดอกเบี้ยต่อปี (% ต่อปี)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.01"
                      value={formState.uniformAnnualRate}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, uniformAnnualRate: e.target.value }))
                      }
                      placeholder="เช่น 6.50"
                      className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-bold tabular-nums outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                  </div>
                )}

                {formState.rateMode === 'flat_by_term' && (
                  <div className="space-y-2 p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        กำหนด % ต่อเดือนแยกตามงวด
                      </span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min="0"
                          max="25"
                          step="0.001"
                          value={fillAllRateInput}
                          onChange={(e) => setFillAllRateInput(e.target.value)}
                          className="w-16 rounded-lg px-2 py-1 text-[11px] font-bold tabular-nums bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={handleApplyFillAllTermRates}
                          className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-[10px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                        >
                          กรอกทุกงวด
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {formState.validTerms.map((t) => (
                        <div key={t} className="flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 w-12 shrink-0 tabular-nums">
                            {t} งวด
                          </span>
                          <input
                            type="number"
                            min="0"
                            max="25"
                            step="0.001"
                            value={formState.flatRatesByTerm[t] ?? ''}
                            onChange={(e) =>
                              setFormState((prev) => ({
                                ...prev,
                                flatRatesByTerm: {
                                  ...prev.flatRatesByTerm,
                                  [t]: e.target.value,
                                },
                              }))
                            }
                            placeholder="1.09"
                            className="w-full rounded-lg px-2 py-1.5 text-[11px] font-bold tabular-nums bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500/30"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(formState.rateMode === 'annual_down_amount' ||
                  formState.rateMode === 'annual_down_percent') && (
                  <div className="p-2.5 rounded-xl bg-purple-50/80 dark:bg-purple-950/40 border border-purple-200/80 dark:border-purple-800/70 text-[11px] text-purple-900 dark:text-purple-200">
                    {formState.rateMode === 'annual_down_amount'
                      ? 'กำลังใช้ตารางขั้นบันไดตามยอดดาวน์ (6.75% - 9.00% ต่อปี) — หากต้องการกำหนดเรทเองให้เลือก คงที่ %/เดือน หรือ แยกตามงวด ด้านบน'
                      : 'กำลังใช้ตารางขั้นบันไดตาม % เงินดาวน์ (5.00% - 7.00% ต่อปี) — หากต้องการกำหนดเรทเองให้เลือก คงที่ %/เดือน หรือ แยกตามงวด ด้านบน'}
                  </div>
                )}
              </div>

              {/* Additional options */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      วิธีปัดเศษค่างวด
                    </label>
                    <select
                      value={formState.roundingMode}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          roundingMode: e.target.value as ProposalRoundingMode,
                        }))
                      }
                      className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold outline-none"
                    >
                      <option value="next_capital_05">ปัดลงท้าย 0 หรือ 5 (Next Capital)</option>
                      <option value="standard_integer">จำนวนเต็มปกติ (.50 ปัดขึ้น)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      ดอกเบี้ยขั้นต่ำทั้งสัญญา (บาท)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="500"
                      value={formState.minInterestRule}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, minInterestRule: e.target.value }))
                      }
                      placeholder="0 (ไม่มีขั้นต่ำ)"
                      className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    กลุ่มเกณฑ์คุณสมบัติลูกค้า
                  </label>
                  <select
                    value={formState.eligibilityTier}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        eligibilityTier: e.target.value as 'small_bike' | 'top_small' | 'medium_bike',
                      }))
                    }
                    className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold outline-none"
                  >
                    <option value="small_bike">Small Bike (≤ 125 cc)</option>
                    <option value="top_small">Top Small / Lead (150-160 cc)</option>
                    <option value="medium_bike">Medium Bike (250-399 cc)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    หมายเหตุเงื่อนไข (แสดงใต้การ์ดค่างวด)
                  </label>
                  <input
                    type="text"
                    value={formState.conditionNote}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, conditionNote: e.target.value }))
                    }
                    placeholder="เช่น เงื่อนไขเฉพาะเกรด Normal เท่านั้น"
                    maxLength={240}
                    className="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 outline-none"
                  />
                </div>

                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formState.isAceDefault}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, isAceDefault: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>เปิดแจ้งเตือนเงื่อนไขลูกค้า ACE อัตโนมัติเมื่อเลือกข้อเสนอนี้</span>
                </label>
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="shrink-0 px-4 py-3 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                {isEditing && !formState.isBuiltin && (
                  <button
                    type="button"
                    onClick={handleDeleteCurrent}
                    className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer ${
                      confirmDelete
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{confirmDelete ? 'กดยืนยันลบ' : 'ลบข้อเสนอ'}</span>
                  </button>
                )}

                {isEditing && formState.isBuiltin && formState.isModified && (
                  <button
                    type="button"
                    onClick={handleResetBuiltin}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>คืนค่าเริ่มต้น</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('list');
                    setFormError('');
                    setConfirmDelete(false);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isEditing ? 'บันทึกการแก้ไข' : 'เพิ่มข้อเสนอ'}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
