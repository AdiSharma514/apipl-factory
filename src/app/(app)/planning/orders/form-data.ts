import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CustomerOpt, ProductOpt, UnitOpt } from "./order-form";
import { allRows } from "@/lib/supabase/all-rows";

/** Options for the order form (used by the planning and the sales screens). */
export async function loadOrderFormOptions(supabase: SupabaseClient) {
  const [c, p, u, g] = await Promise.all([
    allRows(supabase.from("customers").select("id, customer_code, customer_name, payment_terms, is_active, contact_person, mobile, gst_number, billing_address, shipping_address, freight_terms, default_gst_pct, customer_status").order("customer_name").order("id")),
    allRows(supabase.from("products").select("id, product_code, product_name, customer_id, is_active, length, width, height, dimension_unit, ply, gsm_config, bf_config, board_spec, unit_id, product_type, hsn_code, current_spec_id").order("product_code").order("id")),
    supabase.from("units").select("id, code, name").eq("is_active", true).order("code"),
    supabase.from("application_settings").select("value").eq("key", "sales.gst_defaults").is("plant_id", null).maybeSingle(),
  ]);
  return {
    customers: ((c.data ?? []) as CustomerOpt[]).map((x) => ({ ...x, is_active: x.is_active && (x.customer_status ?? "active") !== "inactive" })),
    products: (p.data ?? []) as ProductOpt[],
    units: (u.data ?? []) as UnitOpt[],
    gstDefaults: ((g.data?.value ?? { box: 5, sheet: 18 }) as Record<string, number>),
  };
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
/** Order + open items → form values (rates included; the form hides them without pricing permission). */
export function orderToForm(o: Record<string, unknown>, items: Record<string, unknown>[]) {
  return {
    id: s(o.id), status: s(o.status), order_number: s(o.order_number), customer_id: s(o.customer_id), customer_po_number: s(o.customer_po_number),
    po_date: s(o.po_date), order_date: s(o.order_date), delivery_date: s(o.delivery_date), payment_terms: s(o.payment_terms), remarks: s(o.remarks),
    billing_address: s(o.billing_address), delivery_address: s(o.delivery_address), freight_terms: s(o.freight_terms), transport_instructions: s(o.transport_instructions),
    items: items.map((i) => ({
      key: s(i.id), id: s(i.id), line_no: Number(i.line_no), product_id: s(i.product_id), description: s(i.description), length: s(i.length), width: s(i.width),
      height: s(i.height), dimension_unit: s(i.dimension_unit) || "mm", ply: s(i.ply), gsm_config: s(i.gsm_config), bf_config: s(i.bf_config),
      board_spec: s(i.board_spec), ordered_quantity: s(Number(i.ordered_quantity)), unit_id: s(i.unit_id), delivery_date: s(i.delivery_date),
      remarks: s(i.remarks), job_quantity: Number(i.job_quantity ?? 0), custom: !i.product_id,
      rate: i.rate === null || i.rate === undefined ? "" : s(Number(i.rate)), discount_pct: s(Number(i.discount_pct ?? 0)), gst_pct: i.gst_pct === null || i.gst_pct === undefined ? "" : s(Number(i.gst_pct)),
      freight_amount: s(Number(i.freight_amount ?? 0)), spec_revision_id: s(i.spec_revision_id), spec_label: i.spec_revision_no ? `R${i.spec_revision_no}` : "",
    })),
  };
}
