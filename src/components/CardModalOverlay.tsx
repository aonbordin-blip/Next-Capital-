import React from 'react';
import { createPortal } from 'react-dom';
import { useModalTransition } from '../hooks/useModalTransition';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
  accentBarClass?: string;
}

export const CardModalOverlay: React.FC<Props> = ({
  isOpen,
  onClose,
  children,
  maxWidthClass = 'max-w-3xl',
  accentBarClass,
}) => {
  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } = useModalTransition(
    isOpen,
    onClose
  );

  if (!shouldRender || typeof document === 'undefined') return null;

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
      className={`fixed inset-0 z-40 flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-[#10294A]/65 overflow-y-auto overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative bg-white/97 dark:bg-[#0D1C33]/98 rounded-[28px] w-full ${maxWidthClass} max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 flex flex-col shadow-[0_26px_64px_-16px_rgba(8,117,209,0.28)] dark:shadow-[0_28px_68px_-14px_rgba(0,0,0,0.75)] overflow-hidden border-[1.5px] border-white/95 dark:border-sky-400/20 my-auto ${sheetAnimClass}`}
      >
        {accentBarClass && (
          <div className={`absolute inset-x-0 top-0 h-[3px] z-20 ${accentBarClass}`} />
        )}
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0 pointer-events-none" aria-hidden="true">
          <span className="liquid-sheet-handle" />
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
};
