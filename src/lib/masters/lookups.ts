import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FieldOption, LookupKey, MasterConfig } from "./types";

const lookupQueries: Record<LookupKey, { table: string; select: string; order: string; label: (r: Record<string, string>) => string }> = {
  customers: { table: "customers", select: "id, customer_code, customer_name, is_active", order: "customer_name", label: (r) => `${r.customer_name} (${r.customer_code})` },
  units: { table: "units", select: "id, code, name, is_active", order: "code", label: (r) => `${r.code} — ${r.name}` },
  processes: { table: "processes", select: "id, process_code, process_name, is_active", order: "sequence_no", label: (r) => `${r.process_name} (${r.process_code})` },
  operators: { table: "operators", select: "id, employee_id, employee_name, is_active", order: "employee_name", label: (r) => `${r.employee_name} (${r.employee_id})` },
  machines: { table: "machines", select: "id, machine_code, machine_name, is_active", order: "machine_code", label: (r) => `${r.machine_code} — ${r.machine_name}` },
  transporters: { table: "transporters", select: "id, transporter_name, is_active", order: "transporter_name", label: (r) => r.transporter_name },
  shifts: { table: "shifts", select: "id, shift_code, shift_name, is_active", order: "start_time", label: (r) => `${r.shift_name} (${r.shift_code})` },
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
        rows.map((r) => ({ value: r.id, label: q.label(r), inactive: !(r as unknown as { is_active: boolean }).is_active })),
      ] as const;
    }),
  );
  return Object.fromEntries(entries);
}
