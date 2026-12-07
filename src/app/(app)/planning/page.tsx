import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, ArrowRight, CalendarCheck, CalendarX, ClipboardList, Cog, Factory, Hourglass, Truck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import { FlagBadges, JobStatusBadge, PriorityBadge } from "@/components/planning/badges";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadMachines } from "@/lib/planning/queries";
import { loadSchedule } from "@/lib/planning/schedule";
import { priorityMeta, scheduleTone, toneClasses } from "@/lib/planning/meta";
import { addDays, fmtDay, fmtIst, istDayStart, todayIst } from "@/lib/planning/time";
import type { JobRow, ScheduleRow } from "@/lib/planning/types";
import { cn, formatDate, formatNumber } from "@/lib/utils";
import { DashboardFilters } from "./dashboard-filters";
import { DashboardLive } from "../dashboard/live";

export const metadata: Metadata = { title: "Planning Dashboard" };

type SP = { date?: string; customer?: string; machine?: string; priority?: string };

export default async function PlanningDashboard({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePermission("planning.view");
  const sp = await searchParams;
  const day = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayIst();
  const supabase = await createClient();

  const [{ data: orders }, { data: jobsData }, machines, schedule] = await Promise.all([
    supabase.from("sales_orders").select("id, status"),
    supabase
      .from("v_production_jobs")
      .select("id, job_number, customer_id, customer_name, product_code, product_name, planned_quantity, unit_code, priority, status, delivery_date, expected_completion_at, schedule_start, unassigned_mandatory_count, operation_count, is_delayed, is_overdue")
      .not("status", "in", "(completed,cancelled)"),
    loadMachines(supabase),
    loadSchedule(supabase, istDayStart(day).toISOString(), istDayStart(addDays(day, 7)).toISOString()),
  ]);

  const matchJob = (j: Pick<JobRow, "customer_id" | "priority">) => (!sp.customer || j.customer_id === sp.customer) && (!sp.priority || j.priority === sp.priority);
  const matchSched = (s: ScheduleRow) => matchJob(s) && (!sp.machine || s.machine_id === sp.machine);

  const jobs = ((jobsData ?? []) as JobRow[]).filter(matchJob);
  const sched = schedule.filter(matchSched).filter((s) => s.assignment_status !== "completed");
  const dayStart = istDayStart(day).getTime();
  const dayEnd = istDayStart(addDays(day, 1)).getTime();
  const today = sched.filter((s) => new Date(s.scheduled_start_at).getTime() < dayEnd && new Date(s.scheduled_end_at).getTime() > dayStart);
  const unscheduled = jobs.filter((j) => j.unassigned_mandatory_count > 0 || j.operation_count === 0).sort((a, b) => priorityMeta[a.priority].rank - priorityMeta[b.priority].rank || (a.delivery_date ?? "9").localeCompare(b.delivery_date ?? "9"));
  const deadlineLimit = addDays(day, 7);
  const deadlines = jobs.filter((j) => j.delivery_date && j.delivery_date <= deadlineLimit).sort((a, b) => a.delivery_date!.localeCompare(b.delivery_date!));

  const kpis = [
    { label: "Active orders", value: (orders ?? []).filter((o) => !["completed", "cancelled"].includes(o.status)).length, icon: ClipboardList, href: "/planning/orders" },
    { label: "Active jobs", value: jobs.length, icon: Factory, href: "/planning/jobs" },
    { label: `Jobs planned ${day === todayIst() ? "today" : fmtDay(day)}`, value: new Set(today.map((s) => s.production_job_id)).size, icon: CalendarCheck, href: `/planning/calendar?view=day&date=${day}` },
    { label: "Jobs not yet planned", value: jobs.filter((j) => ["draft", "ready_for_planning"].includes(j.status)).length, icon: Hourglass, href: "/planning/jobs?status=ready_for_planning", tone: "text-pending" },
    { label: "In production", value: jobs.filter((j) => ["partially_started", "in_production"].includes(j.status)).length, icon: Cog, href: "/planning/jobs?status=in_production", tone: "text-running" },
    { label: "Delayed jobs", value: jobs.filter((j) => j.is_delayed || j.is_overdue).length, icon: CalendarX, href: "/planning/jobs", tone: "text-breakdown" },
    { label: "Machines with jobs", value: `${new Set(today.map((s) => s.machine_id)).size} / ${machines.length}`, icon: Cog, href: "/planning/machines" },
    { label: "Deliveries in 7 days", value: deadlines.length, icon: Truck, href: "/planning/jobs", tone: deadlines.some((d) => d.is_overdue) ? "text-breakdown" : undefined },
  ];

  const customers = [...new Map(((jobsData ?? []) as JobRow[]).map((j) => [j.customer_id, j.customer_name])).entries()].map(([value, label]) => ({ value, label }));

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader eyebrow="Production Planning" title="Planning dashboard" description={`Plan for ${fmtDay(day, { weekday: "long", day: "numeric", month: "long" })}`}
        actions={<DashboardLive tables={["production_jobs", "machine_assignments", "sales_orders"]} />} />
      <DashboardFilters day={day} customers={customers} machines={machines.map((m) => ({ value: m.id, label: `${m.machine_code} — ${m.machine_name}` }))} values={sp} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="group">
            <Card className="h-full transition-shadow group-hover:shadow-md">
              <CardContent className="flex items-start justify-between gap-2 p-4">
                <div>
                  <div className="text-xs font-medium text-muted-foreground">{k.label}</div>
                  <div className={cn("mt-1 text-2xl font-semibold tabular-nums sm:text-3xl", k.tone ?? "text-navy-900")}>{k.value}</div>
                </div>
                <span className="rounded-md bg-secondary p-2 text-navy-700"><k.icon className="size-4" /></span>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>A. Production plan — {fmtDay(day)}</CardTitle>
            <CardDescription>Machine bookings that run during this day.</CardDescription>
          </div>
          <Link href={`/planning/gantt?date=${day}&days=1`} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Gantt <ArrowRight className="size-3" /></Link>
        </CardHeader>
        <CardContent className="p-0 pt-3">
          {today.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">Nothing scheduled for this day.</p> : (
            <Table>
              <TableHeader><TableRow className="hover:bg-transparent">
                <TableHead>Machine</TableHead><TableHead>Job</TableHead><TableHead>Customer</TableHead><TableHead className="hidden md:table-cell">Product</TableHead>
                <TableHead className="text-right">Qty</TableHead><TableHead>Time (IST)</TableHead><TableHead>Priority</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {today.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell><span className="font-mono text-xs font-semibold">{s.machine_code}</span></TableCell>
                    <TableCell>
                      <Link href={`/planning/jobs/${s.production_job_id}`} className="inline-flex items-center gap-1.5 font-mono text-[13px] font-medium text-navy-900 hover:underline">
                        <span className={`size-2 rounded-full ${toneClasses[scheduleTone(s)].dot}`} />{s.job_number}
                      </Link>
                      <div className="text-xs text-muted-foreground">{s.process_name}</div>
                    </TableCell>
                    <TableCell className="max-w-[12rem] truncate">{s.customer_name}</TableCell>
                    <TableCell className="hidden max-w-[12rem] truncate md:table-cell">{s.product_code}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(s.operation_quantity ?? s.planned_quantity, 0)}</TableCell>
                    <TableCell className="text-xs tabular-nums">{fmtIst(s.scheduled_start_at)} → {fmtIst(s.scheduled_end_at, { hour: "2-digit", minute: "2-digit", hour12: false })}</TableCell>
                    <TableCell><PriorityBadge priority={s.priority} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>B. Unscheduled jobs ({unscheduled.length})</CardTitle><CardDescription>Jobs without a route or with mandatory operations lacking a machine.</CardDescription></CardHeader>
          <CardContent className="p-0 pt-3">
            {unscheduled.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">All active jobs are scheduled.</p> : (
              <Table>
                <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Job</TableHead><TableHead>Customer</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Delivery</TableHead><TableHead>Priority</TableHead></TableRow></TableHeader>
                <TableBody>
                  {unscheduled.slice(0, 12).map((j) => (
                    <TableRow key={j.id}>
                      <TableCell><Link href={`/planning/jobs/${j.id}`} className="font-mono text-[13px] font-medium text-navy-900 hover:underline">{j.job_number}</Link>
                        <div className="text-xs text-muted-foreground">{j.operation_count === 0 ? "No route" : `${j.unassigned_mandatory_count} op(s) unassigned`} · {j.product_code}</div></TableCell>
                      <TableCell className="max-w-[10rem] truncate">{j.customer_name}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(j.planned_quantity, 0)}</TableCell>
                      <TableCell className={j.is_overdue ? "text-breakdown" : ""}>{formatDate(j.delivery_date)}</TableCell>
                      <TableCell><PriorityBadge priority={j.priority} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><AlarmClock className="size-4" /> C. Upcoming deadlines</CardTitle><CardDescription>Active jobs due by {fmtDay(deadlineLimit)} (and any overdue).</CardDescription></CardHeader>
          <CardContent className="p-0 pt-3">
            {deadlines.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">No deliveries due in the next 7 days.</p> : (
              <Table>
                <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Delivery</TableHead><TableHead>Job</TableHead><TableHead>Customer</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>
                  {deadlines.slice(0, 12).map((j) => (
                    <TableRow key={j.id}>
                      <TableCell className={cn("font-medium", j.is_overdue && "text-breakdown")}>{formatDate(j.delivery_date)}</TableCell>
                      <TableCell><Link href={`/planning/jobs/${j.id}`} className="font-mono text-[13px] font-medium text-navy-900 hover:underline">{j.job_number}</Link></TableCell>
                      <TableCell className="max-w-[10rem] truncate">{j.customer_name}</TableCell>
                      <TableCell><span className="flex flex-wrap gap-1"><JobStatusBadge status={j.status} /><FlagBadges delayed={j.is_delayed} overdue={j.is_overdue} /></span></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div><CardTitle>D. Machine scheduling</CardTitle><CardDescription>Next 7 days from {fmtDay(day)}.</CardDescription></div>
          <Link href="/planning/machines" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Machine board <ArrowRight className="size-3" /></Link>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {machines.filter((m) => !sp.machine || m.id === sp.machine).map((m) => {
            const rows = sched.filter((s) => s.machine_id === m.id);
            const hours = rows.reduce((t, s) => t + (Math.min(new Date(s.scheduled_end_at).getTime(), dayEnd + 6 * 86400000) - Math.max(new Date(s.scheduled_start_at).getTime(), dayStart)) / 3600000, 0);
            return (
              <div key={m.id} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0"><span className="font-mono text-xs font-semibold">{m.machine_code}</span> <span className="truncate text-xs text-muted-foreground">{m.machine_name}</span></div>
                  <MachineStatusBadge status={m.current_status as MachineStatus} />
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" title={`${Math.round(hours)} h booked of 168 h`}>
                  <div className="h-full rounded-full bg-maintenance" style={{ width: `${Math.min(100, (hours / 168) * 100)}%` }} />
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">{rows.length} booking{rows.length === 1 ? "" : "s"} · {Math.round(hours)} h</div>
                <ul className="mt-2 space-y-0.5">
                  {rows.slice(0, 3).map((s) => (
                    <li key={s.id} className="flex items-center gap-1.5 text-xs">
                      <span className={`size-1.5 rounded-full ${toneClasses[scheduleTone(s)].dot}`} />
                      <span className="font-mono">{s.job_number}</span>
                      <span className="ml-auto tabular-nums text-muted-foreground">{fmtIst(s.scheduled_start_at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
