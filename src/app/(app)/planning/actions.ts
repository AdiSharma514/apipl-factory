"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult, JobPriority, JobStatus, OrderStatus } from "@/lib/planning/types";

/**
 * Every planning write goes through a database command function. The database
 * checks permissions, validates business rules and logs the change; these
 * actions only forward the call and refresh the affected screens.
 */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/duplicate key.*customer_po/i.test(msg)) msg = "This customer already has an order with the same PO number.";
    msg = msg.replace(/\s*\((orders|planning|machine_allocation)\.[a-z_]+\)\.?$/, ".");
    return { ok: false, error: msg };
  }
  revalidatePath("/planning", "layout");
  revalidatePath("/dashboard");
  return { ok: true, data: data as T };
}

const nz = (v: unknown) => (v === "" || v === undefined ? null : v);

// ----- Orders ---------------------------------------------------------------
export async function saveSalesOrder(orderId: string | null, header: Record<string, unknown>, items: Record<string, unknown>[], reason?: string) {
  return rpc<string>("save_sales_order", { p_order_id: orderId, p_header: header, p_items: items, p_reason: nz(reason) });
}

export async function setOrderStatus(orderId: string, status: OrderStatus, reason?: string) {
  return rpc("set_order_status", { p_order_id: orderId, p_status: status, p_reason: nz(reason) });
}

// ----- Jobs -----------------------------------------------------------------
export async function createProductionJobs(orderItemId: string, jobs: Record<string, unknown>[], sourceJobId?: string | null, exceptionReason?: string) {
  return rpc<string[]>("create_production_jobs", {
    p_order_item_id: orderItemId,
    p_jobs: jobs,
    p_source_job_id: nz(sourceJobId),
    p_exception_reason: nz(exceptionReason),
  });
}

export async function updateProductionJob(jobId: string, changes: { planned_quantity?: number; priority?: JobPriority; planned_start_at?: string | null; expected_completion_at?: string | null; delivery_date?: string | null; remarks?: string | null }, reason?: string, exceptionReason?: string) {
  return rpc("update_production_job", { p_job_id: jobId, p_changes: changes, p_reason: nz(reason), p_exception_reason: nz(exceptionReason) });
}

export async function setJobStatus(jobId: string, status: JobStatus, reason?: string) {
  return rpc("set_job_status", { p_job_id: jobId, p_status: status, p_reason: nz(reason) });
}

export async function saveJobRoute(jobId: string, operations: Record<string, unknown>[], reason?: string) {
  return rpc("save_job_route", { p_job_id: jobId, p_operations: operations, p_reason: nz(reason) });
}

// ----- Scheduling -----------------------------------------------------------
export async function assignOperation(input: {
  operationId: string; machineId: string; operatorId?: string | null; start: string; end: string;
  allowOverlap?: boolean; overlapReason?: string; remarks?: string;
}) {
  return rpc<string>("assign_operation", {
    p_operation_id: input.operationId, p_machine_id: input.machineId, p_operator_id: nz(input.operatorId),
    p_start: input.start, p_end: input.end, p_allow_overlap: !!input.allowOverlap,
    p_overlap_reason: nz(input.overlapReason), p_remarks: nz(input.remarks),
  });
}

export async function rescheduleAssignment(input: {
  assignmentId: string; start: string; end: string; reason: string; operatorId?: string | null; allowOverlap?: boolean; overlapReason?: string;
}) {
  return rpc("reschedule_assignment", {
    p_assignment_id: input.assignmentId, p_start: input.start, p_end: input.end, p_reason: input.reason,
    p_operator_id: nz(input.operatorId), p_allow_overlap: input.allowOverlap ?? null, p_overlap_reason: nz(input.overlapReason),
  });
}

export async function reassignOperation(input: {
  assignmentId: string; machineId: string; operatorId?: string | null; start: string; end: string; reason: string;
  allowOverlap?: boolean; overlapReason?: string;
}) {
  return rpc<string>("reassign_operation", {
    p_assignment_id: input.assignmentId, p_machine_id: input.machineId, p_operator_id: nz(input.operatorId),
    p_start: input.start, p_end: input.end, p_reason: input.reason, p_allow_overlap: !!input.allowOverlap, p_overlap_reason: nz(input.overlapReason),
  });
}

export async function unassignOperation(assignmentId: string, reason: string) {
  return rpc("unassign_operation", { p_assignment_id: assignmentId, p_reason: reason });
}
