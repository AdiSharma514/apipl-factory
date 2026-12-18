import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DispatchKpis } from "./types";

export async function loadDispatchKpis(supabase: SupabaseClient): Promise<DispatchKpis | null> {
  const { data } = await supabase.rpc("dispatch_kpis");
  return (data ?? null) as DispatchKpis | null;
}

export async function loadLocations(supabase: SupabaseClient) {
  const { data } = await supabase.from("fg_storage_locations").select("id, location_code, location_name").eq("is_active", true).order("location_name");
  return (data ?? []) as { id: string; location_code: string; location_name: string }[];
}

export async function loadTransporters(supabase: SupabaseClient) {
  const { data } = await supabase.from("transporters").select("id, transporter_name").eq("is_active", true).order("transporter_name");
  return (data ?? []) as { id: string; transporter_name: string }[];
}

export async function loadVehicles(supabase: SupabaseClient) {
  const { data } = await supabase.from("vehicles").select("id, registration_number, vehicle_type, capacity, capacity_unit, transporter_id, driver_name, driver_mobile, vehicle_status, is_active").order("registration_number");
  return (data ?? []) as { id: string; registration_number: string; vehicle_type: string | null; capacity: number | null; capacity_unit: string | null; transporter_id: string | null; driver_name: string | null; driver_mobile: string | null; vehicle_status: string; is_active: boolean }[];
}

/** Users who can supervise loading (dispatch roles), for the supervisor dropdown. */
export async function loadSupervisors(supabase: SupabaseClient) {
  const { data } = await supabase.from("profiles").select("id, full_name, role:roles!profiles_role_id_fkey(code)").eq("is_active", true).order("full_name");
  return ((data ?? []) as unknown as { id: string; full_name: string; role: { code: string } | null }[])
    .filter((p) => ["super_admin", "manager", "dispatch_entry", "store_keeper"].includes(p.role?.code ?? ""))
    .map((p) => ({ id: p.id, full_name: p.full_name }));
}

/** location code → name, for screens whose rows carry only the code (all locations, inactive included). */
export async function loadLocationNames(supabase: Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>) {
  const { data } = await supabase.from("fg_storage_locations").select("location_code, location_name");
  return Object.fromEntries((data ?? []).map((l) => [l.location_code as string, l.location_name as string])) as Record<string, string>;
}
