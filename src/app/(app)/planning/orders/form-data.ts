import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CustomerOpt, ProductOpt, UnitOpt } from "./order-form";
import { allRows } from "@/lib/supabase/all-rows";

export async function loadOrderFormOptions(supabase: SupabaseClient) {
  const [c, p, u] = await Promise.all([
    allRows(supabase.from("customers").select("id, customer_code, customer_name, payment_terms, is_active, contact_person, mobile, gst_number").order("customer_name").order("id")),
    allRows(supabase.from("products").select("id, product_code, product_name, customer_id, is_active, length, width, height, dimension_unit, ply, gsm_config, bf_config, board_spec, unit_id").order("product_code").order("id")),
    supabase.from("units").select("id, code, name").eq("is_active", true).order("code"),
  ]);
  return {
    customers: (c.data ?? []) as CustomerOpt[],
    products: (p.data ?? []) as ProductOpt[],
    units: (u.data ?? []) as UnitOpt[],
  };
}
