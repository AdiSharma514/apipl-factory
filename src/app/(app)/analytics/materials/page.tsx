import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars } from "@/components/analytics/charts";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, LinkTabs, Note, NotAvailable, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions, loadNameMaps } from "@/lib/analytics/queries";
import { fmtQty, layerNames, materialCategoryLabels, type MaterialUsageRow, type PaperRow } from "@/lib/analytics/meta";
import { groupBy, requireAny, sum } from "@/lib/analytics/page";

export const metadata: Metadata = { title: "Raw material analytics" };
type NameMaps = Awaited<ReturnType<typeof loadNameMaps>>;
const views = [
  { id: "material", label: "Material-wise", key: (r: MaterialUsageRow) => r.material_id, name: (r: MaterialUsageRow) => r.material_name },
  { id: "customer", label: "Customer-wise", key: (r: MaterialUsageRow) => r.customer_id ?? "-", name: (r: MaterialUsageRow) => r.customer_name ?? "Not for a job" },
  { id: "job", label: "Job-wise", key: (r: MaterialUsageRow) => r.production_job_id ?? "-", name: (r: MaterialUsageRow) => r.job_number ? `${r.job_number} · ${r.customer_name}` : "Not for a job" },
  { id: "product", label: "Product-wise", key: (r: MaterialUsageRow) => r.product_code ?? "-", name: (r: MaterialUsageRow, n?: NameMaps) => (r.product_code && n?.product.get(r.product_code)) || r.product_code || "Not for a job" },
  { id: "gsm", label: "GSM-wise", key: (r: MaterialUsageRow) => (r.gsm === null ? "-" : `${r.gsm}`), name: (r: MaterialUsageRow) => (r.gsm === null ? "No GSM" : `${Number(r.gsm)} GSM`) },
  { id: "machine", label: "Machine-wise", key: (r: MaterialUsageRow) => r.machine_id ?? "-", name: (r: MaterialUsageRow, n?: NameMaps) => (r.machine_id && n?.machine.get(r.machine_id)) || r.machine_code || "Machine not recorded" },
] as const;

export default async function MaterialAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["analytics.materials", "materials.view", "analytics.control_tower"]);
  const sp = await searchParams;
  const f = parseAnalytics(sp, "this_month");
  const paper = f.tab === "paper";
  const view = views.find((v) => v.id === sp.view) ?? views[0];
  const supabase = await createClient();
  const canPaper = ["analytics.materials", "analytics.production", "analytics.control_tower", "costing.view"].some((p) => ctx.can(p));
  const [usage, stock, paperRows, options, names] = await Promise.all([
    !paper ? analytics<MaterialUsageRow>(supabase, "analytics_material_usage", f, { only: ["category", "material", "customer", "product", "job", "machine"] }) : [],
    !paper ? supabase.from("v_materials").select("id, category, store_stock, floor_stock, total_stock, unit_code, below_reorder").then((r) => r.data ?? []) : [],
    paper && canPaper ? analytics<PaperRow>(supabase, "analytics_paper_consumption", f, { only: ["customer", "product", "job"] }) : [],
    loadFilterOptions(supabase, ["customers", "products", "jobs", "machines"]),
    loadNameMaps(supabase),
  ]);
  const st = (stock as { category: string; store_stock: number; floor_stock: number; total_stock: number; unit_code: string; below_reorder: boolean }[])
    .filter((s) => !f.values.category || s.category === f.values.category);
  const showCost = usage.some((u) => u.cost !== null);
  const grouped = [...groupBy(usage, (r) => view.key(r)).values()].map((v) => ({
    name: view.name(v[0], names), unit: [...new Set(v.map((x) => x.unit_code))].join("/"), issued: sum(v, (x) => x.issued), returned: sum(v, (x) => x.returned),
    consumed: sum(v, (x) => x.consumed), wastage: sum(v, (x) => x.wastage), received: sum(v, (x) => x.received), cost: showCost ? sum(v, (x) => x.cost) : null,
  })).filter((g) => g.issued || g.consumed || g.wastage || g.returned || g.received);
  const qs = (patch: Record<string, string | null> = {}) => analyticsQs(f, patch);
  const compared = paperRows.filter((p) => p.status === "compared");
  const th = sum(compared, (p) => p.theoretical_kg), ac = sum(compared, (p) => p.actual_kg);

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Raw material consumption" description={`${periodLabel(f)} · from the raw material ledger (receipts, issues, returns, consumption, wastage)`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "category", label: "Category", options: Object.entries(materialCategoryLabels).map(([value, label]) => ({ value, label })) },
          { key: "customer", label: "Customer", options: options.customers }, { key: "product", label: "Product", options: options.products },
          { key: "job", label: "Job", options: options.jobs }, { key: "machine", label: "Machine", options: options.machines }]} />
      <LinkTabs tabs={[{ id: "usage", label: "Consumption" }, ...(canPaper ? [{ id: "paper", label: "Paper — theoretical vs actual" }] : [])]} active={paper ? "paper" : "usage"}
        hrefFor={(id) => `/analytics/materials?${qs({ tab: id === "usage" ? null : id })}`} />

      {!paper && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard label="Received" value={fmtQty(sum(usage, (u) => u.received))} />
            <KpiCard label="Issued" value={fmtQty(sum(usage, (u) => u.issued))} />
            <KpiCard label="Consumed" value={fmtQty(sum(usage, (u) => u.consumed))} />
            <KpiCard label="Returned to store" value={fmtQty(sum(usage, (u) => u.returned))} />
            <KpiCard label="Wastage" value={fmtQty(sum(usage, (u) => u.wastage))} tone={sum(usage, (u) => u.wastage) ? "warn" : "neutral"} />
            <KpiCard label="Current stock (store + floor)" value={fmtQty(sum(st, (s) => s.total_stock))} href="/materials" sub={`${st.filter((s) => s.below_reorder).length} item(s) below reorder`} />
          </div>
          {usage.length === 0 ? (
            <NotAvailable>No raw material movements recorded for these filters. Consumption analytics use only recorded issues and usage — nothing is estimated from production. Record receipts and usage in Raw Materials.</NotAvailable>
          ) : (
            <>
              <Panel title="Consumed + wasted by category"><HBars rows={[...groupBy(usage, (u) => u.category).entries()].map(([k, v]) => ({ label: materialCategoryLabels[k] ?? k, value: sum(v, (x) => x.consumed + x.wastage), sub: v[0].unit_code ?? "" }))} /></Panel>
              <div>
                <div className="no-print mb-3 flex flex-wrap gap-1 text-sm">
                  {views.map((v) => <a key={v.id} href={`/analytics/materials?${qs()}&view=${v.id}`} className={v.id === view.id ? "rounded-md bg-navy-900 px-3 py-1.5 font-medium text-white" : "rounded-md bg-muted px-3 py-1.5 font-medium hover:bg-accent"}>{v.label}</a>)}
                </div>
                <AnalyticsTable initialSort={{ key: "consumed", dir: "desc" }}
                  cols={[{ key: "name", label: view.label.replace("-wise", "") }, { key: "unit", label: "Unit" }, { key: "received", label: "Received", type: "number" },
                    { key: "issued", label: "Issued", type: "number" }, { key: "consumed", label: "Consumed", type: "number" }, { key: "returned", label: "Returned", type: "number" },
                    { key: "wastage", label: "Wastage", type: "number" }, ...(showCost ? [{ key: "cost", label: "Cost (consumed + wasted)", type: "inr" as const }] : [])]}
                  rows={grouped} />
              </div>
            </>
          )}
        </div>
      )}

      {paper && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <KpiCard label="Jobs with corrugation or paper use" value={paperRows.length} />
            <KpiCard label="Jobs compared" value={compared.length} sub="Both theoretical and actual available" />
            <KpiCard label="Theoretical (compared jobs)" value={`${fmtQty(th)} kg`} />
            <KpiCard label="Paper wastage %" value={th > 0 ? `${(((ac - th) / th) * 100).toFixed(2)}%` : "Not available"} hint="(actual − theoretical) ÷ theoretical, only for jobs with both in kg" />
          </div>
          <Panel title="Paper consumption per job" description="Theoretical = formula kg per box × corrugation gross output; actual = kraft consumed + wasted against the job. Layer: top liner · B-flute · middle liner · A-flute · bottom liner (3-ply: top · flute · bottom).">
            <AnalyticsTable initialSort={{ key: "wastage", dir: "desc" }}
              cols={[{ key: "job", label: "Job", link: "href" }, { key: "customer", label: "Customer" }, { key: "ply", label: "Ply", type: "number" },
                { key: "sheet", label: "Sheet (mm)" }, { key: "board", label: "Board GSM", type: "number" }, { key: "kgbox", label: "kg / box", type: "number", decimals: 4 },
                { key: "output", label: "Corrugated", type: "number" }, { key: "layers", label: "Theoretical by layer (kg)" }, { key: "theo", label: "Theoretical kg", type: "number" },
                { key: "alayers", label: "Actual by layer (kg)" }, { key: "actual", label: "Actual kg", type: "number" }, { key: "wastage", label: "Wastage %", type: "percent", decimals: 2 },
                { key: "plan", label: "Planned estimate kg", type: "number", help: "Whole job: planned quantity × kg/box × (1 + expected wastage)" }, { key: "note", label: "Note" }]}
              rows={paperRows.map((p) => ({ job: p.job_number, href: `/planning/jobs/${p.production_job_id}`, customer: p.customer_name, ply: p.ply,
                sheet: p.deckle_mm ? `${Number(p.deckle_mm)} × ${Number(p.cut_mm)}` : "", board: p.board_gsm, kgbox: p.kg_per_box, output: p.corrugation_output,
                layers: (p.theoretical_layers ?? []).map((l) => `${l.name} ${fmtQty(l.kg)}`).join(" · "), theo: p.theoretical_kg,
                alayers: p.actual_layers.map((l) => `${l.position ? layerNames[l.position] : "Layer n/r"} ${fmtQty(l.kg)}`).join(" · "),
                actual: p.actual_kg, wastage: p.wastage_pct, plan: p.planned_estimate_kg, note: p.status === "compared" ? "" : p.note }))} />
            <Note>Actual consumption is never generated from production quantities. Where no kraft consumption is recorded, actual shows “Not available” and only the planned estimate is given. Formulas per box type are in Costing → Setup.</Note>
          </Panel>
        </div>
      )}
    </div>
  );
}
