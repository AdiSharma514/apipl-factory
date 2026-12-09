export type OrderStatus = "draft" | "confirmed" | "in_production" | "partially_completed" | "completed" | "cancelled";
export type JobStatus = "draft" | "ready_for_planning" | "planned" | "partially_started" | "in_production" | "on_hold" | "completed" | "cancelled";
export type JobPriority = "low" | "normal" | "high" | "urgent";
export type OperationStatus = "pending" | "ready" | "in_progress" | "partially_completed" | "completed" | "skipped" | "cancelled";
export type OperationInput = "previous_operation" | "independent" | "stock";
export type AssignmentStatus = "scheduled" | "in_progress" | "completed" | "reassigned" | "cancelled";

export interface SalesOrderRow {
  id: string;
  order_number: string;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  customer_po_number: string;
  po_date: string | null;
  order_date: string;
  delivery_date: string | null;
  payment_terms: string | null;
  status: OrderStatus;
  remarks: string | null;
  confirmed_at: string | null;
  cancelled_reason: string | null;
  item_count: number;
  ordered_quantity: number;
  job_quantity: number;
  remaining_quantity: number;
  job_count: number;
  is_overdue: boolean;
  attachment_count: number;
  created_at: string;
  updated_at: string;
}

export interface OrderItemRow {
  id: string;
  sales_order_id: string;
  line_no: number;
  item_type: string;
  product_id: string | null;
  product_code: string;
  product_name: string;
  description: string | null;
  length: number | null;
  width: number | null;
  height: number | null;
  dimension_unit: string;
  ply: number;
  gsm_config: string | null;
  bf_config: string | null;
  board_spec: string | null;
  ordered_quantity: number;
  unit_id: string | null;
  unit_code: string | null;
  delivery_date: string | null;
  remarks: string | null;
  status: "open" | "cancelled";
  order_number: string;
  order_status: OrderStatus;
  customer_id: string;
  customer_name: string;
  customer_po_number: string;
  job_quantity: number;
  remaining_quantity: number;
  job_count: number;
  completed_quantity: number;
}

export interface JobRow {
  id: string;
  job_number: string;
  order_item_id: string;
  sales_order_id: string;
  customer_id: string;
  product_id: string | null;
  item_type?: string;
  specification: Record<string, unknown>;
  planned_quantity: number;
  unit_id: string | null;
  unit_code: string | null;
  priority: JobPriority;
  status: JobStatus;
  status_before_hold: JobStatus | null;
  planned_start_at: string | null;
  expected_completion_at: string | null;
  delivery_date: string | null;
  actual_start_at: string | null;
  actual_completion_at: string | null;
  remarks: string | null;
  source_job_id: string | null;
  source_job_number: string | null;
  original_route: RouteSnapshot[] | null;
  quantity_exception_reason: string | null;
  exception_approved_at: string | null;
  hold_reason: string | null;
  cancel_reason: string | null;
  order_number: string;
  customer_po_number: string;
  order_status: OrderStatus;
  customer_code: string;
  customer_name: string;
  product_code: string;
  product_name: string;
  order_item_quantity: number;
  order_line_no: number;
  operation_count: number;
  assigned_operation_count: number;
  unassigned_mandatory_count: number;
  route_summary: string | null;
  schedule_start: string | null;
  schedule_end: string | null;
  accepted_quantity: number;
  pending_quantity: number;
  is_delayed: boolean;
  is_overdue: boolean;
  created_at: string;
  created_by: string | null;
}

export interface RouteSnapshot {
  seq: number;
  process: string;
  mandatory: boolean;
  input: OperationInput;
  qty: number | null;
  status: OperationStatus;
  machine: string | null;
  instructions: string | null;
}

export interface JobOperationRow {
  id: string;
  production_job_id: string;
  process_id: string;
  process_code: string;
  process_name: string;
  operation_sequence: number;
  is_mandatory: boolean;
  input_source: OperationInput;
  planned_quantity: number | null;
  planned_start_at: string | null;
  planned_end_at: string | null;
  accepted_quantity: number;
  status: OperationStatus;
  instructions: string | null;
  assignment_id: string | null;
  machine_id: string | null;
  machine_code: string | null;
  machine_name: string | null;
  machine_status: string | null;
  operator_id: string | null;
  operator_name: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  assignment_status: AssignmentStatus | null;
  allow_overlap: boolean | null;
  job_number: string;
  job_status: JobStatus;
  sequence_issue: boolean;
}

export interface ScheduleRow {
  id: string;
  job_operation_id: string;
  machine_id: string;
  operator_id: string | null;
  scheduled_start_at: string;
  scheduled_end_at: string;
  assignment_status: AssignmentStatus;
  allow_overlap: boolean;
  overlap_reason: string | null;
  remarks: string | null;
  machine_code: string;
  machine_name: string;
  machine_status: string;
  operator_name: string | null;
  operation_sequence: number;
  operation_status: OperationStatus;
  operation_quantity: number | null;
  instructions: string | null;
  process_code: string;
  process_name: string;
  production_job_id: string;
  job_number: string;
  job_status: JobStatus;
  priority: JobPriority;
  planned_quantity: number;
  delivery_date: string | null;
  expected_completion_at: string | null;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  product_code: string;
  product_name: string;
  unit_code: string | null;
  order_number: string;
  customer_po_number: string;
  is_delayed: boolean;
  is_overdue: boolean;
  has_conflict: boolean;
  sequence_issue: boolean;
}

export interface ChangeLogRow {
  id: number;
  entity_type: string;
  entity_id: string;
  change_type: string;
  old_value: unknown;
  new_value: unknown;
  change_reason: string | null;
  changed_by_name: string | null;
  changed_at: string;
}

export interface MachineOption {
  id: string;
  machine_code: string;
  machine_name: string;
  process_id: string | null;
  current_status: string;
  default_operator_id: string | null;
}
export interface OperatorOption {
  id: string;
  employee_id: string;
  employee_name: string;
  assigned_machine_id: string | null;
}

export interface ActionResult<T = unknown> {
  ok: boolean;
  error?: string;
  data?: T;
}
