import React from "react";
import { Inbox } from "lucide-react";

/** Consistent empty state container with optional action button. */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[8px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)] px-4 py-8 text-center">
      <Inbox className="h-6 w-6 text-[var(--text-muted)]" aria-hidden="true" />
      <div className="mt-2 text-[14px] font-semibold text-[var(--text-primary)]">{title}</div>
      <p className="mt-1 max-w-md text-[12px] text-[var(--text-secondary)]">{description}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
