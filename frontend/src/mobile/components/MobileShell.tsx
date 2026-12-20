import React from "react";
import { RefreshCw } from "lucide-react";
import { EvoraLogoMark } from "../../components/EvoraLogo";
import type { UserRoleMode } from "../../types/voltguard";

export interface MobileNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number | string | null;
  active: boolean;
  onSelect: () => void;
}

export interface MobileShellProps {
  roleMode: UserRoleMode;
  onRoleChange: (nextRole: UserRoleMode) => void;
  opsOnline: boolean | null;
  mlOnline: boolean | null;
  onRetryHealth: () => void;
  headerRightAction?: React.ReactNode;
  navItems: MobileNavItem[];
  hasStickyCta?: boolean;
  children: React.ReactNode;
}

const ROLE_OPTIONS: Array<{ id: UserRoleMode; shortLabel: string; aria: string }> = [
  { id: "manager", shortLabel: "Ops", aria: "Fleet Manager Demo Role" },
  { id: "admin", shortLabel: "Admin", aria: "Administrator Demo Role" },
  { id: "driver", shortLabel: "Driver", aria: "Driver Demo Role" },
];

/**
 * Dedicated compact mobile chrome:
 * - Deep navy #0F1F2B top app bar with EVora identity, live backend dots, and instant role switcher
 * - Helpful non-intrusive retry notice when Render services are waking from cold start
 * - Sticky bottom navigation with >= 44px touch targets and iOS/Android safe-area support
 */
export function MobileShell({
  roleMode,
  onRoleChange,
  opsOnline,
  mlOnline,
  onRetryHealth,
  headerRightAction,
  navItems,
  hasStickyCta = false,
  children,
}: MobileShellProps) {
  const showWakeBanner = !opsOnline || !mlOnline;

  return (
    <div className="evora-mobile-root flex min-h-dvh flex-col bg-[#F3F5F7]">
      {/* Compact Sticky App Header */}
      <header className="evora-mobile-header sticky top-0 z-40 border-b border-[#263c4a] bg-[#0F1F2B] text-[#f2f6fa]">
        <div className="flex h-[54px] items-center justify-between gap-2 px-3">
          {/* Brand + Service Status Dots */}
          <div className="flex min-w-0 items-center gap-2">
            <EvoraLogoMark className="h-6 w-6 shrink-0" />
            <div className="min-w-0 leading-none">
              <div className="flex items-center gap-1.5">
                <span className="text-[15px] font-bold tracking-[-0.02em] text-white">EVora</span>
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-[#263c4a] bg-[#162938] px-1.5 py-0.5 text-[9px] font-semibold text-[#cbd5e1]"
                  title={`Ops: ${opsOnline ? "Online" : "Waking"} · ML: ${mlOnline ? "Online" : "Waking"}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      opsOnline ? "bg-[#12b76a]" : "bg-[#f79009]"
                    }`}
                  />
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      mlOnline ? "bg-[#3bd2c4]" : "bg-[#f79009]"
                    }`}
                  />
                  <span className="hidden min-[375px]:inline">
                    {opsOnline && mlOnline ? "Live" : "Sync"}
                  </span>
                </span>
              </div>
              <div className="truncate text-[9px] font-medium text-[#94a3b8]">
                Nagpur Fleet Demo
              </div>
            </div>
          </div>

          {/* Right Controls: Demo Role Switcher + Optional Action */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div
              role="group"
              aria-label="Demo Role Switcher"
              className="flex items-center rounded-[8px] border border-[#263c4a] bg-[#162938] p-0.5"
            >
              {ROLE_OPTIONS.map((opt) => {
                const active = roleMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-label={opt.aria}
                    aria-pressed={active}
                    onClick={() => onRoleChange(opt.id)}
                    className={`min-h-[34px] rounded-[6px] px-2 text-[11px] font-semibold transition-colors duration-150 min-[375px]:px-2.5 ${
                      active
                        ? "bg-[#08776D] text-white"
                        : "text-[#cbd5e1] hover:text-white"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
            {headerRightAction}
          </div>
        </div>

        {/* Helpful Render cold-start / connectivity retry strip */}
        {showWakeBanner && (
          <div className="flex items-center justify-between gap-2 border-t border-[#263c4a] bg-[#152837] px-3 py-1.5 text-[11px] text-[#e2e8f0]">
            <span className="min-w-0 truncate">
              {!opsOnline && !mlOnline
                ? "Waking backend & ML services (free-tier startup)…"
                : !opsOnline
                ? "Operations backend waking up · scenario data ready"
                : "ML engine waking up · physics estimates active"}
            </span>
            <button
              type="button"
              onClick={onRetryHealth}
              className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-[6px] border border-[#334e61] bg-[#1e374b] px-2 text-[10px] font-semibold text-[#3bd2c4]"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        )}
      </header>

      {/* Main Scrollable Content */}
      <main
        className={`flex-1 px-3 pt-3 min-[360px]:px-3.5 ${
          hasStickyCta ? "evora-mobile-scroll-sticky-cta" : "evora-mobile-scroll"
        }`}
      >
        {children}
      </main>

      {/* Native Sticky Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="evora-mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t border-[#e3e8ed] bg-white px-1.5 pt-1.5 shadow-[0_-2px_10px_rgba(15,31,43,0.06)]"
      >
        <div
          className="mx-auto grid max-w-lg gap-0.5"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  item.onSelect();
                }}
                aria-current={item.active ? "page" : undefined}
                className={`relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-[8px] px-1 py-1 text-[10px] font-semibold transition-colors duration-150 ${
                  item.active
                    ? "bg-[#e8f6f5] text-[#08776D]"
                    : "text-[#5b6b78]"
                }`}
              >
                {item.active && (
                  <span
                    className="absolute top-0.5 h-[2.5px] w-6 rounded-full bg-[#08776D]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  {item.badge !== undefined && item.badge !== null && Number(item.badge) !== 0 && (
                    <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#d92d20] px-1 text-[9px] font-bold text-white tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate leading-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
