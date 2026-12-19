import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "@/lib/supabase/all-rows";
import { customerOption } from "@/lib/pick-options";

export async function specFormOptions(supabase: SupabaseClient) {
  const [{ data: c }, { data: u }] = await Promise.all([
    allRows(supabase.from("customers").select("id, customer_name, customer_code, contact_person, mobile, gst_number, city, is_active").order("customer_name").order("id")),
    supabase.from("units").select("id, code").eq("is_active", true).order("code"),
  ]);
  return { customers: (c ?? []).map((x) => customerOption(x)), units: (u ?? []) as { id: string; code: string }[] };
}
