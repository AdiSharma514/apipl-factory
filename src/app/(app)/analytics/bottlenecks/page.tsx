import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars } from "@/components/analytics/charts";
import { SERIES } from "@/lib/analytics/colors";
import { KpiCard, Note, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions } from "@/lib/analytics/queries";
import { bottleneckStatusMeta, fmtPct, fmtQty, type BottleneckRow } from "@/lib/analytics/meta";
import { requireAny, sum } from "@/lib/analytics/page";

export const metadata: Metadata = { title: "Production bottlenecks" };
const hrs = (v: number | null) => (v === null || v === undefined ? "—" : Number(v) < 1 ? `${Math.round(Number(v) * 60)} min` : `${Number(v).toFixed(1)} h`);

export default async function BottlenecksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["analytics.production", "analytics.control_tower"]);
  const f = parseAnalytics(await searchParams, "this_week");
  const supabase = await createClient();
  const [rows, options] = await Promise.all([
    analytics<BottleneckRow>(supabase, "analytics_bottlenecks", f, { only: ["process", "customer", "product", "job", "shift", "machine"] }),
    loadFilterOptions(supabase, ["processes", "customers", "products", "jobs"]),
  ]);
  const flagged = rows.filter((r) => r.status !== "normal");
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Production bottlenecks" description={`WIP and waiting are current; processing time, availability and rate cover ${periodLabel(f)}.`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "process", label: "Process", options: options.processes }, { key: "customer", label: "Customer", options: options.customers },
          { key: "product", label: "Product", options: options.products }, { key: "job", label: "Job", options: options.jobs }]} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Total WIP (all processes)" value={fmtQty(sum(rows, (r) => r.wip_total))} hint="Pieces waiting + ready to move, from the WIP ledger" />
        <KpiCard label="Processes flagged" value={flagged.length} tone={flagged.length ? "warn" : "good"} sub={flagged.map((r) => r.process_name).join(", ") || "None"} />
        <KpiCard label="Operations past schedule" value={sum(rows, (r) => r.delayed_operations)} tone={sum(rows, (r) => r.delayed_operations) ? "bad" : "good"} />
        <KpiCard label="Waiting for a machine" value={sum(rows, (r) => r.waiting_assignment)} sub="Ready operations with no machine assigned" />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="WIP by process" description="Orange = flagged (high WIP or delays)">
          <HBars rows={rows.filter((r) => Number(r.wip_total) > 0).map((r) => ({ label: r.process_name, value: Number(r.wip_total), sub: `${r.jobs_waiting} job(s)`, color: r.status === "normal" ? SERIES[0] : SERIES[1],
            href: `/analytics/production?${analyticsQs(f, { tab: "jobs", process: r.process_id })}` }))} empty="No WIP now." />
        </Panel>
        <Panel title="Process analysis" className="xl:col-span-2" description="Click a process to see the affected jobs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-2 font-medium">Process</th><th className="px-2 text-right font-medium">WIP waiting</th><th className="px-2 text-right font-medium">Ready to move</th>
                  <th className="px-2 text-right font-medium" title="Average age of the oldest waiting quantity per job (now)">Waiting now (avg / oldest)</th>
                  <th className="px-2 text-right font-medium" title="Operations started in the period: arrival of WIP → start">Avg wait before start</th>
                  <th className="px-2 text-right font-medium">Avg processing</th><th className="px-2 text-right font-medium">Availability</th><th className="px-2 text-right font-medium">Pieces / h</th>
                  <th className="px-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.process_id} className={r.status === "normal" ? "border-b" : "border-b bg-pending-bg/40"}>
                    <td className="py-2 pr-2"><a className="font-medium hover:underline" href={`/analytics/production?${analyticsQs(f, { tab: "jobs", process: r.process_id })}`}>{r.process_name}</a>
                      <div className="text-xs text-muted-foreground">{r.machines} machine(s) · {r.ops_completed} op(s) completed in period</div></td>
                    <td className="px-2 text-right tabular-nums">{fmtQty(r.wip_waiting)}</td>
                    <td className="px-2 text-right tabular-nums">{fmtQty(r.wip_ready)}</td>
                    <td className="px-2 text-right tabular-nums">{hrs(r.avg_current_wait_hours)} / {hrs(r.max_current_wait_hours)}</td>
                    <td className="px-2 text-right tabular-nums">{hrs(r.avg_wait_hours)}</td>
                    <td className="px-2 text-right tabular-nums">{hrs(r.avg_processing_hours)}</td>
                    <td className="px-2 text-right tabular-nums">{fmtPct(r.availability_pct)}</td>
                    <td className="px-2 text-right tabular-nums">{r.rate_per_hour === null ? "—" : fmtQty(r.rate_per_hour)}</td>
                    <td className="px-2"><Badge variant={bottleneckStatusMeta[r.status]?.variant ?? "outline"}>{bottleneckStatusMeta[r.status]?.label ?? r.status}</Badge>
                      {r.status_reason && <div className="mt-1 max-w-72 text-xs text-muted-foreground">{r.status_reason}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 grid gap-2 text-xs sm:grid-cols-4">
            {[["Past scheduled end", "delayed_operations"], ["Waiting for a machine", "waiting_assignment"], ["Machine stopped for material", "waiting_material"], ["Waiting for quality approval", "waiting_quality"]].map(([l, k]) => (
              <div key={k} className="rounded-md border px-3 py-2"><div className="text-muted-foreground">{l}</div>
                <div className="mt-0.5 font-medium">{rows.filter((r) => Number(r[k as keyof BottleneckRow]) > 0).map((r) => `${r.process_name} ${r[k as keyof BottleneckRow]}`).join(" · ") || "None"}</div></div>
            ))}
          </div>
        </Panel>
      </div>
      <Note>High WIP = a process holding at least 1.5× the average WIP of processes with WIP (Settings: analytics.bottleneck_wip_factor). Delayed = operations past their scheduled end.
        Waiting for quality approval counts production entries awaiting approval and FG receipts awaiting QC.</Note>
    </div>
  );
}
