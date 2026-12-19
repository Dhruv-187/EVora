import { ArrowRightLeft, CheckCircle2, Clock, PackageCheck, ShieldCheck } from "lucide-react";
import { StatusBadge } from "../../components/ui/StatusBadge";
import type { ContinuityPlanId, CustodyEvent, CustodyState } from "./types";

const STEPS: Array<{ key: CustodyState; label: string; detail: string }> = [
  {
    key: "draft",
    label: "1. Incident & Evaluation",
    detail: "CS-12 unavailable; wait & charge vs hub relay compared",
  },
  {
    key: "approved",
    label: "2. Manager Approval",
    detail: "Recovery approved; Order #1024 remains on EV-07 until hub scan",
  },
  {
    key: "released",
    label: "3. Sender Release (EV-07)",
    detail: "Sanket scans parcel QR at authorized hub (ownership pending EV-12 accept)",
  },
  {
    key: "transferred",
    label: "4. Receiver Accept (EV-12)",
    detail: "Sneha scans parcel QR; manifest ownership moves atomically to EV-12",
  },
];

const ORDER: CustodyState[] = ["draft", "approved", "released", "transferred"];

export function CustodyTimeline({
  approvedPlan,
  custodyState,
  custodyEvents,
  approvedAtIst,
}: {
  approvedPlan: ContinuityPlanId | null;
  custodyState: CustodyState;
  custodyEvents: CustodyEvent[];
  approvedAtIst: string | null;
}) {
  const currentIdx = ORDER.indexOf(custodyState);

  return (
    <section className="space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ArrowRightLeft className="h-4 w-4 text-[var(--brand-action)]" aria-hidden="true" />
          <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
            Chain-of-Custody &amp; Ownership Audit
          </h3>
        </div>
        <StatusBadge
          tone={
            custodyState === "transferred"
              ? "success"
              : custodyState === "released"
              ? "warning"
              : custodyState === "approved"
              ? "brand"
              : "neutral"
          }
        >
          {custodyState === "transferred"
            ? "Owner: EV-12 (Transferred)"
            : custodyState === "released"
            ? "Owner: EV-07 · Pending receiver scan"
            : custodyState === "approved"
            ? approvedPlan === "charge"
              ? "Owner: EV-07 · Charge plan"
              : "Owner: EV-07 · Relay approved"
            : "Draft · Unapproved"}
        </StatusBadge>
      </div>

      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((step, idx) => {
          const done = idx < currentIdx || (custodyState === "transferred" && idx === 3);
          const active = idx === currentIdx && custodyState !== "transferred";
          const skippedForCharge = approvedPlan === "charge" && idx >= 2;
          return (
            <li
              key={step.key}
              className={`rounded-[8px] border p-2.5 text-[12px] ${
                done
                  ? "border-[#b6ded8] bg-[var(--status-success-surface)]"
                  : active
                  ? "border-[var(--brand-action)] bg-[var(--brand-selected)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-secondary)]"
              } ${skippedForCharge ? "opacity-55" : ""}`}
            >
              <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                {done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success-text)]" />
                ) : active ? (
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--brand-action)]" />
                ) : (
                  <PackageCheck className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                )}
                <span>{step.label}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                {skippedForCharge
                  ? "Not required under Wait & charge plan"
                  : step.detail}
              </p>
            </li>
          );
        })}
      </ol>

      {approvedAtIst && (
        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[12px]">
          <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--brand-action)]" />
            <span>
              Approved {approvedPlan === "relay" ? "Transfer at hub" : "Wait & charge"} at{" "}
              {approvedAtIst} IST
            </span>
          </div>
          {custodyEvents.map((ev) => (
            <div
              key={ev.eventId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-[var(--surface-secondary)] px-3 py-1.5 text-[11px]"
            >
              <span className="font-semibold text-[var(--text-primary)]">
                {ev.driverId} · {ev.action === "release" ? "Parcel Released" : "Parcel Accepted"} (
                {ev.parcelCode})
              </span>
              <span className="text-[var(--text-secondary)] tabular-nums">
                {ev.sourceMethod} · Rev #{ev.planRevision} · {ev.timestampIst} IST
              </span>
            </div>
          ))}
          <div className="text-[11px] text-[var(--text-muted)]">
            Simulated custody workflow with physical QR label scan. Production handoff requires
            authenticated role identity and server-signed transactions.
          </div>
        </div>
      )}
    </section>
  );
}
