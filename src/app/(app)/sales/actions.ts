"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

/** Every sales write is a database command: permissions, validation, approval limits and history are enforced there. */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>, paths: string[] = S): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/duplicate key.*customer_po/i.test(msg)) msg = "This customer already has an order with the same PO number.";
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) msg = "Could not reach the server. Nothing was saved twice — try again.";
    msg = msg.replace(/\s*\((orders|sales|quotations|pricing|customers|products|receipts|credit_notes)\.[a-z_]+\)\.?$/, ".");
    return { ok: false, error: msg };
  }
  for (const p of paths) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}
const S = ["/sales", "/planning", "/dashboard"];
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));
const nz = (v: unknown) => (v === "" || v === undefined ? null : v);

// customers
export async function saveCustomer(id: string | null, p: Record<string, unknown>) { return rpc<string>("save_customer", { p_id: id, p }); }
export async function setCustomerStatus(id: string, status: string, reason?: string) {
  return rpc("set_customer_status", { p_id: id, p_status: status, p_reason: nz(reason) });
}

// products and specifications
export async function saveProductSpec(p: Record<string, unknown>) { return rpc<{ product_id: string; revision_id: string; revision_no: number }>("save_product_spec", { p }); }
export async function activateSpecRevision(id: string) { return rpc("activate_spec_revision", { p_revision_id: id }); }
export async function deleteSpecDraft(id: string) { return rpc("delete_spec_draft", { p_revision_id: id }); }

// pricing
export async function priceContext(customerId: string, productId: string) {
  return rpc<{ agreement: { min_quantity: number; rate: number; effective_from: string; effective_to: string | null }[];
    last_quoted: { rate: number; final_rate: number; discount_pct: number; date: string; number: string; status: string; quantity: number } | null;
    last_ordered: { rate: number; discount_pct: number; date: string; number: string; quantity: number } | null }>("price_context", { p_customer: customerId, p_product: productId }, []);
}
export async function savePriceAgreement(p: Record<string, unknown>) { return rpc<number>("save_price_agreement", { p }); }
export async function cancelPriceAgreement(id: string, reason?: string) { return rpc("cancel_price_agreement", { p_id: id, p_reason: nz(reason) }); }

// quotations
export async function saveQuotation(id: string | null, header: Record<string, unknown>, items: Record<string, unknown>[]) {
  return rpc<string>("save_quotation", { p_id: id, p_header: clean(header), p_items: items.map(clean) });
}
export async function quotationAction(id: string, action: string, p: Record<string, unknown> = {}) {
  return rpc("quotation_action", { p_id: id, p_action: action, p: clean(p) });
}
export async function reviseQuotation(id: string, reason?: string) { return rpc<string>("revise_quotation", { p_id: id, p_reason: nz(reason) }); }
export async function expireQuotations() { return rpc<number>("expire_quotations", {}, []); }
export async function convertQuotation(id: string, header: Record<string, unknown>) {
  return rpc<string>("convert_quotation_to_order", { p_quotation: id, p_header: clean(header) });
}

// sales orders
export async function saveOrder(id: string | null, header: Record<string, unknown>, items: Record<string, unknown>[], reason?: string) {
  return rpc<string>("save_sales_order", { p_order_id: id, p_header: header, p_items: items, p_reason: nz(reason) });
}
export async function submitOrder(id: string) { return rpc("submit_sales_order", { p_order: id }); }
export async function approveOrder(id: string, p: Record<string, unknown>) { return rpc("approve_sales_order", { p_order: id, p: clean(p) }); }
export async function rejectOrder(id: string, reason?: string) { return rpc("reject_sales_order", { p_order: id, p_reason: nz(reason) }); }
export async function cancelOrder(id: string, reason?: string) { return rpc("set_order_status", { p_order_id: id, p_status: "cancelled", p_reason: nz(reason) }); }
export async function cancelItemQuantity(itemId: string, quantity: number, reason?: string) {
  return rpc("cancel_order_item_quantity", { p_item: itemId, p_quantity: quantity, p_reason: nz(reason) });
}
export async function closeOrder(id: string, reason?: string) { return rpc("close_sales_order", { p_order: id, p_reason: nz(reason) }); }

// money
export async function recordReceipt(p: Record<string, unknown>) { return rpc<string>("record_customer_receipt", { p: clean(p) }); }
export async function cancelReceipt(id: string, reason?: string) { return rpc("cancel_customer_receipt", { p_id: id, p_reason: nz(reason) }); }
export async function createCreditNote(p: Record<string, unknown>) { return rpc<string>("create_credit_note", { p: clean(p) }); }
export async function creditNoteAction(id: string, action: string, reason?: string) {
  return rpc("credit_note_action", { p_id: id, p_action: action, p_reason: nz(reason) });
}

// returns
export async function inspectReturn(itemId: string, p: Record<string, unknown>) {
  return rpc("inspect_return", { p_return_item_id: itemId, p }, [...S, "/dispatch", "/fg"]);
}

// communication and settings
export async function logCommunication(p: Record<string, unknown>) { return rpc<string>("log_communication", { p: clean(p) }); }
export async function saveMessageTemplate(id: string, p: Record<string, unknown>) { return rpc<string>("save_message_template", { p_id: id, p }); }
export async function saveSalesSettings(p: Record<string, unknown>) { return rpc("save_sales_settings", { p }); }

// form-style wrappers (used with FormButton, which sends one object)
export async function setCustomerStatusForm(v: Record<string, unknown>) { return setCustomerStatus(String(v.customer_id), String(v.status), v.reason as string | undefined); }
export async function cancelItemQuantityForm(v: Record<string, unknown>) { return cancelItemQuantity(String(v.item_id), Number(v.quantity), v.reason as string | undefined); }
export async function logCommunicationForm(v: Record<string, unknown>) { return logCommunication(v); }
export async function quotationStep(id: string, action: string, key: string | null, text?: string) {
  return quotationAction(id, action, key ? { [key]: text ?? null } : {});
}
export async function quotationForm(v: Record<string, unknown>) {
  const { quotation_id, action, ...p } = v;
  return quotationAction(String(quotation_id), String(action), p);
}
export async function reviseQuotationForm(v: Record<string, unknown>) { return reviseQuotation(String(v.quotation_id), v.reason as string | undefined); }
export async function convertQuotationForm(v: Record<string, unknown>) { const { quotation_id, ...h } = v; return convertQuotation(String(quotation_id), h); }
export async function approveOrderForm(v: Record<string, unknown>) { const { order_id, ...p } = v; return approveOrder(String(order_id), p); }
export async function creditNoteStep(id: string, action: string, reason?: string) { return creditNoteAction(id, action, reason); }

// product artwork (the file itself is uploaded by the browser straight into the private storage bucket)
export async function registerArtwork(p: Record<string, unknown>) { return rpc<string>("register_product_artwork", { p }, ["/sales", "/planning"]); }
export async function artworkAction(id: string, action: string, p: Record<string, unknown> = {}) {
  return rpc("artwork_action", { p_id: id, p_action: action, p: clean(p) }, ["/sales", "/planning"]);
}
export async function artworkForm(v: Record<string, unknown>) { const { artwork_id, action, ...p } = v; return artworkAction(String(artwork_id), String(action), p); }
