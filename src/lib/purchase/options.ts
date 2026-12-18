import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { MaterialOpt } from "@/components/purchase/indent-form";
import { allRows } from "@/lib/supabase/all-rows";

type Db = Awaited<ReturnType<typeof createClient>>;

/** Pick lists for purchase forms (each list is filtered by the database to what the user may see). */
export async function purchaseOptions(supabase: Db) {
  const [mats, cats, units, sups, jobs, locs] = await Promise.all([
    allRows(supabase.from("v_materials").select("id, material_code, material_name, category_id, unit_id, is_paper, gsm, bf, reel_size_mm").eq("is_active", true).order("material_code").order("id")),
    supabase.from("material_categories").select("id, name, is_paper").eq("is_active", true).order("sort_order"),
    supabase.from("units").select("id, code, name").eq("is_active", true).order("code"),
    allRows(supabase.from("suppliers").select("id, supplier_code, supplier_name, state, payment_terms").eq("is_active", true).order("supplier_name").order("id")),
    supabase.from("v_production_jobs").select("id, job_number, customer_name").not("status", "in", "(cancelled,completed)").order("job_number", { ascending: false }).limit(300),
    supabase.from("rm_storage_locations").select("id, location_code, location_name").eq("is_active", true).order("location_code"),
  ]);
  const materials: (MaterialOpt & { reel_size_mm: number | null })[] = (mats.data ?? []).map((m) => ({
    id: m.id, code: m.material_code, name: m.material_name, category_id: m.category_id, unit_id: m.unit_id, is_paper: m.is_paper, gsm: m.gsm, bf: m.bf, reel_size_mm: m.reel_size_mm,
  }));
  return {
    materials,
    categories: (cats.data ?? []).map((c) => ({ value: c.id, label: c.name, is_paper: c.is_paper })),
    units: (units.data ?? []).map((u) => ({ value: u.id, label: u.code })),
    suppliers: (sups.data ?? []).map((s) => ({ value: s.id, label: s.supplier_name, state: s.state as string | null, payment_terms: s.payment_terms as string | null })),
    jobs: (jobs.data ?? []).map((j) => ({ value: j.id, label: `${j.job_number} — ${j.customer_name}` })),
    locations: (locs.data ?? []).map((l) => ({ value: l.id, label: l.location_name })),
  };
}
