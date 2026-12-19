import React, { useEffect } from "react";
import { X } from "lucide-react";

/** Accessible responsive bottom-sheet on mobile / side-drawer or centered modal on desktop. */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[110] flex items-end justify-center bg-[#0f1f2b]/55 transition-opacity duration-200 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className={`max-h-[92dvh] w-full overflow-y-auto rounded-t-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:rounded-[10px] sm:p-5 ${
          wide ? "sm:max-w-[680px]" : "sm:max-w-[500px]"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div className="min-w-0">
            <h2 className="text-[18px] font-semibold leading-snug text-[var(--text-primary)]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="touch-target inline-flex items-center justify-center rounded-[8px] border border-[var(--border-subtle)] bg-white p-2 text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
