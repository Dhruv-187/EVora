import React, { useEffect, useMemo, useState } from "react";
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
  Users,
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
  { label: "Drivers", path: "/drivers", icon: Users },
  { label: "Dispatch", path: "/dispatch", icon: Route },
  { label: "Charging", path: "/charging", icon: Zap },
];

const INTELLIGENCE_NAV = [
  { label: "EVora Continuity", path: "/resilience?view=continuity", icon: ShieldCheck },
  { label: "Resilience Lab", path: "/resilience?view=corridor", icon: FlaskConical },
];

const MANAGER_WORKSPACE_PAGES = [
  { label: "Command Center", sub: "Nagpur fleet overview, map & operational alerts", path: "/" },
  { label: "Fleet", sub: "Vehicle registry, battery intelligence & telemetry replay", path: "/fleet" },
  { label: "Drivers", sub: "Driver registration, vehicle assignment & live duty status", path: "/drivers" },
  { label: "Dispatch", sub: "Multi-stop planning, route comparison & assignment", path: "/dispatch" },
  { label: "Charging", sub: "Corridor stations & multi-bay charging schedules", path: "/charging" },
  { label: "EVora Continuity", sub: "CS-12 recovery comparison & chain-of-custody", path: "/resilience?view=continuity" },
  { label: "Resilience Lab", sub: "Backend corridor charger outage simulation", path: "/resilience?view=corridor" },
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

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const openIncidentCount = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  ).length;

  const searchHits = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const list: Array<{ kind: string; id: string; label: string; sub: string; onPick: () => void }> = [];
    if (roleMode === "manager") {
      for (const p of MANAGER_WORKSPACE_PAGES) {
        if (!q || `${p.label} ${p.sub}`.toLowerCase().includes(q)) {
          list.push({
            kind: "Workspace",
            id: p.path,
            label: p.label,
            sub: p.sub,
            onPick: () => {
              navigate(p.path);
              setCommandPaletteOpen(false);
            },
          });
        }
      }
    } else if (roleMode === "admin") {
      const adminPages = [
        { label: "Administrator Overview", sub: "Modeled Continuity outcomes & audit history", path: "/executive" },
        { label: "Drivers", sub: "Driver registration, vehicle assignment & live duty status", path: "/drivers" },
        { label: "Analytics", sub: "Energy footprint, recovery impact & ML evaluation", path: "/analytics" },
      ];
      for (const p of adminPages) {
        if (!q || `${p.label} ${p.sub}`.toLowerCase().includes(q)) {
          list.push({
            kind: "Workspace",
            id: p.path,
            label: p.label,
            sub: p.sub,
            onPick: () => {
              navigate(p.path);
              setCommandPaletteOpen(false);
            },
          });
        }
      }
    }
    for (const v of vehicles) {
      if (!q || `${v.vehicle_id} ${v.model} ${v.driver}`.toLowerCase().includes(q)) {
        list.push({
          kind: "Vehicle",
          id: v.vehicle_id,
          label: `${v.vehicle_id} · ${v.model}`,
          sub: `${v.driver} · ${v.soc_pct}% SOC · ${v.current_assignment}`,
          onPick: () => {
            if (roleMode === "admin") setRoleMode("manager");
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
            if (roleMode === "admin") setRoleMode("manager");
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
            if (roleMode === "admin") setRoleMode("manager");
            setInspectedStationId(c.id);
            navigate("/charging");
            setCommandPaletteOpen(false);
          },
        });
      }
    }
    return list.slice(0, 12);
  }, [paletteQuery, roleMode, setRoleMode, vehicles, orders, chargers, selectVehicle, selectOrder, setInspectedStationId, navigate, setCommandPaletteOpen]);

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
        } ${sidebarCompact ? "w-[68px]" : "w-[224px]"}`}
      >
        <div className="flex items-center justify-between px-3 pt-4 pb-3">
          <div className="flex items-center gap-2.5 overflow-hidden pl-1">
            <EvoraLogoMark className="h-7 w-7 shrink-0" />
            {!sidebarCompact && (
              <div className="flex flex-col leading-none">
                <span className="text-[20px] font-bold tracking-[-0.03em] text-[#a9bdca]">
                  EVora
                </span>
                <span className="mt-0.5 text-[10px] font-normal text-[#a9bdca]">
                  EV Fleet Intelligence
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
            className="inline-flex h-8 w-8 items-center justify-center rounded text-[#a9bdca] hover:bg-[#192d3c] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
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
                  title="Administrator Overview"
                  className={({ isActive }) =>
                    `relative flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors duration-150 lg:min-h-[36px] ${
                      isActive
                        ? "bg-[var(--navigation-selected)] font-semibold text-[#f2f6fa]"
                        : "font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                      )}
                      <ShieldCheck className={`h-4 w-4 shrink-0 ${isActive ? "text-[var(--navigation-accent)]" : ""}`} />
                      {!sidebarCompact && <span className="truncate">Administrator Overview</span>}
                    </>
                  )}
                </NavLink>
                <NavLink
                  to="/drivers"
                  onClick={() => setMobileNavOpen(false)}
                  title="Drivers"
                  className={({ isActive }) =>
                    `relative flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors duration-150 lg:min-h-[36px] ${
                      isActive
                        ? "bg-[var(--navigation-selected)] font-semibold text-[#f2f6fa]"
                        : "font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                      )}
                      <Users className={`h-4 w-4 shrink-0 ${isActive ? "text-[var(--navigation-accent)]" : ""}`} />
                      {!sidebarCompact && <span className="truncate">Drivers</span>}
                    </>
                  )}
                </NavLink>
                <NavLink
                  to="/analytics"
                  onClick={() => setMobileNavOpen(false)}
                  title="Analytics"
                  className={({ isActive }) =>
                    `relative flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors duration-150 lg:min-h-[36px] ${
                      isActive
                        ? "bg-[var(--navigation-selected)] font-semibold text-[#f2f6fa]"
                        : "font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                      )}
                      <Activity className={`h-4 w-4 shrink-0 ${isActive ? "text-[var(--navigation-accent)]" : ""}`} />
                      {!sidebarCompact && <span className="truncate">Analytics</span>}
                    </>
                  )}
                </NavLink>
                <button
                  type="button"
                  onClick={() => {
                    setRoleMode("manager");
                    navigate("/");
                    setMobileNavOpen(false);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[#a9bdca] transition-colors duration-150 hover:bg-[#192d3c] hover:text-[#f2f6fa] lg:min-h-[36px]"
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
                        className={`relative flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors duration-150 lg:min-h-[36px] ${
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
                    const searchView = new URLSearchParams(location.search).get("view");
                    const isContinuityRoute = item.path.includes("view=continuity");
                    const isActive = isContinuityRoute
                      ? location.pathname === "/resilience" && searchView !== "corridor"
                      : location.pathname === "/resilience" && searchView === "corridor";
                    return (
                      <NavLink
                        key={item.path}
                        to={item.path}
                        onClick={() => setMobileNavOpen(false)}
                        title={item.label}
                        className={`relative flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] transition-colors duration-150 lg:min-h-[36px] ${
                          isActive
                            ? "bg-[var(--navigation-selected)] font-semibold text-[#f2f6fa]"
                            : "font-medium text-[#a9bdca] hover:bg-[#192d3c] hover:text-[#f2f6fa]"
                        }`}
                      >
                        {isActive && (
                          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-[2px] bg-[var(--navigation-accent)]" />
                        )}
                        <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[var(--navigation-accent)]" : ""}`} />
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
        {/* Top Bar (Responsive 0px overflow from 320px to 1920px) */}
        <header className="relative z-30 flex min-h-[54px] shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 sm:gap-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] lg:hidden"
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
          </div>

          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          {/* Open Field Incident Trigger */}
          {openIncidentCount > 0 && (
            <button
              type="button"
              onClick={() => setIncidentDrawerOpen(true)}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-[6px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-2 text-[11px] font-semibold text-[var(--status-critical-text)] hover:bg-red-100 sm:min-h-[32px] sm:px-2.5"
              aria-label={`${openIncidentCount} Field Incident`}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">{openIncidentCount}</span>
              <span className="hidden sm:inline">{openIncidentCount} Field Incident</span>
            </button>
          )}

          {/* Local Demo Role Switcher: Administrator | Fleet Manager | Driver */}
          <div
            title="Demo role switch — local preview without production multi-user authentication"
            className="flex shrink-0 items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-0.5"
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
              className={`min-h-[38px] rounded-[6px] px-2 py-1 text-[11px] font-semibold transition-colors duration-150 sm:min-h-[28px] sm:px-2.5 ${
                roleMode === "admin"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="sm:hidden">Admin</span>
              <span className="hidden sm:inline">Administrator</span>
            </button>
            <button
              type="button"
                onClick={() => {
                setMobileNavOpen(false);
                setRoleMode("manager");
                if (
                  location.pathname === "/executive" ||
                  location.pathname === "/analytics" ||
                  location.pathname === "/driver"
                ) {
                  navigate("/");
                }
              }}
              className={`min-h-[38px] rounded-[6px] px-2 py-1 text-[11px] font-semibold transition-colors duration-150 sm:min-h-[28px] sm:px-2.5 ${
                roleMode === "manager"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="sm:hidden">Ops</span>
              <span className="hidden sm:inline">Fleet Manager</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setRoleMode("driver");
              }}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] font-semibold transition-colors duration-150 sm:min-h-[28px] sm:px-2.5 ${
                roleMode === "driver"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <UserCheck className="hidden h-3 w-3 sm:inline" />
              Driver
            </button>
          </div>

          {/* Universal Search Trigger */}
          {(roleMode === "manager" || roleMode === "admin") && (
            <>
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label="Open quick search"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] sm:h-8 sm:w-8 xl:hidden"
              >
                <Search className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="hidden h-[32px] w-[195px] items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 text-left hover:border-[var(--border-strong)] xl:flex 2xl:w-[230px]"
              >
                <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <span className="flex-1 truncate text-[12px] text-[var(--text-muted)]">
                  Search vehicles, orders, stations…
                </span>
                <kbd className="rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  Ctrl+K
                </kbd>
              </button>
            </>
          )}

          {/* Data Source Status */}
          <button
            type="button"
            onClick={() => setActiveModal("data-source")}
            aria-label={`Operating mode: ${dataMode}, updated ${lastUpdatedIst}`}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] sm:min-h-[32px] sm:gap-1.5 sm:px-2"
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                dataMode === "Live" ? "bg-[var(--status-warning)]" : "bg-[var(--brand-primary)]"
              }`}
            />
            <span className="hidden tabular-nums whitespace-nowrap md:inline">
              {dataMode} · {lastUpdatedIst}
            </span>
          </button>

          <div className="hidden h-[20px] w-px bg-[var(--border-subtle)] sm:block" />

          {/* Notifications Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              className="relative flex h-11 w-11 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] sm:h-8 sm:w-8"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-2.5 top-2.5 flex h-2 w-2 rounded-full bg-[var(--status-critical)] sm:right-1.5 sm:top-1.5" />
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 z-[105] w-[320px] max-w-[calc(100vw-24px)] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 shadow-lg sm:top-10 sm:w-[340px]">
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

          <div className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand-selected)] text-[10px] font-semibold text-[var(--brand-action)] sm:flex">
            DR
          </div>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-3.5 py-4 sm:px-6 sm:py-5">{children}</main>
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
          className="fixed inset-0 z-[1200] flex items-start justify-center bg-[#0f1f2b]/50 pt-20"
          onClick={() => setCommandPaletteOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Command palette search"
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
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-[#0f1f2b]/55 p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="data-source-modal-title"
            className="w-full max-w-[460px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <ProvenanceBadge source={dataMode === "Replay" ? "Historical Replay" : dataMode === "Live" ? "Unavailable" : "Simulated"} />
                <h3
                  id="data-source-modal-title"
                  className="mt-2 text-[19px] font-semibold text-[var(--text-primary)]"
                >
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
