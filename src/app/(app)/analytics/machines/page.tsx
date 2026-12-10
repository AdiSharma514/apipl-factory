import type { Metadata } from "next";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { Meter } from "@/components/analytics/charts";
import { KpiCard, Note, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions } from "@/lib/analytics/queries";
import { fmtPct, fmtQty, type MachinePerfRow } from "@/lib/analytics/meta";
import { groupBy, pct, requireAny, sum } from "@/lib/analytics/page";

export const metadata: Metadata = { title: "Machine efficiency & OEE" };
const h = (m: number) => (Number(m) / 60).toFixed(1);

export default async function MachinesAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["analytics.production", "analytics.control_tower"]);
  const f = parseAnalytics(await searchParams, "this_week");
  const supabase = await createClient();
  const [rows, options] = await Promise.all([
    analytics<MachinePerfRow>(supabase, "analytics_machine_performance", f, { only: ["machine", "process", "shift"] }),
    loadFilterOptions(supabase, ["machines", "processes", "shifts"]),
  ]);
  const planned = sum(rows, (r) => r.planned_minutes), op = sum(rows, (r) => r.operating_minutes);
  const withOee = rows.filter((r) => r.oee_pct !== null);
  const byProcess = groupBy(rows, (r) => r.process_name ?? "No process");

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Machine efficiency & OEE" description={`${periodLabel(f)} · from the machine status history, downtime and production entries`}
        actions={ctx.can("analytics.configure") ? <Button variant="outline" asChild><Link href="/analytics/settings"><Settings2 /> Targets & ideal cycle times</Link></Button> : undefined} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "machine", label: "Machine", options: options.machines }, { key: "process", label: "Process", options: options.processes }, { key: "shift", label: "Shift", options: options.shifts }]} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Availability (all machines)" value={fmtPct(pct(op, planned))} hint="Running ÷ planned production time" />
        <KpiCard label="Running hours" value={h(op)} />
        <KpiCard label="Planned production hours" value={h(planned)} hint="Shift time − planned breaks − scheduled maintenance − time with no job" />
        <KpiCard label="Downtime hours" value={h(sum(rows, (r) => r.downtime_minutes))} href={`/analytics/downtime?${analyticsQs(f)}`} tone="warn" />
        <KpiCard label="Breakdowns" value={sum(rows, (r) => r.breakdown_count)} href={`/analytics/downtime?${analyticsQs(f)}`} />
        <KpiCard label="Machines with OEE" value={`${withOee.length} of ${rows.length}`} hint="OEE needs an ideal cycle time; others show Insufficient Data" />
      </div>

      <div className="space-y-4">
        {[...byProcess.entries()].map(([proc, list]) => (
          <Panel key={proc} title={proc} description={list.length > 1 ? "Machines of the same process — comparable with each other." : "Single machine in this process — compare it with its own targets."}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Machine</th><th className="px-2 font-medium">Availability</th><th className="px-2 font-medium">Performance</th>
                    <th className="px-2 font-medium">Quality</th><th className="px-2 font-medium">OEE</th><th className="px-2 text-right font-medium">Running h</th>
                    <th className="px-2 text-right font-medium">Downtime h</th><th className="px-2 text-right font-medium">Breakdowns</th><th className="px-2 text-right font-medium">Pieces / running h</th>
                    <th className="px-2 text-right font-medium">Accepted</th><th className="px-2 text-right font-medium">Rejection %</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.machine_id} className="border-b last:border-0 align-top">
                      <td className="py-2 pr-3">
                        <div className="font-medium">{r.machine_code}</div><div className="text-xs text-muted-foreground">{r.machine_name}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          Planned {h(r.planned_minutes)} h · waiting {h(r.waiting_minutes)} · changeover {h(r.changeover_minutes)} · stopped {h(r.stopped_minutes)} · maint. {h(r.maintenance_minutes)} · no job {h(r.no_work_minutes)}
                        </div>
                      </td>
                      <td className="px-2"><Meter value={r.availability_pct} target={r.target_availability_pct} label="Availability" /></td>
                      <td className="px-2">
                        {r.performance_pct !== null ? <Meter value={r.performance_pct} target={r.target_performance_pct} label="Performance" />
                          : <div className="text-xs text-muted-foreground">{r.ideal_rate_per_hour ? "Insufficient data" : "No ideal cycle time"}
                              {r.rate_vs_target_pct !== null && <div className="mt-0.5 text-foreground">Rate vs target {Number(r.rate_vs_target_pct).toFixed(0)}% <span className="text-muted-foreground">({fmtQty(r.target_rate_per_hour)}/h)</span></div>}</div>}
                      </td>
                      <td className="px-2"><Meter value={r.quality_pct} target={r.target_quality_pct} label="Quality" /></td>
                      <td className="px-2">{r.oee_pct !== null ? <Meter value={r.oee_pct} target={r.target_oee_pct} label="OEE" /> : <div className="max-w-44 text-xs text-muted-foreground">{r.oee_note}</div>}</td>
                      <td className="px-2 text-right tabular-nums">{h(r.operating_minutes)}</td>
                      <td className="px-2 text-right tabular-nums"><Link className="hover:underline" href={`/analytics/downtime?${analyticsQs(f, { machine: r.machine_id })}`}>{h(r.downtime_minutes)}</Link></td>
                      <td className="px-2 text-right tabular-nums">{r.breakdown_count}</td>
                      <td className="px-2 text-right tabular-nums">{r.rate_per_hour === null ? "—" : fmtQty(r.rate_per_hour)}{r.ideal_rate_per_hour ? <div className="text-[11px] text-muted-foreground">ideal {fmtQty(r.ideal_rate_per_hour)}</div> : null}</td>
                      <td className="px-2 text-right tabular-nums">{fmtQty(r.accepted)}</td>
                      <td className="px-2 text-right tabular-nums">{fmtPct(pct(Number(r.rejected), Number(r.gross), 2), 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        ))}
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No machines match these filters.</p>}
      </div>
      <Note>
        Availability = running time ÷ planned production time. Performance = (ideal cycle time × gross output) ÷ running time — only where an ideal cycle time is configured;
        otherwise the actual rate is compared with the machine&apos;s target rate instead. Quality = accepted ÷ gross. OEE = A × P × Q, shown only when all three are available.
        Thin markers show each machine&apos;s target.
      </Note>
    </div>
  );
}
