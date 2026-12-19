import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Wrench } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiCard, Panel } from "@/components/analytics/ui";
import { HBars } from "@/components/analytics/charts";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDate, todayIst } from "@/lib/purchase/meta";
import { bdStatus, hours, machineCategory, pctText, woSource } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Maintenance dashboard" };
type R = Record<string, unknown>;

export default async function MaintenanceDashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const sp = await searchParams;
  const to = sp.to || todayIst();
  const from = sp.from || `${to.slice(0, 7)}-01`;
  const supabase = await createClient();
  await supabase.rpc("run_maintenance_alerts"); // creates due PM work orders and sends PM / overdue reminders once a day
  const [{ data: d }, { data: stats }, { data: down }, { data: due }, { data: wos }, { data: live }] = await Promise.all([
    supabase.rpc("maintenance_dashboard", { p_from: from, p_to: to }),
    supabase.rpc("maintenance_machine_stats", { p_from: from, p_to: to, p: {} }),
    supabase.from("v_maintenance_breakdowns").select("id, breakdown_number, machine_name, problem_description, status, reported_at, technician_name, downtime_minutes").not("status", "in", "(resolved,closed)").order("reported_at"),
    supabase.from("v_maintenance_work_orders").select("id, work_order_number, machine_name, description, due_date, status, assigned_to_name, is_overdue").eq("source", "preventive").in("status", ["open", "assigned", "in_progress", "on_hold"]).order("due_date").limit(15),
    supabase.from("v_maintenance_work_orders").select("source, total_cost, machine_name, completed_at").in("status", ["completed", "closed"]).gte("completed_at", `${from}T00:00:00+05:30`).lte("completed_at", `${to}T23:59:59+05:30`).limit(5000),
    supabase.from("machines").select("id, current_status").eq("is_active", true),
  ]);
  const statusOf = new Map(((live ?? []) as R[]).map((m) => [String(m.id), String(m.current_status)]));
  const D = (d ?? {}) as R; const n = (k: string) => Number(D[k] ?? 0);
  const S = (stats ?? []) as R[];
  const costBy = (key: "machine_name" | "source") => { const m = new Map<string, number>(); for (const w of (wos ?? []) as R[]) m.set(String(w[key]), (m.get(String(w[key])) ?? 0) + Number(w.total_cost ?? 0)); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Maintenance" title="Maintenance dashboard" description="Breakdowns, preventive maintenance, work orders, spares and machine availability."
        actions={<>{(ctx.can("maintenance.request") || ctx.can("production.entry")) && <Button asChild size="sm" variant="destructive"><Link href="/maintenance/report"><AlertTriangle /> Report breakdown</Link></Button>}
          {ctx.can("maintenance.request") && <Button asChild size="sm" variant="outline"><Link href="/maintenance/report?kind=request"><Wrench /> Request maintenance</Link></Button>}</>} />
      <form className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3 text-sm">
        <label className="space-y-1"><span className="text-xs text-muted-foreground">From</span><Input type="date" name="from" defaultValue={from} aria-label="From" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">To</span><Input type="date" name="to" defaultValue={to} aria-label="To" /></label>
        <Button variant="outline">Apply</Button>
      </form>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        <KpiCard label="Machines down now" value={n("machines_down")} sub={`of ${n("machines")} machines`} tone={n("machines_down") ? "bad" : "good"} href="/maintenance/machines" emphasis />
        <KpiCard label="Open breakdowns" value={n("open_breakdowns")} tone={n("open_breakdowns") ? "bad" : "good"} href="/maintenance/breakdowns" />
        <KpiCard label="Breakdowns in period" value={n("breakdowns_period")} sub={`${hours(D.downtime_hours)} breakdown time`} href="/maintenance/breakdowns?tab=all" />
        <KpiCard label="PM due (today / tomorrow)" value={n("pm_due")} href="/maintenance/work-orders?tab=pm" tone={n("pm_due") ? "warn" : "neutral"} />
        <KpiCard label="PM overdue" value={n("pm_overdue")} tone={n("pm_overdue") ? "bad" : "good"} href="/maintenance/work-orders?tab=overdue" />
        <KpiCard label="PM completed in period" value={n("pm_done_period")} />
        <KpiCard label="Open work orders" value={n("open_work_orders")} sub={`${n("overdue_work_orders")} overdue`} href="/maintenance/work-orders" />
        <KpiCard label="Spares below minimum" value={n("low_spares")} tone={n("low_spares") ? "warn" : "good"} href="/maintenance/spares?low=1" />
        <KpiCard label="Maintenance cost (period)" value={inr(D.cost_period, 0)} hint="Spares at batch rate + labour + external + other, for work orders completed in the period." />
      </div>
      <Panel title="Machine availability, MTBF and MTTR" description="Availability = (available time − unplanned downtime) ÷ available time. Available time = shift time − planned maintenance. OEE only where production data allows.">
        <div className="overflow-x-auto"><table className="data-table min-w-[1100px] text-sm [&_td.text-right]:whitespace-nowrap">
          <thead><tr><th>Machine</th><th>Category</th><th className="text-right">Scheduled</th><th className="text-right">Running</th><th className="text-right">Planned maint.</th>
            <th className="text-right">Breakdown</th><th className="text-right">Breakdowns</th><th className="text-right">Availability</th><th className="text-right">MTBF</th><th className="text-right">MTTR</th><th className="text-right">OEE</th></tr></thead>
          <tbody>{S.map((m) => (
            <tr key={String(m.machine_id)} className="border-b last:border-0">
              <td className="py-1.5"><Link className="text-primary hover:underline" href={`/maintenance/machines/${m.machine_id}`}>{String(m.machine_name)}</Link></td>
              <td className="text-xs">{machineCategory(m.machine_category)}</td>
              <td className="text-right tabular-nums">{hours(m.scheduled_hours)}</td><td className="text-right tabular-nums">{hours(m.running_hours)}</td>
              <td className="text-right tabular-nums">{hours(m.planned_maintenance_hours)}</td><td className="text-right tabular-nums">{hours(m.breakdown_hours)}</td>
              <td className="text-right tabular-nums">{String(m.breakdowns)}</td><td className="text-right tabular-nums font-medium">{pctText(m.availability_pct)}</td>
              <td className="text-right tabular-nums">{m.mtbf_hours !== null ? hours(m.mtbf_hours) : "—"}</td><td className="text-right tabular-nums">{m.mttr_hours !== null ? hours(m.mttr_hours, 2) : "—"}</td>
              <td className="text-right text-xs tabular-nums" title={m.oee_note ? String(m.oee_note) : undefined}>{m.oee_pct !== null ? pctText(m.oee_pct) : <span className="text-muted-foreground">n/a</span>}</td></tr>))}</tbody></table></div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Open breakdowns">
          <ul className="space-y-2 text-sm">{(down ?? []).map((b) => (
            <li key={b.id}><div className="flex items-center gap-2"><Link className="font-medium text-primary hover:underline" href={`/maintenance/breakdowns/${b.id}`}>{b.breakdown_number}</Link>
              <span className="truncate">{b.machine_name}</span><span className="ml-auto"><StatusPill meta={bdStatus} status={b.status} /></span></div>
              <div className="text-xs text-muted-foreground">{b.problem_description} · {b.technician_name ?? "not assigned"} · down {Math.round(Number(b.downtime_minutes) / 60 * 10) / 10} h</div></li>))}
            {!down?.length && <li className="text-xs text-muted-foreground">No open breakdowns.</li>}</ul>
        </Panel>
        <Panel title="Preventive maintenance due">
          <ul className="space-y-2 text-sm">{(due ?? []).map((w) => (
            <li key={w.id}><div className="flex items-center gap-2"><Link className="font-medium text-primary hover:underline" href={`/maintenance/work-orders/${w.id}`}>{w.work_order_number}</Link>
              <span className="truncate">{w.machine_name}</span><span className={`ml-auto text-xs ${w.is_overdue ? "font-medium text-destructive" : ""}`}>{istDate(w.due_date)}</span></div>
              <div className="truncate text-xs text-muted-foreground">{w.description} · {w.assigned_to_name ?? "unassigned"}</div></li>))}
            {!due?.length && <li className="text-xs text-muted-foreground">Nothing due.</li>}</ul>
        </Panel>
        <Panel title="Cost by type" description="Completed work orders in the period">
          <HBars format="compact" rows={costBy("source").map(([k, v]) => ({ label: woSource[k] ?? k, value: Math.round(v) }))} empty="No completed work orders." />
        </Panel>
        <Panel title="Cost by machine" className="lg:col-span-2">
          <HBars format="compact" rows={costBy("machine_name").slice(0, 12).map(([k, v]) => ({ label: k, value: Math.round(v) }))} empty="No completed work orders." />
        </Panel>
        <Panel title="Machine status now">
          <ul className="space-y-1 text-sm">{S.map((m) => <li key={String(m.machine_id)} className="flex items-center gap-2"><span className="flex-1 truncate">{String(m.machine_name)}</span>{statusOf.get(String(m.machine_id)) && <MachineStatusBadge status={statusOf.get(String(m.machine_id))!} />}</li>)}</ul>
        </Panel>
      </div>
    </div>
  );
}

