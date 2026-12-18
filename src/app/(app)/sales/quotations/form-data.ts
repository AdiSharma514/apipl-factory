import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "@/lib/supabase/all-rows";
import { specLine } from "@/lib/sales/meta";
import type { QCustomer, QProduct } from "@/components/sales/quotation-form";

/** Options shared by the quotation and sales order forms. */
export async function salesFormOptions(supabase: SupabaseClient) {
  const [{ data: c }, { data: k }, { data: p }, { data: r }, { data: u }, { data: g }] = await Promise.all([
    allRows(supabase.from("customers").select("id, customer_name, customer_status, payment_terms, contact_person, mobile, gst_number, billing_address, shipping_address, default_gst_pct, freight_terms").order("customer_name").order("id")),
    allRows(supabase.from("customer_contacts").select("id, customer_id, contact_name, is_primary").order("id")),
    allRows(supabase.from("products").select("id, product_code, product_name, customer_id, product_type, unit_id, hsn_code, current_spec_id, is_active, length, width, height, dimension_unit, ply, gsm_config, bf_config, board_spec").order("product_name").order("id")),
    allRows(supabase.from("product_spec_revisions").select("id, revision_no, flute_combination").eq("status", "active").order("id")),
    supabase.from("units").select("id, code").eq("is_active", true).order("code"),
    supabase.from("application_settings").select("value").eq("key", "sales.gst_defaults").is("plant_id", null).maybeSingle(),
  ]);
  const revs = new Map((r ?? []).map((x) => [x.id, x]));
  const customers: (QCustomer & { freight_terms: string | null })[] = (c ?? []).map((x) => ({ ...x, contacts: (k ?? []).filter((y) => y.customer_id === x.id) }));
  const products: QProduct[] = (p ?? []).map((x) => { const rv = revs.get(x.current_spec_id); return { ...x, spec_revision_no: rv?.revision_no ?? null,
    spec_summary: [specLine({ ...x, flute_combination: rv?.flute_combination }), rv ? `R${rv.revision_no}` : "no current specification"].filter(Boolean).join(" · ") }; });
  return { customers, products, units: (u ?? []) as { id: string; code: string }[], gstDefaults: ((g?.value ?? { box: 5, sheet: 18 }) as Record<string, number>) };
}
