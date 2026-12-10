import type { JobPriority, JobStatus } from "@/lib/planning/types";

export type MachineStatusCode = "idle" | "planned" | "running" | "changeover" | "breakdown" | "maintenance" | "stopped";
export type DowntimeCategory = "mechanical" | "electrical" | "pneumatic" | "hydraulic" | "raw_material" | "operator" | "quality" | "changeover" | "other";
export type DowntimeKind = "breakdown" | "maintenance" | "other";
export type EntryType = "production" | "adjustment" | "reversal";
export type EntryStatus = "posted" | "pending_approval" | "rejected";
export type OperationDisplayStatus =
  | "pending" | "ready" | "planned" | "running" | "in_progress" | "partially_completed" | "completed" | "on_hold" | "cancelled" | "skipped";

export interface MachineLive {
  id: string;
  plant_id: string;
  machine_code: string;
  machine_name: string;
  department: string | null;
  machine_type: string | null;
  process_id: string | null;
  machine_process_name: string | null;
  capacity: number | null;
  capacity_basis: string | null;
  current_status: MachineStatusCode;
  display_status: MachineStatusCode;
  status_changed_at: string;
  status_reason: string | null;
  status_remarks: string | null;
  status_updated_by_name: string | null;
  operator_id: string | null;
  operator_name: string | null;
  assignment_id: string | null;
  assignment_status: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  actual_start_at: string | null;
  is_current_assignment: boolean;
  operation_id: string | null;
  operation_sequence: number | null;
  operation_status: string | null;
  process_code: string | null;
  process_name: string | null;
  production_job_id: string | null;
  job_number: string | null;
  priority: JobPriority | null;
  job_status: JobStatus | null;
  delivery_date: string | null;
  customer_code: string | null;
  customer_name: string | null;
  product_code: string | null;
  product_name: string | null;
  item_type: string | null;
  ply: string | null;
  length: string | null;
  width: string | null;
  height: string | null;
  dimension_unit: string | null;
  planned_quantity: number | null;
  gross_quantity: number;
  rejected_quantity: number;
  accepted_quantity: number;
  balance_quantity: number | null;
  progress_pct: number | null;
  expected_completion_at: string | null;
  last_entry_at: string | null;
  last_updated_at: string | null;
  downtime_id: string | null;
  downtime_number: string | null;
  downtime_kind: DowntimeKind | null;
  downtime_category: DowntimeCategory | null;
  downtime_reason: string | null;
  downtime_started_at: string | null;
  next_job_number: string | null;
  next_start_at: string | null;
  next_process_name: string | null;
  accepted_today: number;
  rejected_today: number;
  is_delayed: boolean;
}

export interface EntryTarget {
  job_operation_id: string;
  operation_sequence: number;
  operation_status: string;
  input_source: string;
  process_code: string;
  process_name: string;
  production_job_id: string;
  job_number: string;
  job_status: JobStatus;
  priority: JobPriority;
  customer_name: string;
  product_code: string;
  product_name: string;
  ply: string | null;
  length: string | null;
  width: string | null;
  height: string | null;
  assignment_id: string;
  machine_id: string;
  machine_code: string;
  machine_name: string;
  machine_status: MachineStatusCode;
  default_operator_id: string | null;
  target_quantity: number;
  accepted_quantity: number;
  rejected_quantity: number;
  balance_quantity: number;
  tracks_input: boolean;
  input_wip: number;
  is_running: boolean;
  scheduled_start_at: string;
}

export interface ProductionEntryRow {
  id: string;
  entry_number: string;
  entry_type: EntryType;
  entry_status: EntryStatus;
  entry_date: string;
  shift_id: string | null;
  shift_code: string | null;
  shift_name: string | null;
  machine_id: string;
  machine_code: string;
  machine_name: string;
  job_operation_id: string;
  production_job_id: string;
  job_number: string;
  operation_sequence: number;
  process_code: string;
  process_name: string;
  operator_id: string | null;
  operator_name: string | null;
  operator_code: string | null;
  start_time: string | null;
  end_time: string | null;
  gross_quantity: number;
  rejected_quantity: number;
  accepted_quantity: number;
  rework_quantity: number;
  remarks: string | null;
  reference_entry_id: string | null;
  reference_entry_number: string | null;
  reason: string | null;
  overproduction: boolean;
  approved_by_name: string | null;
  approved_at: string | null;
  approval_remarks: string | null;
  customer_name: string;
  product_code: string;
  product_name: string;
  is_reversed: boolean;
  adjustment_count: number;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
}

export interface DowntimeRow {
  id: string;
  downtime_number: string;
  machine_id: string;
  machine_code: string;
  machine_name: string;
  machine_status: MachineStatusCode;
  kind: DowntimeKind;
  category: DowntimeCategory | null;
  reason: string;
  started_at: string;
  ended_at: string | null;
  duration_minutes: number | null;
  elapsed_minutes: number;
  downtime_status: "open" | "closed";
  resolution: string | null;
  remarks: string | null;
  job_number: string | null;
  process_name: string | null;
  operator_name: string | null;
  shift_code: string | null;
  shift_date: string | null;
  reported_by_name: string | null;
  resolved_by_name: string | null;
}

export interface WipRow {
  job_operation_id: string;
  production_job_id: string;
  job_number: string;
  job_status: JobStatus;
  priority: JobPriority;
  delivery_date: string | null;
  customer_code: string;
  customer_name: string;
  product_code: string;
  product_name: string;
  item_type: string | null;
  operation_sequence: number;
  operation_status: string;
  is_mandatory: boolean;
  input_source: string;
  process_code: string;
  process_name: string;
  planned_quantity: number;
  accepted_quantity: number;
  rejected_quantity: number;
  input_received: number;
  input_consumed: number;
  input_balance: number;
  output_produced: number;
  transferred_out: number;
  output_balance: number;
  total_wip: number;
  next_operation_id: string | null;
  next_operation_sequence: number | null;
  next_process_name: string | null;
  machine_code: string | null;
  last_movement_at: string | null;
  oldest_wip_at: string | null;
  age_days: number | null;
}

export interface StatusHistoryRow {
  id: number;
  machine_id: string;
  from_status: MachineStatusCode | null;
  to_status: MachineStatusCode;
  reason: string | null;
  remarks: string | null;
  job_number: string | null;
  process_name: string | null;
  operator_name: string | null;
  downtime_number: string | null;
  downtime_category: DowntimeCategory | null;
  changed_by_name: string | null;
  changed_at: string;
  ended_at: string | null;
  duration_minutes: number | null;
}

export interface TransferRow {
  id: string;
  transfer_number: string;
  production_job_id: string;
  job_number: string;
  from_operation_id: string;
  to_operation_id: string;
  from_sequence: number;
  from_process_name: string;
  to_sequence: number;
  to_process_name: string;
  quantity: number;
  is_exception: boolean;
  exception_reason: string | null;
  approved_by_name: string | null;
  remarks: string | null;
  transferred_at: string;
  created_by_name: string | null;
}

export interface ProductionKpis {
  machines_total: number;
  machines_running: number;
  machines_idle: number;
  machines_changeover: number;
  machines_breakdown: number;
  machines_maintenance: number;
  active_jobs: number;
  accepted_today: number;
  gross_today: number;
  rejected_today: number;
  total_wip: number;
  jobs_completed_today: number;
  delayed_jobs: number;
  open_breakdowns: number;
  pending_approvals: number;
  downtime_minutes_today: number;
}

export interface UtilisationRow {
  machine_id: string;
  machine_code: string;
  machine_name: string;
  department: string | null;
  total_minutes: number;
  running_minutes: number;
  idle_minutes: number;
  planned_minutes: number;
  changeover_minutes: number;
  breakdown_minutes: number;
  maintenance_minutes: number;
  stopped_minutes: number;
  downtime_minutes: number;
  utilisation_pct: number;
  gross_quantity: number;
  accepted_quantity: number;
  rejected_quantity: number;
  entry_count: number;
  breakdown_count: number;
}

export interface ShiftOption {
  id: string;
  shift_code: string;
  shift_name: string;
  start_time: string;
  end_time: string;
}

export interface ProductionResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  /** machine-readable reason from the database (OVERPRODUCTION, DUPLICATE_ENTRY, INSUFFICIENT_WIP, …) */
  hint?: string;
  /** true when the request never reached the server (offline / timeout) — safe to retry with the same request id */
  network?: boolean;
}

export interface EntryResult {
  id: string;
  entry_number: string;
  entry_status: EntryStatus;
  entry_type: EntryType;
  gross_quantity: number;
  rejected_quantity: number;
  accepted_quantity: number;
  entry_date: string;
  duplicate_request: boolean;
  operation_accepted: number;
  operation_rejected: number;
  target_quantity: number;
  balance_quantity: number;
  output_wip: number;
  input_wip: number;
  job_number: string;
  process_name: string;
  operation_status: string;
}
