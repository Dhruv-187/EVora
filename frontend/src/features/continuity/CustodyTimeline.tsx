import type { ContinuityPlanId, CustodyEvent, CustodyState } from "./types";

const STEPS: Array<{
  num: string;
  key: CustodyState;
  title: string;
  subtitle: string;
}> = [
  { num: "01", key: "draft", title: "Approve recovery", subtitle: "Awaiting manager" },
  { num: "02", key: "approved", title: "Release parcel", subtitle: "Releasing driver" },
  { num: "03", key: "released", title: "Receive parcel", subtitle: "Receiving driver" },
  { num: "04", key: "transferred", title: "Reassign order", subtitle: "After both confirmations" },
];

const ORDER: CustodyState[] = ["draft", "approved", "released", "transferred"];

/**
 * Approved Figma `Custody confirmation` 4-step strip (`128:2795`),
 * synchronized live with manager approval and atomic two-driver QR scans.
 */
export function CustodyTimeline({
  approvedPlan,
  custodyState,
  custodyEvents,
  approvedAtIst,
  senderDriverName,
  receiverDriverName,
}: {
  approvedPlan: ContinuityPlanId | null;
  custodyState: CustodyState;
  custodyEvents: CustodyEvent[];
  approvedAtIst: string | null;
  senderDriverName?: string;
  receiverDriverName?: string;
}) {
  const currentIdx = ORDER.indexOf(custodyState);
  const statusLabel =
    custodyState === "transferred"
      ? `Transferred to EV-12${receiverDriverName ? ` (${receiverDriverName})` : ""}`
      : custodyState === "released"
      ? `Pending EV-12${receiverDriverName ? ` (${receiverDriverName})` : ""} scan`
      : custodyState === "approved"
      ? approvedPlan === "charge"
        ? "Approved (Charge)"
        : "Approved (Relay)"
      : "Not started";

  return (
    <section className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
          Custody confirmation
        </h2>
        <span className="text-[13px] font-medium text-[var(--text-secondary)]">
          {statusLabel}
        </span>
      </div>

      <p className="text-[12px] text-[var(--text-secondary)]">
        {approvedAtIst
          ? `Approved ${approvedPlan === "relay" ? "Parcel transfer" : "Wait & charge"} at ${approvedAtIst} IST.`
          : "Custody begins after approval."}
      </p>

      <div className="h-px bg-[var(--border-subtle)]" />

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEPS.map((step, idx) => {
          const isCurrentOrDone =
            idx <= currentIdx || (custodyState === "transferred" && idx === 3);
          const skippedForCharge = approvedPlan === "charge" && idx >= 2;
          return (
            <li
              key={step.key}
              className={`space-y-1 rounded-[8px] p-2.5 ${
                isCurrentOrDone && !skippedForCharge
                  ? "bg-[var(--surface-hover)]"
                  : "bg-[var(--surface-secondary)]"
              } ${skippedForCharge ? "opacity-55" : ""}`}
            >
              <div className="text-[12px] tabular-nums text-[var(--text-secondary)]">{step.num}</div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">{step.title}</div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                {skippedForCharge ? "Skipped for charge" : step.subtitle}
              </div>
            </li>
          );
        })}
      </ol>

      {custodyEvents.length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
          {custodyEvents.map((ev) => (
            <div
              key={ev.eventId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-[var(--surface-secondary)] px-3 py-1.5 text-[12px]"
            >
              <span className="font-medium text-[var(--text-primary)]">
                {ev.driverId}
                {ev.driverId === "EV-07" && senderDriverName
                  ? ` (${senderDriverName})`
                  : ev.driverId === "EV-12" && receiverDriverName
                  ? ` (${receiverDriverName})`
                  : ""}{" "}
                · {ev.action === "release" ? "Parcel Released" : "Parcel Accepted"} ({ev.parcelCode})
              </span>
              <span className="tabular-nums text-[var(--text-secondary)]">
                {ev.sourceMethod} · Rev #{ev.planRevision} · {ev.timestampIst} IST
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
