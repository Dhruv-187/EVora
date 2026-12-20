import { useNavigate } from "react-router-dom";
import {
  Bell,
  ChevronRight,
  FlaskConical,
  RotateCcw,
  Route,
  Search,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { useAppState } from "../../context/AppStateContext";
import type { UserRoleMode } from "../../types/voltguard";
import { MobileBottomSheet } from "../components/MobileBottomSheet";

export interface MobileMoreSheetProps {
  open: boolean;
  onClose: () => void;
  roleMode: UserRoleMode;
  onOpenContinuity: () => void;
  onSwitchRole: (role: UserRoleMode) => void;
}

/**
 * Clean native action sheet housing secondary operational modules (`Dispatch`, `Charging`,
 * `Resilience Lab`, Search, Alerts, Demo Reset) while keeping Admin-only Analytics isolated from Manager.
 */
export function MobileMoreSheet({
  open,
  onClose,
  roleMode,
  onOpenContinuity,
  onSwitchRole,
}: MobileMoreSheetProps) {
  const navigate = useNavigate();
  const {
    notifications,
    incidentState,
    setCommandPaletteOpen,
    setIncidentDrawerOpen,
    resetAllScenarios,
  } = useAppState();

  const unreadCount = notifications.filter((n) => !n.read).length;
  const openIncidentCount = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  ).length;

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title={roleMode === "admin" ? "Administrator Tools" : "Operations Modules"}
      subtitle="EVora Nagpur workspace actions"
    >
      <div className="space-y-4">
        {roleMode === "manager" && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5b6b78]">
              Workspaces
            </div>
            <div className="divide-y divide-[#e3e8ed] overflow-hidden rounded-[10px] border border-[#e3e8ed] bg-white">
              {[
                {
                  label: "Dispatch & Route Planner",
                  sub: "Multi-stop planning, alternatives & ML assignment",
                  icon: Route,
                  onClick: () => go("/dispatch"),
                },
                {
                  label: "Charging & Bay Schedule",
                  sub: "Nagpur OCM stations, connectors & conflict resolver",
                  icon: Zap,
                  onClick: () => go("/charging"),
                },
                {
                  label: "Backend Corridor Outage Lab",
                  sub: "Sitabuldi -> MIHAN backend replanning simulation",
                  icon: FlaskConical,
                  onClick: () => go("/resilience?view=corridor"),
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.onClick}
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left active:bg-[#eff3f6]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#e8f6f5] text-[#08776D]">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-[#142330]">
                          {item.label}
                        </div>
                        <div className="truncate text-[11px] text-[#5b6b78]">{item.sub}</div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#94a3b8]" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {roleMode === "admin" && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5b6b78]">
              Oversight Shortcuts
            </div>
            <div className="divide-y divide-[#e3e8ed] overflow-hidden rounded-[10px] border border-[#e3e8ed] bg-white">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchRole("manager");
                  onOpenContinuity();
                }}
                className="flex min-h-[54px] w-full items-center justify-between gap-3 px-3.5 text-left active:bg-[#eff3f6]"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#e8f6f5] text-[#08776D]">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[13px] font-semibold text-[#142330]">
                      Open EVora Continuity
                    </div>
                    <div className="text-[11px] text-[#5b6b78]">
                      Inspect recovery comparison &amp; custody controls
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-[#94a3b8]" />
              </button>
            </div>
          </div>
        )}

        {/* Quick Utilities */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5b6b78]">
            Utilities
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                setIncidentDrawerOpen(true);
              }}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] px-3 text-[12px] font-semibold text-[#142330]"
            >
              <ShieldAlert className="h-4 w-4 text-[#d92d20]" />
              Incidents ({openIncidentCount})
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                setCommandPaletteOpen(true);
              }}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] px-3 text-[12px] font-semibold text-[#142330]"
            >
              <Search className="h-4 w-4 text-[#08776D]" />
              Quick Find
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                setIncidentDrawerOpen(true);
              }}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] px-3 text-[12px] font-semibold text-[#142330]"
            >
              <Bell className="h-4 w-4 text-[#5b6b78]" />
              Alerts ({unreadCount})
            </button>

            <button
              type="button"
              onClick={() => {
                resetAllScenarios();
                onClose();
              }}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[12px] font-semibold text-[#b42318]"
            >
              <RotateCcw className="h-4 w-4" />
              Reset Demo
            </button>
          </div>
        </div>
      </div>
    </MobileBottomSheet>
  );
}
