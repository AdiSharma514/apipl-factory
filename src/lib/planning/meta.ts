import type { AssignmentStatus, JobPriority, JobStatus, OperationInput, OperationStatus, OrderStatus, ScheduleRow } from "./types";

type Variant = "default" | "running" | "pending" | "breakdown" | "idle" | "maintenance" | "navy" | "outline" | "purple";

export const orderStatusMeta: Record<OrderStatus, { label: string; variant: Variant }> = {
  draft: { label: "Draft", variant: "idle" },
  confirmed: { label: "Confirmed", variant: "maintenance" },
  in_production: { label: "In Production", variant: "running" },
  partially_completed: { label: "Partially Completed", variant: "pending" },
  completed: { label: "Completed", variant: "purple" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
};

export const jobStatusMeta: Record<JobStatus, { label: string; variant: Variant }> = {
  draft: { label: "Draft", variant: "idle" },
  ready_for_planning: { label: "Ready for Planning", variant: "pending" },
  planned: { label: "Planned", variant: "maintenance" },
  partially_started: { label: "Partially Started", variant: "running" },
  in_production: { label: "In Production", variant: "running" },
  on_hold: { label: "On Hold", variant: "pending" },
  completed: { label: "Completed", variant: "purple" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
};

export const priorityMeta: Record<JobPriority, { label: string; variant: Variant; rank: number }> = {
  urgent: { label: "Urgent", variant: "breakdown", rank: 0 },
  high: { label: "High", variant: "pending", rank: 1 },
  normal: { label: "Normal", variant: "default", rank: 2 },
  low: { label: "Low", variant: "outline", rank: 3 },
};

export const operationStatusMeta: Record<OperationStatus, { label: string; variant: Variant }> = {
  pending: { label: "Pending", variant: "idle" },
  ready: { label: "Ready", variant: "maintenance" },
  in_progress: { label: "Running", variant: "running" },
  partially_completed: { label: "Partially Completed", variant: "pending" },
  completed: { label: "Completed", variant: "purple" },
  skipped: { label: "Skipped", variant: "outline" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
};

export const assignmentStatusMeta: Record<AssignmentStatus, { label: string; variant: Variant }> = {
  scheduled: { label: "Scheduled", variant: "maintenance" },
  in_progress: { label: "Running", variant: "running" },
  completed: { label: "Completed", variant: "purple" },
  reassigned: { label: "Reassigned", variant: "outline" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
};

export const inputSourceMeta: Record<OperationInput, { label: string; short: string }> = {
  previous_operation: { label: "From previous operation (WIP)", short: "WIP" },
  independent: { label: "Independent (no dependency)", short: "Independent" },
  stock: { label: "From existing stock (e.g. ready sheets)", short: "Stock" },
};

/**
 * Calendar / Gantt colour, as specified:
 * grey draft/unscheduled · blue planned · green running · orange delayed · red critical/overdue · purple completed
 */
export type ScheduleTone = "grey" | "blue" | "green" | "orange" | "red" | "purple";

export function scheduleTone(s: Pick<ScheduleRow, "assignment_status" | "job_status" | "is_delayed" | "is_overdue" | "priority">): ScheduleTone {
  if (s.assignment_status === "completed") return "purple";
  if (s.assignment_status === "in_progress") return "green";
  if (s.is_overdue) return "red";
  if (s.is_delayed) return "orange";
  if (s.job_status === "draft" || s.job_status === "ready_for_planning") return "grey";
  return "blue";
}

export const toneClasses: Record<ScheduleTone, { bar: string; chip: string; dot: string; label: string }> = {
  grey: { bar: "bg-idle/80 border-idle text-white", chip: "bg-idle-bg border-idle/40 text-foreground", dot: "bg-idle", label: "Draft / not yet planned" },
  blue: { bar: "bg-maintenance border-maintenance text-white", chip: "bg-maintenance-bg border-maintenance/40 text-foreground", dot: "bg-maintenance", label: "Planned" },
  green: { bar: "bg-running border-running text-white", chip: "bg-running-bg border-running/40 text-foreground", dot: "bg-running", label: "Running" },
  orange: { bar: "bg-pending border-pending text-white", chip: "bg-pending-bg border-pending/50 text-foreground", dot: "bg-pending", label: "Delayed" },
  red: { bar: "bg-breakdown border-breakdown text-white", chip: "bg-breakdown-bg border-breakdown/50 text-foreground", dot: "bg-breakdown", label: "Critical / overdue" },
  purple: { bar: "bg-[#7c3aed] border-[#7c3aed] text-white", chip: "bg-[#f1eafe] border-[#7c3aed]/40 text-foreground", dot: "bg-[#7c3aed]", label: "Completed" },
};

export const changeTypeLabel: Record<string, string> = {
  created: "Created",
  edited: "Edited",
  status: "Status changed",
  status_auto: "Status updated automatically",
  priority: "Priority changed",
  route_changed: "Route changed",
  assigned: "Machine assigned",
  rescheduled: "Rescheduled",
  reassigned: "Reassigned to another machine",
  unassigned: "Machine assignment removed",
};
