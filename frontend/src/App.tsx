import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { OperationalModals } from "./components/OperationalModals";
import { VehicleInspectionDrawer } from "./components/VehicleInspectionDrawer";
import { AppStateProvider, useAppState } from "./context/AppStateContext";
import { useIsMobileViewport } from "./mobile/useIsMobileViewport";
import { CommandCenterPage } from "./pages/CommandCenterPage";

const MobileApp = lazy(() =>
  import("./mobile/MobileApp").then((m) => ({ default: m.MobileApp }))
);

const AnalyticsPage = lazy(() =>
  import("./pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage }))
);
const ChargingPage = lazy(() =>
  import("./pages/ChargingPage").then((m) => ({ default: m.ChargingPage }))
);
const DispatchPage = lazy(() =>
  import("./pages/DispatchPage").then((m) => ({ default: m.DispatchPage }))
);
const DriverDashboardPage = lazy(() =>
  import("./pages/DriverDashboardPage").then((m) => ({ default: m.DriverDashboardPage }))
);
const DriversPage = lazy(() =>
  import("./pages/DriversPage").then((m) => ({ default: m.DriversPage }))
);
const ExecutiveOverviewPage = lazy(() =>
  import("./pages/ExecutiveOverviewPage").then((m) => ({ default: m.ExecutiveOverviewPage }))
);
const FleetPage = lazy(() =>
  import("./pages/FleetPage").then((m) => ({ default: m.FleetPage }))
);
const ResilienceLabPage = lazy(() =>
  import("./pages/ResilienceLabPage").then((m) => ({ default: m.ResilienceLabPage }))
);

function RouteFallback() {
  return (
    <div className="flex min-h-[260px] items-center justify-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[13px] font-medium text-[var(--text-secondary)]">
      Loading EVora workspace…
    </div>
  );
}

function AppContent() {
  const { roleMode } = useAppState();
  const isMobile = useIsMobileViewport();

  if (isMobile) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <MobileApp />
      </Suspense>
    );
  }

  if (roleMode === "driver") {
    return (
      <Suspense fallback={<RouteFallback />}>
        <DriverDashboardPage />
      </Suspense>
    );
  }

  return (
    <AppShell>
      <Suspense fallback={<RouteFallback />}>
        {roleMode === "admin" ? (
          <Routes>
            <Route path="/executive" element={<ExecutiveOverviewPage />} />
            <Route path="/drivers" element={<DriversPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="*" element={<Navigate to="/executive" replace />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/" element={<CommandCenterPage />} />
            <Route path="/fleet" element={<FleetPage />} />
            <Route path="/drivers" element={<DriversPage />} />
            <Route path="/dispatch" element={<DispatchPage />} />
            <Route path="/charging" element={<ChargingPage />} />
            <Route path="/resilience" element={<ResilienceLabPage />} />
            <Route path="/driver" element={<DriverDashboardPage />} />
            <Route path="/executive" element={<Navigate to="/" replace />} />
            <Route path="/analytics" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </Suspense>
    </AppShell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppStateProvider>
        <AppContent />
        <VehicleInspectionDrawer />
        <OperationalModals />
      </AppStateProvider>
    </BrowserRouter>
  );
}
