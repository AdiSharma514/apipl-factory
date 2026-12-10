"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ProductionResult } from "@/lib/production/types";

/**
 * Finished goods & dispatch writes are database commands (permission checks,
 * validation, stock locks and ledger rows all happen in the database). These
 * actions only forward the call, translate the error and refresh screens.
 */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<ProductionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) return { ok: false, network: true, error: "Could not reach the server. Nothing was saved twice — try again." };
    return { ok: false, error: msg, hint: error.hint || undefined };
  }
  for (const p of ["/fg", "/dispatch", "/dashboard", "/reports", "/wip"]) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));

// ---- FG ---------------------------------------------------------------------
export async function initiateFgReceipt(jobId: string, remarks: string, requestId: string) {
  return rpc<string>("initiate_fg_receipt", { p_job_id: jobId, p_remarks: remarks || null, p_client_request_id: requestId });
}
export async function approveFgReceipt(id: string, approved: number, hold: number, locationId: string, remarks: string) {
  return rpc("approve_fg_receipt", { p_receipt_id: id, p_approved_quantity: approved, p_hold_quantity: hold, p_location_id: locationId, p_remarks: remarks || null });
}
export async function rejectFgReceipt(id: string, reason: string) { return rpc("reject_fg_receipt", { p_receipt_id: id, p_reason: reason }); }
export async function holdStock(lot: string, loc: string, qty: number, reason: string, req: string) {
  return rpc("fg_hold_stock", { p_lot: lot, p_location_id: loc, p_quantity: qty, p_reason: reason, p_client_request_id: req });
}
export async function releaseHold(lot: string, loc: string, qty: number, to: "available" | "damaged", reason: string, req: string) {
  return rpc("fg_release_hold", { p_lot: lot, p_location_id: loc, p_quantity: qty, p_to_status: to, p_reason: reason, p_client_request_id: req });
}
export async function transferStock(input: Record<string, unknown>) { return rpc("transfer_fg_stock", { p_transfer: clean(input) }); }
export async function adjustStock(lot: string, loc: string, status: string, delta: number, reason: string, req: string) {
  return rpc("adjust_fg_stock", { p_lot: lot, p_location_id: loc, p_status: status, p_delta: delta, p_reason: reason, p_client_request_id: req });
}

// ---- Dispatch orders --------------------------------------------------------
export async function saveDispatchOrder(id: string | null, header: Record<string, unknown>, items: Record<string, unknown>[]) {
  return rpc<string>("save_dispatch_order", { p_id: id, p_header: clean(header), p_items: items.map(clean) });
}
export async function approveDispatchOrder(id: string, allowPartial: boolean, remarks?: string) {
  return rpc<{ shortage: number }>("approve_dispatch_order", { p_id: id, p_lines: null, p_allow_partial: allowPartial, p_remarks: remarks || null });
}
export async function reserveMore(id: string) { return rpc("reserve_dispatch_stock", { p_id: id, p_lines: null, p_allow_partial: true }); }
export async function releaseReservation(itemId: string, qty: number | null, reason: string) {
  return rpc("release_dispatch_reservation", { p_dispatch_item_id: itemId, p_quantity: qty, p_reason: reason });
}
export async function cancelDispatchOrder(id: string, reason: string) { return rpc("cancel_dispatch_order", { p_id: id, p_reason: reason }); }
export async function closeDispatchOrder(id: string, reason: string) { return rpc("close_dispatch_order", { p_id: id, p_reason: reason }); }
export async function rescheduleDispatch(id: string, date: string, reason: string) { return rpc("reschedule_dispatch", { p_id: id, p_date: date, p_reason: reason }); }
export async function registerDocument(doc: Record<string, unknown>) { return rpc<string>("register_dispatch_document", { p_doc: clean(doc) }); }
export async function deleteDocument(id: string) {
  const res = await rpc<string | null>("delete_dispatch_document", { p_document_id: id });
  if (res.ok && res.data) {
    const supabase = await createClient();
    await supabase.storage.from("dispatch-documents").remove([res.data]);
  }
  return res;
}
export async function documentUrl(path: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("dispatch-documents").createSignedUrl(path, 300);
  return error ? { ok: false, error: error.message } : { ok: true, url: data.signedUrl };
}

// ---- Vehicles & loading -----------------------------------------------------
export async function setVehicleStatus(id: string, status: string, reason?: string) {
  return rpc("set_vehicle_status", { p_vehicle_id: id, p_status: status, p_reason: reason || null });
}
export async function createLoadingSession(input: Record<string, unknown>) { return rpc<string>("create_loading_session", { p_session: input }); }
export async function updateLoadingPlan(id: string, items: { dispatch_item_id: string; planned_quantity: number }[]) {
  return rpc("update_loading_plan", { p_session_id: id, p_items: items });
}
export async function startLoading(id: string) { return rpc("start_loading", { p_session_id: id }); }
export async function recordLoading(input: Record<string, unknown>) {
  return rpc<{ planned: number; loaded: number; pending: number; reserved_left: number; vehicle_total: number; duplicate_request: boolean }>("record_loading", { p_entry: clean(input) });
}
export async function completeLoading(id: string, varianceReason?: string, remarks?: string) {
  return rpc<{ loaded: number; variance: string | null }>("complete_loading", { p_session_id: id, p_variance_reason: varianceReason || null, p_remarks: remarks || null });
}
export async function cancelLoading(id: string, reason: string) { return rpc("cancel_loading_session", { p_session_id: id, p_reason: reason }); }
export async function confirmDispatch(id: string, remarks?: string) {
  return rpc<{ already_dispatched: boolean; quantity: number; loading_number: string }>("confirm_dispatch", { p_session_id: id, p_remarks: remarks || null });
}

// ---- Returns ----------------------------------------------------------------
export async function receiveReturn(input: Record<string, unknown>) { return rpc<string>("receive_customer_return", { p_return: input }); }
export async function reverseDispatch(sessionId: string, reason: string, req: string) {
  return rpc<string>("reverse_dispatch", { p_session_id: sessionId, p_reason: reason, p_client_request_id: req });
}
export async function inspectReturnItem(id: string, good: number, damaged: number, remarks: string) {
  return rpc("inspect_return_item", { p_return_item_id: id, p_good: good, p_damaged: damaged, p_remarks: remarks || null });
}
