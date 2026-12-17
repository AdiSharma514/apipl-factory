import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars, LineChart, Meter } from "@/components/analytics/charts";
import { REFERENCE, SERIES } from "@/lib/analytics/colors";
import { KpiCard, NotAvailable, Panel } from "@/components/analytics/ui";
import { requireSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel, rpcFilters, type Preset } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions, refreshAlerts } from "@/lib/analytics/queries";
import {
  downtimeCategoryLabels, fmtCompact, fmtInr, fmtPct, fmtQty, severityMeta,
  type AlertRow, type BottleneckRow, type ControlTower, type CustomerRow, type DowntimeEvent, type JobProgressRow, type MachinePerfRow, type SummaryRow,
} from "@/lib/analytics/meta";
import { defaultLayout, layouts, resolveWidgets, widgetCatalog, type LayoutId, type WidgetId, type WidgetPref } from "@/lib/analytics/widgets";
import { fmtDay } from "@/lib/planning/time";
import { Customise } from "./customise";

export const metadata: Metadata = { title: "Management Control Tower" };

export default async function ControlTowerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireSession();
  if (!["analytics.control_tower", "analytics.production", "analytics.orders", "analytics.dispatch"].some((p) => ctx.can(p))) redirect("/dashboard");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: pref } = await supabase.from("dashboard_preferences").select("layout, widgets, default_period").eq("dashboard_key", "control_tower").maybeSingle();
  const f = parseAnalytics(sp, ((pref?.default_period as Preset | undefined) ?? "today") as Exclude<Preset, "custom">);
  const layout = ((pref?.layout as LayoutId | undefined) ?? defaultLayout(ctx.role?.code));
  const widgets = resolveWidgets(ctx.can, layout, (pref?.widgets as WidgetPref[] | undefined) ?? null);
  const show = new Set(widgets.filter((w) => w.visible).map((w) => w.id));
  const has = (...ids: WidgetId[]) => ids.some((id) => show.has(id));
  const qs = analyticsQs(f);
  const dayQs = (d: string) => analyticsQs({ ...f, preset: "custom", from: d, to: d });

  if (ctx.can("alerts.view")) await refreshAlerts(supabase);
  const safe = async <T,>(p: PromiseLike<T>, fallback: T) => { try { return await p; } catch { return fallback; } };
  const machineFilters = ["machine", "process", "shift"] as const;

  const [ct, trend, machines, downtime, wip, jobs, dispatches, customers, alerts, costing, matUsage, matLow, options] = await Promise.all([
    has("production_kpis", "machine_kpis", "inventory_kpis", "order_kpis")
      ? safe(supabase.rpc("analytics_control_tower", { p_from: f.from, p_to: f.to, p_filters: rpcFilters(f) }).then((r) => r.data as ControlTower | null), null)
      : null,
    has("production_trend") ? safe(analytics<SummaryRow>(supabase, "analytics_production_summary", f, { extra: { p_grain: f.grain } }), []) : [],
    has("machine_oee") ? safe(analytics<MachinePerfRow>(supabase, "analytics_machine_performance", f, { only: [...machineFilters] }), []) : [],
    has("downtime_pareto") ? safe(analytics<DowntimeEvent>(supabase, "analytics_downtime_events", f), []) : [],
    has("wip_process") ? safe(analytics<BottleneckRow>(supabase, "analytics_bottlenecks", f), []) : [],
    has("delayed_jobs") ? safe(analytics<JobProgressRow>(supabase, "analytics_job_progress", f), []) : [],
    has("pending_dispatch") ? supabase.from("v_dispatch_orders").select("id, dispatch_number, customer_name, planned_dispatch_date, status, planned_quantity, dispatched_quantity, reserved_quantity")
      .in("status", ["draft", "approved", "loading", "partially_dispatched"]).order("planned_dispatch_date").limit(8).then((r) => r.data ?? []) : [],
    has("top_customers") ? safe(analytics<CustomerRow>(supabase, "analytics_customers", f, { only: ["customer", "product"] }), []) : [],
    has("attention") ? supabase.from("v_management_alerts").select("*").in("status", ["open", "acknowledged", "in_progress"]).order("triggered_at", { ascending: false }).limit(200).then((r) => (r.data ?? []) as AlertRow[]) : [],
    has("costing") ? supabase.from("v_job_costing").select("production_job_id, job_number, customer_name, actual_per_box, estimated_per_box, cost_variance_pct, actual_complete, actual_at")
      .not("actual_version_id", "is", null).order("actual_at", { ascending: false }).limit(200).then((r) => r.data ?? []) : [],
    has("materials") ? safe(analytics<{ category: string; consumed: number; wastage: number; unit_code: string | null }>(supabase, "analytics_material_usage", f, { only: ["customer", "product", "job", "machine"] }), []) : [],
    has("materials") ? supabase.from("v_materials").select("material_code, material_name, store_stock, reorder_level, unit_code").eq("below_reorder", true).limit(8).then((r) => r.data ?? []) : [],
    loadFilterOptions(supabase, ["machines", "customers", "products", "jobs", "shifts"]),
  ]);

  const p = ct?.production, m = ct?.machines, inv = ct?.inventory, o = ct?.orders, d = ct?.dispatch;
  const sevOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };
  const attention = [...alerts].sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity] || b.triggered_at.localeCompare(a.triggered_at));
  const byCat = new Map<string, number>();
  for (const e of downtime) if (e.kind !== "maintenance") byCat.set(e.category ?? "other", (byCat.get(e.category ?? "other") ?? 0) + Number(e.minutes_in_period));
  const pareto = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
  const paretoTotal = pareto.reduce((s, [, v]) => s + v, 0);
  let cum = 0;
  const title = ctx.can("analytics.control_tower") ? "Management Control Tower" : `${layouts[layout].label} dashboard`;
  const delayed = jobs.filter((j) => j.is_delayed && j.status !== "completed").sort((a, b) => b.delay_days - a.delay_days);
  const matByCat = new Map<string, { c: number; w: number; u: string }>();
  for (const r of matUsage) { const x = matByCat.get(r.category) ?? { c: 0, w: 0, u: r.unit_code ?? "" }; x.c += Number(r.consumed); x.w += Number(r.wastage); matByCat.set(r.category, x); }
  const costRows = costing as { production_job_id: string; job_number: string; customer_name: string; actual_per_box: number | null; estimated_per_box: number | null; cost_variance_pct: number | null; actual_complete: boolean }[];

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management intelligence" title={title} description={`${periodLabel(f)}. Every figure is calculated from production entries, machine history, WIP, FG and dispatch records.`}
        actions={ctx.can("dashboard.configure") ? <Customise layout={layout} defaultPeriod={(pref?.default_period as string) ?? "today"} widgets={widgets.map((w) => ({ ...w, title: widgetCatalog.find((c) => c.id === w.id)!.title }))} /> : undefined} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={ct?.generated_at ?? new Date().toISOString()}
        filters={[{ key: "machine", label: "Machine", options: options.machines }, { key: "customer", label: "Customer", options: options.customers },
          { key: "product", label: "Product", options: options.products }, { key: "job", label: "Job", options: options.jobs }, { key: "shift", label: "Shift", options: options.shifts }]} />

      <div className="grid gap-4 xl:grid-cols-2">
        {widgets.filter((w) => w.visible).map((w) => {
          switch (w.id) {
            case "attention": return (
              <Panel key={w.id} title="Needs attention today" className="xl:col-span-2"
                description={attention.length ? `${attention.length} open alert(s). Checked automatically when this page opens (at most every 5 minutes).` : "No open alerts."}
                actions={<Link href="/alerts" className="font-medium text-navy-800 hover:underline">Alerts centre →</Link>}>
                {attention.length === 0 ? <p className="text-sm text-muted-foreground">Nothing needs attention right now.</p> : (
                  <ul className="grid gap-2 md:grid-cols-2">
                    {attention.slice(0, 8).map((a) => (
                      <li key={a.id}>
                        <Link href={a.link ?? "/alerts"} className="flex items-start gap-2 rounded-md border px-3 py-2 hover:bg-accent">
                          <AlertTriangle className={a.severity === "critical" ? "mt-0.5 size-4 shrink-0 text-breakdown" : a.severity === "warning" ? "mt-0.5 size-4 shrink-0 text-pending" : "mt-0.5 size-4 shrink-0 text-maintenance"} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{a.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">{severityMeta[a.severity]?.label} · {a.type_label}{a.description ? ` · ${a.description}` : ""}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            );
            case "production_kpis": return p ? (
              <Panel key={w.id} title="Production" description="Operation output on all machines (posted entries, by shift date). Finished output = accepted at each job's last operation (unique boxes).">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <KpiCard label="Finished output" value={fmtQty(p.finished_output)} href={`/analytics/production?${qs}`} emphasis hint="Accepted quantity at the last operation of each job — unique finished pieces" />
                  <KpiCard label="Production target" value={fmtQty(p.planned)} href={`/analytics/production?${qs}`} hint="Scheduled quantity of machine assignments in the period, spread over their scheduled time" />
                  <KpiCard label="Achievement" value={fmtPct(p.achievement_pct)} tone={p.achievement_pct === null ? "neutral" : p.achievement_pct >= 90 ? "good" : p.achievement_pct >= 70 ? "warn" : "bad"}
                    href={`/analytics/production?${qs}`} hint="Accepted operation output ÷ production target" sub={p.achievement_pct === null ? "No schedule in the period" : undefined} />
                  <KpiCard label="Accepted (all operations)" value={fmtQty(p.accepted)} href={`/analytics/production?${analyticsQs(f, { tab: "machines" })}`} hint="Gross − rejected, summed over every operation" />
                  <KpiCard label="Rejected" value={fmtQty(p.rejected)} href={`/analytics/quality?${qs}`} tone={Number(p.rejected) > 0 ? "warn" : "neutral"} sub={`Rework recorded ${fmtQty(p.rework)}`} />
                  <KpiCard label="Rejection %" value={fmtPct(p.rejection_pct, 2)} href={`/analytics/quality?${qs}`} hint="Rejected ÷ gross production" tone={(p.rejection_pct ?? 0) > 3 ? "bad" : "neutral"} />
                </div>
              </Panel>
            ) : null;
            case "machine_kpis": return m ? (
              <Panel key={w.id} title="Machine performance" description="Status counts are live; availability and downtime cover the period.">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <KpiCard label="Active machines" value={m.active} href="/production" />
                  <KpiCard label="Running now" value={m.running} tone={m.running ? "good" : "neutral"} href="/production" />
                  <KpiCard label="Idle / waiting" value={m.idle} href="/production" />
                  <KpiCard label="Breakdown / maintenance" value={m.breakdown} tone={m.breakdown ? "bad" : "neutral"} href={`/analytics/downtime?${qs}`} />
                  <KpiCard label="Availability" value={fmtPct(m.availability_pct)} href={`/analytics/machines?${qs}`} hint="Running time ÷ planned production time (shift time − breaks − maintenance − no-work time)"
                    sub={`${m.operating_hours} running hours`} tone={m.availability_pct === null ? "neutral" : m.availability_pct >= 85 ? "good" : "warn"} />
                  <KpiCard label="Avg downtime per breakdown" value={m.avg_downtime_minutes === null ? "—" : `${Math.round(m.avg_downtime_minutes)} min`} href={`/analytics/downtime?${qs}`}
                    sub={`${m.breakdowns} breakdown(s) · ${Math.round(Number(m.downtime_minutes))} min down`} />
                </div>
              </Panel>
            ) : null;
            case "inventory_kpis": return ct && (inv || ct.wip) ? (
              <Panel key={w.id} title="Inventory" description="Current balances from the WIP and FG ledgers; dispatched = confirmed dispatches in the period.">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {ct.wip && <KpiCard label="Total WIP" value={fmtQty(ct.wip.total)} href={`/analytics/bottlenecks?${qs}`} hint="Pieces waiting or ready to move at every process (not production)" />}
                  {inv && <>
                    <KpiCard label="FG available" value={fmtQty(inv.fg_available)} href="/fg/stock" tone="good" hint="Free stock — reserved stock is not counted" />
                    <KpiCard label="FG reserved" value={fmtQty(inv.fg_reserved)} href="/fg/stock" />
                    <KpiCard label="Loading in progress" value={fmtQty(inv.loading)} href="/dispatch/loading" hint="Loaded on vehicles, not yet dispatched" />
                    <KpiCard label="Dispatched" value={fmtQty(inv.dispatched_in_period)} href={`/analytics/dispatch?${qs}`} sub={d ? `${d.trips_in_period} vehicle trip(s)` : undefined} />
                    {Number(inv.quality_hold) > 0 && <KpiCard label="Quality hold" value={fmtQty(inv.quality_hold)} href="/fg/stock" tone="warn" />}
                  </>}
                </div>
              </Panel>
            ) : null;
            case "order_kpis": return o ? (
              <Panel key={w.id} title="Orders" description="Current position.">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <KpiCard label="Active customer orders" value={o.active_orders} href="/planning/orders" />
                  <KpiCard label="Active production jobs" value={o.active_jobs} href="/planning/jobs" />
                  <KpiCard label="Delayed jobs" value={o.delayed_jobs} tone={o.delayed_jobs ? "bad" : "good"} href={`/analytics/production?${analyticsQs(f, { tab: "jobs" })}`} />
                  {d && <KpiCard label="Pending dispatch orders" value={d.pending_dispatch_orders} href="/dispatch/orders" sub={d.delayed_dispatch_orders ? `${d.delayed_dispatch_orders} past planned date` : undefined} tone={d.delayed_dispatch_orders ? "warn" : "neutral"} />}
                  <KpiCard label="Overdue deliveries" value={o.overdue_deliveries} tone={o.overdue_deliveries ? "bad" : "good"} href={`/analytics/customers?${analyticsQs(f, { tab: "fulfilment" })}`} hint="Orders with quantity not dispatched by the delivery date" />
                </div>
              </Panel>
            ) : null;
            case "production_trend": return (
              <Panel key={w.id} title="Production target vs accepted" description={`${f.grain === "day" ? "Daily" : f.grain === "week" ? "Weekly" : "Monthly"} · operation output`}
                actions={<Link href={`/analytics/production?${qs}`} className="font-medium text-navy-800 hover:underline">Details →</Link>}>
                <LineChart labels={trend.map((t) => (f.grain === "month" ? fmtDay(t.period_start, { month: "short", year: "2-digit" }) : fmtDay(t.period_start, { day: "numeric", month: "short" })))}
                  series={[{ name: "Target", values: trend.map((t) => Number(t.planned)), color: REFERENCE, dashed: true },
                    { name: "Accepted", values: trend.map((t) => Number(t.accepted)), color: SERIES[0] },
                    { name: "Finished output", values: trend.map((t) => Number(t.finished_output)), color: SERIES[2] }]} />
              </Panel>
            );
            case "machine_oee": return (
              <Panel key={w.id} title="Machine efficiency" description="OEE only where an ideal cycle time is configured; otherwise “Insufficient data”."
                actions={<Link href={`/analytics/machines?${qs}`} className="font-medium text-navy-800 hover:underline">All machines →</Link>}>
                {machines.length === 0 ? <NotAvailable>No machine history for this period.</NotAvailable> : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-medium">Machine</th><th className="px-2 font-medium">Availability</th><th className="px-2 font-medium">Quality</th><th className="px-2 font-medium">OEE</th><th className="px-2 text-right font-medium">Pieces/h</th></tr></thead>
                      <tbody>
                        {machines.slice(0, 8).map((r) => (
                          <tr key={r.machine_id} className="border-t">
                            <td className="py-1.5 pr-2"><Link href={`/analytics/machines?${analyticsQs(f, { machine: r.machine_id })}`} className="font-medium hover:underline">{r.machine_name ?? r.machine_code}</Link><div className="text-xs text-muted-foreground">{r.process_name ?? "—"}</div></td>
                            <td className="px-2"><Meter value={r.availability_pct} target={r.target_availability_pct} label="Availability" /></td>
                            <td className="px-2"><Meter value={r.quality_pct} target={r.target_quality_pct} label="Quality" /></td>
                            <td className="px-2">{r.oee_pct === null ? <span className="text-xs text-muted-foreground" title={r.oee_note ?? ""}>Insufficient data</span> : <Meter value={r.oee_pct} target={r.target_oee_pct} label="OEE" />}</td>
                            <td className="px-2 text-right tabular-nums">{r.rate_per_hour === null ? "—" : fmtQty(r.rate_per_hour)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
            );
            case "downtime_pareto": return (
              <Panel key={w.id} title="Downtime by cause" description={`${Math.round(paretoTotal)} min lost in production time (maintenance excluded) · cumulative share shown`}
                actions={<Link href={`/analytics/downtime?${qs}`} className="font-medium text-navy-800 hover:underline">Analysis →</Link>}>
                <HBars empty="No downtime in this period." format="minutes" rows={pareto.map(([k, v]) => {
                  cum += v;
                  return { label: downtimeCategoryLabels[k] ?? k, value: v, sub: `${Math.round((cum / paretoTotal) * 100)}% cum.`, href: `/analytics/downtime?${qs}` };
                })} />
              </Panel>
            );
            case "wip_process": return (
              <Panel key={w.id} title="WIP by process" description="Current pieces waiting + ready to move. Highlights processes with unusual WIP or delays."
                actions={<Link href={`/analytics/bottlenecks?${qs}`} className="font-medium text-navy-800 hover:underline">Bottlenecks →</Link>}>
                <HBars empty="No WIP." rows={wip.filter((b) => Number(b.wip_total) > 0).map((b) => ({
                  label: b.process_name, value: Number(b.wip_total), href: `/analytics/bottlenecks?${qs}`,
                  sub: b.status === "normal" ? `${b.jobs_waiting} job(s) waiting` : b.status === "high_wip" ? "High WIP" : b.status === "delayed" ? "Delayed" : "High WIP · Delayed",
                  color: b.status === "normal" ? SERIES[0] : SERIES[1],
                }))} />
              </Panel>
            );
            case "delayed_jobs": return (
              <Panel key={w.id} title="Delayed jobs" description={`${delayed.length} job(s) past their expected completion or schedule`}
                actions={<Link href={`/analytics/production?${analyticsQs(f, { tab: "jobs" })}`} className="font-medium text-navy-800 hover:underline">Job-wise →</Link>}>
                {delayed.length === 0 ? <p className="text-sm text-muted-foreground">No delayed jobs.</p> : (
                  <ul className="divide-y text-sm">
                    {delayed.slice(0, 7).map((j) => (
                      <li key={j.production_job_id} className="flex items-center justify-between gap-3 py-1.5">
                        <Link href={`/planning/jobs/${j.production_job_id}`} className="min-w-0">
                          <span className="font-medium hover:underline">{j.job_number}</span>
                          <span className="block truncate text-xs text-muted-foreground">{j.customer_name} · at {j.current_operation} · {fmtPct(j.completion_pct, 0)} done</span>
                        </Link>
                        <Badge variant="breakdown">{j.delay_days} day{j.delay_days === 1 ? "" : "s"} late</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            );
            case "pending_dispatch": return (
              <Panel key={w.id} title="Pending dispatch" description="Dispatch orders not yet dispatched, earliest planned date first"
                actions={<Link href={`/analytics/dispatch?${qs}`} className="font-medium text-navy-800 hover:underline">Dispatch analytics →</Link>}>
                {(dispatches as { id: string; dispatch_number: string; customer_name: string; planned_dispatch_date: string; planned_quantity: number; dispatched_quantity: number; reserved_quantity: number }[]).length === 0
                  ? <p className="text-sm text-muted-foreground">Nothing pending.</p> : (
                  <ul className="divide-y text-sm">
                    {(dispatches as { id: string; dispatch_number: string; customer_name: string; planned_dispatch_date: string; planned_quantity: number; dispatched_quantity: number; reserved_quantity: number }[]).map((x) => (
                      <li key={x.id} className="flex items-center justify-between gap-3 py-1.5">
                        <Link href={`/dispatch/orders/${x.id}`} className="min-w-0"><span className="font-medium hover:underline">{x.dispatch_number}</span>
                          <span className="block truncate text-xs text-muted-foreground">{x.customer_name} · {fmtQty(Number(x.planned_quantity) - Number(x.dispatched_quantity))} to go · {fmtQty(x.reserved_quantity)} reserved</span></Link>
                        <span className={x.planned_dispatch_date < f.to && x.planned_dispatch_date < new Date().toISOString().slice(0, 10) ? "text-xs font-medium text-breakdown" : "text-xs text-muted-foreground"}>{fmtDay(x.planned_dispatch_date)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            );
            case "top_customers": return (
              <Panel key={w.id} title="Top customers by ordered quantity" description="Orders placed in the period · dispatch · on-time delivery"
                actions={<Link href={`/analytics/customers?${qs}`} className="font-medium text-navy-800 hover:underline">Customer performance →</Link>}>
                <HBars empty="No orders in this period." rows={customers.filter((c) => Number(c.ordered_quantity) > 0).slice(0, 6).map((c) => ({
                  label: c.customer_name, value: Number(c.ordered_quantity), href: `/analytics/customers?${analyticsQs(f, { customer: c.customer_id })}`,
                  sub: `${fmtCompact(c.dispatched_quantity)} dispatched${c.on_time_pct === null ? "" : ` · ${fmtPct(c.on_time_pct, 0)} on time`}`,
                }))} />
              </Panel>
            );
            case "costing": {
              const done = costRows.filter((c) => c.actual_per_box !== null);
              const over = done.filter((c) => (c.cost_variance_pct ?? 0) > 0);
              return (
                <Panel key={w.id} title="Manufacturing cost (actual)" description="Latest actual costing per job · cost per accepted box · confidential"
                  actions={<Link href="/costing" className="font-medium text-navy-800 hover:underline">Costing →</Link>}>
                  {done.length === 0 ? <NotAvailable>No actual costing calculated yet. Actual cost needs recorded material consumption, rates and expenses — open Costing to calculate.</NotAvailable> : (
                    <>
                      <div className="mb-3 grid grid-cols-2 gap-2">
                        <KpiCard label="Jobs costed (actual)" value={done.length} sub={`${done.filter((c) => !c.actual_complete).length} with missing inputs`} href="/costing" />
                        <KpiCard label="Above estimate" value={over.length} tone={over.length ? "warn" : "good"} href="/costing" />
                      </div>
                      <ul className="divide-y text-sm">
                        {done.slice(0, 5).map((c) => (
                          <li key={c.production_job_id} className="flex items-center justify-between gap-2 py-1.5">
                            <Link href={`/costing/jobs/${c.production_job_id}`} className="min-w-0"><span className="font-medium hover:underline">{c.job_number}</span><span className="block truncate text-xs text-muted-foreground">{c.customer_name}{!c.actual_complete ? " · incomplete inputs" : ""}</span></Link>
                            <span className="text-right tabular-nums">{fmtInr(c.actual_per_box)}<span className="block text-xs text-muted-foreground">{c.cost_variance_pct === null ? "no estimate" : `${Number(c.cost_variance_pct) > 0 ? "+" : ""}${Number(c.cost_variance_pct).toFixed(1)}% vs est.`}</span></span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </Panel>
              );
            }
            case "materials": return (
              <Panel key={w.id} title="Raw material" description="Used in the period (consumed + wasted) · items below reorder level"
                actions={<Link href={`/analytics/materials?${qs}`} className="font-medium text-navy-800 hover:underline">Material analytics →</Link>}>
                {matByCat.size === 0 ? <NotAvailable>No material consumption recorded in this period. Consumption appears here once the store records issues and usage against jobs.</NotAvailable>
                  : <HBars rows={[...matByCat.entries()].map(([k, v]) => ({ label: k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), value: v.c + v.w, sub: `${v.u} · ${fmtQty(v.w)} wasted` }))} />}
                {(matLow as { material_code: string; material_name: string; store_stock: number; reorder_level: number; unit_code: string }[]).length > 0 && (
                  <div className="mt-3 rounded-md bg-pending-bg px-3 py-2 text-xs text-pending">
                    Below reorder: {(matLow as { material_name: string; store_stock: number; unit_code: string }[]).map((x) => `${x.material_name} (${fmtQty(x.store_stock)} ${x.unit_code ?? ""})`).join(", ")}
                  </div>
                )}
              </Panel>
            );
          }
        })}
      </div>
      {!ct && has("production_kpis", "machine_kpis", "inventory_kpis", "order_kpis") && (
        <p className="mt-4 text-sm text-muted-foreground">KPIs could not be loaded. <Link href="/control-tower" className="inline-flex items-center gap-1 text-navy-800 underline">Reload <ArrowRight className="size-3" /></Link></p>
      )}
    </div>
  );
}
