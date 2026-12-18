import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Boxes, CheckCircle2, ClipboardCheck, Clock, Cog, Factory, Layers, PackageCheck, ScrollText, Users, XCircle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { P } from "@/lib/permissions";
import { loadKpis, loadMachineLive } from "@/lib/production/queries";
import { downtimeCategoryLabel, machineStatusInfo, machineStatusOrder, minutesLabel, qty } from "@/lib/production/meta";
import type { DowntimeRow, MachineLive, MachineStatusCode, WipRow } from "@/lib/production/types";
import { todayIst } from "@/lib/planning/time";
import { cn, timeAgo } from "@/lib/utils";
import { DashboardLive } from "./live";
import { InventorySection } from "./inventory-section";
import { loadDispatchKpis } from "@/lib/fg/queries";
import type { LoadingSessionRow } from "@/lib/fg/types";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dashboard" };

type Kpi = { label: string; value: string | number; icon: typeof Cog; href: string; tone?: string };

export default async function DashboardPage() {
  const ctx = await requirePermission(P.dashboardView);
  const supabase = await createClient();
  const prod = ctx.can("production.view");
  const today = todayIst();

  const count = async (table: string, perm: string) => {
    if (!ctx.can(perm)) return null;
    const { count } = await supabase.from(table).select("id", { count: "exact", head: true }).eq("is_active", true);
    return count ?? 0;
  };

  const [kpis, machines, todayEntries, openDowntime, delayedRes, wipRes, customers, products, operators, activity] = await Promise.all([
    prod ? loadKpis(supabase) : Promise.resolve(null),
    prod ? loadMachineLive(supabase) : Promise.resolve([] as MachineLive[]),
    prod ? allRows(supabase.from("v_production_entries").select("machine_name, shift_name, accepted_quantity, rejected_quantity, gross_quantity").eq("entry_status", "posted").eq("entry_date", today).order("id"), 5000) : Promise.resolve({ data: [] }),
    prod ? allRows(supabase.from("v_downtime_entries").select("*").is("ended_at", null).order("started_at").order("id")) : Promise.resolve({ data: [] }),
    prod && ctx.can("planning.view") ? supabase.from("v_production_jobs").select("id, job_number, customer_name, delivery_date, expected_completion_at, status, pending_quantity").eq("is_delayed", true).not("status", "in", "(completed,cancelled,draft)").order("delivery_date").limit(8) : Promise.resolve({ data: [] }),
    ctx.can("wip.view") ? allRows(supabase.from("v_wip_balances").select("process_name, operation_sequence, input_balance, output_balance, age_days").or("input_balance.gt.0,output_balance.gt.0").order("job_operation_id"), 5000) : Promise.resolve({ data: [] }),
    count("customers", P.customersView),
    count("products", P.productsView),
    count("operators", P.operatorsView),
    ctx.can(P.auditView) ? supabase.from("audit_logs").select("id, occurred_at, username, action, module, new_values, old_values").order("occurred_at", { ascending: false }).limit(8) : Promise.resolve({ data: null }),
  ]);

  const fgView = ctx.can("fg.view") || ctx.can("dispatch.view");
  const [dk, loadingRes] = await Promise.all([
    fgView ? loadDispatchKpis(supabase) : Promise.resolve(null),
    ctx.can("dispatch.view") ? allRows(supabase.from("v_loading_sessions").select("*").in("status", ["pending", "in_progress", "completed"]).order("created_at").order("id")) : Promise.resolve({ data: [] }),
  ]);
  const loadingNow = (loadingRes.data ?? []) as LoadingSessionRow[];
  const now = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const tiles: Kpi[] = kpis ? [
    { label: "Total machines", value: kpis.machines_total, icon: Cog, href: "/production" },
    { label: "Running", value: kpis.machines_running, icon: Cog, href: "/production", tone: kpis.machines_running ? "text-running" : undefined },
    { label: "Idle", value: kpis.machines_idle, icon: Clock, href: "/production" },
    { label: "Breakdown", value: kpis.machines_breakdown, icon: AlertTriangle, href: "/production/downtime", tone: kpis.machines_breakdown ? "text-breakdown" : undefined },
    { label: "Active jobs", value: kpis.active_jobs, icon: Factory, href: "/planning/jobs" },
    { label: "Accepted today", value: qty(kpis.accepted_today), icon: CheckCircle2, href: "/production/entries", tone: "text-running" },
    { label: "Rejected today", value: qty(kpis.rejected_today), icon: XCircle, href: "/production/entries", tone: Number(kpis.rejected_today) ? "text-breakdown" : undefined },
    { label: "Total WIP", value: qty(kpis.total_wip), icon: Layers, href: "/wip" },
    { label: "Jobs completed today", value: kpis.jobs_completed_today, icon: PackageCheck, href: "/reports?tab=job" },
    { label: "Delayed jobs", value: kpis.delayed_jobs, icon: Clock, href: "/planning/jobs", tone: kpis.delayed_jobs ? "text-pending" : undefined },
  ] : [
    customers !== null && { label: "Active customers", value: customers, icon: Users, href: "/masters/customers" },
    products !== null && { label: "Active products", value: products, icon: Boxes, href: "/masters/products" },
    operators !== null && { label: "Active operators", value: operators, icon: Factory, href: "/masters/operators" },
  ].filter(Boolean) as Kpi[];

  const entries = (todayEntries.data ?? []) as { machine_name: string; shift_name: string | null; accepted_quantity: number; rejected_quantity: number; gross_quantity: number }[];
  const byMachine = new Map<string, { acc: number; rej: number }>();
  const byShift = new Map<string, { acc: number; rej: number }>();
  for (const e of entries) {
    const m = byMachine.get(e.machine_name) ?? { acc: 0, rej: 0 }; m.acc += Number(e.accepted_quantity); m.rej += Number(e.rejected_quantity); byMachine.set(e.machine_name, m);
    const k = e.shift_name ?? "—"; const s = byShift.get(k) ?? { acc: 0, rej: 0 }; s.acc += Number(e.accepted_quantity); s.rej += Number(e.rejected_quantity); byShift.set(k, s);
  }
  const maxMachine = Math.max(1, ...[...byMachine.values()].map((v) => v.acc + v.rej));
  const wipByProcess = new Map<string, { seq: number; input: number; output: number; old: number }>();
  for (const w of (wipRes.data ?? []) as Pick<WipRow, "process_name" | "operation_sequence" | "input_balance" | "output_balance" | "age_days">[]) {
    const v = wipByProcess.get(w.process_name) ?? { seq: w.operation_sequence, input: 0, output: 0, old: 0 };
    v.input += Number(w.input_balance); v.output += Number(w.output_balance); v.old = Math.max(v.old, Number(w.age_days ?? 0)); wipByProcess.set(w.process_name, v);
  }
  const maxWip = Math.max(1, ...[...wipByProcess.values()].map((v) => v.input + v.output));
  const running = machines.filter((m) => m.current_status === "running");
  const downtime = (openDowntime.data ?? []) as DowntimeRow[];
  const delayed = (delayedRes.data ?? []) as { id: string; job_number: string; customer_name: string; delivery_date: string | null; expected_completion_at: string | null; status: string; pending_quantity: number }[];
  const counts = Object.fromEntries(machineStatusOrder.map((s) => [s, machines.filter((m) => m.display_status === s).length])) as Record<MachineStatusCode, number>;

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      <PageHeader eyebrow={now} title={`Welcome, ${ctx.fullName.split(" ")[0]}`} description={`${ctx.role?.name ?? ""}${ctx.plant ? ` · ${ctx.plant.name}` : ""}`}
        actions={<>
          {["analytics.control_tower", "analytics.production", "analytics.orders", "analytics.dispatch"].some((p) => ctx.can(p)) && (
            <Link href="/control-tower" className="inline-flex h-9 items-center gap-1 rounded-md border bg-card px-3 text-sm font-medium shadow-xs hover:bg-accent">Control Tower <ArrowRight className="size-4" /></Link>
          )}
          <DashboardLive tables={prod ? ["machines", "production_entries", "downtime_entries", "wip_transactions", "production_jobs"] : ["customers", "products", "operators"]} />
        </>} />

      {tiles.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {tiles.map((k) => (
            <Link key={k.label} href={k.href} className="group">
              <Card className="h-full transition-shadow group-hover:shadow-md">
                <CardContent className="flex items-start justify-between gap-2 p-4">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-muted-foreground">{k.label}</div>
                    <div className={cn("mt-1 truncate text-2xl font-semibold tabular-nums", k.tone ?? "text-navy-900")}>{k.value}</div>
                  </div>
                  <span className="rounded-md bg-secondary p-2 text-navy-700"><k.icon className="size-4" /></span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {prod && (
        <>
          {(downtime.length > 0 || (kpis?.pending_approvals ?? 0) > 0) && (
            <Card className="border-breakdown/40">
              <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="size-4 text-breakdown" /> Needs attention</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-3">
                {downtime.map((d) => (
                  <Link key={d.id} href={`/production/machines/${d.machine_id}`} className={cn("rounded-md border px-3 py-2 text-sm hover:shadow-sm", d.kind === "breakdown" ? "border-breakdown/40 bg-breakdown-bg/50" : "border-service/40 bg-service-bg/50")}>
                    <b>{d.machine_name}</b> · {d.kind === "breakdown" ? (d.category ? downtimeCategoryLabel[d.category] : "Breakdown") : "Maintenance"} · {minutesLabel(d.elapsed_minutes)}
                    <div className="max-w-64 truncate text-xs text-muted-foreground">{d.reason}</div>
                  </Link>
                ))}
                {(kpis?.pending_approvals ?? 0) > 0 && (
                  <Link href="/production/entries?status=pending_approval" className="rounded-md border border-pending/40 bg-pending-bg/50 px-3 py-2 text-sm hover:shadow-sm">
                    <ClipboardCheck className="mr-1 inline size-4 text-pending" /><b>{kpis!.pending_approvals}</b> production entr{kpis!.pending_approvals === 1 ? "y" : "ies"} waiting for approval
                  </Link>
                )}
              </CardContent>
            </Card>
          )}

          <div className="grid gap-6 xl:grid-cols-3">
            {/* A. Machine status */}
            <Card className="xl:col-span-2">
              <CardHeader className="flex-row items-start justify-between">
                <div><CardTitle>A · Machine status</CardTitle><CardDescription>Live from the shop floor</CardDescription></div>
                <Link href="/production" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Board <ArrowRight className="size-3" /></Link>
              </CardHeader>
              <CardContent>
                <div className="mb-4 flex flex-wrap gap-2">
                  {machineStatusOrder.filter((s) => counts[s] > 0).map((s) => (
                    <span key={s} className="inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs"><MachineStatusBadge status={s} /><b className="tabular-nums">{counts[s]}</b></span>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {machines.map((m) => (
                    <Link key={m.id} href={`/production/machines/${m.id}`} className={cn("rounded-md border border-l-4 bg-card p-3 hover:shadow-sm", machineStatusInfo[m.display_status].tile)}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0"><div className="truncate text-sm font-medium text-navy-900">{m.machine_name}</div></div>
                        <MachineStatusBadge status={m.display_status} />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="truncate">{m.job_number ? `${m.job_number} · ${m.process_name}` : m.status_reason ?? "No job"}</span>
                        <span className="shrink-0">{timeAgo(m.status_changed_at)}</span>
                      </div>
                      {m.job_number && m.progress_pct !== null && (
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full", machineStatusInfo[m.display_status].bar)} style={{ width: `${Math.min(100, Number(m.progress_pct))}%` }} /></div>
                      )}
                    </Link>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* B. Running jobs */}
            <Card>
              <CardHeader><CardTitle>B · Running jobs</CardTitle><CardDescription>{running.length} machine{running.length === 1 ? "" : "s"} producing</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                {running.length === 0 && <p className="text-sm text-muted-foreground">No machine is running.</p>}
                {running.map((m) => (
                  <Link key={m.id} href={m.operation_id ? `/production/operations/${m.operation_id}` : `/production/machines/${m.id}`} className="block rounded-md border p-3 hover:shadow-sm">
                    <div className="flex justify-between text-sm"><b className="font-mono">{m.job_number}</b><span className="text-xs text-muted-foreground">{m.machine_name}</span></div>
                    <div className="truncate text-xs text-muted-foreground">{m.process_name} · {m.customer_name}</div>
                    <div className="mt-1.5 flex items-center gap-2 text-xs">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-running" style={{ width: `${Math.min(100, Number(m.progress_pct ?? 0))}%` }} /></div>
                      <span className="tabular-nums">{qty(m.accepted_quantity)} / {qty(m.planned_quantity)}</span>
                    </div>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {/* C. Today's production */}
            <Card>
              <CardHeader><CardTitle>C · Today&apos;s production</CardTitle><CardDescription>Accepted (green) and rejected (red) by machine</CardDescription></CardHeader>
              <CardContent className="space-y-2">
                {byMachine.size === 0 && <p className="text-sm text-muted-foreground">Nothing recorded today yet.</p>}
                {[...byMachine.entries()].sort((a, b) => b[1].acc - a[1].acc).map(([m, v]) => (
                  <div key={m}>
                    <div className="flex justify-between text-xs"><span className="font-mono">{m}</span><span className="tabular-nums"><b>{qty(v.acc)}</b>{v.rej ? <span className="text-breakdown"> · {qty(v.rej)} rej</span> : null}</span></div>
                    <div className="mt-0.5 flex h-2 overflow-hidden rounded-full bg-muted">
                      <div className="bg-running" style={{ width: `${(v.acc / maxMachine) * 100}%` }} /><div className="bg-breakdown" style={{ width: `${(v.rej / maxMachine) * 100}%` }} />
                    </div>
                  </div>
                ))}
                {byShift.size > 0 && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {[...byShift.entries()].map(([s, v]) => <Badge key={s} variant="outline">Shift {s}: {qty(v.acc)}</Badge>)}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* D. WIP by process */}
            <Card>
              <CardHeader className="flex-row items-start justify-between">
                <div><CardTitle>D · WIP by process</CardTitle><CardDescription>Waiting (amber) and ready to move (blue)</CardDescription></div>
                <Link href="/wip" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">WIP <ArrowRight className="size-3" /></Link>
              </CardHeader>
              <CardContent className="space-y-2">
                {wipByProcess.size === 0 && <p className="text-sm text-muted-foreground">No WIP on the floor.</p>}
                {[...wipByProcess.entries()].sort((a, b) => a[1].seq - b[1].seq).map(([p, v]) => (
                  <div key={p}>
                    <div className="flex justify-between text-xs"><span>{p}</span><span className="tabular-nums"><b>{qty(v.input + v.output)}</b>{v.old >= 3 ? <span className="text-pending"> · oldest {v.old.toFixed(0)} d</span> : null}</span></div>
                    <div className="mt-0.5 flex h-2 overflow-hidden rounded-full bg-muted">
                      <div className="bg-pending" style={{ width: `${(v.input / maxWip) * 100}%` }} /><div className="bg-maintenance" style={{ width: `${(v.output / maxWip) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* E. Delayed jobs */}
            <Card>
              <CardHeader><CardTitle>E · Delayed jobs</CardTitle><CardDescription>Past expected completion or delivery</CardDescription></CardHeader>
              <CardContent className="space-y-2">
                {delayed.length === 0 && <p className="text-sm text-muted-foreground">No delayed jobs.</p>}
                {delayed.map((j) => (
                  <Link key={j.id} href={`/planning/jobs/${j.id}`} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm hover:shadow-sm">
                    <span className="min-w-0"><b className="font-mono">{j.job_number}</b><span className="block truncate text-xs text-muted-foreground">{j.customer_name}</span></span>
                    <span className="shrink-0 text-right text-xs"><span className="block text-pending">due {j.delivery_date ?? "—"}</span>{qty(j.pending_quantity)} pending</span>
                  </Link>
                ))}
                {(kpis?.downtime_minutes_today ?? 0) > 0 && <p className="pt-2 text-xs text-muted-foreground">Downtime today: <b>{minutesLabel(kpis!.downtime_minutes_today)}</b></p>}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {dk && (
        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div><CardTitle>Finished goods & dispatch</CardTitle><CardDescription>Stock and vehicles right now</CardDescription></div>
            <Link href="/dispatch" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Dispatch <ArrowRight className="size-3" /></Link>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {[
                ["FG available", qty(dk.fg_available), "/fg/stock?status=available", "text-running"],
                ["Reserved", qty(dk.fg_reserved), "/fg/stock?status=reserved", ""],
                ["On vehicles", qty(dk.fg_loading), "/dispatch/loading", ""],
                ["Quality hold", qty(dk.fg_quality_hold), "/fg/stock?status=quality_hold", Number(dk.fg_quality_hold) ? "text-pending" : ""],
                ["Vehicles loading", String(dk.vehicles_loading), "/dispatch/loading", dk.vehicles_loading ? "text-changeover" : ""],
                ["Waiting dispatch", String(dk.ready_for_dispatch), "/dispatch/loading", dk.ready_for_dispatch ? "text-maintenance" : ""],
                ["Dispatched today", qty(dk.qty_dispatched_today), "/dispatch/history", ""],
                ["Pending order qty", qty(dk.pending_order_qty), "/dispatch/customers", Number(dk.overdue_order_qty) ? "text-breakdown" : ""],
              ].map(([l, v, h, t]) => (
                <Link key={l} href={h} className="rounded-md border p-3 hover:shadow-sm">
                  <div className="text-[11px] font-medium text-muted-foreground">{l}</div><div className={cn("mt-0.5 text-xl font-semibold tabular-nums text-navy-900", t)}>{v}</div>
                </Link>
              ))}
            </div>
            {(dk.pending_fg_approvals > 0 || Number(dk.overdue_order_qty) > 0 || dk.returns_pending_inspection > 0) && (
              <div className="flex flex-wrap gap-2 text-sm">
                {dk.pending_fg_approvals > 0 && <Link href="/fg/receipts" className="rounded-md border border-pending/40 bg-pending-bg/50 px-3 py-1.5"><b>{dk.pending_fg_approvals}</b> FG receipt(s) waiting for quality approval</Link>}
                {Number(dk.overdue_order_qty) > 0 && <Link href="/dispatch/customers" className="rounded-md border border-breakdown/40 bg-breakdown-bg/50 px-3 py-1.5"><b>{qty(dk.overdue_order_qty)}</b> overdue for delivery</Link>}
                {dk.returns_pending_inspection > 0 && <Link href="/dispatch/returns" className="rounded-md border px-3 py-1.5"><b>{dk.returns_pending_inspection}</b> return(s) to inspect</Link>}
              </div>
            )}
            {loadingNow.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {loadingNow.map((s) => (
                  <Link key={s.id} href={`/dispatch/loading/${s.id}`} className="rounded-md border p-3 text-sm hover:shadow-sm">
                    <div className="flex justify-between"><b className="font-mono">{s.vehicle_number}</b><span className="text-xs text-muted-foreground">{s.status.replace("_", " ")}</span></div>
                    <div className="truncate text-xs text-muted-foreground">{s.customers}</div>
                    <div className="mt-1.5 flex items-center gap-2 text-xs"><div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-changeover" style={{ width: `${Math.min(100, Number(s.planned_quantity) ? (Number(s.loading_quantity) / Number(s.planned_quantity)) * 100 : 0)}%` }} /></div>
                      <span className="tabular-nums">{qty(s.loading_quantity)} / {qty(s.planned_quantity)}</span></div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {["materials.view", "materials.manage", "purchase.view", "analytics.materials"].some((p) => ctx.can(p)) && <InventorySection />}

      {activity.data && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent activity</CardTitle>
            <Link href="/audit-logs" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">All logs <ArrowRight className="size-3" /></Link>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3 md:grid-cols-2">
              {(activity.data as { id: number; occurred_at: string; username: string | null; action: string; module: string; new_values: Record<string, unknown> | null; old_values: Record<string, unknown> | null }[]).map((a) => {
                const v = a.new_values ?? a.old_values ?? {};
                const label = String(v.customer_name ?? v.product_name ?? v.machine_name ?? v.material_name ?? v.supplier_name ?? v.employee_name ?? v.location_name ?? v.entry_number ?? v.transfer_number ?? v.downtime_number ?? v.receipt_number ?? v.dispatch_number ?? v.loading_number ?? v.return_number ?? v.registration_number ?? v.transporter_name ?? v.job_number ?? v.order_number ?? v.process_name ?? v.shift_name ?? v.name ?? v.email ?? v.key ?? v.target_email ?? "");
                return (
                  <li key={a.id} className="flex gap-3 text-sm">
                    <ScrollText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="truncate"><span className="font-medium">{a.username ?? "system"}</span>{" "}
                        <span className="text-muted-foreground">{a.action === "INSERT" ? "created" : a.action === "UPDATE" ? "updated" : a.action === "PASSWORD_RESET" ? "reset password for" : "deleted"}</span>{" "}
                        <span>{a.module.replace(/_/g, " ")}</span> <span className="font-medium">{label}</span></div>
                      <div className="text-xs text-muted-foreground">{timeAgo(a.occurred_at)}</div>
                    </div>
                  </li>
                );
              })}
              {activity.data.length === 0 && <li className="text-sm text-muted-foreground">No activity yet.</li>}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
