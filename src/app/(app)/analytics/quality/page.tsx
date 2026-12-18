import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars, LineChart } from "@/components/analytics/charts";
import { SERIES } from "@/lib/analytics/colors";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, LinkTabs, Note, NotAvailable, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions, loadNameMaps } from "@/lib/analytics/queries";
import { fmtPct, fmtQty, rejectionReasonLabels, type FactRow } from "@/lib/analytics/meta";
import { groupBy, pct, requireAny, sum } from "@/lib/analytics/page";
import { addDays, fmtDay } from "@/lib/planning/time";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Quality & rejection" };
type NameMaps = Awaited<ReturnType<typeof loadNameMaps>>;
const dims = [
  { id: "machine", label: "Machine-wise", key: (r: FactRow) => r.machine_id, name: (r: FactRow) => r.machine_name, filter: "machine" },
  { id: "process", label: "Process-wise", key: (r: FactRow) => r.process_id, name: (r: FactRow) => r.process_name, filter: "process" },
  { id: "customer", label: "Customer-wise", key: (r: FactRow) => r.customer_id, name: (r: FactRow) => r.customer_name, filter: "customer" },
  { id: "product", label: "Product-wise", key: (r: FactRow) => r.product_id ?? "custom", name: (r: FactRow) => r.product_name ?? r.product_code ?? "Custom sheet", filter: "product" },
  { id: "job", label: "Job-wise", key: (r: FactRow) => r.production_job_id, name: (r: FactRow) => `${r.job_number} · ${r.customer_name}`, filter: "job" },
  { id: "shift", label: "Shift-wise", key: (r: FactRow) => r.shift_id ?? "none", name: (r: FactRow, n?: NameMaps) => (r.shift_id && n?.shift.get(r.shift_id)) || r.shift_code || "No shift", filter: "shift" },
] as const;

export default async function QualityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["analytics.production", "analytics.control_tower"]);
  const f = parseAnalytics(await searchParams, "this_month");
  const dim = dims.find((d) => d.id === f.tab) ?? dims[0];
  const supabase = await createClient();
  const [facts, reasons, holdRes, rule, options, names] = await Promise.all([
    analytics<FactRow>(supabase, "analytics_production_facts", f),
    analytics<{ reason: string; quantity: number; entries: number | null; rejected_total: number }>(supabase, "analytics_rejection_reasons", f),
    ctx.can("fg.view") ? allRows(supabase.from("v_fg_lots").select("quality_hold").gt("quality_hold", 0).order("fg_receipt_id"), 5000) : Promise.resolve({ data: null }),
    ctx.can("alerts.view") ? supabase.from("management_alert_rules").select("threshold, min_quantity").eq("alert_type", "high_rejection").maybeSingle() : Promise.resolve({ data: null }),
    loadFilterOptions(supabase, ["machines", "processes", "customers", "products", "jobs", "shifts"]),
    loadNameMaps(supabase),
  ]);
  const threshold = rule.data ? Number(rule.data.threshold) : 3;
  const gross = sum(facts, (r) => r.gross), rej = sum(facts, (r) => r.rejected), acc = sum(facts, (r) => r.accepted), rwk = sum(facts, (r) => r.rework);
  const hold = holdRes.data ? sum(holdRes.data as { quality_hold: number }[], (r) => r.quality_hold) : null;
  const grouped = [...groupBy(facts, (r) => dim.key(r)).entries()].map(([k, v]) => {
    const g = sum(v, (r) => r.gross), rj = sum(v, (r) => r.rejected);
    return { name: dim.name(v[0], names), href: `/analytics/quality?${analyticsQs(f, { [dim.filter]: k === "none" || k === "custom" ? null : k })}`, gross: g, accepted: sum(v, (r) => r.accepted),
      rejected: rj, rework: sum(v, (r) => r.rework), rej_pct: pct(rj, g, 2), over: (pct(rj, g, 2) ?? 0) > threshold };
  });
  const days: string[] = [];
  for (let d = f.from; d <= f.to && days.length < 400; d = addDays(d, 1)) days.push(d);
  const byDay = groupBy(facts, (r) => r.entry_date);
  const classified = reasons.filter((r) => r.reason !== "unclassified");

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Quality & rejection" description={`${periodLabel(f)} · rejection % = rejected ÷ gross. Rework is shown as recorded — rejected quantity is not assumed to be scrap.`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "machine", label: "Machine", options: options.machines }, { key: "process", label: "Process", options: options.processes },
          { key: "customer", label: "Customer", options: options.customers }, { key: "product", label: "Product", options: options.products },
          { key: "job", label: "Job", options: options.jobs }, { key: "shift", label: "Shift", options: options.shifts }]} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Gross production" value={fmtQty(gross)} />
        <KpiCard label="Accepted" value={fmtQty(acc)} tone="good" />
        <KpiCard label="Rejected" value={fmtQty(rej)} tone={rej ? "warn" : "neutral"} />
        <KpiCard label="Rework (recorded)" value={fmtQty(rwk)} />
        <KpiCard label="Rejection %" value={fmtPct(pct(rej, gross, 2), 2)} tone={(pct(rej, gross, 2) ?? 0) > threshold ? "bad" : "good"} sub={`Alert above ${threshold}%`} />
        <KpiCard label="FG on quality hold (now)" value={hold === null ? "—" : fmtQty(hold)} href="/fg/stock" />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Rejection % trend" description={`Daily · alert threshold ${threshold}%`}>
          <LineChart labels={days.map((d) => fmtDay(d, { day: "numeric", month: "short" }))} valueFormat="pct2" format="pct1"
            series={[{ name: "Rejection %", values: days.map((d) => { const v = byDay.get(d) ?? []; return pct(sum(v, (r) => r.rejected), sum(v, (r) => r.gross), 2); }), color: SERIES[1] },
              { name: "Alert threshold", values: days.map(() => threshold), color: "#6b7789", dashed: true }]} />
        </Panel>
        <Panel title="Rejection reasons" description="Where operators / QC classified the rejected quantity">
          {classified.length === 0 ? <NotAvailable>No rejection reasons recorded for this period. Reasons can be added on each production entry (Production entries → Rejection reasons).</NotAvailable>
            : <HBars color={SERIES[1]} rows={reasons.map((r) => ({ label: rejectionReasonLabels[r.reason] ?? r.reason, value: Number(r.quantity), sub: r.entries ? `${r.entries} entr${r.entries === 1 ? "y" : "ies"}` : undefined, color: r.reason === "unclassified" ? "#9fb2cf" : SERIES[1] }))} />}
        </Panel>
      </div>
      <div className="mt-4">
        <LinkTabs tabs={dims.map((d) => ({ id: d.id, label: d.label }))} active={dim.id} hrefFor={(id) => `/analytics/quality?${analyticsQs(f, { tab: id })}`} />
        <AnalyticsTable initialSort={{ key: "rej_pct", dir: "desc" }} rowTone="over"
          cols={[{ key: "name", label: dim.label.replace("-wise", ""), link: "href" }, { key: "gross", label: "Gross", type: "number" }, { key: "accepted", label: "Accepted", type: "number" },
            { key: "rejected", label: "Rejected", type: "number" }, { key: "rework", label: "Rework", type: "number" }, { key: "rej_pct", label: "Rejection %", type: "percent", decimals: 2 }]}
          rows={grouped} totals={{ name: "Total", gross, accepted: acc, rejected: rej, rework: rwk, rej_pct: pct(rej, gross, 2) }} />
        <Note>Rows in red are above the {threshold}% rejection alert threshold (set in Alerts → Thresholds).</Note>
      </div>
    </div>
  );
}
