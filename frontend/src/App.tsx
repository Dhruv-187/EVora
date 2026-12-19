import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { OperationalModals } from "./components/OperationalModals";
import { VehicleInspectionDrawer } from "./components/VehicleInspectionDrawer";
import { AppStateProvider, useAppState } from "./context/AppStateContext";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ChargingPage } from "./pages/ChargingPage";
import { CommandCenterPage } from "./pages/CommandCenterPage";
import { DispatchPage } from "./pages/DispatchPage";
import { DriverDashboardPage } from "./pages/DriverDashboardPage";
import { DriversPage } from "./pages/DriversPage";
import { ExecutiveOverviewPage } from "./pages/ExecutiveOverviewPage";
import { FleetPage } from "./pages/FleetPage";
import { ResilienceLabPage } from "./pages/ResilienceLabPage";

function AppContent() {
  const { roleMode } = useAppState();

  if (roleMode === "driver") {
    return <DriverDashboardPage />;
  }

  return (
    <AppShell>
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
