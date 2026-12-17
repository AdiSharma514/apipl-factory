import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars, StackedBars } from "@/components/analytics/charts";
import { SERIES } from "@/lib/analytics/colors";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, Note, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions, loadNameMaps } from "@/lib/analytics/queries";
import { downtimeCategoryLabels, downtimeKindLabels, type DowntimeEvent } from "@/lib/analytics/meta";
import { groupBy, requireAny, sum } from "@/lib/analytics/page";
import { addDays, fmtDay, istDate } from "@/lib/planning/time";

export const metadata: Metadata = { title: "Downtime analytics" };
const mins = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}h ${String(Math.round(n % 60)).padStart(2, "0")}m` : `${Math.round(n)} min`);

function pareto(rows: [string, number][]) {
  const total = rows.reduce((s, [, v]) => s + v, 0);
  let cum = 0;
  return rows.sort((a, b) => b[1] - a[1]).map(([k, v]) => { cum += v; return { k, v, cum: total ? Math.round((cum / total) * 100) : 0 }; });
}

export default async function DowntimeAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["analytics.production", "analytics.control_tower"]);
  const f = parseAnalytics(await searchParams, "this_month");
  const supabase = await createClient();
  const [events, options, setting, names] = await Promise.all([
    analytics<DowntimeEvent>(supabase, "analytics_downtime_events", f),
    loadFilterOptions(supabase, ["machines", "processes", "shifts", "jobs"]),
    supabase.from("application_settings").select("value").eq("key", "analytics.repeat_breakdown_count").is("plant_id", null).maybeSingle(),
    loadNameMaps(supabase),
  ]);
  const repeatN = Number(setting.data?.value ?? 3) || 3;
  const loss = events.filter((e) => e.kind !== "maintenance");
  const bds = events.filter((e) => e.kind === "breakdown");
  const closedBds = bds.filter((e) => !e.is_open);
  const total = sum(loss, (e) => e.minutes_in_period);
  const longest = [...bds].sort((a, b) => b.total_minutes - a.total_minutes)[0];
  const catP = pareto([...groupBy(loss, (e) => e.category ?? (e.kind === "breakdown" ? "other" : e.kind)).entries()].map(([k, v]) => [k, sum(v, (e) => e.minutes_in_period)]));
  const reasonP = pareto([...groupBy(loss, (e) => e.reason.trim().toLowerCase()).entries()].map(([k, v]) => [v[0].reason, sum(v, (e) => e.minutes_in_period)])).slice(0, 10);
  const byMachine = [...groupBy(loss, (e) => e.machine_id).values()].map((v) => ({ id: v[0].machine_id, code: v[0].machine_code, name: v[0].machine_name, mins: sum(v, (e) => e.minutes_in_period), n: v.filter((e) => e.kind === "breakdown").length }))
    .sort((a, b) => b.mins - a.mins);
  const byProcess = [...groupBy(loss, (e) => e.process_name ?? "No process").entries()].map(([k, v]) => ({ k, mins: sum(v, (e) => e.minutes_in_period) })).sort((a, b) => b.mins - a.mins);
  const byShift = [...groupBy(loss, (e) => (e.shift_code && names.shift.get(e.shift_code)) || e.shift_code || "Not recorded").entries()].map(([k, v]) => ({ k, mins: sum(v, (e) => e.minutes_in_period), n: v.length })).sort((a, b) => b.mins - a.mins);
  const days: string[] = [];
  for (let d = f.from; d <= f.to && days.length < 400; d = addDays(d, 1)) days.push(d);
  const dayKey = (e: DowntimeEvent) => e.shift_date ?? istDate(e.started_at);
  const trendCats = catP.slice(0, 3).map((c) => c.k);
  const qs = (patch: Record<string, string | null> = {}) => analyticsQs(f, patch);

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Downtime & breakdowns" description={`${periodLabel(f)} · minutes are counted inside production time (planned breaks excluded); maintenance is shown separately`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "machine", label: "Machine", options: options.machines }, { key: "process", label: "Process", options: options.processes },
          { key: "shift", label: "Shift", options: options.shifts }, { key: "job", label: "Job", options: options.jobs }]} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Total downtime" value={mins(total)} tone={total ? "warn" : "good"} hint="Breakdowns and other stoppages (not maintenance) inside production time" />
        <KpiCard label="Breakdowns" value={bds.length} sub={`${bds.filter((e) => e.is_open).length} still open`} />
        <KpiCard label="Average time to repair" value={closedBds.length ? mins(sum(closedBds, (e) => e.total_minutes) / closedBds.length) : "—"} hint="Average duration of closed breakdowns (start → resolved)" />
        <KpiCard label="Longest breakdown" value={longest ? mins(longest.total_minutes) : "—"} sub={longest ? `${longest.machine_name ?? longest.machine_code} · ${longest.downtime_number}` : undefined} />
        <KpiCard label="Maintenance" value={mins(sum(events.filter((e) => e.kind === "maintenance"), (e) => e.minutes_in_period))} hint="Scheduled maintenance is excluded from planned production time" />
        <KpiCard label="Machines with repeated breakdowns" value={byMachine.filter((m) => m.n >= repeatN).length} sub={`${repeatN}+ breakdowns in the period`} tone={byMachine.some((m) => m.n >= repeatN) ? "bad" : "good"} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Pareto — downtime by category" description="Largest causes first, with cumulative share">
          <HBars format="minutes" rows={catP.map((c) => ({ label: downtimeCategoryLabels[c.k] ?? downtimeKindLabels[c.k] ?? c.k, value: c.v, sub: `${c.cum}% cum.` }))} empty="No downtime in this period." />
        </Panel>
        <Panel title="Pareto — top reasons" description="As written in the downtime entries">
          <HBars format="minutes" color={SERIES[1]} rows={reasonP.map((c) => ({ label: c.k, value: c.v, sub: `${c.cum}% cum.` }))} empty="No downtime in this period." />
        </Panel>
        <Panel title="Downtime trend" description={`Minutes per day — top ${trendCats.length} categories${catP.length > 3 ? " and other" : ""}`} className="xl:col-span-2">
          <StackedBars labels={days.map((d) => fmtDay(d, { day: "numeric", month: "short" }))} valueFormat="minutes"
            series={[...trendCats.map((c, i) => ({ name: downtimeCategoryLabels[c] ?? c, color: SERIES[i], values: days.map((d) => sum(loss.filter((e) => dayKey(e) === d && (e.category ?? e.kind) === c), (e) => e.minutes_in_period)) })),
              ...(catP.length > 3 ? [{ name: "Other", color: SERIES[3], values: days.map((d) => sum(loss.filter((e) => dayKey(e) === d && !trendCats.includes(e.category ?? e.kind)), (e) => e.minutes_in_period)) }] : [])]} />
        </Panel>
        <Panel title="Machine-wise downtime" description="Click a machine to filter">
          <HBars format="minutes" rows={byMachine.map((m) => ({ label: `${m.code} — ${m.name}`, value: m.mins, sub: `${m.n} breakdown(s)${m.n >= repeatN ? " · repeated" : ""}`, href: `/analytics/downtime?${qs({ machine: m.id })}`, color: m.n >= repeatN ? SERIES[1] : SERIES[0] }))} />
        </Panel>
        <div className="grid gap-4">
          <Panel title="Process-wise downtime"><HBars format="minutes" rows={byProcess.map((p) => ({ label: p.k, value: p.mins }))} /></Panel>
          <Panel title="Shift-wise downtime" description="Shift recorded on the downtime entry"><HBars format="minutes" rows={byShift.map((s) => ({ label: s.k, value: s.mins, sub: `${s.n} event(s)` }))} /></Panel>
        </div>
      </div>
      <Panel title="Downtime entries" description="The original records — click a number to open the downtime register" className="mt-4">
        <AnalyticsTable initialSort={{ key: "started", dir: "desc" }}
          cols={[{ key: "number", label: "Number", link: "href" }, { key: "machine", label: "Machine" }, { key: "kind", label: "Type" }, { key: "category", label: "Category" },
            { key: "reason", label: "Reason" }, { key: "started", label: "Started", type: "datetime" }, { key: "ended", label: "Ended", type: "datetime" },
            { key: "in_period", label: "In period", type: "minutes" }, { key: "total", label: "Total duration", type: "minutes" }, { key: "shift", label: "Shift" },
            { key: "job", label: "Job" }, { key: "resolution", label: "Resolution" }]}
          rows={events.map((e) => ({ number: e.downtime_number, href: `/production/downtime?q=${encodeURIComponent(e.downtime_number)}`, machine: e.machine_name ?? e.machine_code, kind: downtimeKindLabels[e.kind] ?? e.kind,
            category: e.category ? downtimeCategoryLabels[e.category] ?? e.category : "", reason: e.reason, started: e.started_at, ended: e.ended_at ?? (e.is_open ? "" : null),
            in_period: e.minutes_in_period, total: e.total_minutes, shift: (e.shift_code && names.shift.get(e.shift_code)) || e.shift_code, job: e.job_number, resolution: e.is_open ? "Open" : e.resolution }))} />
        <Note>“In period” counts only the part of a breakdown inside the selected period and shifts, minus planned breaks — it reconciles with machine availability. Total duration is the full repair time.</Note>
      </Panel>
    </div>
  );
}
