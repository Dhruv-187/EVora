import { AlertCircle, RotateCw } from "lucide-react";

/** Clear, accessible API/operation error panel with optional retry action. */
export function ErrorState({
  title = "Unable to complete action",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-4 py-3 text-[var(--status-critical-text)]"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">{title}</div>
          <div className="text-[12px] break-words">{message}</div>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[#f5c2bf] bg-white px-3 text-[12px] font-semibold text-[var(--status-critical-text)] hover:bg-red-50"
        >
          <RotateCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}
