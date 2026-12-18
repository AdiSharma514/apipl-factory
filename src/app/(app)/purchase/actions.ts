"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; hint?: string };

/** Every write is a database command: permissions, validation, stock and history are enforced there. */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>, paths: string[]): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) msg = "Could not reach the server. Nothing was saved twice — try again.";
    return { ok: false, error: msg, hint: error.hint || undefined };
  }
  for (const p of paths) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));
const P = ["/purchase", "/materials", "/dashboard"];
const M = ["/materials", "/dashboard", "/analytics"];

// suppliers
export async function saveSupplier(id: string | null, v: Record<string, unknown>) { return rpc<string>("save_supplier", { p_id: id, p: clean(v) }, P); }
export async function recordSupplierPayment(v: Record<string, unknown>) { return rpc<string>("record_supplier_payment", { p: clean(v) }, P); }
export async function cancelSupplierPayment(id: string, reason?: string) { return rpc("cancel_supplier_payment", { p_id: id, p_reason: reason ?? null }, P); }

// indents
export async function saveIndent(id: string | null, header: Record<string, unknown>, items: Record<string, unknown>[]) {
  return rpc<string>("save_indent", { p_id: id, p: clean(header), p_items: items.map(clean) }, P);
}
export async function indentAction(id: string, action: string, remarks?: string) {
  return rpc("indent_action", { p_id: id, p_action: action, p_remarks: remarks || null }, P);
}

// purchase orders
export async function savePurchaseOrder(id: string | null, header: Record<string, unknown>, items: Record<string, unknown>[], reason?: string) {
  return rpc<string>("save_purchase_order", { p_id: id, p: clean(header), p_items: items.map(clean), p_reason: reason || null }, P);
}
export async function poAction(id: string, action: string, remarks?: string) {
  return rpc("po_action", { p_id: id, p_action: action, p_remarks: remarks || null }, P);
}
export async function approveExcessReceipt(poItemId: string, extra: number, reason: string) {
  return rpc("approve_excess_receipt", { p_po_item_id: poItemId, p_extra_qty: extra, p_reason: reason }, P);
}

// goods receipts
export async function saveGrn(id: string | null, header: Record<string, unknown>, items: Record<string, unknown>[]) {
  return rpc<string>("save_grn", { p_id: id, p: clean(header), p_items: items }, P);
}
export async function receiveGrn(id: string) { return rpc("receive_grn", { p_id: id }, P); }
export async function inspectGrn(id: string, v: Record<string, unknown>) { return rpc("inspect_grn", { p_id: id, p: v }, P); }
export async function cancelGrn(id: string, reason?: string) { return rpc("cancel_grn", { p_id: id, p_reason: reason ?? null }, P); }

// inventory
export async function saveMaterialCategory(id: string | null, v: Record<string, unknown>) { return rpc<string>("save_material_category", { p_id: id, p: v }, M); }
export async function saveRmLocation(id: string | null, v: Record<string, unknown>) { return rpc<string>("save_rm_location", { p_id: id, p: clean(v) }, M); }
export async function setLotQuality(lotId: string, status: string, reason?: string) {
  return rpc("set_lot_quality", { p_lot_id: lotId, p_status: status, p_reason: reason || null }, M);
}
export async function reserveMaterial(v: Record<string, unknown>) { return rpc<{ reservation_number: string }[]>("reserve_material", { p: v }, M); }
export async function releaseReservation(id: string, reason?: string) { return rpc("release_reservation", { p_reservation_id: id, p_reason: reason || null }, M); }
export async function issueMaterial(v: Record<string, unknown>) { return rpc<string>("issue_material", { p: v }, M); }
export async function confirmIssueReceipt(id: string, receivedBy?: string) {
  return rpc("confirm_issue_receipt", { p_issue_id: id, p_received_by_name: receivedBy || null }, M);
}
export async function recordMaterialReturn(v: Record<string, unknown>) { return rpc<string>("record_material_return", { p: v }, M); }
export async function stockInward(p: Record<string, unknown>) { return rpc<{ id: string; lot_number: string; material_id: string; material_name: string; material_created: boolean; supplier_created: boolean }>("stock_inward", { p }, M); }
export async function correctReelNumber(v: Record<string, unknown>) {
  return rpc("correct_reel_number", { p_lot_id: v.lot_id, p_new_number: v.new_number, p_reason: v.reason }, M);
}
export async function importOpeningReels(p: Record<string, unknown>) { return rpc<Record<string, unknown>>("import_opening_reels", { p }, M); }
export async function requestStockAdjustment(v: Record<string, unknown>) { return rpc<string>("request_stock_adjustment", { p: clean(v) }, M); }
export async function decideStockAdjustment(id: string, approve: boolean, remarks?: string) {
  return rpc("decide_stock_adjustment", { p_id: id, p_approve: approve, p_remarks: remarks || null }, M);
}
export async function jobMaterialRequirement(jobId: string) { return rpc<Record<string, unknown>>("job_material_requirement", { p_job_id: jobId }, []); }
