import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/lib/auth/session";
import { buildReport, parseFilters } from "@/lib/production/reports";
import { parseAnalytics, periodLabel, type AFilters } from "./filters";
import { buildMgmtReport, mgmtReports } from "./reports";

export interface LoadedReport {
  title: string; subtitle: string; fileBase: string; note?: string;
  columns: { key: string; label: string; type: string; decimals?: number }[];
  rows: Record<string, unknown>[]; totals?: Record<string, unknown>;
}

const lookups: Record<string, { table: string; label: (r: Record<string, unknown>) => string; title: string }> = {
  machine: { table: "machines", label: (r) => String(r.machine_code), title: "Machine" },
  process: { table: "processes", label: (r) => String(r.process_name), title: "Process" },
  shift: { table: "shifts", label: (r) => String(r.shift_code), title: "Shift" },
  customer: { table: "customers", label: (r) => String(r.customer_name), title: "Customer" },
  product: { table: "products", label: (r) => String(r.product_code), title: "Product" },
  job: { table: "production_jobs", label: (r) => String(r.job_number), title: "Job" },
  vehicle: { table: "vehicles", label: (r) => String(r.registration_number), title: "Vehicle" },
  transporter: { table: "transporters", label: (r) => String(r.transporter_name), title: "Transporter" },
  material: { table: "materials", label: (r) => `${r.material_code} — ${r.material_name}`, title: "Material" },
  supplier: { table: "suppliers", label: (r) => String(r.supplier_name), title: "Supplier" },
};

async function describe(supabase: SupabaseClient, f: AFilters) {
  const parts = [periodLabel(f)];
  for (const [k, v] of Object.entries(f.values)) {
    if (!v) continue;
    if (k === "category") { parts.push(`Category: ${v.replace(/_/g, " ")}`); continue; }
    const l = lookups[k];
    if (!l) continue;
    const { data } = await supabase.from(l.table).select("*").eq("id", v).maybeSingle();
    parts.push(`${l.title}: ${data ? l.label(data) : v}`);
  }
  return parts.join(" · ");
}

/** Loads the report for export with the same filters and the same database permissions as the screen. */
export async function loadReportForExport(supabase: SupabaseClient, ctx: SessionContext, sp: Record<string, string>): Promise<LoadedReport | { error: string; status: number }> {
  if (sp.report) {
    const meta = mgmtReports.find((r) => r.id === sp.report);
    if (!meta) return { error: "Unknown report", status: 404 };
    if (!meta.any.some((p) => ctx.can(p))) return { error: "You do not have permission to export this report.", status: 403 };
    const f = parseAnalytics(sp, "this_month");
    const r = await buildMgmtReport(supabase, meta.id, f);
    return { title: r.title, subtitle: meta.current ? `${await describe(supabase, f)} (current position)` : await describe(supabase, f),
      fileBase: `APIPL-${meta.id}-${f.from}_to_${f.to}`, note: r.note, columns: r.columns, rows: r.rows, totals: r.totals };
  }
  if (!ctx.can("reports.view")) return { error: "You do not have permission to export reports.", status: 403 };
  const { tab, f } = parseFilters(sp);
  const r = await buildReport(supabase, tab, f);
  return { title: r.title, subtitle: `Period ${f.from} to ${f.to}`, fileBase: `APIPL-${tab}-report-${f.from}_to_${f.to}`, note: r.note,
    columns: r.columns, rows: r.rows, totals: r.totals };
}
