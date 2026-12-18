import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rpcFilters, type AFilters, type FilterKey } from "./filters";
import { allRows } from "@/lib/supabase/all-rows";

/** Calls an analytics database function with the page's period and filters. */
export async function analytics<T>(supabase: SupabaseClient, fn: string, f: AFilters, opts: { only?: FilterKey[]; extra?: Record<string, unknown>; from?: string; to?: string } = {}): Promise<T[]> {
  const { data, error } = await supabase.rpc(fn, {
    p_from: opts.from ?? f.from, p_to: opts.to ?? f.to, p_filters: rpcFilters(f, opts.only), ...(opts.extra ?? {}),
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

export interface Option { value: string; label: string }
export interface FilterOptions {
  machines: Option[]; processes: Option[]; shifts: Option[]; customers: Option[]; products: Option[]; jobs: Option[];
  vehicles: Option[]; transporters: Option[];
}

/** Choices for the filter bar (only what the user may read; RLS decides). */
export async function loadFilterOptions(supabase: SupabaseClient, need: (keyof FilterOptions)[]): Promise<FilterOptions> {
  const want = new Set(need);
  const q = async <R,>(key: keyof FilterOptions, run: () => PromiseLike<{ data: R[] | null }>, map: (r: R) => Option) =>
    want.has(key) ? ((await run()).data ?? []).map(map) : [];
  const [machines, processes, shifts, customers, products, jobs, vehicles, transporters] = await Promise.all([
    q<{ id: string; machine_code: string; machine_name: string }>("machines", () => supabase.from("machines").select("id, machine_code, machine_name").eq("is_active", true).order("machine_name"),
      (m) => ({ value: m.id, label: m.machine_name })),
    q<{ id: string; process_name: string }>("processes", () => supabase.from("processes").select("id, process_name").eq("is_active", true).order("sequence_no"),
      (p) => ({ value: p.id, label: p.process_name })),
    q<{ id: string; shift_code: string; shift_name: string }>("shifts", () => supabase.from("shifts").select("id, shift_code, shift_name").eq("is_active", true).order("start_time"),
      (s) => ({ value: s.id, label: s.shift_name })),
    q<{ id: string; customer_name: string }>("customers", () => allRows(supabase.from("customers").select("id, customer_name").eq("is_active", true).order("customer_name").order("id"), 2000),
      (c) => ({ value: c.id, label: c.customer_name })),
    q<{ id: string; product_code: string; product_name: string }>("products", () => allRows(supabase.from("products").select("id, product_code, product_name").eq("is_active", true).order("product_name").order("id"), 3000),
      (p) => ({ value: p.id, label: p.product_name })),
    q<{ id: string; job_number: string; customer_name: string }>("jobs", () => supabase.from("v_production_jobs").select("id, job_number, customer_name")
      .not("status", "in", "(draft,cancelled)").order("created_at", { ascending: false }).limit(400),
      (j) => ({ value: j.id, label: `${j.job_number} · ${j.customer_name}` })),
    q<{ id: string; registration_number: string }>("vehicles", () => supabase.from("vehicles").select("id, registration_number").order("registration_number"),
      (v) => ({ value: v.id, label: v.registration_number })),
    q<{ id: string; transporter_name: string }>("transporters", () => supabase.from("transporters").select("id, transporter_name").order("transporter_name"),
      (t) => ({ value: t.id, label: t.transporter_name })),
  ]);
  return { machines, processes, shifts, customers, products, jobs, vehicles, transporters };
}

/** Evaluate management alerts (throttled to once per 5 minutes in the database). Never blocks a page. */
export async function refreshAlerts(supabase: SupabaseClient) {
  try { await supabase.rpc("raise_management_alerts", { p_force: false }); } catch { /* alerts are best effort on page load */ }
}

/** Names for analytics rows that carry only ids or codes (machines, shifts, products). */
export async function loadNameMaps(supabase: SupabaseClient) {
  const [m, s, p] = await Promise.all([
    supabase.from("machines").select("id, machine_code, machine_name"),
    supabase.from("shifts").select("id, shift_code, shift_name"),
    allRows(supabase.from("products").select("id, product_code, product_name").order("id"), 10000),
  ]);
  const machine = new Map<string, string>(), shift = new Map<string, string>(), product = new Map<string, string>();
  for (const r of (m.data ?? []) as Record<string, string>[]) { machine.set(r.id, r.machine_name); machine.set(r.machine_code, r.machine_name); }
  for (const r of (s.data ?? []) as Record<string, string>[]) { shift.set(r.id, r.shift_name); shift.set(r.shift_code, r.shift_name); }
  for (const r of (p.data ?? []) as Record<string, string>[]) { product.set(r.id, r.product_name); product.set(r.product_code, r.product_name); }
  return { machine, shift, product };
}
