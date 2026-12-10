import type { JobPriority } from "@/lib/planning/types";

export type FgStockStatus = "available" | "reserved" | "loading" | "dispatched" | "quality_hold" | "damaged" | "returned_pending";
export type DispatchStatus = "draft" | "approved" | "loading" | "partially_dispatched" | "dispatched" | "closed" | "cancelled";
export type LoadingStatus = "pending" | "in_progress" | "completed" | "dispatched" | "cancelled";
export type DocType = "delivery_challan" | "tax_invoice" | "eway_bill" | "lorry_receipt" | "transport_copy" | "packing_list" | "other";

interface Spec { ply: string | null; length: string | null; width: string | null; height: string | null; dimension_unit?: string | null; board_spec?: string | null }

export interface FgReceiptRow extends Spec {
  id: string; receipt_number: string; receipt_status: "pending_approval" | "received" | "rejected"; production_job_id: string; job_number: string;
  order_number: string; customer_name: string; product_code: string; product_name: string; item_type: string | null;
  production_quantity: number; accepted_quantity: number; rejected_quantity: number; receivable_quantity: number; receivable_now: number;
  quality_approved_quantity: number | null; hold_quantity: number | null; received_quantity: number | null; location_code: string | null;
  received_at: string | null; approved_by_name: string | null; received_by_name: string | null; rejection_reason: string | null; remarks: string | null;
  is_auto: boolean; created_at: string; final_process_name: string;
}

export interface FgLotRow extends Spec {
  fg_receipt_id: string; receipt_number: string; received_at: string; received_quantity: number; production_job_id: string; sales_order_id: string;
  order_item_id: string; job_number: string; order_number: string; customer_code: string; customer_name: string; product_code: string; product_name: string;
  item_type: string | null; available: number; reserved: number; loading: number; dispatched: number; quality_hold: number; damaged: number;
  returned_pending: number; on_hand: number; locations: string | null; age_days: number;
}

export interface FgStockRow extends Spec {
  fg_receipt_id: string; storage_location_id: string; stock_status: FgStockStatus; dispatch_item_id: string | null; quantity: number;
  receipt_number: string; location_code: string; location_name: string; dispatch_number: string | null; dispatch_order_id: string | null;
  job_number: string; order_number: string; customer_name: string; product_code: string; product_name: string; age_days: number;
}

export interface LedgerRow {
  id: number; transaction_number: string; transaction_type: string; stock_status: FgStockStatus; quantity: number; transaction_date: string;
  receipt_number: string; job_number: string; order_number: string; customer_name: string; product_code: string; product_name: string;
  location_code: string; dispatch_number: string | null; loading_number: string | null; vehicle_number: string | null; return_number: string | null;
  created_by_name: string | null; approved_by_name: string | null; remarks: string | null;
}

export interface OrderItemDispatchRow extends Spec {
  order_item_id: string; sales_order_id: string; line_no: number; order_number: string; customer_po_number: string; order_status: string;
  customer_id: string; customer_code: string; customer_name: string; product_code: string; product_name: string; item_type: string | null;
  delivery_date: string | null; ordered_quantity: number; production_completed: number; fg_received: number; fg_available: number;
  fg_quality_hold: number; reserved: number; loaded: number; dispatched: number; pending_dispatch: number; overdue_quantity: number;
  dispatch_state: "not_dispatched" | "partially_dispatched" | "dispatched";
}

export interface DispatchOrderRow {
  id: string; dispatch_number: string; customer_id: string; customer_name: string; sales_order_id: string; order_number: string; customer_po_number: string | null;
  planned_dispatch_date: string; dispatch_date: string | null; delivery_address: string | null; contact_person: string | null; contact_number: string | null;
  transporter_id: string | null; transporter_name: string | null; priority: JobPriority; status: DispatchStatus; approval_status: string;
  approved_by_name: string | null; approved_at: string | null; remarks: string | null; cancelled_reason: string | null; created_by_name: string | null; created_at: string;
  item_count: number; planned_quantity: number; reserved_quantity: number; loaded_quantity: number; dispatched_quantity: number; vehicles: string | null; document_count: number;
}

export interface DispatchItemRow extends Spec {
  id: string; dispatch_order_id: string; line_no: number; order_item_id: string; production_job_id: string | null; planned_quantity: number;
  excess_approved: boolean; excess_reason: string | null; remarks: string | null; dispatch_number: string; dispatch_status: DispatchStatus;
  order_number: string; customer_name: string; product_code: string; product_name: string; item_type: string | null; ordered_quantity: number;
  previously_dispatched: number; order_pending: number; available_quantity: number; reserved_quantity: number; loaded_quantity: number;
  dispatched_quantity: number; balance_quantity: number; preferred_job_number: string | null; reserved_locations: string | null; delivery_date: string | null;
}

export interface LoadingSessionRow {
  id: string; loading_number: string; vehicle_id: string; vehicle_number: string; vehicle_type: string | null; capacity: number | null; capacity_unit: string | null;
  transporter_id: string | null; transporter_name: string | null; driver_name: string | null; driver_mobile: string | null; supervisor_id: string | null;
  supervisor_name: string | null; loading_date: string; planned_start_at: string | null; planned_end_at: string | null; status: LoadingStatus;
  started_at: string | null; completed_at: string | null; dispatched_at: string | null; confirmed_by_name: string | null; variance_reason: string | null;
  remarks: string | null; cancel_reason: string | null; planned_quantity: number; loading_quantity: number; dispatched_quantity: number; dispatched_gross: number;
  dispatch_numbers: string | null; customers: string | null; order_count: number;
}

export interface PlanItemRow extends Spec {
  id: string; loading_session_id: string; dispatch_item_id: string; planned_quantity: number; dispatch_order_id: string; dispatch_number: string;
  order_number: string; customer_name: string; product_code: string; product_name: string; line_no: number; reserved_quantity: number;
  loaded_quantity: number; dispatched_quantity: number; pending_quantity: number; batch_count: number; jobs: string | null; reserved_locations: string | null;
}

export interface LoadingItemRow {
  id: string; plan_item_id: string; dispatch_item_id: string; quantity: number; batch_no: number; remarks: string | null; created_at: string;
  created_by_name: string | null; receipt_number: string; job_number: string; location_code: string; dispatch_number: string; line_no: number;
}

export interface DispatchDocRow {
  id: string; dispatch_order_id: string; loading_session_id: string | null; document_type: DocType; document_number: string; document_date: string;
  validity_date: string | null; storage_path: string | null; file_name: string | null; mime_type: string | null; remarks: string | null;
  uploaded_by_name: string | null; uploaded_at: string;
}

export interface ReturnRow {
  id: string; return_number: string; return_type: "customer_return" | "dispatch_reversal"; customer_name: string; loading_session_id: string;
  loading_number: string; vehicle_number: string; return_date: string; reason: string; status: "pending_inspection" | "inspected";
  original_transaction_number: string | null; quantity: number; good_quantity: number; damaged_quantity: number; created_by_name: string | null; created_at: string;
}

export interface ReturnItemRow {
  id: string; return_id: string; return_number: string; dispatch_number: string; receipt_number: string; job_number: string; location_code: string;
  product_code: string; product_name: string; quantity: number; good_quantity: number; damaged_quantity: number; pending_inspection: number;
  inspection_remarks: string | null; inspected_by_name: string | null;
}

export interface DispatchKpis {
  pending_dispatch_orders: number; awaiting_approval: number; ready_for_dispatch: number; vehicles_loading: number; vehicles_waiting: number;
  dispatched_today: number; qty_dispatched_today: number; pending_order_qty: number; overdue_order_qty: number; fg_available: number;
  fg_reserved: number; fg_loading: number; fg_quality_hold: number; fg_damaged: number; fg_returned_pending: number; fg_dispatched_total: number;
  fg_received_today: number; pending_fg_approvals: number; returns_pending_inspection: number;
}
