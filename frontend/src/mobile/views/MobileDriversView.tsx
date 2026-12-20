import React, { useMemo, useState } from "react";
import { AlertTriangle, Edit3, Plus, Search, Truck, Users } from "lucide-react";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import { useAppState } from "../../context/AppStateContext";
import type { DriverDutyStatus, DriverProfile } from "../../types/voltguard";
import { MobileBottomSheet } from "../components/MobileBottomSheet";

const DUTY_STATUSES: DriverDutyStatus[] = ["Working", "On Route", "On Break", "Duty Off"];

const DEPOT_OPTIONS = [
  "Nagpur Central Depot",
  "MIHAN Logistics Park",
  "Sitabuldi Hub",
  "Hingna MIDC Depot",
];

function dutyTone(status: DriverDutyStatus): string {
  switch (status) {
    case "Working":
      return "border-teal-200 bg-[#e8f6f5] text-[#08776D]";
    case "On Route":
      return "border-blue-200 bg-blue-50 text-[#1D4ED8]";
    case "On Break":
      return "border-amber-200 bg-[#fffaeb] text-[#92400e]";
    case "Duty Off":
    default:
      return "border-[#e3e8ed] bg-[#f8fafc] text-[#5b6b78]";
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

/**
 * Priority 5 Mobile Driver Management:
 * Live duty summary, search/filter pills, readable driver cards with active-delivery reassignment lock,
 * shift toggles, and bottom sheets for Add / Edit Driver.
 */
export function MobileDriversView() {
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
  } = useAppState();

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | DriverDutyStatus | "UNASSIGNED">("ALL");
  const [sheetMode, setSheetMode] = useState<"add" | "edit" | null>(null);
  const [editingDriverId, setEditingDriverId] = useState<string | null>(null);
  const [editingOriginalVehicleId, setEditingOriginalVehicleId] = useState("");
  const [form, setForm] = useState<DriverFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionWarning, setActionWarning] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyDriverId, setBusyDriverId] = useState<string | null>(null);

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

  const openAddSheet = () => {
    setForm(EMPTY_FORM);
    setEditingDriverId(null);
    setEditingOriginalVehicleId("");
    setFormError(null);
    setSheetMode("add");
  };

  const openEditSheet = (d: DriverProfile) => {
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
    setSheetMode("edit");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.name.trim();
    const cleanPhone = form.phone.trim();
    const cleanLic = form.licenseNumber.trim();
    if (cleanName.length < 2) {
      setFormError("Please enter full name (at least 2 characters).");
      return;
    }
    if (cleanPhone.length < 7) {
      setFormError("Please enter a valid phone number.");
      return;
    }
    if (cleanLic.length < 4) {
      setFormError("Please enter a valid commercial license ID.");
      return;
    }

    const nextV = form.assignedVehicleId || "";
    if (sheetMode === "edit" && editingOriginalVehicleId && nextV !== editingOriginalVehicleId) {
      const lock = protectedVehicles[editingOriginalVehicleId];
      if (lock) {
        setFormError(lock.detail);
        return;
      }
    }
    if (nextV && nextV !== editingOriginalVehicleId) {
      const lock = protectedVehicles[nextV];
      if (lock) {
        setFormError(lock.detail);
        return;
      }
    }

    setSubmitting(true);
    setFormError(null);
    try {
      if (sheetMode === "add") {
        const res = await addDriver({
          driver_id: form.driverId.trim() || undefined,
          name: cleanName,
          phone: cleanPhone,
          license_number: cleanLic,
          depot_name: form.depotName,
          assigned_vehicle_id: form.assignedVehicleId || null,
          duty_status: form.dutyStatus,
          notes: form.notes.trim(),
        });
        setFeedbackBanner(`Added ${res.name} (${res.driver_id}).`);
      } else if (sheetMode === "edit" && editingDriverId) {
        const res = await editDriver(editingDriverId, {
          name: cleanName,
          phone: cleanPhone,
          license_number: cleanLic,
          depot_name: form.depotName,
          assigned_vehicle_id: form.assignedVehicleId || null,
          duty_status: form.dutyStatus,
          notes: form.notes.trim(),
        });
        setFeedbackBanner(`Updated ${res.name}.`);
      }
      setSheetMode(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save driver.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignVehicle = async (driverId: string, vehicleId: string) => {
    setBusyDriverId(driverId);
    setActionWarning(null);
    try {
      await assignDriverVehicle(driverId, vehicleId || null);
      setFeedbackBanner(
        vehicleId ? `Assigned ${vehicleId} to ${driverId}.` : `Unassigned vehicle from ${driverId}.`
      );
    } catch (err) {
      setActionWarning(err instanceof Error ? err.message : "Unable to update vehicle.");
    } finally {
      setBusyDriverId(null);
    }
  };

  const handleDutyChange = async (driverId: string, status: DriverDutyStatus) => {
    setBusyDriverId(driverId);
    setActionWarning(null);
    try {
      await setDriverDutyStatus(driverId, status);
      setFeedbackBanner(`Duty status set to ${status}.`);
    } catch (err) {
      setActionWarning(err instanceof Error ? err.message : "Unable to change duty status.");
    } finally {
      setBusyDriverId(null);
    }
  };

  const handleShift = async (driverId: string, action: "start" | "end") => {
    setBusyDriverId(driverId);
    setActionWarning(null);
    try {
      if (action === "start") {
        await startDriverShift(driverId);
      } else {
        await endDriverShift(driverId);
      }
      setFeedbackBanner(
        action === "start" ? `Shift started for ${driverId}.` : `Shift ended for ${driverId}.`
      );
    } catch (err) {
      setActionWarning(err instanceof Error ? err.message : "Unable to update shift.");
    } finally {
      setBusyDriverId(null);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Header + Add Driver */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h1 className="text-[18px] font-semibold leading-[24px] text-[#142330] min-[375px]:text-[20px]">
              Drivers
            </h1>
            <ProvenanceBadge source="Simulated" compact />
          </div>
          <p className="mt-0.5 text-[12px] text-[#5b6b78]">
            Roster, vehicle locks &amp; live shift sync
          </p>
        </div>

        <button
          type="button"
          onClick={openAddSheet}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] bg-[#08776D] px-3.5 text-[12px] font-semibold text-white active:bg-[#065f5b]"
        >
          <Plus className="h-4 w-4" />
          Add Driver
        </button>
      </div>

      {/* Compact 3x2 Live Duty Status Strip */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "Working", val: driversSummary.working_count, cls: "text-[#08776D]" },
          { label: "On Route", val: driversSummary.on_route_count, cls: "text-[#1D4ED8]" },
          { label: "On Break", val: driversSummary.on_break_count, cls: "text-[#92400e]" },
          { label: "Duty Off", val: driversSummary.duty_off_count, cls: "text-[#5b6b78]" },
          { label: "Unassigned", val: driversSummary.unassigned_count, cls: "text-[#142330]" },
          { label: "Total", val: driversSummary.total_drivers, cls: "text-[#142330]" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-[8px] border border-[#e3e8ed] bg-white px-2.5 py-2 tabular-nums"
          >
            <div className="text-[10px] font-medium text-[#5b6b78]">{item.label}</div>
            <div className={`text-[18px] font-semibold leading-tight ${item.cls}`}>{item.val}</div>
          </div>
        ))}
      </div>

      {(actionWarning || driversError) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[8px] border border-[#f5c2bf] bg-[#fef3f2] px-3 py-2 text-[12px] font-medium text-[#b42318]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{actionWarning ?? driversError}</span>
        </div>
      )}

      {feedbackBanner && (
        <div className="rounded-[8px] border border-[#b2ddda] bg-[#e8f6f5] px-3 py-2 text-[12px] font-medium text-[#065f5b]">
          {feedbackBanner}
        </div>
      )}

      {/* Search & Filter Pills */}
      <div className="space-y-2">
        <div className="flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#ccd5de] bg-white px-3">
          <Search className="h-4 w-4 shrink-0 text-[#5b6b78]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search driver name, ID, EV…"
            className="w-full bg-transparent text-[13px] text-[#142330] outline-none placeholder:text-[#64748b]"
          />
        </div>

        <div className="evora-hide-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(["ALL", "Working", "On Route", "On Break", "Duty Off", "UNASSIGNED"] as const).map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[36px] shrink-0 rounded-full border px-3 text-[11px] font-semibold ${
                  statusFilter === st
                    ? "border-[#08776D] bg-[#e8f6f5] text-[#08776D]"
                    : "border-[#e3e8ed] bg-white text-[#5b6b78]"
                }`}
              >
                {st === "ALL" ? "All" : st === "UNASSIGNED" ? "Unassigned" : st}
              </button>
            )
          )}
        </div>
      </div>

      {/* Driver Cards */}
      <div className="space-y-2.5">
        {filteredDrivers.map((d) => {
          const isBusy = busyDriverId === d.driver_id;
          const currentLock = d.assigned_vehicle_id
            ? protectedVehicles[d.assigned_vehicle_id]
            : undefined;
          return (
            <article
              key={d.driver_id}
              className="space-y-3 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F1F2B] text-[12px] font-bold text-[#f2f6fa]">
                    {d.initials}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-semibold text-[#142330]">
                      {d.name}
                    </div>
                    <div className="truncate text-[11px] tabular-nums text-[#5b6b78]">
                      {d.driver_id} · {d.phone}
                    </div>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${dutyTone(
                    d.duty_status
                  )}`}
                >
                  {d.duty_status}
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-[#5b6b78]">
                  Assigned EV Unit
                  <div className="relative mt-1">
                    <Truck className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[#5b6b78]" />
                    <select
                      disabled={isBusy || Boolean(currentLock)}
                      value={d.assigned_vehicle_id ?? ""}
                      onChange={(e) => void handleAssignVehicle(d.driver_id, e.target.value)}
                      className="min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-[#f8fafc] pl-9 pr-3 text-[12px] font-semibold text-[#142330] disabled:opacity-75"
                    >
                      <option value="">Unassigned</option>
                      {vehicles.map((v) => {
                        const vLock = protectedVehicles[v.vehicle_id];
                        const lockedOpt = Boolean(vLock) && v.vehicle_id !== d.assigned_vehicle_id;
                        return (
                          <option key={v.vehicle_id} value={v.vehicle_id} disabled={lockedOpt}>
                            {v.vehicle_id} · {v.model}
                            {lockedOpt ? " (Locked — Active Delivery)" : ""}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </label>
                {currentLock && (
                  <p className="text-[11px] font-medium text-[#92400e]">{currentLock.detail}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {DUTY_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDutyChange(d.driver_id, st)}
                    className={`min-h-[40px] rounded-[8px] border px-2 text-[11px] font-semibold ${
                      d.duty_status === st
                        ? dutyTone(st)
                        : "border-[#e3e8ed] bg-[#f8fafc] text-[#5b6b78]"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#e3e8ed] pt-2.5">
                <div className="min-w-0 truncate text-[11px] text-[#5b6b78]">
                  {d.depot_name}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {d.duty_status === "Duty Off" ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleShift(d.driver_id, "start")}
                      className="min-h-[40px] rounded-[8px] bg-[#08776D] px-3 text-[11px] font-semibold text-white"
                    >
                      Start Shift
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleShift(d.driver_id, "end")}
                      className="min-h-[40px] rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[11px] font-semibold text-[#5b6b78]"
                    >
                      End Shift
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditSheet(d)}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[11px] font-semibold text-[#142330]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit
                  </button>
                </div>
              </div>
            </article>
          );
        })}

        {filteredDrivers.length === 0 && (
          <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-6 text-center text-[13px] text-[#5b6b78]">
            <Users className="mx-auto mb-2 h-6 w-6 text-[#94a3b8]" />
            No drivers match your filter.
          </div>
        )}
      </div>

      {/* Add / Edit Driver Bottom Sheet */}
      <MobileBottomSheet
        open={sheetMode !== null}
        onClose={() => !submitting && setSheetMode(null)}
        title={sheetMode === "add" ? "Add Fleet Driver" : `Edit ${form.name || "Driver"}`}
        subtitle="Synchronized across Administrator, Ops & Driver roles"
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          {formError && (
            <div className="rounded-[8px] border border-[#f5c2bf] bg-[#fef3f2] px-3 py-2 text-[12px] font-medium text-[#b42318]">
              {formError}
            </div>
          )}

          <label className="block text-[12px] font-semibold text-[#142330]">
            Full Name *
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Rajesh Deshmukh"
              className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[13px]"
            />
          </label>

          <label className="block text-[12px] font-semibold text-[#142330]">
            Phone *
            <input
              type="tel"
              required
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder="+91 98230 12345"
              className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[13px]"
            />
          </label>

          <label className="block text-[12px] font-semibold text-[#142330]">
            License ID *
            <input
              type="text"
              required
              value={form.licenseNumber}
              onChange={(e) => setForm((f) => ({ ...f, licenseNumber: e.target.value }))}
              placeholder="MH31-2023-004512"
              className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[13px]"
            />
          </label>

          <label className="block text-[12px] font-semibold text-[#142330]">
            Home Depot
            <select
              value={form.depotName}
              onChange={(e) => setForm((f) => ({ ...f, depotName: e.target.value }))}
              className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[13px]"
            >
              {DEPOT_OPTIONS.map((dep) => (
                <option key={dep} value={dep}>
                  {dep}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-[12px] font-semibold text-[#142330]">
              Vehicle
              <select
                value={form.assignedVehicleId}
                onChange={(e) => setForm((f) => ({ ...f, assignedVehicleId: e.target.value }))}
                className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-white px-2.5 text-[12px]"
              >
                <option value="">Unassigned</option>
                {vehicles.map((v) => {
                  const vLock = protectedVehicles[v.vehicle_id];
                  const lockedOpt = Boolean(vLock) && v.vehicle_id !== editingOriginalVehicleId;
                  return (
                    <option key={v.vehicle_id} value={v.vehicle_id} disabled={lockedOpt}>
                      {v.vehicle_id}
                      {lockedOpt ? " (Locked)" : ""}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="block text-[12px] font-semibold text-[#142330]">
              Duty Status
              <select
                value={form.dutyStatus}
                onChange={(e) =>
                  setForm((f) => ({ ...f, dutyStatus: e.target.value as DriverDutyStatus }))
                }
                className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] bg-white px-2.5 text-[12px]"
              >
                {DUTY_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setSheetMode(null)}
              className="min-h-[46px] flex-1 rounded-[8px] border border-[#ccd5de] bg-white text-[13px] font-semibold text-[#5b6b78]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[46px] flex-1 rounded-[8px] bg-[#08776D] text-[13px] font-semibold text-white active:bg-[#065f5b] disabled:opacity-50"
            >
              {submitting ? "Saving…" : sheetMode === "add" ? "Create Driver" : "Save Changes"}
            </button>
          </div>
        </form>
      </MobileBottomSheet>
    </div>
  );
}
