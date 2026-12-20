import React, { useEffect } from "react";
import { X } from "lucide-react";

export interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Native-feeling accessible mobile bottom sheet above Leaflet map controls (z-1250).
 */
export function MobileBottomSheet({
  open,
  onClose,
  title,
  subtitle,
  badge,
  children,
  footer,
}: MobileBottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1250] flex items-end justify-center bg-[#0f1f2b]/55"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="evora-sheet-enter flex max-h-[88dvh] w-full max-w-[540px] flex-col rounded-t-[16px] border-t border-[var(--border-strong)] bg-white shadow-2xl"
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <span className="h-1 w-10 rounded-full bg-[#cbd5e1]" aria-hidden="true" />
        </div>

        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-4 pb-3 pt-1">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[16px] font-semibold text-[#142330]">{title}</h2>
              {badge}
            </div>
            {subtitle && (
              <p className="mt-0.5 text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)] active:bg-[var(--surface-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 text-[13px]">{children}</div>

        {footer && (
          <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
