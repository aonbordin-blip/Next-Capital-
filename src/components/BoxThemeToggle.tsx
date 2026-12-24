import React from 'react';
import { Layers, Moon, Palette, Sun } from 'lucide-react';
import { BOX_THEME_OPTIONS, BoxThemeMode, useBoxTheme } from '../utils/boxTheme';
import { triggerHaptic } from '../utils/haptics';

interface BoxThemeToggleProps {
  compact?: boolean;
  showLabel?: boolean;
  className?: string;
}

const THEME_ICONS: Record<BoxThemeMode, React.ReactNode> = {
  light: <Sun className="w-3.5 h-3.5 shrink-0" />,
  dimensional: <Layers className="w-3.5 h-3.5 shrink-0" />,
  dark: <Moon className="w-3.5 h-3.5 shrink-0" />,
};

export const BoxThemeToggle: React.FC<BoxThemeToggleProps> = ({
  compact = false,
  showLabel = false,
  className = '',
}) => {
  const [theme, setTheme] = useBoxTheme();

  return (
    <div
      className={`inline-flex items-center gap-2 ${className}`.trim()}
    >
      {showLabel && (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
          <Palette className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <span>โหมดสีกล่องข้อมูล</span>
        </span>
      )}

      <div
        role="group"
        aria-label="สลับโหมดสีกล่องข้อมูล"
        className={`inline-flex items-center gap-0.5 rounded-xl border transition-colors ${
          compact
            ? 'p-0.5 bg-[#EAF8FF]/85 dark:bg-slate-800/90 border-white/95 dark:border-sky-400/20 shadow-2xs'
            : 'p-1 bg-white/75 dark:bg-slate-900/75 backdrop-blur-md border-white/95 dark:border-sky-400/20 shadow-2xs'
        }`}
      >
        {BOX_THEME_OPTIONS.map((opt) => {
          const isActive = theme === opt.id;
          const activeClasses =
            opt.id === 'dark'
              ? 'bg-gradient-to-r from-[#09182D] via-[#0E2B50] to-[#0B233B] text-sky-200 border border-sky-400/40 shadow-xs'
              : opt.id === 'dimensional'
              ? 'bg-gradient-to-r from-[#0875D1] via-[#168FE8] to-[#52D9AE] text-white border border-white/50 shadow-xs'
              : 'bg-white text-[#193B64] border border-[#53C9F2]/40 shadow-xs';

          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                if (theme === opt.id) return;
                triggerHaptic('selection');
                setTheme(opt.id);
              }}
              aria-pressed={isActive}
              title={opt.description}
              className={`flex items-center justify-center gap-1 rounded-lg font-bold transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#168FE8] ${
                compact ? 'px-2 py-1 text-[10.5px]' : 'px-2.5 py-1 text-[11px]'
              } ${
                isActive
                  ? activeClasses
                  : 'border border-transparent text-[#193B64]/75 dark:text-slate-300 hover:text-[#193B64] dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-800/80'
              }`}
            >
              <span
                className={
                  isActive
                    ? opt.id === 'light'
                      ? 'text-[#F5A81C]'
                      : opt.id === 'dark'
                      ? 'text-[#53C9F2]'
                      : 'text-white'
                    : opt.id === 'light'
                    ? 'text-[#F5A81C]'
                    : opt.id === 'dark'
                    ? 'text-[#0875D1] dark:text-[#53C9F2]'
                    : 'text-[#168FE8] dark:text-[#53C9F2]'
                }
              >
                {THEME_ICONS[opt.id]}
              </span>
              <span>{compact ? opt.shortLabel : opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
