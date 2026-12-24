import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'hero' | 'white' | 'blue' | 'mint' | 'subtle';
  hoverLift?: boolean;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  variant = 'default',
  hoverLift = false,
  className = '',
  children,
  ...rest
}) => {
  const variantClasses: Record<NonNullable<GlassCardProps['variant']>, string> = {
    default: 'glass-card-primary rounded-[24px]',
    hero: 'liquid-hero-gradient-card text-white rounded-[26px] relative overflow-hidden',
    white: 'liquid-white-tile rounded-[22px]',
    blue: 'glass-panel-blue rounded-[22px]',
    mint: 'glass-panel-emerald rounded-[22px]',
    subtle: 'glass-inner-surface rounded-[20px]',
  };
  return (
    <div
      className={`${variantClasses[variant]} ${hoverLift ? 'dashboard-card-lift' : ''} ${className}`}
      {...rest}
    >
      {variant === 'hero' && <div className="liquid-hero-sheen absolute inset-0" aria-hidden="true" />}
      {children}
    </div>
  );
};

export interface GradientHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  className?: string;
}

export const GradientHeader: React.FC<GradientHeaderProps> = ({
  title,
  subtitle,
  leftAction,
  rightAction,
  className = '',
}) => (
  <header className={`relative overflow-hidden fluid-wave-bg text-white ${className}`}>
    <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
      <div className="flex items-center gap-2.5 min-w-0">
        {leftAction}
        <div className="min-w-0">
          <div className="text-[15px] font-bold tracking-tight truncate">{title}</div>
          {subtitle && <div className="text-[11px] text-white/85 truncate">{subtitle}</div>}
        </div>
      </div>
      {rightAction && <div className="flex items-center gap-2 shrink-0">{rightAction}</div>}
    </div>
  </header>
);

export interface SectionHeaderProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  icon,
  title,
  subtitle,
  action,
  className = '',
}) => (
  <div className={`flex items-center justify-between gap-3 ${className}`}>
    <div className="flex items-center gap-2.5 min-w-0">
      {icon && (
        <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#168FE8] to-[#52D9AE] text-white flex items-center justify-center shadow-sm shadow-[#168FE8]/25 shrink-0">
          {icon}
        </span>
      )}
      <div className="min-w-0">
        <h3 className="text-[13.5px] sm:text-[14px] font-bold text-[#193B64] dark:text-sky-50 leading-tight truncate">
          {title}
        </h3>
        {subtitle && (
          <p className="text-[11px] text-[#71869D] dark:text-slate-400 leading-tight mt-0.5 truncate">
            {subtitle}
          </p>
        )}
      </div>
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export interface PrimaryButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'sm' | 'md' | 'lg';
  icon?: React.ReactNode;
}

export const PrimaryButton: React.FC<PrimaryButtonProps> = ({
  size = 'md',
  icon,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  const sizes = {
    sm: 'px-3.5 py-2 text-[12px] rounded-xl gap-1.5',
    md: 'px-5 py-2.5 text-[13px] rounded-2xl gap-2',
    lg: 'px-6 py-3.5 text-[14px] rounded-2xl gap-2.5',
  };
  return (
    <button
      type={type}
      className={`btn-fluid-primary inline-flex items-center justify-center font-bold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap ${sizes[size]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
};

export interface SecondaryButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'sm' | 'md' | 'lg';
  icon?: React.ReactNode;
}

export const SecondaryButton: React.FC<SecondaryButtonProps> = ({
  size = 'md',
  icon,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  const sizes = {
    sm: 'px-3.5 py-2 text-[12px] rounded-xl gap-1.5',
    md: 'px-4 py-2.5 text-[13px] rounded-2xl gap-2',
    lg: 'px-5 py-3 text-[13.5px] rounded-2xl gap-2',
  };
  return (
    <button
      type={type}
      className={`glass-pill inline-flex items-center justify-center font-semibold text-[#193B64] dark:text-sky-100 cursor-pointer transition-all hover:border-[#53C9F2]/70 active:scale-[0.98] disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap ${sizes[size]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
};

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  size?: 'sm' | 'md';
}

export const IconButton: React.FC<IconButtonProps> = ({
  active = false,
  size = 'md',
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  const dim = size === 'sm' ? 'w-8 h-8 rounded-xl' : 'w-9.5 h-9.5 rounded-2xl';
  return (
    <button
      type={type}
      className={`${dim} inline-flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
        active
          ? 'btn-fluid-primary'
          : 'glass-pill text-[#193B64] dark:text-sky-100 hover:text-[#0875D1] dark:hover:text-sky-300'
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};

export interface GlassInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  rightAdornment?: React.ReactNode;
}

export const GlassInput: React.FC<GlassInputProps> = ({
  label,
  hint,
  error,
  rightAdornment,
  className = '',
  id,
  ...rest
}) => (
  <div className="space-y-1.5">
    {label && (
      <label
        htmlFor={id}
        className="block text-[12px] font-semibold text-[#193B64] dark:text-sky-100"
      >
        {label}
      </label>
    )}
    <div className="relative flex items-center">
      <input
        id={id}
        className={`glass-input-field w-full rounded-2xl px-3.5 py-2.5 text-[13.5px] font-semibold text-[#193B64] dark:text-white placeholder:text-[#71869D]/70 dark:placeholder:text-slate-500 outline-none ${
          error ? 'border-rose-400 focus:border-rose-500' : ''
        } ${rightAdornment ? 'pr-12' : ''} ${className}`}
        {...rest}
      />
      {rightAdornment && (
        <span className="absolute right-3 text-[12px] font-semibold text-[#71869D] dark:text-slate-400 pointer-events-none">
          {rightAdornment}
        </span>
      )}
    </div>
    {error ? (
      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{error}</p>
    ) : hint ? (
      <p className="text-[11px] text-[#71869D] dark:text-slate-400">{hint}</p>
    ) : null}
  </div>
);

export type StatusTone = 'blue' | 'mint' | 'amber' | 'rose' | 'neutral';

export interface StatusBadgeProps {
  tone?: StatusTone;
  children: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone = 'blue',
  children,
  className = '',
}) => {
  const styles: Record<StatusTone, string> = {
    blue: 'bg-[#EAF8FF] text-[#0875D1] border-[#53C9F2]/40 dark:bg-sky-900/40 dark:text-sky-200 dark:border-sky-400/30',
    mint: 'bg-[#DDF9F0] text-[#0D7A5B] border-[#52D9AE]/45 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-400/30',
    amber: 'bg-amber-50 text-amber-800 border-amber-300/60 dark:bg-amber-900/35 dark:text-amber-200 dark:border-amber-400/30',
    rose: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-900/35 dark:text-rose-200 dark:border-rose-400/30',
    neutral: 'bg-white/80 text-[#71869D] border-slate-200 dark:bg-slate-800/70 dark:text-slate-300 dark:border-slate-700',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold leading-tight whitespace-nowrap ${styles[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

export interface StatisticCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: React.ReactNode;
  tone?: 'blue' | 'mint' | 'gold' | 'navy';
  className?: string;
}

export const StatisticCard: React.FC<StatisticCardProps> = ({
  label,
  value,
  sublabel,
  icon,
  tone = 'blue',
  className = '',
}) => {
  const iconTone = {
    blue: 'from-[#168FE8] to-[#53C9F2]',
    mint: 'from-[#1CB89B] to-[#52D9AE]',
    gold: 'from-[#F5A81C] to-[#FBBF24]',
    navy: 'from-[#1C449C] to-[#168FE8]',
  }[tone];
  return (
    <div className={`liquid-white-tile rounded-2xl p-3.5 dashboard-card-lift ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-[#71869D] dark:text-slate-400 truncate">
            {label}
          </div>
          <div className="mt-1 text-[18px] sm:text-[20px] font-extrabold text-[#193B64] dark:text-white tabular-nums leading-tight truncate">
            {value}
          </div>
          {sublabel && (
            <div className="mt-0.5 text-[10.5px] font-medium text-[#71869D] dark:text-slate-400 truncate">
              {sublabel}
            </div>
          )}
        </div>
        {icon && (
          <div className={`w-9 h-9 rounded-xl bg-gradient-to-br ${iconTone} text-white flex items-center justify-center shadow-sm shrink-0`}>
            {icon}
          </div>
        )}
      </div>
    </div>
  );
};

export interface ChartCardProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const ChartCard: React.FC<ChartCardProps> = ({
  title,
  subtitle,
  action,
  children,
  className = '',
}) => (
  <GlassCard variant="default" className={`p-4 sm:p-5 ${className}`}>
    <SectionHeader title={title} subtitle={subtitle} action={action} className="mb-3.5" />
    {children}
  </GlassCard>
);

export interface ModalContainerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export const ModalContainer: React.FC<ModalContainerProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-[520px]',
  children,
}) => {
  if (!isOpen || typeof document === 'undefined') return null;
  return createPortal(
    <div
      data-modal-portal="true"
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#193B64]/40 dark:bg-slate-950/75 backdrop-blur-sm animate-backdrop-in"
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[90vh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-white/97 dark:bg-[#0D1C33]/98 border border-white/95 dark:border-sky-400/20 shadow-2xl overflow-hidden animate-modal-sheet-in`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0" aria-hidden="true">
          <span className="liquid-sheet-handle" />
        </div>
        {(title || subtitle) && (
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#EAF8FF] dark:border-sky-400/15 shrink-0">
            <div className="min-w-0">
              {title && <h2 className="text-[15.5px] font-bold text-[#193B64] dark:text-white truncate">{title}</h2>}
              {subtitle && <p className="text-[11.5px] text-[#71869D] dark:text-slate-400 truncate">{subtitle}</p>}
            </div>
            <IconButton size="sm" onClick={onClose} aria-label="ปิดหน้าต่าง">
              <X className="w-4 h-4" />
            </IconButton>
          </div>
        )}
        <div className="flex-1 overflow-y-auto tsd-slim-scroll">{children}</div>
      </div>
    </div>,
    document.body
  );
};

export interface FloatingNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

export const FloatingNavigation: React.FC<{
  items: FloatingNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  className?: string;
}> = ({ items, activeId, onSelect, className = '' }) => (
  <nav
    className={`liquid-crystal-nav rounded-full p-1.5 flex items-center gap-1 ${className}`}
    aria-label="เมนูหลัก"
  >
    {items.map((item) => {
      const active = item.id === activeId;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item.id)}
          className={`relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-2 rounded-full text-[10.5px] font-semibold transition-all cursor-pointer ${
            active
              ? 'liquid-crystal-active-pill text-white'
              : 'text-[#193B64]/75 dark:text-slate-300 hover:text-[#0875D1] dark:hover:text-sky-300'
          }`}
        >
          <span className="relative">
            {item.icon}
            {item.badge && item.badge > 0 ? (
              <span className="absolute -top-1.5 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-[#F5A81C] text-[#193B64] text-[9px] font-extrabold flex items-center justify-center">
                {item.badge > 99 ? '99+' : item.badge}
              </span>
            ) : null}
          </span>
          <span className="truncate leading-tight">{item.label}</span>
        </button>
      );
    })}
  </nav>
);

export const LoadingSkeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div
    className={`animate-pulse rounded-xl bg-gradient-to-r from-[#EAF8FF] via-white to-[#DDF9F0] dark:from-slate-800 dark:via-slate-700/70 dark:to-slate-800 ${className}`}
    aria-hidden="true"
  />
);

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
}) => (
  <div className={`liquid-white-tile rounded-3xl px-6 py-10 text-center flex flex-col items-center justify-center gap-2.5 ${className}`}>
    {icon && (
      <div className="w-12 h-12 rounded-2xl bg-[#EAF8FF] dark:bg-sky-900/40 text-[#168FE8] dark:text-sky-300 flex items-center justify-center">
        {icon}
      </div>
    )}
    <h4 className="text-[14px] font-bold text-[#193B64] dark:text-white">{title}</h4>
    {description && (
      <p className="text-[12px] text-[#71869D] dark:text-slate-400 max-w-[300px] leading-relaxed">
        {description}
      </p>
    )}
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export interface ToastNotificationProps {
  message: string;
  tone?: 'info' | 'success' | 'warning' | 'error';
  icon?: React.ReactNode;
}

export const ToastNotification: React.FC<ToastNotificationProps> = ({
  message,
  tone = 'info',
  icon,
}) => {
  const toneClasses = {
    info: 'bg-[#193B64]/95 border-[#53C9F2]/50 text-white',
    success: 'bg-gradient-to-r from-[#0875D1] to-[#1DBB9B] border-white/40 text-white',
    warning: 'bg-amber-600/95 border-amber-300/60 text-white',
    error: 'bg-rose-600/95 border-rose-300/60 text-white',
  }[tone];
  return (
    <div
      className={`animate-toast-pop inline-flex items-center gap-2 px-4 py-2.5 rounded-full border shadow-xl backdrop-blur-md text-[12.5px] font-semibold ${toneClasses}`}
      role="status"
    >
      {icon}
      <span>{message}</span>
    </div>
  );
};
