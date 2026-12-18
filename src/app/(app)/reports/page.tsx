import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { buildReport, parseFilters } from "@/lib/production/reports";
import { loadShifts } from "@/lib/production/queries";
import { analyticsQs, parseAnalytics, type FilterKey } from "@/lib/analytics/filters";
import { loadFilterOptions } from "@/lib/analytics/queries";
import { buildMgmtReport, mgmtReports } from "@/lib/analytics/reports";
import { materialCategoryLabels } from "@/lib/analytics/meta";
import { requireAny } from "@/lib/analytics/page";
import { ReportsView } from "./reports-view";
import { MgmtReportsView } from "./mgmt-reports-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Reports" };
const filterLabels: Record<FilterKey, string> = { machine: "Machine", process: "Process", shift: "Shift", customer: "Customer", product: "Product", job: "Job",
  vehicle: "Vehicle", transporter: "Transporter", category: "Category", material: "Material", supplier: "Supplier" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["reports.view", ...new Set(mgmtReports.flatMap((r) => r.any))]);
  const sp = await searchParams;
  const supabase = await createClient();
  const allowed = mgmtReports.filter((r) => r.any.some((p) => ctx.can(p)));
  const legacy = ctx.can("reports.view");

  if (sp.report || !legacy) {
    const meta = allowed.find((r) => r.id === sp.report) ?? allowed[0];
    const f = parseAnalytics(sp, "this_month");
    const needs = new Set(meta.filters);
    const [report, opts, mats, sups] = await Promise.all([
      buildMgmtReport(supabase, meta.id, f),
      loadFilterOptions(supabase, ["machines", "processes", "shifts", "customers", "products", "jobs", "vehicles", "transporters"]),
      needs.has("material") ? allRows(supabase.from("materials").select("id, material_code, material_name").order("material_name").order("id")) : Promise.resolve({ data: [] }),
      needs.has("supplier") ? allRows(supabase.from("suppliers").select("id, supplier_name").order("supplier_name").order("id")) : Promise.resolve({ data: [] }),
    ]);
    const optionsFor: Record<FilterKey, { value: string; label: string }[]> = {
      machine: opts.machines, process: opts.processes, shift: opts.shifts, customer: opts.customers, product: opts.products, job: opts.jobs,
      vehicle: opts.vehicles, transporter: opts.transporters, category: Object.entries(materialCategoryLabels).map(([value, label]) => ({ value, label })),
      material: ((mats.data ?? []) as { id: string; material_code: string; material_name: string }[]).map((m) => ({ value: m.id, label: m.material_name })),
      supplier: ((sups.data ?? []) as { id: string; supplier_name: string }[]).map((x) => ({ value: x.id, label: x.supplier_name })),
    };
    return (
      <div className="mx-auto max-w-[1700px]">
        <PageHeader eyebrow="Reports & analytics" title="Management reports" description="Sort any column, open a row for detail, export to Excel or PDF. Times and dates are IST." />
        <MgmtReportsView reports={allowed.map((r) => ({ id: r.id, label: r.label }))} active={meta.id} title={report.title} description={meta.description}
          columns={report.columns} rows={report.rows} totals={report.totals} note={report.note} current={meta.current} legacy={legacy}
          filters={meta.filters.map((k) => ({ key: k, label: filterLabels[k], options: optionsFor[k] }))} from={f.from} to={f.to} preset={f.preset}
          qs={`report=${meta.id}&${analyticsQs({ ...f, tab: undefined })}`} generatedAt={new Date().toISOString()} />
      </div>
    );
  }

  const { tab, f } = parseFilters(sp);
  const [report, machinesRes, shifts, customersRes] = await Promise.all([
    buildReport(supabase, tab, f),
    supabase.from("v_machine_live").select("id, machine_code, machine_name").order("machine_name"),
    loadShifts(supabase),
    allRows(supabase.from("v_production_jobs").select("customer_code, customer_name").order("id"), 5000),
  ]);
  const customers = [...new Map(((customersRes.data ?? []) as { customer_code: string; customer_name: string }[]).map((c) => [c.customer_code, c.customer_name])).entries()]
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Reports & analytics" title="Production reports" description="Filter, review and export. Times and dates are IST." />
      <ReportsView report={report} tab={tab} filters={f} showManagement={allowed.length > 0}
        machines={((machinesRes.data ?? []) as { id: string; machine_name: string }[]).map((m) => ({ value: m.id, label: m.machine_name }))}
        shifts={shifts.map((s) => ({ value: s.id, label: s.shift_name }))} customers={customers} />
    </div>
  );
}
