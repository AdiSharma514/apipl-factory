/** Labels, number formats and row types for management analytics. */

export const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
export const fmtQty = (v: unknown) => { const n = num(v); return n === null ? "—" : new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n); };
export const fmtPct = (v: unknown, d = 1) => { const n = num(v); return n === null ? "—" : `${n.toFixed(d)}%`; };
export const fmtHours = (min: unknown) => { const n = num(min); return n === null ? "—" : `${(n / 60).toFixed(1)} h`; };
export const fmtInr = (v: unknown, d = 2) => {
  const n = num(v);
  return n === null ? "—" : `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n)}`;
};
export const fmtCompact = (v: unknown) => {
  const n = num(v);
  if (n === null) return "—";
  const a = Math.abs(n);
  if (a >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${(n / 1e5).toFixed(2)} L`;
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n);
};

export const downtimeCategoryLabels: Record<string, string> = {
  mechanical: "Mechanical", electrical: "Electrical", pneumatic: "Pneumatic", hydraulic: "Hydraulic", raw_material: "Raw material",
  operator: "Operator", quality: "Quality", changeover: "Changeover", other: "Other",
};
export const downtimeKindLabels: Record<string, string> = { breakdown: "Breakdown", maintenance: "Maintenance", other: "Other stoppage" };

export const rejectionReasonLabels: Record<string, string> = {
  printing_defect: "Printing defect", dimension_mismatch: "Dimension mismatch", board_damage: "Board damage", pasting_defect: "Pasting defect",
  stitching_defect: "Stitching defect", die_cutting_defect: "Die-cutting defect", material_defect: "Material defect", other: "Other",
  unclassified: "Not classified",
};

export const materialCategoryLabels: Record<string, string> = {
  kraft_paper: "Kraft paper", printing_ink: "Printing ink", stitching_wire: "Stitching wire", starch: "Starch", gum: "Gum",
  caustic_soda: "Caustic soda", borax: "Borax", other_consumable: "Other consumables",
};

export const costGroupLabels: Record<string, string> = { raw_material: "Raw material", conversion: "Conversion", overhead: "Factory overheads", other: "Other costs" };
export const costMethodLabels: Record<string, string> = {
  material_consumption: "Material consumed (actual) / rate (estimate)",
  per_box: "Rate × boxes",
  per_sqm_board: "Rate × m² board",
  per_kg_paper: "Rate × kg paper",
  per_machine_hour: "Rate × machine hours",
  per_job: "Fixed per job",
  percent_of_material: "% of material cost",
  expense_allocation: "Approved expenses shared by running hours (rate per machine hour as fallback)",
};

export const alertStatusMeta: Record<string, { label: string; variant: "breakdown" | "pending" | "maintenance" | "running" | "outline" }> = {
  open: { label: "Open", variant: "breakdown" },
  acknowledged: { label: "Acknowledged", variant: "pending" },
  in_progress: { label: "In progress", variant: "maintenance" },
  resolved: { label: "Resolved", variant: "running" },
  dismissed: { label: "Dismissed", variant: "outline" },
};
export const severityMeta: Record<string, { label: string; variant: "breakdown" | "pending" | "maintenance" }> = {
  critical: { label: "Critical", variant: "breakdown" },
  warning: { label: "Warning", variant: "pending" },
  info: { label: "Info", variant: "maintenance" },
};

export const bottleneckStatusMeta: Record<string, { label: string; variant: "running" | "pending" | "breakdown" | "changeover" }> = {
  normal: { label: "Normal", variant: "running" },
  high_wip: { label: "High WIP", variant: "pending" },
  delayed: { label: "Delayed", variant: "changeover" },
  high_wip_delayed: { label: "High WIP · Delayed", variant: "breakdown" },
};

export const layerNames: Record<number, string> = { 1: "Top liner", 2: "B-flute", 3: "Middle liner", 4: "A-flute", 5: "Bottom liner" };

// ---- row types (database function results) --------------------------------
export interface ControlTower {
  from: string; to: string; generated_at: string;
  production?: { planned: number; gross: number; accepted: number; rejected: number; rework: number; finished_output: number; achievement_pct: number | null; rejection_pct: number | null };
  machines?: { active: number; running: number; idle: number; breakdown: number; availability_pct: number | null; operating_hours: number; downtime_minutes: number; breakdowns: number; avg_downtime_minutes: number | null };
  wip?: { total: number };
  inventory?: { fg_available: number; fg_reserved: number; loading: number; quality_hold: number; dispatched_in_period: number };
  dispatch?: { pending_dispatch_orders: number; delayed_dispatch_orders: number; trips_in_period: number; loading_now: number };
  orders?: { active_orders: number; active_jobs: number; delayed_jobs: number; overdue_deliveries: number };
}
export interface SummaryRow { period_start: string; period_end: string; planned: number; gross: number; accepted: number; rejected: number; rework: number; finished_output: number; entries: number; achievement_pct: number | null; rejection_pct: number | null }
export interface FactRow {
  entry_date: string; machine_id: string; machine_code: string; machine_name: string; process_id: string; process_code: string; process_name: string;
  shift_id: string | null; shift_code: string | null; customer_id: string; customer_code: string; customer_name: string;
  product_id: string | null; product_code: string; product_name: string; production_job_id: string; job_number: string; is_final_operation: boolean;
  entries: number; gross: number; accepted: number; rejected: number; rework: number;
}
export interface MachinePerfRow {
  machine_id: string; machine_code: string; machine_name: string; process_id: string | null; process_name: string | null; machine_type: string | null;
  window_minutes: number; planned_minutes: number; operating_minutes: number; no_work_minutes: number; waiting_minutes: number; changeover_minutes: number;
  stopped_minutes: number; breakdown_minutes: number; maintenance_minutes: number; breakdown_count: number; downtime_minutes: number;
  planned_quantity: number; gross: number; accepted: number; rejected: number; rework: number; active_jobs: number;
  availability_pct: number | null; quality_pct: number | null; ideal_rate_per_hour: number | null; ideal_cycle_seconds: number | null;
  performance_pct: number | null; oee_pct: number | null; oee_note: string | null; rate_per_hour: number | null; target_rate_per_hour: number | null;
  rate_vs_target_pct: number | null; target_availability_pct: number; target_performance_pct: number; target_quality_pct: number; target_oee_pct: number;
}
export interface DowntimeEvent {
  downtime_id: string; downtime_number: string; machine_id: string; machine_code: string; machine_name: string; process_id: string | null; process_name: string | null;
  kind: string; category: string | null; reason: string; resolution: string | null; started_at: string; ended_at: string | null; is_open: boolean;
  total_minutes: number; minutes_in_period: number; shift_id: string | null; shift_code: string | null; shift_date: string | null;
  production_job_id: string | null; job_number: string | null; reported_by_name: string | null;
}
export interface JobProgressRow {
  production_job_id: string; job_number: string; status: string; priority: string; order_number: string; customer_id: string; customer_name: string;
  product_id: string | null; product_code: string; product_name: string; planned_quantity: number; accepted_quantity: number; rejected_quantity: number;
  rework_quantity: number; current_operation: string; current_process_id: string | null; completion_pct: number; planned_start_at: string | null;
  expected_completion_at: string | null; delivery_date: string | null; actual_start_at: string | null; actual_completion_at: string | null;
  delay_days: number; is_delayed: boolean; accepted_in_period: number;
}
export interface BottleneckRow {
  process_id: string; process_code: string; process_name: string; sequence_no: number; wip_waiting: number; wip_ready: number; wip_total: number;
  jobs_waiting: number; avg_current_wait_hours: number | null; max_current_wait_hours: number | null; avg_wait_hours: number | null;
  avg_processing_hours: number | null; ops_completed: number; machines: number; availability_pct: number | null; rate_per_hour: number | null;
  delayed_operations: number; waiting_assignment: number; waiting_material: number; waiting_quality: number; status: string; status_reason: string;
}
export interface CustomerRow {
  customer_id: string; customer_code: string; customer_name: string; orders_in_period: number; ordered_quantity: number; production_quantity: number;
  gross: number; rejected: number; rejection_pct: number | null; dispatched_quantity: number; pending_order_quantity: number; open_orders: number;
  overdue_orders: number; overdue_quantity: number; avg_lead_time_days: number | null; items_due: number; items_on_time: number; on_time_pct: number | null;
}
export interface FulfilmentRow {
  order_item_id: string; sales_order_id: string; order_number: string; customer_po_number: string; order_date: string; customer_id: string; customer_name: string;
  product_id: string | null; product_code: string; product_name: string; delivery_date: string | null; ordered_quantity: number; produced_quantity: number;
  fg_received: number; fg_available: number; reserved: number; loaded: number; dispatched: number; pending_dispatch: number; fulfilment_pct: number;
  fulfilment_state: string; stage: string; is_overdue: boolean; days_overdue: number;
}
export interface TripRow {
  loading_session_id: string; loading_number: string; vehicle_id: string; vehicle_number: string; vehicle_type: string | null; transporter_id: string | null;
  transporter_name: string | null; supervisor_name: string | null; confirmed_by_name: string | null; loading_date: string; planned_quantity: number;
  loaded_quantity: number; dispatched_quantity: number; started_at: string | null; completed_at: string | null; dispatched_at: string;
  loading_minutes: number | null; wait_minutes: number | null; is_delayed_loading: boolean; capacity: number | null; capacity_unit: string | null;
  capacity_kg: number | null; loaded_weight_kg: number | null; utilisation_pct: number | null; customers: string | null; dispatch_numbers: string | null;
}
export interface MaterialUsageRow {
  material_id: string; material_code: string; material_name: string; category: string; gsm: number | null; bf: number | null; paper_grade: string | null;
  customer_id: string | null; customer_name: string | null; product_id: string | null; product_code: string | null; production_job_id: string | null;
  job_number: string | null; machine_id: string | null; machine_code: string | null; layer_position: number | null; unit_code: string | null;
  received: number; issued: number; returned: number; consumed: number; wastage: number; adjusted: number; cost: number | null;
}
export interface PaperRow {
  production_job_id: string; job_number: string; customer_id: string; customer_name: string; product_code: string; product_name: string; ply: number | null;
  deckle_mm: number | null; cut_mm: number | null; board_gsm: number | null; kg_per_box: number | null; corrugation_output: number;
  theoretical_kg: number | null; actual_kg: number | null; actual_wastage_kg: number | null; wastage_pct: number | null; planned_estimate_kg: number | null;
  theoretical_layers: { position: number; name: string; gsm: number; kg: number }[] | null; actual_layers: { position: number | null; name: string; kg: number }[];
  status: string; note: string;
}
export interface AlertRow {
  id: string; alert_number: string; alert_type: string; type_label: string; severity: string; title: string; description: string | null; status: string;
  machine_code: string | null; process_name: string | null; job_number: string | null; dispatch_number: string | null; loading_number: string | null;
  related_label: string | null; link: string | null; metric_value: number | null; threshold: number | null; triggered_at: string; last_seen_at: string;
  assigned_to: string | null; assigned_to_name: string | null; acknowledged_by_name: string | null; acknowledged_at: string | null;
  resolution_notes: string | null; resolved_by_name: string | null; resolved_at: string | null; auto_resolved: boolean; age_hours: number;
}
