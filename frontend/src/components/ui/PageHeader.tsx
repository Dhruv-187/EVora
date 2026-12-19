import React from "react";

export interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  badges?: React.ReactNode;
  actions?: React.ReactNode;
}

/** Shared compact operational page header with consistent typography hierarchy. */
export function PageHeader({ eyebrow, title, subtitle, badges, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        {eyebrow && (
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-action)]">
            {eyebrow}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)] sm:text-[28px]">
            {title}
          </h1>
          {badges}
        </div>
        {subtitle && (
          <p className="max-w-3xl text-[13px] leading-snug text-[var(--text-secondary)]">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
