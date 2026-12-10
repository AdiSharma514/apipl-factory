import type { DowntimeCategory, EntryStatus, EntryType, MachineStatusCode, OperationDisplayStatus } from "./types";

type Variant = "default" | "running" | "pending" | "breakdown" | "idle" | "maintenance" | "navy" | "outline" | "purple" | "changeover" | "service" | "stopped";

/** Spec colours: Running green · Idle grey · Planned blue · Changeover orange · Breakdown red · Maintenance purple · Stopped dark grey */
export const machineStatusInfo: Record<MachineStatusCode, { label: string; tile: string; dot: string; bar: string; text: string }> = {
  running: { label: "Running", tile: "border-l-running", dot: "bg-running", bar: "bg-running", text: "text-running" },
  idle: { label: "Idle", tile: "border-l-idle", dot: "bg-idle", bar: "bg-idle", text: "text-idle" },
  planned: { label: "Planned", tile: "border-l-maintenance", dot: "bg-maintenance", bar: "bg-maintenance", text: "text-maintenance" },
  changeover: { label: "Changeover", tile: "border-l-changeover", dot: "bg-changeover", bar: "bg-changeover", text: "text-changeover" },
  breakdown: { label: "Breakdown", tile: "border-l-breakdown bg-breakdown-bg/40", dot: "bg-breakdown", bar: "bg-breakdown", text: "text-breakdown" },
  maintenance: { label: "Maintenance", tile: "border-l-service", dot: "bg-service", bar: "bg-service", text: "text-service" },
  stopped: { label: "Stopped", tile: "border-l-stopped", dot: "bg-stopped", bar: "bg-stopped", text: "text-stopped" },
};

export const machineStatusOrder: MachineStatusCode[] = ["running", "planned", "changeover", "idle", "stopped", "maintenance", "breakdown"];

/** What a status change needs from the user (mirrors set_machine_status in the database). */
export const statusRules: Record<MachineStatusCode, { needsReason: boolean; hint: string }> = {
  running: { needsReason: false, hint: "Needs a job assigned to this machine and the operator. Records the actual start time." },
  planned: { needsReason: false, hint: "Machine is set up for an assigned job but not producing yet." },
  changeover: { needsReason: false, hint: "Die / plate / size change. Select the next job or give a reason." },
  idle: { needsReason: true, hint: "No job running. A reason is required." },
  stopped: { needsReason: true, hint: "Stopped temporarily (no power, no material, break…). A reason is required." },
  breakdown: { needsReason: true, hint: "Opens a downtime record and alerts managers. Category and reason are required." },
  maintenance: { needsReason: true, hint: "Planned maintenance. Opens a downtime record. A reason is required." },
};

export const downtimeCategoryLabel: Record<DowntimeCategory, string> = {
  mechanical: "Mechanical",
  electrical: "Electrical",
  pneumatic: "Pneumatic",
  hydraulic: "Hydraulic",
  raw_material: "Raw Material Issue",
  operator: "Operator Issue",
  quality: "Quality Issue",
  changeover: "Changeover",
  other: "Other",
};

export const entryTypeMeta: Record<EntryType, { label: string; variant: Variant }> = {
  production: { label: "Production", variant: "default" },
  adjustment: { label: "Adjustment", variant: "pending" },
  reversal: { label: "Reversal", variant: "breakdown" },
};

export const entryStatusMeta: Record<EntryStatus, { label: string; variant: Variant }> = {
  posted: { label: "Posted", variant: "running" },
  pending_approval: { label: "Awaiting approval", variant: "pending" },
  rejected: { label: "Rejected", variant: "breakdown" },
};

export const operationDisplayMeta: Record<OperationDisplayStatus, { label: string; variant: Variant }> = {
  pending: { label: "Pending", variant: "idle" },
  ready: { label: "Ready", variant: "default" },
  planned: { label: "Planned", variant: "maintenance" },
  running: { label: "Running", variant: "running" },
  in_progress: { label: "Running", variant: "running" },
  partially_completed: { label: "Partially Completed", variant: "pending" },
  completed: { label: "Completed", variant: "purple" },
  on_hold: { label: "On Hold", variant: "changeover" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
  skipped: { label: "Skipped", variant: "outline" },
};

export function minutesLabel(min: number | null | undefined) {
  if (min === null || min === undefined) return "—";
  const m = Math.round(Number(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

export function qty(n: number | string | null | undefined) {
  if (n === null || n === undefined || n === "") return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(n));
}

export function dims(r: { length?: string | number | null; width?: string | number | null; height?: string | number | null; dimension_unit?: string | null }) {
  const parts = [r.length, r.width, r.height].filter((v) => v !== null && v !== undefined && v !== "" && Number(v) > 0).map((v) => Number(v).toString());
  return parts.length ? `${parts.join(" × ")}${r.dimension_unit ? ` ${r.dimension_unit}` : ""}` : null;
}
