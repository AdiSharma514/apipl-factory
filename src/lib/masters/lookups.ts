import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FieldOption, LookupKey, MasterConfig } from "./types";

type Lk = { table: string; select: string; order: string; label: (r: Record<string, string>) => string; hint?: (r: Record<string, string>) => string; keywords?: (r: Record<string, string>) => string };
const lookupQueries: Record<LookupKey, Lk> = {
  customers: { table: "customers", select: "id, customer_name, contact_person, mobile, gst_number, is_active", order: "customer_name", label: (r) => r.customer_name,
    hint: (r) => [r.contact_person, r.mobile].filter(Boolean).join(" · "), keywords: (r) => [r.gst_number, r.mobile].filter(Boolean).join(" ") },
  units: { table: "units", select: "id, code, name, is_active", order: "name", label: (r) => `${r.name} (${r.code})` },
  processes: { table: "processes", select: "id, process_name, is_active", order: "sequence_no", label: (r) => r.process_name },
  operators: { table: "operators", select: "id, employee_name, designation, department, is_active", order: "employee_name", label: (r) => r.employee_name,
    hint: (r) => [r.designation, r.department].filter(Boolean).join(" · ") },
  machines: { table: "machines", select: "id, machine_name, department, is_active", order: "machine_name", label: (r) => r.machine_name, hint: (r) => r.department ?? "" },
  transporters: { table: "transporters", select: "id, transporter_name, is_active", order: "transporter_name", label: (r) => r.transporter_name },
  shifts: { table: "shifts", select: "id, shift_name, start_time, end_time, is_active", order: "start_time", label: (r) => r.shift_name,
    hint: (r) => `${String(r.start_time).slice(0, 5)}–${String(r.end_time).slice(0, 5)}` },
};

export type LookupOption = FieldOption & { inactive?: boolean };
export type LookupMap = Partial<Record<LookupKey, LookupOption[]>>;

/** Loads dropdown options for every lookup a master form uses (RLS applies). */
export async function loadLookups(supabase: SupabaseClient, config: MasterConfig): Promise<LookupMap> {
  const keys = [...new Set(config.fields.map((f) => f.lookup).filter(Boolean))] as LookupKey[];
  const entries = await Promise.all(
    keys.map(async (key) => {
      const q = lookupQueries[key];
      const { data } = await supabase.from(q.table).select(q.select).order(q.order);
      const rows = (data ?? []) as unknown as Record<string, string>[];
      return [
        key,
        rows.map((r) => ({ value: r.id, label: q.label(r), hint: q.hint?.(r) || undefined, keywords: q.keywords?.(r) || undefined, inactive: !(r as unknown as { is_active: boolean }).is_active })),
      ] as const;
    }),
  );
  return Object.fromEntries(entries);
}
