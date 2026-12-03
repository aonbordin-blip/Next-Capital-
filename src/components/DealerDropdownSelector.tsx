import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import {
  addDealerToCatalog,
  isDealerCatalogCustomized,
  removeDealerFromCatalog,
  renameDealerInCatalog,
  resetDealerCatalog,
  useDealerCatalog,
} from '../utils/dealerCatalog';
import { MarqueeText } from './MarqueeText';

interface Props {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  onNotify?: (msg: string) => void;
}

type DealerCategoryFilter = 'all' | 'p_auto' | 'partners';

interface DealerMeta {
  name: string;
  subtitle: string;
  category: 'p_auto' | 'partners';
  variant: 'hq' | 'branch' | 'ss' | 'partner';
}

function classifyDealer(name: string): DealerMeta {
  const trimmed = name.trim();
  if (trimmed.includes('สนญ')) {
    return {
      name: trimmed,
      subtitle: 'สำนักงานใหญ่ · ป.ยานยนต์',
      category: 'p_auto',
      variant: 'hq',
    };
  }
  if (trimmed.startsWith('ป.ยานยนต์')) {
    return {
      name: trimmed,
      subtitle: 'สาขาร้านป.ยานยนต์',
      category: 'p_auto',
      variant: 'branch',
    };
  }
  if (trimmed.startsWith('SS')) {
    return {
      name: trimmed,
      subtitle: 'สาขากลุ่ม SS',
      category: 'partners',
      variant: 'ss',
    };
  }
  return {
    name: trimmed,
    subtitle: 'ร้านตัวแทนจำหน่าย',
    category: 'partners',
    variant: 'partner',
  };
}

export const DealerDropdownSelector: React.FC<Props> = ({
  value,
  onChange,
  placeholder = 'ใส่ชื่อร้าน หรือกดเลือกร้านด้านขวา...',
  onNotify,
}) => {
  const catalogDealers = useDealerCatalog();

  const [isOpen, setIsOpen] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<DealerCategoryFilter>('all');
  const [openSeq, setOpenSeq] = useState(0);

  // Add dealer form state
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newDealerName, setNewDealerName] = useState('');
  const [addError, setAddError] = useState('');

  // Inline edit / delete state
  const [editingTarget, setEditingTarget] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editError, setEditError] = useState('');
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  const dealerItems = useMemo(
    () => catalogDealers.map(classifyDealer),
    [catalogDealers]
  );

  const pAutoCount = useMemo(
    () => dealerItems.filter((item) => item.category === 'p_auto').length,
    [dealerItems]
  );
  const partnersCount = useMemo(
    () => dealerItems.filter((item) => item.category === 'partners').length,
    [dealerItems]
  );

  const filteredDealers = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    return dealerItems.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
      );
    });
  }, [dealerItems, categoryFilter, drawerQuery]);

  const selectedMeta = useMemo(() => {
    const trimmed = value.trim();
    if (!trimmed) return null;
    return dealerItems.find((item) => item.name === trimmed) || null;
  }, [value, dealerItems]);

  const isCustomized = useMemo(
    () => isDealerCatalogCustomized(catalogDealers),
    [catalogDealers]
  );

  const toggleDrawer = () => {
    triggerHaptic('light');
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        setDrawerQuery('');
        setIsAddOpen(false);
        setEditingTarget(null);
        setConfirmDeleteTarget(null);
        setConfirmReset(false);
        setOpenSeq((s) => s + 1);
      }
      return next;
    });
  };

  const handleClose = () => {
    setIsOpen(false);
    setIsAddOpen(false);
    setEditingTarget(null);
    setConfirmDeleteTarget(null);
    setConfirmReset(false);
  };

  const handleSelectDealer = (dealerName: string) => {
    const isAlreadySelected = value.trim() === dealerName;
    triggerHaptic(isAlreadySelected ? 'light' : 'success');
    onChange(isAlreadySelected ? '' : dealerName);
    setTimeout(() => {
      setIsOpen(false);
    }, 95);
  };

  const handleOpenAddForm = (prefill?: string) => {
    triggerHaptic('light');
    setEditingTarget(null);
    setConfirmDeleteTarget(null);
    setAddError('');
    setNewDealerName(prefill !== undefined ? prefill : drawerQuery.trim());
    setIsAddOpen(true);
    setTimeout(() => addInputRef.current?.focus(), 60);
  };

  const handleSaveNewDealer = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = newDealerName.trim();
    if (!cleaned) {
      setAddError('กรุณากรอกชื่อร้านหรือสาขา');
      return;
    }
    const { addedName, alreadyExists } = addDealerToCatalog(cleaned);
    onChange(addedName);
    setIsAddOpen(false);
    setNewDealerName('');
    setAddError('');
    setCategoryFilter('all');
    setDrawerQuery('');
    triggerHaptic('success');
    onNotify?.(
      alreadyExists
        ? `✓ เลือกร้าน "${addedName}" แล้ว (มีอยู่ในรายการแล้ว)`
        : `✓ เพิ่มร้าน "${addedName}" ลงในรายการเรียบร้อย`
    );
  };

  const handleQuickAddFromSearch = () => {
    const cleaned = drawerQuery.trim();
    if (!cleaned) return;
    const { addedName } = addDealerToCatalog(cleaned);
    onChange(addedName);
    setCategoryFilter('all');
    setDrawerQuery('');
    triggerHaptic('success');
    onNotify?.(`✓ เพิ่มและเลือกร้าน "${addedName}" แล้ว`);
    setIsOpen(false);
  };

  const handleStartEdit = (name: string) => {
    triggerHaptic('light');
    setIsAddOpen(false);
    setEditingTarget(name);
    setEditValue(name);
    setEditError('');
    setConfirmDeleteTarget(null);
    setTimeout(() => {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }, 50);
  };

  const handleSaveEdit = (oldName: string) => {
    const cleaned = editValue.trim();
    if (!cleaned) {
      setEditError('กรุณากรอกชื่อร้าน');
      return;
    }
    const { updatedName } = renameDealerInCatalog(oldName, cleaned);
    if (value.trim() === oldName) {
      onChange(updatedName);
    }
    setEditingTarget(null);
    setEditError('');
    setConfirmDeleteTarget(null);
    triggerHaptic('success');
    onNotify?.(`✓ แก้ไขชื่อร้านเป็น "${updatedName}" แล้ว`);
  };

  const handleDeleteDealer = (name: string) => {
    if (confirmDeleteTarget !== name) {
      triggerHaptic('warning');
      setConfirmDeleteTarget(name);
      return;
    }
    removeDealerFromCatalog(name);
    setEditingTarget(null);
    setConfirmDeleteTarget(null);
    triggerHaptic('light');
    onNotify?.(`ลบ "${name}" ออกจากรายการแนะนำแล้ว`);
  };

  const handleResetDefaults = () => {
    if (!confirmReset) {
      triggerHaptic('warning');
      setConfirmReset(true);
      return;
    }
    resetDealerCatalog();
    setConfirmReset(false);
    setEditingTarget(null);
    setIsAddOpen(false);
    setCategoryFilter('all');
    setDrawerQuery('');
    triggerHaptic('success');
    onNotify?.('✓ คืนค่ารายชื่อร้านเริ่มต้นเรียบร้อย');
  };

  // Close on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingTarget) {
          setEditingTarget(null);
          setConfirmDeleteTarget(null);
        } else if (isAddOpen) {
          setIsAddOpen(false);
        } else {
          setIsOpen(false);
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, editingTarget, isAddOpen]);

  return (
    <div ref={containerRef} className="space-y-2">
      {/* Main Combo Input + Dimensional Slide-Down Trigger */}
      <div className="flex items-stretch gap-2">
        <div className="relative flex-1 min-w-0 flex items-center">
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && !isOpen) {
                e.preventDefault();
                setIsOpen(true);
                setOpenSeq((s) => s + 1);
              }
            }}
            placeholder={placeholder}
            aria-label="ชื่อร้านตัวแทนจำหน่าย (Dealer)"
            className="w-full min-h-[42px] glass-input-field rounded-xl pl-3 pr-8 py-2 text-xs text-slate-900 dark:text-slate-100 font-bold outline-none"
          />
          {value && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onChange('');
              }}
              className="absolute right-1.5 w-7 h-7 rounded-lg bg-slate-200/75 hover:bg-slate-300 dark:bg-slate-700/80 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
              title="ล้างชื่อ Dealer"
              aria-label="ล้างชื่อ Dealer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 3D Crystal Slide-Down Toggle Button */}
        <button
          type="button"
          onClick={toggleDrawer}
          aria-expanded={isOpen}
          aria-label={isOpen ? 'ปิดรายการร้านตัวแทน' : 'เปิดรายการร้านตัวแทน'}
          className={`relative overflow-hidden min-h-[42px] px-3.5 rounded-xl font-extrabold text-[11.5px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all duration-200 active:scale-[0.96] border ${
            isOpen
              ? 'bg-gradient-to-b from-slate-800 to-slate-900 dark:from-sky-500 dark:to-cyan-600 text-white border-slate-700 dark:border-sky-300/60 shadow-[0_10px_22px_-6px_rgba(15,23,42,0.45),inset_0_1px_1px_rgba(255,255,255,0.28)]'
              : 'bg-gradient-to-b from-sky-500 via-sky-600 to-cyan-600 hover:from-sky-400 hover:to-cyan-500 text-white border-white/55 dark:border-sky-400/50 shadow-[0_10px_22px_-6px_rgba(2,132,199,0.48),inset_0_1.5px_1px_rgba(255,255,255,0.52),inset_0_-2px_4px_rgba(12,74,110,0.25)]'
          }`}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-crystal-sheen"
          />
          <Store className="w-3.5 h-3.5 shrink-0 relative z-10" />
          <span className="relative z-10">{isOpen ? 'ซ่อนรายการ' : 'เลือกร้าน'}</span>
          <span className="relative z-10 text-[10px] font-bold opacity-85 tabular-nums">
            ({catalogDealers.length})
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 relative z-10 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
              isOpen ? 'rotate-180' : 'rotate-0'
            }`}
          />
        </button>
      </div>

      {/* Compact Interactive Status / Quick-Trigger Bar (Visible when collapsed) */}
      {!isOpen && (
        <button
          type="button"
          onClick={toggleDrawer}
          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-white/65 hover:bg-white/90 dark:bg-slate-900/55 dark:hover:bg-slate-800/80 border border-sky-200/80 dark:border-sky-800/60 shadow-[0_4px_12px_-4px_rgba(2,132,199,0.14),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] flex items-center justify-between gap-2 text-left transition-all duration-200 active:scale-[0.99] cursor-pointer group"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="w-5 h-5 rounded-lg bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
              {selectedMeta ? (
                <Check className="w-3 h-3" />
              ) : (
                <Building2 className="w-3 h-3" />
              )}
            </span>
            <MarqueeText className="flex-1 min-w-0 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {value.trim() ? (
                <>
                  ร้านที่เลือก:{' '}
                  <strong className="text-sky-800 dark:text-sky-200 font-extrabold">
                    {value.trim()}
                  </strong>
                  {selectedMeta ? ` · ${selectedMeta.subtitle}` : ''}
                </>
              ) : (
                `แตะเพื่อสไลด์เลือก / เพิ่ม / แก้ไขรายชื่อร้าน (${catalogDealers.length} แห่ง)`
              )}
            </MarqueeText>
          </div>
          <span className="text-[10.5px] font-bold text-sky-700 dark:text-sky-300 inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 group-hover:translate-y-0.5 transition-transform">
            <span>{value.trim() ? 'เปลี่ยน / แก้ไข' : 'เปิดดู'}</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </span>
        </button>
      )}

      {/* Smooth Animated Slide-Down Dimensional List Drawer */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
        }`}
        aria-hidden={!isOpen}
      >
        <div className="overflow-hidden">
          <div
            className={`dealer-drawer-surface rounded-2xl p-2.5 sm:p-3 space-y-2.5 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              isOpen ? 'translate-y-0 scale-100' : '-translate-y-2 scale-[0.985]'
            }`}
          >
            {/* Segmented Category Filter + Inline Search + Add Shop Button */}
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100/95 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70">
                {(
                  [
                    { id: 'all', label: `ทั้งหมด (${dealerItems.length})` },
                    { id: 'p_auto', label: `ป.ยานยนต์ (${pAutoCount})` },
                    { id: 'partners', label: `SS & อื่นๆ (${partnersCount})` },
                  ] as const
                ).map((tab) => {
                  const active = categoryFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setCategoryFilter(tab.id);
                      }}
                      className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold whitespace-nowrap transition-all duration-200 cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-[0_3px_10px_-3px_rgba(2,132,199,0.28)]'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-stretch gap-1.5">
                <div className="relative flex-1 min-w-0 flex items-center">
                  <Search className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={drawerQuery}
                    onChange={(e) => setDrawerQuery(e.target.value)}
                    placeholder="พิมพ์ค้นหาสาขา หรือชื่อร้าน..."
                    className="w-full min-h-[38px] pl-8 pr-8 py-1.5 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-sky-200/80 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                  />
                  {drawerQuery && (
                    <button
                      type="button"
                      onClick={() => setDrawerQuery('')}
                      className="absolute right-2 w-5 h-5 rounded-full bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                      aria-label="ล้างคำค้นหา"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => (isAddOpen ? setIsAddOpen(false) : handleOpenAddForm())}
                  className={`min-h-[38px] px-3 rounded-xl font-extrabold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-all active:scale-95 border ${
                    isAddOpen
                      ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                      : 'bg-gradient-to-b from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white border-emerald-400/60 shadow-[0_6px_14px_-4px_rgba(16,185,129,0.45),inset_0_1px_0_rgba(255,255,255,0.4)]'
                  }`}
                >
                  {isAddOpen ? (
                    <>
                      <X className="w-3.5 h-3.5" />
                      <span>ปิด</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มร้าน</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Inline Add New Dealer Form */}
            {isAddOpen && (
              <form
                onSubmit={handleSaveNewDealer}
                className="p-2.5 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/45 border border-emerald-300/80 dark:border-emerald-800/70 shadow-sm space-y-2 animate-dealer-item-drop"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-emerald-900 dark:text-emerald-200 flex items-center gap-1">
                    <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>เพิ่มชื่อร้าน / สาขาใหม่เข้ารายการ</span>
                  </span>
                </div>
                <input
                  ref={addInputRef}
                  type="text"
                  value={newDealerName}
                  onChange={(e) => {
                    setNewDealerName(e.target.value);
                    if (addError) setAddError('');
                  }}
                  placeholder="เช่น ป.ยานยนต์ (สาขาใหม่) หรือ ชื่อร้านตัวแทน..."
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-xs font-bold text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
                {addError && (
                  <p className="text-[10.5px] font-bold text-rose-600 dark:text-rose-400">
                    {addError}
                  </p>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddOpen(false);
                      setAddError('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition-all"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>บันทึกและเลือกใช้</span>
                  </button>
                </div>
              </form>
            )}

            {/* Scrollable 3D Branch Rows */}
            <div className="max-h-[276px] overflow-y-auto overscroll-contain pr-0.5 space-y-1.5 tsd-slim-scroll">
              {filteredDealers.length === 0 ? (
                <div className="py-5 px-3 text-center rounded-xl bg-white/70 dark:bg-slate-900/60 border border-dashed border-sky-200 dark:border-slate-700 space-y-2">
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    {drawerQuery.trim()
                      ? `ไม่พบร้านที่ตรงกับ "${drawerQuery}"`
                      : 'ยังไม่มีรายชื่อร้านในหมวดนี้'}
                  </p>
                  {drawerQuery.trim() && (
                    <button
                      type="button"
                      onClick={handleQuickAddFromSearch}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer active:scale-95 transition-all"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มและเลือกร้าน "{drawerQuery.trim()}"</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredDealers.map((item, idx) => {
                  const isSelected = value.trim() === item.name;
                  const isEditingThis = editingTarget === item.name;

                  if (isEditingThis) {
                    const isDeletingConfirm = confirmDeleteTarget === item.name;
                    return (
                      <div
                        key={`edit-${item.name}`}
                        className="p-2.5 rounded-xl bg-sky-50/95 dark:bg-slate-800/95 border border-sky-400 dark:border-sky-600 shadow-md space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-extrabold text-sky-900 dark:text-sky-200 flex items-center gap-1">
                            <Pencil className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                            <span>แก้ไขชื่อร้านตัวแทน</span>
                          </span>
                        </div>
                        <input
                          ref={editInputRef}
                          type="text"
                          value={editValue}
                          onChange={(e) => {
                            setEditValue(e.target.value);
                            if (editError) setEditError('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveEdit(item.name);
                            }
                          }}
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                        />
                        {editError && (
                          <p className="text-[10.5px] font-bold text-rose-600 dark:text-rose-400">
                            {editError}
                          </p>
                        )}
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteDealer(item.name)}
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-all ${
                                isDeletingConfirm
                                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                                  : 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70'
                              }`}
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{isDeletingConfirm ? 'ยืนยันลบ!' : 'ลบชื่อ'}</span>
                            </button>
                            {isDeletingConfirm && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTarget(null)}
                                className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold cursor-pointer"
                              >
                                ไม่ลบ
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTarget(null);
                                setConfirmDeleteTarget(null);
                                setEditError('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(item.name)}
                              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition-all"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>บันทึก</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const socketStyles =
                    item.variant === 'hq'
                      ? 'from-indigo-500 to-sky-600 text-white shadow-indigo-500/30'
                      : item.variant === 'branch'
                      ? 'from-sky-500 to-cyan-500 text-white shadow-sky-500/25'
                      : item.variant === 'ss'
                      ? 'from-teal-500 to-emerald-600 text-white shadow-teal-500/25'
                      : 'from-slate-600 to-slate-700 dark:from-slate-700 dark:to-slate-800 text-white shadow-slate-500/20';

                  return (
                    <div
                      key={`${openSeq}-${item.name}`}
                      style={{
                        animationDelay: `${Math.min(idx, 10) * 24}ms`,
                      }}
                      className={`group relative overflow-hidden w-full rounded-xl border flex items-stretch transition-all duration-200 ${
                        isOpen ? 'animate-dealer-item-drop' : ''
                      } ${
                        isSelected
                          ? 'bg-gradient-to-r from-sky-500 via-sky-600 to-cyan-600 border-white/60 text-white shadow-[0_10px_22px_-6px_rgba(2,132,199,0.5),inset_0_1px_1px_rgba(255,255,255,0.45)]'
                          : 'bg-white/90 hover:bg-white dark:bg-slate-900/85 dark:hover:bg-slate-800/95 border-slate-200/80 hover:border-sky-300 dark:border-slate-700/80 dark:hover:border-sky-600 text-slate-900 dark:text-slate-100 shadow-[0_4px_10px_-4px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_4px_12px_-4px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.04)] hover:-translate-y-[1px] hover:shadow-[0_8px_18px_-6px_rgba(2,132,199,0.22)]'
                      }`}
                    >
                      {/* Specular sweep on active row */}
                      {isSelected && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent animate-crystal-sheen"
                        />
                      )}

                      {/* Primary Select Action */}
                      <button
                        type="button"
                        onClick={() => handleSelectDealer(item.name)}
                        className="relative z-10 flex-1 min-w-0 min-h-[48px] px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer active:scale-[0.99] transition-transform"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-sm transition-transform duration-200 group-hover:scale-105 ${
                              isSelected
                                ? 'bg-white/22 text-white border border-white/40'
                                : `bg-gradient-to-br ${socketStyles}`
                            }`}
                          >
                            {item.variant === 'hq' ? (
                              <Building2 className="w-4 h-4" />
                            ) : item.variant === 'branch' ? (
                              <MapPin className="w-4 h-4" />
                            ) : (
                              <Store className="w-4 h-4" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-xs font-extrabold ${
                                isSelected ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              <MarqueeText>{item.name}</MarqueeText>
                            </div>
                            <div
                              className={`text-[10px] font-medium ${
                                isSelected
                                  ? 'text-sky-100'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <MarqueeText>{item.subtitle}</MarqueeText>
                            </div>
                          </div>
                        </div>

                        {isSelected ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-white bg-white/20 border border-white/35 px-2 py-0.5 rounded-lg shadow-2xs shrink-0">
                            <Check className="w-3 h-3" />
                            <span>เลือกอยู่</span>
                          </span>
                        ) : (
                          <span className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-800 group-hover:bg-sky-50 dark:group-hover:bg-sky-900/50 text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-300 flex items-center justify-center transition-all duration-200 group-hover:translate-x-0.5 shrink-0">
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </button>

                      {/* Inline Edit Trigger */}
                      <button
                        type="button"
                        onClick={() => handleStartEdit(item.name)}
                        title={`แก้ไขชื่อร้าน "${item.name}"`}
                        aria-label={`แก้ไขชื่อร้าน ${item.name}`}
                        className={`relative z-10 w-10 shrink-0 flex items-center justify-center border-l transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-white/25 text-white/85 hover:text-white hover:bg-white/15'
                            : 'border-slate-200/75 dark:border-slate-700/75 text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 hover:bg-sky-50/75 dark:hover:bg-sky-900/40'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Footer */}
            <div className="pt-1.5 border-t border-sky-200/60 dark:border-slate-800 flex items-center justify-between gap-2 px-1 flex-wrap">
              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                แสดง {filteredDealers.length} จาก {dealerItems.length} ร้านตัวแทน
              </span>
              <div className="flex items-center gap-1.5">
                {isCustomized && (
                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors border ${
                      confirmReset
                        ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                        : 'bg-white/80 hover:bg-amber-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 hover:text-amber-700 dark:text-slate-400 dark:hover:text-amber-300 border-slate-200/80 dark:border-slate-700'
                    }`}
                    title="คืนค่ารายชื่อร้านเริ่มต้น"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{confirmReset ? 'ยืนยันคืนค่า?' : 'คืนค่าเริ่มต้น'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-2.5 py-1 rounded-lg bg-white/80 hover:bg-white dark:bg-slate-800 dark:hover:bg-slate-700 text-[10.5px] font-bold text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <ChevronUp className="w-3 h-3" />
                  <span>พับรายการ</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
