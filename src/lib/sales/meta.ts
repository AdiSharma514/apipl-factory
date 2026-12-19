import type { StatusMeta } from "@/lib/purchase/meta";
export { inr, qty, istDate, istDateTime, todayIst, indianStates, paymentModes } from "@/lib/purchase/meta";

/** Labels and badge colours for the sales module (shared by server pages and client forms). */
export const quotationStatus: StatusMeta = {
  draft: { label: "Draft", variant: "outline" },
  pending_approval: { label: "Pending approval", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  sent: { label: "Sent", variant: "navy" },
  under_negotiation: { label: "Under negotiation", variant: "changeover" },
  accepted: { label: "Accepted", variant: "running" },
  rejected: { label: "Rejected", variant: "breakdown" },
  expired: { label: "Expired", variant: "idle" },
  revised: { label: "Revised", variant: "idle" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};

/** Sales order stage, computed from the order quantities (v_sales_order_board.stage) */
export const orderStage: StatusMeta = {
  draft: { label: "Draft", variant: "outline" },
  pending_approval: { label: "Pending approval", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  production_planning: { label: "Production planning", variant: "purple" },
  in_production: { label: "In production", variant: "maintenance" },
  partially_ready: { label: "Partially ready", variant: "changeover" },
  ready_for_dispatch: { label: "Ready for dispatch", variant: "service" },
  partially_dispatched: { label: "Partially dispatched", variant: "navy" },
  fully_dispatched: { label: "Fully dispatched", variant: "running" },
  closed: { label: "Closed", variant: "idle" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const stageOrder = ["draft", "pending_approval", "approved", "production_planning", "in_production", "partially_ready", "ready_for_dispatch",
  "partially_dispatched", "fully_dispatched", "closed"] as const;

export const approvalStatus: StatusMeta = {
  not_submitted: { label: "Not submitted", variant: "outline" },
  pending: { label: "Waiting for approval", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  rejected: { label: "Sent back", variant: "breakdown" },
};
export const customerStatus: StatusMeta = {
  active: { label: "Active", variant: "running" },
  on_hold: { label: "On hold", variant: "pending" },
  inactive: { label: "Inactive", variant: "stopped" },
};
export const specStatus: StatusMeta = {
  draft: { label: "Draft", variant: "outline" },
  active: { label: "Current", variant: "running" },
  superseded: { label: "Superseded", variant: "idle" },
};
export const agreementStatus: StatusMeta = {
  active: { label: "Running", variant: "running" },
  superseded: { label: "Superseded", variant: "idle" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const creditNoteStatus: StatusMeta = {
  pending_approval: { label: "Waiting for approval", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const receiptStatus: StatusMeta = {
  recorded: { label: "Recorded", variant: "running" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};

export const itemCategories = [
  { value: "corrugated_box", label: "Corrugated box" }, { value: "corrugated_sheet", label: "Corrugated sheet" }, { value: "bottom_sheet", label: "Bottom sheet" },
  { value: "die_cut", label: "Die-cut item" }, { value: "custom", label: "Custom packaging" }, { value: "other", label: "Other" },
];
export const productTypes = [
  { value: "box", label: "Box" }, { value: "sheet", label: "Sheet" }, { value: "tray", label: "Tray" }, { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" }, { value: "other", label: "Other" },
];
export const boxTypes = ["RSC", "HSC", "FOL", "Die-cut", "Tray", "Telescopic", "Bliss", "Sleeve", "Partition", "Sheet"];
export const jointTypes = [
  { value: "", label: "None" }, { value: "stitching", label: "Stitching" }, { value: "pasting", label: "Pasting" }, { value: "stitching_pasting", label: "Stitching + pasting" },
];
export const customerCategories = ["Solar", "FMCG", "Food", "Pharma", "Electronics", "Auto parts", "Textile", "Agriculture", "E-commerce", "Trader", "Other"];
export const freightTerms = ["Ex-works", "FOR destination", "Freight paid by customer", "Freight extra at actuals", "Door delivery"];
export const commTypes: Record<string, string> = {
  quotation_sent: "Quotation sent", quotation_accepted: "Quotation accepted", order_confirmation: "Order confirmation", delivery_commitment: "Delivery commitment",
  dispatch_notification: "Dispatch notification", payment_followup: "Payment follow-up", remark: "Remark", call: "Phone call", meeting: "Meeting / visit",
};
export const channels: Record<string, string> = { email: "Email", whatsapp: "WhatsApp", phone: "Phone", visit: "Visit", letter: "Letter", other: "Other" };
export const returnConditions = [
  { value: "good", label: "Good" }, { value: "minor_damage", label: "Minor damage" }, { value: "damaged", label: "Damaged" }, { value: "wet", label: "Wet" },
  { value: "crushed", label: "Crushed" }, { value: "print_defect", label: "Print defect" }, { value: "other", label: "Other" },
];
export const layerLabels: Record<string, string> = {
  top_liner: "Top liner", flute: "Flute", bottom_liner: "Bottom liner", b_flute: "Flute (B)", middle_liner: "Middle liner", a_flute: "Flute (A)",
  c_flute: "Flute (C)", e_flute: "Flute (E)", inner_liner: "Inner liner", flute_1: "Flute 1", flute_2: "Flute 2", flute_3: "Flute 3", liner_2: "Liner 2", liner_3: "Liner 3",
};
export const layerPositions = (ply: number) =>
  ply === 3 ? ["top_liner", "flute", "bottom_liner"]
    : ply === 5 ? ["top_liner", "b_flute", "middle_liner", "a_flute", "bottom_liner"]
      : ["top_liner", "flute_1", "liner_2", "flute_2", "liner_3", "flute_3", "bottom_liner"];

export const r2 = (n: number) => Math.round(n * 100) / 100;
/** taxable value of a line: qty × rate less discount + freight share */
export const lineTaxable = (q: unknown, rate: unknown, disc: unknown, freight: unknown = 0) =>
  r2(Number(q || 0) * Number(rate || 0) * (1 - Number(disc || 0) / 100) + Number(freight || 0));
export const size = (r: Record<string, unknown>) => {
  const d = [r.length, r.width, r.height].filter((x) => x !== null && x !== undefined && x !== "" && Number(x) > 0).map((x) => Number(x));
  return d.length ? `${d.join(" × ")} ${String(r.dimension_unit ?? "mm")}` : "";
};
export const specLine = (r: Record<string, unknown>) =>
  [size(r), r.ply && `${r.ply} ply`, r.flute_combination && `${r.flute_combination} flute`, r.gsm_config && `GSM ${r.gsm_config}`, r.bf_config && `BF ${r.bf_config}`]
    .filter(Boolean).join(" · ");
export const label = (q: { quotation_number?: unknown; revision_no?: unknown }) =>
  `${String(q.quotation_number ?? "")}${Number(q.revision_no) > 0 ? ` R${Number(q.revision_no)}` : ""}`;

/** Placeholders a template can use; filled from the record on screen */
export function fillTemplate(body: string, values: Record<string, unknown>) {
  return body.replace(/\{(\w+)\}/g, (m, k: string) => (values[k] === undefined || values[k] === null || values[k] === "" ? m : String(values[k])));
}

/** a blank quotation line (used on the server for prefilled forms and in the browser) */
export type QuoteLine = { key: string; item_category: string; product_id: string; description: string; quantity: string; unit_id: string; basic_rate: string; discount_pct: string; freight_per_unit: string; gst_pct: string; hsn_code: string; remarks: string };
const lineKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
export const blankQuoteLine = (): QuoteLine => ({ key: lineKey(), item_category: "corrugated_box", product_id: "", description: "", quantity: "", unit_id: "", basic_rate: "", discount_pct: "0", freight_per_unit: "0", gst_pct: "", hsn_code: "", remarks: "" });
export const artworkStatus: StatusMeta = {
  draft: { label: "New", variant: "outline" },
  sent: { label: "Sent to customer", variant: "navy" },
  approved: { label: "Customer approved", variant: "running" },
  rejected: { label: "Rejected", variant: "breakdown" },
  superseded: { label: "Replaced", variant: "idle" },
};
