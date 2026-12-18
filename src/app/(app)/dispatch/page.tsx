import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Plus, Truck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Kpi, Progress } from "@/components/fg/form-dialog";
import { PriorityBadge } from "@/components/planning/badges";
import { DashboardLive } from "../dashboard/live";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadDispatchKpis } from "@/lib/fg/queries";
import { dispatchStatusMeta, loadingStatusMeta } from "@/lib/fg/meta";
import type { DispatchOrderRow, LoadingSessionRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { fmtIst } from "@/lib/planning/time";
import { timeAgo } from "@/lib/utils";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dispatch" };

export default async function DispatchDashboard() {
  const ctx = await requirePermission("dispatch.view");
  const supabase = await createClient();
  await supabase.rpc("raise_dispatch_alerts");
  const [kpis, activeRes, pendingRes, recentRes] = await Promise.all([
    loadDispatchKpis(supabase),
    allRows(supabase.from("v_loading_sessions").select("*").in("status", ["pending", "in_progress", "completed"]).order("created_at").order("id")),
    supabase.from("v_dispatch_orders").select("*").in("status", ["draft", "approved"]).order("planned_dispatch_date").limit(50),
    supabase.from("v_loading_sessions").select("*").eq("status", "dispatched").order("dispatched_at", { ascending: false }).limit(12),
  ]);
  const k = kpis!;
  const active = (activeRes.data ?? []) as LoadingSessionRow[];
  const pending = (pendingRes.data ?? []) as DispatchOrderRow[];
  const recent = (recentRes.data ?? []) as LoadingSessionRow[];
  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      <PageHeader eyebrow="Dispatch" title="Dispatch dashboard" description="Vehicles, loading and deliveries — live from dispatch records."
        actions={<div className="flex items-center gap-2"><DashboardLive tables={["loading_sessions", "fg_transactions", "dispatch_orders", "loading_items"]} />
          {ctx.can("dispatch.entry") && <Button asChild><Link href="/dispatch/orders/new"><Plus /> New dispatch</Link></Button>}</div>} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Pending dispatch orders" value={k.pending_dispatch_orders} sub={`${k.awaiting_approval} awaiting approval`} href="/dispatch/orders" />
        <Kpi label="Ready for dispatch" value={k.ready_for_dispatch} tone={k.ready_for_dispatch ? "text-maintenance" : undefined} sub="loading completed, confirm dispatch" href="/dispatch/loading" />
        <Kpi label="Vehicles under loading" value={k.vehicles_loading} tone={k.vehicles_loading ? "text-changeover" : undefined} sub={`${k.vehicles_waiting} waiting to start`} href="/dispatch/loading" />
        <Kpi label="Dispatched today" value={k.dispatched_today} sub={`${qty(k.qty_dispatched_today)} boxes`} href="/dispatch/history" />
        <Kpi label="Quantity dispatched today" value={qty(k.qty_dispatched_today)} tone="text-running" href="/reports?tab=daily_dispatch" />
        <Kpi label="Pending customer order qty" value={qty(k.pending_order_qty)} sub={Number(k.overdue_order_qty) ? <span className="text-breakdown">{qty(k.overdue_order_qty)} overdue</span> : "none overdue"} href="/dispatch/customers" />
        <Kpi label="FG available for dispatch" value={qty(k.fg_available)} tone="text-running" href="/fg/stock?status=available" />
        <Kpi label="FG reserved" value={qty(k.fg_reserved)} tone="text-maintenance" href="/fg/stock?status=reserved" />
      </div>

      <Card>
        <CardHeader className="flex-row items-start justify-between"><div><CardTitle>Active loading</CardTitle><CardDescription>Vehicles assigned, loading or waiting for dispatch confirmation</CardDescription></div>
          <Link href="/dispatch/loading" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">All loading <ArrowRight className="size-3" /></Link></CardHeader>
        <CardContent>
          {active.length === 0 ? <p className="text-sm text-muted-foreground">No vehicle is being loaded.</p> : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {active.map((s) => (
                <Link key={s.id} href={`/dispatch/loading/${s.id}`} className="block rounded-md border p-3 hover:shadow-sm">
                  <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 font-mono font-semibold"><Truck className="size-4" />{s.vehicle_number}</span>
                    <Badge variant={loadingStatusMeta[s.status].variant}>{loadingStatusMeta[s.status].label}</Badge></div>
                  <div className="mt-1 truncate text-sm">{s.customers}</div>
                  <div className="truncate text-xs text-muted-foreground">{s.dispatch_numbers} · {s.transporter_name ?? "no transporter"}</div>
                  <div className="mt-2 flex items-center gap-2 text-xs"><Progress value={Number(s.loading_quantity)} max={Number(s.planned_quantity)} className="flex-1" />
                    <span className="tabular-nums">{qty(s.loading_quantity)} / {qty(s.planned_quantity)}</span></div>
                  <div className="mt-1 text-[11px] text-muted-foreground">Supervisor {s.supervisor_name ?? "—"} · {s.started_at ? `started ${timeAgo(s.started_at)}` : "not started"}</div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Pending dispatch</CardTitle><CardDescription>Waiting for approval / stock or a vehicle</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            {pending.length === 0 && <p className="text-sm text-muted-foreground">Nothing pending.</p>}
            {pending.map((o) => (
              <Link key={o.id} href={`/dispatch/orders/${o.id}`} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted">
                <span className="min-w-0"><b className="font-mono">{o.dispatch_number}</b> · {o.customer_name}<span className="block truncate text-xs text-muted-foreground">
                  {o.order_number} · planned {o.planned_dispatch_date} · {qty(o.planned_quantity)} ({qty(o.reserved_quantity)} reserved){o.vehicles ? ` · ${o.vehicles}` : " · no vehicle"}</span></span>
                <span className="flex shrink-0 flex-col items-end gap-1"><Badge variant={dispatchStatusMeta[o.status].variant}>{dispatchStatusMeta[o.status].label}</Badge>{o.priority !== "normal" && <PriorityBadge priority={o.priority} />}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recently dispatched</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {recent.length === 0 && <p className="text-sm text-muted-foreground">No dispatches yet.</p>}
            {recent.map((s) => (
              <Link key={s.id} href={`/dispatch/loading/${s.id}`} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted">
                <span className="min-w-0"><b className="font-mono">{s.dispatch_numbers}</b> · {s.customers}<span className="block truncate text-xs text-muted-foreground">
                  {s.vehicle_number} · {s.transporter_name ?? "—"} · confirmed by {s.confirmed_by_name ?? "—"}</span></span>
                <span className="shrink-0 text-right text-xs"><b className="text-sm tabular-nums">{qty(s.dispatched_gross)}</b><br />{fmtIst(s.dispatched_at)}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
