import React, { useMemo, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  ChevronDown,
  FlaskConical,
  LayoutGrid,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Route,
  Search,
  ShieldCheck,
  Truck,
  UserCheck,
  X,
  Zap,
} from "lucide-react";
import { useAppState } from "../context/AppStateContext";
import { IncidentDrawer } from "../features/incidents/IncidentDrawer";
import type { DataMode } from "../types/voltguard";
import { EvoraLogoMark } from "./EvoraLogo";
import { ProvenanceBadge } from "./ProvenanceBadge";

const OPERATIONS_NAV = [
  { label: "Command Center", path: "/", icon: LayoutGrid },
  { label: "Fleet", path: "/fleet", icon: Truck },
  { label: "Dispatch", path: "/dispatch", icon: Route },
  { label: "Charging", path: "/charging", icon: Zap },
];

const INTELLIGENCE_NAV = [
  { label: "Resilience Lab", path: "/resilience", icon: FlaskConical },
  { label: "Analytics", path: "/analytics", icon: Activity },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    vehicles,
    orders,
    chargers,
    notifications,
    markNotificationRead,
    acknowledgeAllNotifications,
    dataMode,
    setDataMode,
    lastUpdatedIst,
    opsOnline,
    mlOnline,
    ocmSourceNote,
    commandPaletteOpen,
    setCommandPaletteOpen,
    incidentDrawerOpen,
    setIncidentDrawerOpen,
    incidentState,
    incidentApiError,
    resolveIncidentReport,
    runOutageSimulation,
    activeModal,
    setActiveModal,
    selectVehicle,
    selectOrder,
    setInspectedStationId,
    resetAllScenarios,
    roleMode,
    setRoleMode,
  } = useAppState();

  const [sidebarCompact, setSidebarCompact] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [orgPopoverOpen, setOrgPopoverOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");

  const unreadCount = notifications.filter((n) => !n.read).length;
  const openIncidentCount = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  ).length;

  const searchHits = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const list: Array<{ kind: string; id: string; label: string; sub: string; onPick: () => void }> = [];
    for (const v of vehicles) {
      if (!q || `${v.vehicle_id} ${v.model} ${v.driver}`.toLowerCase().includes(q)) {
        list.push({
          kind: "Vehicle",
          id: v.vehicle_id,
          label: `${v.vehicle_id} · ${v.model}`,
          sub: `${v.driver} · ${v.soc_pct}% SOC · ${v.current_assignment}`,
          onPick: () => {
            selectVehicle(v.vehicle_id);
            navigate("/fleet");
            setCommandPaletteOpen(false);
          },
        });
      }
    }
    for (const o of orders) {
      if (!q || `${o.order_id} ${o.destination.label}`.toLowerCase().includes(q)) {
        list.push({
          kind: "Order",
          id: o.order_id,
          label: `Order ${o.order_id} · ${o.destination.label}`,
          sub: `Vehicle ${o.assigned_vehicle_id ?? "Unassigned"} · ${o.plan_status}`,
          onPick: () => {
            selectOrder(o.order_id);
            navigate("/dispatch");
            setCommandPaletteOpen(false);
          },
        });
      }
    }
    for (const c of chargers) {
      if (!q || `${c.id} ${c.name} ${c.address ?? ""}`.toLowerCase().includes(q)) {
        list.push({
          kind: "Charger",
          id: c.id,
          label: c.name,
          sub: `${c.max_power_kw} kW max · ${c.operational_status}`,
          onPick: () => {
            setInspectedStationId(c.id);
            navigate("/charging");
            setCommandPaletteOpen(false);
          },
        });
      }
    }
    return list.slice(0, 12);
  }, [paletteQuery, vehicles, orders, chargers, selectVehicle, selectOrder, setInspectedStationId, navigate, setCommandPaletteOpen]);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--surface-application)] text-[var(--text-primary)]">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-[90] bg-[#0f1f2b]/55 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Navy Navigation Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-[100] flex flex-col border-r border-[var(--navigation-border)] bg-[var(--surface-sidebar)] transition-all duration-150 lg:static lg:z-20 ${
          mobileNavOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        } ${sidebarCompact ? "w-[68px]" : "w-[240px]"}`}
      >
        <div className="flex items-center justify-between px-3 pt-4 pb-3">
          <div className="flex items-center gap-2.5 overflow-hidden pl-1">
            <EvoraLogoMark className="h-7 w-7 shrink-0" />
            {!sidebarCompact && (
              <div className="flex flex-col leading-none">
                <span className="text-[20px] font-bold tracking-[-0.02em] text-[#f2f6fa]">
                  EVora
                </span>
                <span className="mt-0.5 text-[10px] font-normal text-[#a9bdca]/85">
                  EV Mobility Intelligence
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCompact((s) => !s)}
            title={sidebarCompact ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden rounded p-1 text-[#a9bdca] hover:bg-[#192d3c] lg:inline-flex"
          >
            {sidebarCompact ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        {/* Organization & Depot Switcher */}
        <div className="relative px-3 pb-3">
          <button
            type="button"
            onClick={() => setOrgPopoverOpen((o) => !o)}
            className="flex w-full items-center gap-2 rounded-[6px] border border-[var(--navigation-border)] bg-[var(--navigation-raised)] p-2 text-left text-[var(--navigation-secondary)] hover:border-[#3bd2c4]/50"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-[#16404a] text-[#3bd2c4]">
              <Building2 className="h-4 w-4" />
            </div>
            {!sidebarCompact && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold text-[#f2f6fa]">
                    Apex Logistics
                  </div>
                  <div className="truncate text-[10px] text-[#a9bdca]">
                    Nagpur Central Depot
                  </div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#a9bdca]" />
              </>
            )}
          </button>
          {orgPopoverOpen && !sidebarCompact && (
            <div className="absolute left-3 right-3 top-14 z-50 rounded-[8px] border border-[var(--navigation-border)] bg-[#142736] p-3 text-[12px] text-[#f2f6fa] shadow-xl">
              <div className="font-semibold text-[#3bd2c4]">Apex Logistics · Nagpur Central</div>
              <div className="mt-1 text-[11px] text-[#a9bdca]">
                Primary Depot: Sitabuldi / Civil Lines (21.15°N, 79.09°E)
              </div>
              <div className="mt-2 border-t border-[#263c4a] pt-2 text-[11px] text-[#a9bdca]">
                Fleet IDs: 5 primary Nagpur demo units + historical Passenger/Truck benchmarks.
              </div>
              <button
                type="button"
                onClick={() => setOrgPopoverOpen(false)}
                className="mt-2 w-full rounded bg-[#16404a] py-1 text-[11px] font-medium text-[#f2f6fa]"
              >
                Close
              </button>
            </div>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-1">
          {roleMode === "admin" ? (
            <div>
              {!sidebarCompact && (
                <div className="px-2.5 pb-1.5 text-[10px] font-semibold tracking-[1.25px] text-[#a9bdca]">
                  ADMINISTRATOR
                </div>
              )}
              <div className="space-y-1">
                <NavLink
                  to="/executive"
                  onClick={() => setMobileNavOpen(false)}
                  className="relative flex h-9 items-center gap-2.5 rounded-[6px] bg-[var(--navigation-selected)] px-2.5 text-[13px] font-semibold text-[#f2f6fa]"
                >
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  {!sidebarCompact && <span className="truncate">Executive Overview</span>}
                </NavLink>
                <button
                  type="button"
                  onClick={() => {
                    setRoleMode("manager");
                    navigate("/");
                    setMobileNavOpen(false);
                  }}
                  className="flex h-9 w-full items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                >
                  <LayoutGrid className="h-4 w-4 shrink-0" />
                  {!sidebarCompact && <span className="truncate">Fleet Operations</span>}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div>
                {!sidebarCompact && (
                  <div className="px-2.5 pb-1.5 text-[10px] font-semibold tracking-[1.25px] text-[#a9bdca]">
                    OPERATIONS
                  </div>
                )}
                <div className="space-y-1">
                  {OPERATIONS_NAV.map((item) => {
                    const Icon = item.icon;
                    const isActive =
                      item.path === "/"
                        ? location.pathname === "/"
                        : location.pathname.startsWith(item.path);
                    return (
                      <NavLink
                        key={item.path}
                        to={item.path}
                        onClick={() => setMobileNavOpen(false)}
                        title={item.label}
                        className={`relative flex h-9 items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors ${
                          isActive
                            ? "bg-[var(--navigation-selected)] font-semibold text-[#f2f6fa]"
                            : "font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                        }`}
                      >
                        {isActive && (
                          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                        )}
                        <Icon className="h-4 w-4 shrink-0" />
                        {!sidebarCompact && <span className="truncate">{item.label}</span>}
                      </NavLink>
                    );
                  })}
                </div>
              </div>

              <div>
                {!sidebarCompact && (
                  <div className="px-2.5 pb-1.5 text-[10px] font-semibold tracking-[1.25px] text-[#a9bdca]">
                    INTELLIGENCE
                  </div>
                )}
                <div className="space-y-1">
                  {INTELLIGENCE_NAV.map((item) => {
                    const Icon = item.icon;
                    const isActive = location.pathname.startsWith(item.path);
                    return (
                      <NavLink
                        key={item.path}
                        to={item.path}
                        onClick={() => setMobileNavOpen(false)}
                        title={item.label}
                        className={`relative flex h-9 items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors ${
                          isActive
                            ? "bg-[var(--navigation-selected)] font-semibold text-[#f2f6fa]"
                            : "font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                        }`}
                      >
                        {isActive && (
                          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                        )}
                        <Icon className="h-4 w-4 shrink-0" />
                        {!sidebarCompact && <span className="truncate">{item.label}</span>}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </nav>

        {/* User Footer */}
        <div className="mt-auto space-y-2 px-3 pb-3 pt-2">
          <div className="my-1 h-px bg-[var(--navigation-raised)]" />
          <div className="flex items-center gap-2 px-1 pt-1">
            <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--navigation-selected)] text-[10px] font-semibold text-[#f2f6fa]">
              {roleMode === "admin" ? "AD" : "FM"}
            </div>
            {!sidebarCompact && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-semibold text-[#a9bdca]">
                  Dhruv Rangari
                </div>
                <div className="truncate text-[10px] text-[#a9bdca]/80">
                  {roleMode === "admin"
                    ? "Administrator (Demo)"
                    : "Fleet Manager (Demo)"}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar (50px height matching Figma) */}
        <header className="relative z-30 flex h-[50px] shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-5">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>

          {/* Service Health Dots (operational connectivity status) */}
          <div className="hidden items-center gap-1.5 xl:flex">
            <span
              title={
                opsOnline === true
                  ? "Routing & Optimization Engine connected"
                  : opsOnline === false
                  ? "Routing & Optimization Engine offline"
                  : "Checking Routing & Optimization Engine"
              }
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium ${
                opsOnline === true
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : opsOnline === false
                  ? "border-red-200 bg-red-50 text-[var(--status-critical-text)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  opsOnline === true
                    ? "bg-[var(--status-success)]"
                    : opsOnline === false
                    ? "bg-[var(--status-critical)]"
                    : "bg-slate-400"
                }`}
              />
              Ops Engine {opsOnline === true ? "· Online" : opsOnline === false ? "· Offline" : ""}
            </span>
            <span
              title={
                mlOnline === true
                  ? "Battery & ML Prediction Engine connected"
                  : mlOnline === false
                  ? "Battery & ML Prediction Engine offline"
                  : "Checking Battery & ML Prediction Engine"
              }
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium ${
                mlOnline === true
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : mlOnline === false
                  ? "border-red-200 bg-red-50 text-[var(--status-critical-text)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  mlOnline === true
                    ? "bg-[var(--status-success)]"
                    : mlOnline === false
                    ? "bg-[var(--status-critical)]"
                    : "bg-slate-400"
                }`}
              />
              ML Engine {mlOnline === true ? "· Online" : mlOnline === false ? "· Offline" : ""}
            </span>
          </div>

          <div className="flex-1" />

          {/* Open Field Incident Trigger */}
          {openIncidentCount > 0 && (
            <button
              type="button"
              onClick={() => setIncidentDrawerOpen(true)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-2.5 text-[11px] font-semibold text-[var(--status-critical-text)] hover:bg-red-100"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{openIncidentCount} Field Incident</span>
            </button>
          )}

          {/* Local Demo Role Switcher: Administrator | Fleet Manager | Driver */}
          <div
            title="Demo role switch — local preview without production multi-user authentication"
            className="flex shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-0.5"
          >
            <span className="hidden px-1.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)] xl:inline">
              Demo role
            </span>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setRoleMode("admin");
                navigate("/executive");
              }}
              className={`rounded-[5px] px-2 py-1 text-[11px] font-semibold transition-colors ${
                roleMode === "admin"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Administrator
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setRoleMode("manager");
                if (location.pathname === "/executive" || location.pathname === "/driver") {
                  navigate("/");
                }
              }}
              className={`rounded-[5px] px-2 py-1 text-[11px] font-semibold transition-colors ${
                roleMode === "manager"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Fleet Manager
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setRoleMode("driver");
              }}
              className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-[11px] font-semibold transition-colors ${
                roleMode === "driver"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <UserCheck className="h-3 w-3" />
              Driver
            </button>
          </div>

          {/* Universal Search Trigger */}
          {roleMode === "manager" && (
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="hidden h-[32px] w-full max-w-[240px] items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 text-left hover:border-[var(--border-strong)] 2xl:flex"
            >
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <span className="flex-1 truncate text-[12px] text-[var(--text-muted)]">
                Search vehicles, orders, stations…
              </span>
              <kbd className="hidden rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] md:inline-block">
                Ctrl + K
              </kbd>
            </button>
          )}

          <div className="flex-1" />

          {/* Data Source Status */}
          <button
            type="button"
            onClick={() => setActiveModal("data-source")}
            className="flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                dataMode === "Live" ? "bg-[var(--status-warning)]" : "bg-[var(--brand-primary)]"
              }`}
            />
            <span className="tabular-nums whitespace-nowrap">
              {dataMode} · Updated {lastUpdatedIst}
            </span>
          </button>

          <div className="h-[22px] w-px bg-[var(--border-subtle)]" />

          {/* Notifications Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              className="relative flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-1 top-1 flex h-2 w-2 rounded-full bg-[var(--status-critical)]" />
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-10 z-50 w-[340px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 shadow-lg">
                <div className="flex items-center justify-between pb-2">
                  <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                    Operational Alerts ({unreadCount} unread)
                  </span>
                  <button
                    type="button"
                    onClick={acknowledgeAllNotifications}
                    className="text-[11px] font-medium text-[var(--brand-action)] hover:underline"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="space-y-2">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        markNotificationRead(n.id);
                        if (n.actionRoute) navigate(n.actionRoute);
                        setNotifOpen(false);
                      }}
                      className={`cursor-pointer rounded-[6px] border p-2.5 text-left transition-colors ${
                        n.read
                          ? "border-[var(--border-subtle)] bg-[var(--surface-secondary)] opacity-75"
                          : n.severity === "critical"
                          ? "border-red-200 bg-[var(--status-critical-surface)]"
                          : "border-amber-200 bg-[var(--status-warning-surface)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                          {n.title}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)]">{n.timeIst}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-[15px] text-[var(--text-secondary)]">
                        {n.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand-selected)] text-[10px] font-semibold text-[var(--brand-action)]">
            DR
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">{children}</main>
      </div>

      {/* Field Incident Drawer */}
      <IncidentDrawer
        open={incidentDrawerOpen}
        onClose={() => setIncidentDrawerOpen(false)}
        reports={incidentState.reports}
        apiError={incidentApiError}
        onRetryBackend={() => void runOutageSimulation(["CS-12"])}
        onResolveIncident={resolveIncidentReport}
      />

      {/* Command Palette (Ctrl + K) */}
      {commandPaletteOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-start justify-center bg-[#0f1f2b]/50 pt-20"
          onClick={() => setCommandPaletteOpen(false)}
        >
          <div
            className="w-full max-w-[540px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-2.5">
              <Search className="h-4 w-4 text-[var(--text-muted)]" />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Jump to EV-07, #1024, CS-12, CS-09, CS-19..."
                className="flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none"
              />
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(false)}
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-2 max-h-[300px] space-y-1 overflow-y-auto">
              {searchHits.map((hit) => (
                <button
                  key={`${hit.kind}-${hit.id}`}
                  type="button"
                  onClick={hit.onPick}
                  className="flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left hover:bg-[var(--brand-selected)]"
                >
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      {hit.label}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{hit.sub}</div>
                  </div>
                  <span className="rounded bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                    {hit.kind}
                  </span>
                </button>
              ))}
              {!searchHits.length && (
                <p className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                  No matching vehicles, orders, or stations found.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Data Source & Provenance Switcher Modal */}
      {activeModal === "data-source" && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0f1f2b]/55 p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            className="w-full max-w-[460px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <ProvenanceBadge source={dataMode === "Replay" ? "Historical Replay" : dataMode === "Live" ? "Unavailable" : "Simulated"} />
                <h3 className="mt-2 text-[19px] font-semibold text-[var(--text-primary)]">
                  Data Source &amp; Operating Mode
                </h3>
                <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                  Switch inspection view without mixing simulated Nagpur fleet state and historical telemetry records.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-[6px] border border-[var(--border-subtle)] px-2.5 py-1 text-[12px] font-medium"
              >
                Close
              </button>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {(["Demo", "Replay", "Live"] as DataMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDataMode(m)}
                  className={`rounded-[6px] border px-3 py-2 text-[13px] font-medium ${
                    dataMode === m
                      ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)]"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            {dataMode === "Live" && (
              <div className="mt-3 rounded-[6px] border border-amber-200 bg-[var(--status-warning-surface)] p-3 text-[12px] text-[var(--status-warning-text)]">
                <strong>Live vehicle &amp; OCPI bay feed unavailable:</strong> Live routing (ORS), charger directory lookups (OCM), and FastAPI ML models run live when triggered; real-time OCPI bay occupancy and live OEM telemetry streams are not connected.
              </div>
            )}
            <div className="mt-4 space-y-1.5 rounded-[6px] bg-[var(--surface-secondary)] p-3 text-[12px] text-[var(--text-secondary)]">
              <div className="flex justify-between">
                <span>Routing &amp; Optimization Engine</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {opsOnline ? "Online" : "Checking / Fallback"}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Battery &amp; ML Prediction Engine</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {mlOnline ? "Online" : "Checking / Fallback"}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Charger directory source</span>
                <span className="font-medium text-[var(--text-primary)]">{ocmSourceNote}</span>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  resetAllScenarios();
                  setActiveModal(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset demo state
              </button>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-[6px] bg-[var(--brand-action)] px-3 py-1.5 text-[12px] font-semibold text-white"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
