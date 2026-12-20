import { Suspense, lazy, useMemo, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import {
  BarChart3,
  LayoutGrid,
  MapPin,
  MoreHorizontal,
  QrCode,
  Search,
  ShieldCheck,
  Truck,
  User,
  Users,
} from "lucide-react";
import { IncidentDrawer } from "../features/incidents/IncidentDrawer";
import { useAppState } from "../context/AppStateContext";
import type { UserRoleMode } from "../types/voltguard";
import { MobileBottomSheet } from "./components/MobileBottomSheet";
import { MobileShell, type MobileNavItem } from "./components/MobileShell";
import { MobileCommandCenter } from "./views/MobileCommandCenter";
import { MobileContinuityView } from "./views/MobileContinuityView";
import {
  MobileDriverView,
  type MobileDriverTab,
  type MobileScanWorkflow,
} from "./views/MobileDriverView";
import { MobileDriversView } from "./views/MobileDriversView";
import { MobileExecutiveView } from "./views/MobileExecutiveView";
import { MobileMoreSheet } from "./views/MobileSecondaryViews";
import "./mobile.css";

const FleetPage = lazy(() =>
  import("../pages/FleetPage").then((m) => ({ default: m.FleetPage }))
);
const DispatchPage = lazy(() =>
  import("../pages/DispatchPage").then((m) => ({ default: m.DispatchPage }))
);
const ChargingPage = lazy(() =>
  import("../pages/ChargingPage").then((m) => ({ default: m.ChargingPage }))
);
const ResilienceLabPage = lazy(() =>
  import("../pages/ResilienceLabPage").then((m) => ({ default: m.ResilienceLabPage }))
);
const AnalyticsPage = lazy(() =>
  import("../pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage }))
);

function MobileRouteSpinner() {
  return (
    <div className="flex min-h-[220px] items-center justify-center rounded-[10px] border border-[#e3e8ed] bg-white text-[13px] font-medium text-[#5b6b78]">
      Loading workspace…
    </div>
  );
}

/**
 * Dedicated EVora Mobile App (activated cleanly at viewport width < 768px):
 * - Preserves all shared state, Continuity, QR custody, Driver Management, and API endpoints
 * - Keeps Fleet Manager strictly focused (Admin-only Analytics never exposed in Manager mode)
 * - Embeds secondary pages safely with scoped horizontal-overflow protection
 */
export function MobileApp() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    roleMode,
    setRoleMode,
    opsOnline,
    mlOnline,
    refreshHealthAndChargers,
    continuityState,
    incidentDrawerOpen,
    setIncidentDrawerOpen,
    incidentState,
    incidentApiError,
    resolveIncidentReport,
    commandPaletteOpen,
    setCommandPaletteOpen,
    vehicles,
    orders,
    chargers,
    selectVehicle,
    selectOrder,
    setInspectedStationId,
  } = useAppState();

  const [moreOpen, setMoreOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [driverTab, setDriverTab] = useState<MobileDriverTab>("today");
  const [driverScanWorkflow, setDriverScanWorkflow] = useState<MobileScanWorkflow>("charger");

  const quickSearchItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: Array<{ id: string; tag: string; title: string; sub: string; run: () => void }> = [];
    for (const v of vehicles) {
      if (!q || `${v.vehicle_id} ${v.driver} ${v.model}`.toLowerCase().includes(q)) {
        list.push({
          id: `v-${v.vehicle_id}`,
          tag: "EV",
          title: `${v.vehicle_id} · ${v.model}`,
          sub: `${v.driver} · ${v.soc_pct}% SOC · ${v.status}`,
          run: () => {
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
          id: `o-${o.order_id}`,
          tag: "Order",
          title: `Order ${o.order_id} · ${o.destination.label}`,
          sub: `${o.assigned_vehicle_id ?? "Unassigned"} · ${o.plan_status}`,
          run: () => {
            if (roleMode === "admin") setRoleMode("manager");
            selectOrder(o.order_id);
            navigate("/dispatch");
            setCommandPaletteOpen(false);
          },
        });
      }
    }
    for (const c of chargers) {
      if (!q || `${c.id} ${c.name}`.toLowerCase().includes(q)) {
        list.push({
          id: `c-${c.id}`,
          tag: "Charger",
          title: c.name,
          sub: `${c.max_power_kw} kW · ${c.operational_status}`,
          run: () => {
            if (roleMode === "admin") setRoleMode("manager");
            setInspectedStationId(c.id);
            navigate("/charging");
            setCommandPaletteOpen(false);
          },
        });
      }
    }
    return list.slice(0, 12);
  }, [
    searchQuery,
    vehicles,
    orders,
    chargers,
    roleMode,
    setRoleMode,
    selectVehicle,
    selectOrder,
    setInspectedStationId,
    navigate,
    setCommandPaletteOpen,
  ]);

  const handleRoleChange = (nextRole: UserRoleMode) => {
    setMoreOpen(false);
    setRoleMode(nextRole);
    if (nextRole === "admin") {
      navigate("/executive");
    } else if (nextRole === "manager") {
      if (location.pathname === "/executive" || location.pathname === "/analytics") {
        navigate("/");
      }
    }
  };

  const openDriverScanCustody = () => {
    setDriverScanWorkflow("custody");
    setDriverTab("scan");
    setRoleMode("driver");
  };

  const isContinuityRoute =
    location.pathname === "/resilience" &&
    new URLSearchParams(location.search).get("view") !== "corridor";

  const custodyPendingBadge =
    continuityState.approvedPlan === "relay" && continuityState.custodyState !== "transferred"
      ? "1"
      : null;

  const navItems: MobileNavItem[] = useMemo(() => {
    if (roleMode === "driver") {
      return [
        {
          id: "today",
          label: "Today",
          icon: Truck,
          active: driverTab === "today",
          onSelect: () => setDriverTab("today"),
        },
        {
          id: "map",
          label: "Map",
          icon: MapPin,
          active: driverTab === "map",
          onSelect: () => setDriverTab("map"),
        },
        {
          id: "scan",
          label: "Scan",
          icon: QrCode,
          badge: custodyPendingBadge,
          active: driverTab === "scan",
          onSelect: () => setDriverTab("scan"),
        },
        {
          id: "profile",
          label: "Profile",
          icon: User,
          active: driverTab === "profile",
          onSelect: () => setDriverTab("profile"),
        },
      ];
    }

    if (roleMode === "admin") {
      const goAdmin = (path: string) => {
        setMoreOpen(false);
        navigate(path);
      };
      return [
        {
          id: "overview",
          label: "Overview",
          icon: LayoutGrid,
          active: !moreOpen && (location.pathname === "/executive" || location.pathname === "/"),
          onSelect: () => goAdmin("/executive"),
        },
        {
          id: "drivers",
          label: "Drivers",
          icon: Users,
          active: !moreOpen && location.pathname === "/drivers",
          onSelect: () => goAdmin("/drivers"),
        },
        {
          id: "analytics",
          label: "Analytics",
          icon: BarChart3,
          active: !moreOpen && location.pathname === "/analytics",
          onSelect: () => goAdmin("/analytics"),
        },
        {
          id: "more",
          label: "More",
          icon: MoreHorizontal,
          active: moreOpen,
          onSelect: () => setMoreOpen(true),
        },
      ];
    }

    const activeIncidentCount = incidentState.reports.filter(
      (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
    ).length;

    const goManager = (path: string) => {
      setMoreOpen(false);
      navigate(path);
    };

    return [
      {
        id: "overview",
        label: "Overview",
        icon: LayoutGrid,
        active: !moreOpen && location.pathname === "/",
        onSelect: () => goManager("/"),
      },
      {
        id: "fleet",
        label: "Fleet",
        icon: Truck,
        active: !moreOpen && location.pathname === "/fleet",
        onSelect: () => goManager("/fleet"),
      },
      {
        id: "continuity",
        label: "Continuity",
        icon: ShieldCheck,
        badge: activeIncidentCount > 0 && !continuityState.approvedPlan ? activeIncidentCount : null,
        active: !moreOpen && isContinuityRoute,
        onSelect: () => goManager("/resilience?view=continuity"),
      },
      {
        id: "drivers",
        label: "Drivers",
        icon: Users,
        active: !moreOpen && location.pathname === "/drivers",
        onSelect: () => goManager("/drivers"),
      },
      {
        id: "more",
        label: "More",
        icon: MoreHorizontal,
        active:
          moreOpen ||
          location.pathname === "/dispatch" ||
          location.pathname === "/charging" ||
          (location.pathname === "/resilience" && !isContinuityRoute),
        onSelect: () => setMoreOpen(true),
      },
    ];
  }, [
    roleMode,
    driverTab,
    custodyPendingBadge,
    location.pathname,
    moreOpen,
    incidentState.reports,
    continuityState.approvedPlan,
    isContinuityRoute,
    navigate,
  ]);

  const showContinuityStickyBar = roleMode === "manager" && isContinuityRoute;

  return (
    <>
      <MobileShell
        roleMode={roleMode}
        onRoleChange={handleRoleChange}
        opsOnline={opsOnline}
        mlOnline={mlOnline}
        onRetryHealth={() => void refreshHealthAndChargers()}
        navItems={navItems}
        hasStickyCta={showContinuityStickyBar}
      >
        <Suspense fallback={<MobileRouteSpinner />}>
          {roleMode === "driver" ? (
            <MobileDriverView
              activeTab={driverTab}
              onTabChange={setDriverTab}
              scanWorkflow={driverScanWorkflow}
              onScanWorkflowChange={setDriverScanWorkflow}
            />
          ) : roleMode === "admin" ? (
            <Routes>
              <Route path="/executive" element={<MobileExecutiveView />} />
              <Route path="/drivers" element={<MobileDriversView />} />
              <Route
                path="/analytics"
                element={
                  <div className="evora-mobile-embedded">
                    <AnalyticsPage />
                  </div>
                }
              />
              <Route path="*" element={<Navigate to="/executive" replace />} />
            </Routes>
          ) : (
            <Routes>
              <Route path="/" element={<MobileCommandCenter />} />
              <Route
                path="/fleet"
                element={
                  <div className="evora-mobile-embedded">
                    <FleetPage />
                  </div>
                }
              />
              <Route path="/drivers" element={<MobileDriversView />} />
              <Route
                path="/dispatch"
                element={
                  <div className="evora-mobile-embedded">
                    <DispatchPage />
                  </div>
                }
              />
              <Route
                path="/charging"
                element={
                  <div className="evora-mobile-embedded">
                    <ChargingPage />
                  </div>
                }
              />
              <Route
                path="/resilience"
                element={
                  isContinuityRoute ? (
                    <MobileContinuityView onSwitchToDriverScan={openDriverScanCustody} />
                  ) : (
                    <div className="evora-mobile-embedded">
                      <ResilienceLabPage />
                    </div>
                  )
                }
              />
              <Route path="/executive" element={<Navigate to="/" replace />} />
              <Route path="/analytics" element={<Navigate to="/" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </Suspense>
      </MobileShell>

      <MobileMoreSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        roleMode={roleMode}
        onOpenContinuity={() => navigate("/resilience?view=continuity")}
        onSwitchRole={handleRoleChange}
      />

      <IncidentDrawer
        open={incidentDrawerOpen}
        onClose={() => setIncidentDrawerOpen(false)}
        reports={incidentState.reports}
        apiError={incidentApiError}
        onResolveIncident={(id) => void resolveIncidentReport(id)}
      />

      <MobileBottomSheet
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        title="Quick Find"
        subtitle="Jump to EVora vehicles, orders, or Nagpur chargers"
      >
        <div className="space-y-3">
          <div className="flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#ccd5de] bg-[#f8fafc] px-3">
            <Search className="h-4 w-4 shrink-0 text-[#5b6b78]" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search EV-07, #1024, CS-12…"
              className="w-full bg-transparent text-[13px] text-[#142330] outline-none"
            />
          </div>
          <div className="divide-y divide-[#e3e8ed] overflow-hidden rounded-[8px] border border-[#e3e8ed]">
            {quickSearchItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.run}
                className="flex min-h-[50px] w-full items-center justify-between gap-2 bg-white px-3 py-2 text-left active:bg-[#eff3f6]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[#142330]">{item.title}</div>
                  <div className="truncate text-[11px] text-[#5b6b78]">{item.sub}</div>
                </div>
                <span className="shrink-0 rounded bg-[#e8f6f5] px-2 py-0.5 text-[10px] font-semibold text-[#08776D]">
                  {item.tag}
                </span>
              </button>
            ))}
          </div>
        </div>
      </MobileBottomSheet>
    </>
  );
}
