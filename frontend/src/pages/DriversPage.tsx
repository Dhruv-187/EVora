import React, { useMemo, useState } from "react";
import {
  Clock,
  Edit3,
  Plus,
  Search,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import type { DriverDutyStatus, DriverProfile } from "../types/voltguard";

const DUTY_STATUSES: DriverDutyStatus[] = ["Working", "On Route", "On Break", "Duty Off"];

const DEPOT_OPTIONS = [
  "Nagpur Central Depot",
  "MIHAN Logistics Park",
  "Sitabuldi Hub",
  "Hingna MIDC Depot",
];

function dutyToneClasses(status: DriverDutyStatus): string {
  switch (status) {
    case "Working":
      return "border-teal-200 bg-[var(--brand-selected)] text-[var(--brand-action)]";
    case "On Route":
      return "border-blue-200 bg-blue-50 text-[#1D4ED8]";
    case "On Break":
      return "border-amber-200 bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]";
    case "Duty Off":
    default:
      return "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]";
  }
}

interface DriverFormState {
  driverId: string;
  name: string;
  phone: string;
  licenseNumber: string;
  depotName: string;
  assignedVehicleId: string;
  dutyStatus: DriverDutyStatus;
  notes: string;
}

const EMPTY_FORM: DriverFormState = {
  driverId: "",
  name: "",
  phone: "",
  licenseNumber: "",
  depotName: "Nagpur Central Depot",
  assignedVehicleId: "",
  dutyStatus: "Working",
  notes: "",
};

export function DriversPage() {
  const {
    drivers,
    driversSummary,
    driversError,
    protectedVehicles,
    vehicles,
    addDriver,
    editDriver,
    assignDriverVehicle,
    setDriverDutyStatus,
    startDriverShift,
    endDriverShift,
    selectVehicle,
    setVehicleDrawerOpen,
  } = useAppState();

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | DriverDutyStatus | "UNASSIGNED">("ALL");
  const [modalMode, setModalMode] = useState<"add" | "edit" | null>(null);
  const [editingDriverId, setEditingDriverId] = useState<string | null>(null);
  const [editingOriginalVehicleId, setEditingOriginalVehicleId] = useState<string>("");
  const [form, setForm] = useState<DriverFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionWarning, setActionWarning] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyDriverId, setBusyDriverId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const lockedVehicleIds = useMemo(() => Object.keys(protectedVehicles), [protectedVehicles]);

  const vehicleMap = useMemo(
    () => new Map(vehicles.map((v) => [v.vehicle_id, v])),
    [vehicles]
  );

  const filteredDrivers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return drivers.filter((d) => {
      if (statusFilter === "UNASSIGNED" && d.assigned_vehicle_id) return false;
      if (
        statusFilter !== "ALL" &&
        statusFilter !== "UNASSIGNED" &&
        d.duty_status !== statusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return `${d.name} ${d.driver_id} ${d.phone} ${d.license_number} ${d.depot_name} ${
        d.assigned_vehicle_id ?? ""
      }`
        .toLowerCase()
        .includes(q);
    });
  }, [drivers, query, statusFilter]);

  const openAddModal = () => {
    setForm(EMPTY_FORM);
    setEditingDriverId(null);
    setEditingOriginalVehicleId("");
    setFormError(null);
    setModalMode("add");
  };

  const openEditModal = (d: DriverProfile) => {
    setForm({
      driverId: d.driver_id,
      name: d.name,
      phone: d.phone,
      licenseNumber: d.license_number,
      depotName: d.depot_name,
      assignedVehicleId: d.assigned_vehicle_id ?? "",
      dutyStatus: d.duty_status,
      notes: d.notes ?? "",
    });
    setEditingDriverId(d.driver_id);
    setEditingOriginalVehicleId(d.assigned_vehicle_id ?? "");
    setFormError(null);
    setModalMode("edit");
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.name.trim();
    const cleanPhone = form.phone.trim();
    const cleanLic = form.licenseNumber.trim();
    if (cleanName.length < 2) {
      setFormError("Please enter the driver's full name (at least 2 characters).");
      return;
    }
    if (cleanPhone.length < 7) {
      setFormError("Please enter a valid contact phone number (at least 7 digits).");
      return;
    }
    if (cleanLic.length < 4) {
      setFormError("Please enter a valid commercial driving license ID.");
      return;
    }

    const nextVeh = form.assignedVehicleId || "";
    const origVeh = modalMode === "edit" ? editingOriginalVehicleId : "";
    if (nextVeh !== origVeh) {
      const origLock = origVeh ? protectedVehicles[origVeh] : null;
      const nextLock = nextVeh ? protectedVehicles[nextVeh] : null;
      if (origLock) {
        setFormError(origLock.detail);
        return;
      }
      if (nextLock) {
        setFormError(nextLock.detail);
        return;
      }
    }

    setSubmitting(true);
    setFormError(null);
    try {
      if (modalMode === "add") {
        const created = await addDriver({
          driver_id: form.driverId.trim() || undefined,
          name: cleanName,
          phone: cleanPhone,
          license_number: cleanLic,
          depot_name: form.depotName.trim() || "Nagpur Central Depot",
          assigned_vehicle_id: form.assignedVehicleId || null,
          duty_status: form.dutyStatus,
          notes: form.notes.trim() || null,
        });
        setFeedbackBanner(
          `Registered driver ${created.name} (${created.driver_id})${
            created.assigned_vehicle_id ? ` · assigned to ${created.assigned_vehicle_id}` : ""
          }.`
        );
      } else if (modalMode === "edit" && editingDriverId) {
        const updated = await editDriver(editingDriverId, {
          name: cleanName,
          phone: cleanPhone,
          license_number: cleanLic,
          depot_name: form.depotName.trim() || "Nagpur Central Depot",
          assigned_vehicle_id: form.assignedVehicleId || null,
          duty_status: form.dutyStatus,
          notes: form.notes.trim() || null,
        });
        setFeedbackBanner(`Updated profile for ${updated.name} (${updated.driver_id}).`);
      }
      setModalMode(null);
    } catch (err: any) {
      setFormError(err?.message || "Could not save driver details.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignVehicle = async (driverId: string, vehicleId: string) => {
    const drv = drivers.find((d) => d.driver_id === driverId);
    const currentVeh = drv?.assigned_vehicle_id ?? "";
    const nextVeh = vehicleId || "";
    if (currentVeh !== nextVeh) {
      const lockCur = currentVeh ? protectedVehicles[currentVeh] : null;
      const lockNext = nextVeh ? protectedVehicles[nextVeh] : null;
      if (lockCur) {
        setActionWarning(lockCur.detail);
        return;
      }
      if (lockNext) {
        setActionWarning(lockNext.detail);
        return;
      }
    }
    setActionWarning(null);
    setBusyDriverId(driverId);
    try {
      await assignDriverVehicle(driverId, vehicleId || null);
      setFeedbackBanner(
        vehicleId
          ? `Assigned ${drv?.name ?? driverId} to vehicle ${vehicleId}.`
          : `Unassigned vehicle from ${drv?.name ?? driverId}.`
      );
    } catch (err: any) {
      setActionWarning(err?.message || "Vehicle reassignment blocked for active delivery.");
    } finally {
      setBusyDriverId(null);
    }
  };

  const handleDutyChange = async (driverId: string, nextStatus: DriverDutyStatus) => {
    setBusyDriverId(driverId);
    try {
      await setDriverDutyStatus(driverId, nextStatus);
      const drv = drivers.find((d) => d.driver_id === driverId);
      setFeedbackBanner(`Updated ${drv?.name ?? driverId} duty status to ${nextStatus}.`);
    } finally {
      setBusyDriverId(null);
    }
  };

  const handleShiftAction = async (driverId: string, action: "start" | "end") => {
    setBusyDriverId(driverId);
    try {
      if (action === "start") {
        await startDriverShift(driverId);
      } else {
        await endDriverShift(driverId);
      }
    } finally {
      setBusyDriverId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-[var(--text-primary)]">
              Drivers
            </h1>
            <ProvenanceBadge source="Simulated" compact />
          </div>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Driver registration, EV unit assignments, and synchronized live duty status
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
        >
          <Plus className="h-4 w-4" /> Add Driver
        </button>
      </div>

      {/* Live Duty Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total Drivers", val: driversSummary.total_drivers, tone: "text-[var(--text-primary)]" },
          { label: "Working", val: driversSummary.working_count, tone: "text-[var(--brand-action)]" },
          { label: "On Route", val: driversSummary.on_route_count, tone: "text-[#1D4ED8]" },
          { label: "On Break", val: driversSummary.on_break_count, tone: "text-[var(--status-warning-text)]" },
          { label: "Duty Off", val: driversSummary.duty_off_count, tone: "text-[var(--text-secondary)]" },
          { label: "Unassigned", val: driversSummary.unassigned_count, tone: "text-[var(--text-primary)]" },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 py-3"
          >
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">{kpi.label}</div>
            <div className={`mt-1 text-[22px] font-semibold tabular-nums ${kpi.tone}`}>
              {kpi.val}
            </div>
          </div>
        ))}
      </div>

      {feedbackBanner && (
        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-teal-200 bg-[var(--brand-selected)] px-4 py-2.5 text-[12px] text-[var(--text-primary)]">
          <span className="inline-flex items-center gap-2 font-medium">
            <UserCheck className="h-4 w-4 text-[var(--brand-action)]" />
            {feedbackBanner}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-[11px] font-semibold text-[var(--brand-action)] hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {(driversError || actionWarning) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-red-200 bg-[var(--status-critical-surface)] px-4 py-2.5 text-[12px] text-[var(--status-critical-text)]"
        >
          <span className="font-medium">{actionWarning || driversError}</span>
          {actionWarning && (
            <button
              type="button"
              onClick={() => setActionWarning(null)}
              className="text-[11px] font-semibold underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {lockedVehicleIds.length > 0 && (
        <div className="rounded-[8px] border border-amber-200 bg-[var(--status-warning-surface)] px-4 py-2.5 text-[12px] text-[var(--status-warning-text)]">
          <strong>Active Delivery &amp; Custody Protection:</strong>{" "}
          {lockedVehicleIds.join(", ")} locked against unsafe reassignment while active Order #1024 or EVora Continuity custody transfer is in progress.
        </div>
      )}

      {/* Search + Duty Status Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
        <div className="relative min-w-[220px] flex-1 sm:max-w-[320px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, ID, vehicle or license..."
            aria-label="Search drivers"
            className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] pl-8 pr-3 text-[12px] text-[var(--text-primary)] focus:border-[var(--brand-action)] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "ALL", label: `All (${drivers.length})` },
              { id: "Working", label: `Working (${driversSummary.working_count})` },
              { id: "On Route", label: `On Route (${driversSummary.on_route_count})` },
              { id: "On Break", label: `On Break (${driversSummary.on_break_count})` },
              { id: "Duty Off", label: `Duty Off (${driversSummary.duty_off_count})` },
              { id: "UNASSIGNED", label: `Unassigned (${driversSummary.unassigned_count})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[34px] rounded-[6px] border px-2.5 text-[11px] font-semibold transition-colors ${
                statusFilter === tab.id
                  ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                  : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Responsive Roster Table (Desktop) + Card Stack (Mobile) */}
      <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
                <th className="px-4 py-3">Driver</th>
                <th className="px-4 py-3">Contact &amp; License</th>
                <th className="px-4 py-3">Assigned EV Unit</th>
                <th className="px-4 py-3">Live Duty Status</th>
                <th className="px-4 py-3">Shift Log (IST)</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredDrivers.map((d) => {
                const veh = d.assigned_vehicle_id ? vehicleMap.get(d.assigned_vehicle_id) : null;
                const isBusy = busyDriverId === d.driver_id;
                const currentLock = d.assigned_vehicle_id
                  ? protectedVehicles[d.assigned_vehicle_id]
                  : undefined;
                return (
                  <tr key={d.driver_id} className="hover:bg-[var(--surface-secondary)]/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sidebar)] text-[11px] font-bold text-[#f2f6fa]">
                          {d.initials}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--text-primary)]">{d.name}</div>
                          <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {d.driver_id} · {d.depot_name}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3 tabular-nums">
                      <div className="font-medium text-[var(--text-primary)]">{d.phone}</div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {d.license_number}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={`Assign vehicle for ${d.name}`}
                          disabled={isBusy || Boolean(currentLock)}
                          title={currentLock ? currentLock.detail : `Assign vehicle for ${d.name}`}
                          value={d.assigned_vehicle_id ?? ""}
                          onChange={(e) => void handleAssignVehicle(d.driver_id, e.target.value)}
                          className="h-8 rounded-[6px] border border-[var(--border-subtle)] bg-white px-2 text-[11px] font-semibold text-[var(--text-primary)] disabled:cursor-not-allowed disabled:bg-[var(--surface-secondary)] disabled:opacity-80"
                        >
                          <option value="">Unassigned</option>
                          {vehicles.map((v) => {
                            const vLock = protectedVehicles[v.vehicle_id];
                            const disabledOpt =
                              Boolean(vLock) && v.vehicle_id !== d.assigned_vehicle_id;
                            return (
                              <option
                                key={v.vehicle_id}
                                value={v.vehicle_id}
                                disabled={disabledOpt}
                              >
                                {v.vehicle_id} · {v.model}
                                {disabledOpt ? " (Locked — Active Delivery)" : ""}
                              </option>
                            );
                          })}
                        </select>
                        {currentLock && (
                          <span
                            title={currentLock.detail}
                            className="inline-flex items-center rounded border border-amber-200 bg-[var(--status-warning-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-warning-text)]"
                          >
                            Locked ({currentLock.order_id ?? "Active"})
                          </span>
                        )}
                        {veh && (
                          <button
                            type="button"
                            onClick={() => {
                              selectVehicle(veh.vehicle_id);
                              setVehicleDrawerOpen(true);
                            }}
                            title={`Inspect ${veh.vehicle_id}`}
                            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 text-[11px] font-medium text-[var(--brand-action)] hover:bg-[var(--brand-selected)]"
                          >
                            <Truck className="h-3 w-3" /> {veh.soc_pct}%
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1">
                        {DUTY_STATUSES.map((st) => {
                          const active = d.duty_status === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDutyChange(d.driver_id, st)}
                              aria-pressed={active}
                              className={`rounded-[5px] border px-2 py-1 text-[11px] font-semibold transition-colors ${
                                active
                                  ? dutyToneClasses(st)
                                  : "border-transparent bg-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-white"
                              }`}
                            >
                              {st}
                            </button>
                          );
                        })}
                      </div>
                    </td>

                    <td className="px-4 py-3 tabular-nums text-[var(--text-secondary)]">
                      {d.duty_status === "Duty Off" ? (
                        <span>
                          Off duty{d.shift_ended_at_ist ? ` (ended ${d.shift_ended_at_ist})` : ""}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--text-primary)]">
                          <Clock className="h-3 w-3 text-[var(--brand-action)]" />
                          Shift started {d.shift_started_at_ist ?? "Active"} IST
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {d.duty_status === "Duty Off" ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleShiftAction(d.driver_id, "start")}
                            className="h-8 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-2.5 text-[11px] font-semibold text-[var(--brand-action)] hover:bg-[#d8efed]"
                          >
                            Start Shift
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleShiftAction(d.driver_id, "end")}
                            className="h-8 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                          >
                            End Shift
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(d)}
                          className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                        >
                          <Edit3 className="h-3 w-3" /> Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile / Tablet Card View */}
        <div className="divide-y divide-[var(--border-subtle)] lg:hidden">
          {filteredDrivers.map((d) => {
            const isBusy = busyDriverId === d.driver_id;
            const currentLock = d.assigned_vehicle_id
              ? protectedVehicles[d.assigned_vehicle_id]
              : undefined;
            return (
              <div key={d.driver_id} className="space-y-3 p-4 text-[12px]">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sidebar)] text-[11px] font-bold text-[#f2f6fa]">
                      {d.initials}
                    </span>
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">{d.name}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {d.driver_id} · {d.phone}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${dutyToneClasses(
                      d.duty_status
                    )}`}
                  >
                    {d.duty_status}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                      Assigned EV Unit
                    </label>
                    <select
                      disabled={isBusy || Boolean(currentLock)}
                      title={currentLock ? currentLock.detail : `Assign vehicle for ${d.name}`}
                      value={d.assigned_vehicle_id ?? ""}
                      onChange={(e) => void handleAssignVehicle(d.driver_id, e.target.value)}
                      className="min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:bg-[var(--surface-secondary)] disabled:opacity-80"
                    >
                      <option value="">Unassigned</option>
                      {vehicles.map((v) => {
                        const vLock = protectedVehicles[v.vehicle_id];
                        const disabledOpt =
                          Boolean(vLock) && v.vehicle_id !== d.assigned_vehicle_id;
                        return (
                          <option
                            key={v.vehicle_id}
                            value={v.vehicle_id}
                            disabled={disabledOpt}
                          >
                            {v.vehicle_id} · {v.model}
                            {disabledOpt ? " (Locked — Active Delivery)" : ""}
                          </option>
                        );
                      })}
                    </select>
                    {currentLock && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--status-warning-text)]">
                        {currentLock.detail}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                      Duty Status
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {DUTY_STATUSES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDutyChange(d.driver_id, st)}
                          className={`min-h-[38px] rounded-[6px] border px-2 text-[11px] font-semibold ${
                            d.duty_status === st
                              ? dutyToneClasses(st)
                              : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {d.license_number} · {d.depot_name}
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditModal(d)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-3 text-[11px] font-semibold text-[var(--text-primary)]"
                  >
                    <Edit3 className="h-3 w-3" /> Edit Driver
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {filteredDrivers.length === 0 && (
          <div className="p-8 text-center text-[13px] text-[var(--text-secondary)]">
            <Users className="mx-auto mb-2 h-6 w-6 text-[var(--text-muted)]" />
            No drivers match the selected search or duty status filter.
          </div>
        )}
      </div>

      {/* Add / Edit Driver Modal (z-[1200] above map and shell overlays) */}
      {modalMode && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => !submitting && setModalMode(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="driver-modal-title"
            className="max-h-[92vh] w-full max-w-[500px] overflow-y-auto rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-[var(--brand-selected)] text-[var(--brand-action)]">
                  <UserPlus className="h-4 w-4" />
                </span>
                <div>
                  <h2
                    id="driver-modal-title"
                    className="text-[19px] font-semibold text-[var(--text-primary)]"
                  >
                    {modalMode === "add" ? "Add Driver" : `Edit Driver (${editingDriverId})`}
                  </h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    {modalMode === "add"
                      ? "Register a new EV driver and optionally assign an active fleet vehicle."
                      : "Update contact profile, assigned EV vehicle, and current shift status."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalMode(null)}
                aria-label="Close modal"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="mt-4 space-y-3 text-[12px]">
              {formError && (
                <div className="rounded-[6px] border border-red-200 bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)]">
                  {formError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Aarav Deshpande"
                    className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Driver ID {modalMode === "add" ? "(auto if blank)" : ""}
                  </label>
                  <input
                    type="text"
                    disabled={modalMode === "edit"}
                    value={form.driverId}
                    onChange={(e) => setForm((f) => ({ ...f, driverId: e.target.value }))}
                    placeholder="DRV-107"
                    className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px] disabled:bg-[var(--surface-secondary)]"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Phone Number *
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+91 98230 11299"
                    className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    License Number *
                  </label>
                  <input
                    type="text"
                    value={form.licenseNumber}
                    onChange={(e) => setForm((f) => ({ ...f, licenseNumber: e.target.value }))}
                    placeholder="MH31-2024-009821"
                    className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px]"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Home Depot Hub
                  </label>
                  <select
                    value={form.depotName}
                    onChange={(e) => setForm((f) => ({ ...f, depotName: e.target.value }))}
                    className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px]"
                  >
                    {DEPOT_OPTIONS.map((dep) => (
                      <option key={dep} value={dep}>
                        {dep}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                    Assigned EV Vehicle
                  </label>
                  <select
                    disabled={
                      modalMode === "edit" &&
                      Boolean(editingOriginalVehicleId && protectedVehicles[editingOriginalVehicleId])
                    }
                    value={form.assignedVehicleId}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, assignedVehicleId: e.target.value }))
                    }
                    className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px] disabled:bg-[var(--surface-secondary)]"
                  >
                    <option value="">Unassigned</option>
                    {vehicles.map((v) => {
                      const lock = protectedVehicles[v.vehicle_id];
                      const disabledOpt =
                        Boolean(lock) &&
                        !(modalMode === "edit" && v.vehicle_id === editingOriginalVehicleId);
                      return (
                        <option key={v.vehicle_id} value={v.vehicle_id} disabled={disabledOpt}>
                          {v.vehicle_id} · {v.model}
                          {disabledOpt ? " (Locked — Active Delivery)" : ""}
                        </option>
                      );
                    })}
                  </select>
                  {modalMode === "edit" &&
                    editingOriginalVehicleId &&
                    protectedVehicles[editingOriginalVehicleId] && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--status-warning-text)]">
                        {protectedVehicles[editingOriginalVehicleId].detail}
                      </p>
                    )}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                  Duty Status
                </label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {DUTY_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, dutyStatus: st }))}
                      className={`h-9 rounded-[6px] border px-2 text-[11px] font-semibold ${
                        form.dutyStatus === st
                          ? dutyToneClasses(st)
                          : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">
                  Shift Notes (optional)
                </label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Route corridor or shift notes..."
                  className="h-9 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setModalMode(null)}
                  className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3.5 text-[12px] font-semibold text-[var(--text-secondary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-4 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-60"
                >
                  {submitting
                    ? "Saving…"
                    : modalMode === "add"
                    ? "Register Driver"
                    : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
