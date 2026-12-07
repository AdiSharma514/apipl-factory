"use client";
import { useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, Clock, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { PriorityBadge } from "@/components/planning/badges";
import { ToneLegend, useScheduleDialogs, type SchedulePerms } from "@/components/planning/schedule-dialogs";
import type { AssignableOperation } from "@/components/planning/assign-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { priorityMeta, scheduleTone, toneClasses } from "@/lib/planning/meta";
import { addDays, fmtDay, fmtIst, todayIst } from "@/lib/planning/time";
import type { MachineOption, OperatorOption, ScheduleRow } from "@/lib/planning/types";
import { cn, formatNumber } from "@/lib/utils";

type Machine = MachineOption & { capacity: number | null; capacity_basis: string | null; department: string | null };

export function MachineBoard({
  day, machines, operators, operations, schedule, perms,
}: {
  day: string; machines: Machine[]; operators: OperatorOption[];
  operations: (AssignableOperation & { job_number: string; production_job_id: string })[];
  schedule: ScheduleRow[]; perms: SchedulePerms;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const live = useRealtimeRefresh(["machine_assignments", "machines", "production_jobs", "job_operations"]);
  const [search, setSearch] = useState("");
  const [customer, setCustomer] = useState("");
  const [priority, setPriority] = useState("");
  const dialogs = useScheduleDialogs({ machines, operators, operations, perms });
  const now = Date.now();

  const customers = useMemo(() => [...new Map(schedule.map((s) => [s.customer_id, s.customer_name])).entries()].map(([value, label]) => ({ value, label })), [schedule]);
  const visibleSchedule = schedule.filter((s) => (!customer || s.customer_id === customer) && (!priority || s.priority === priority));
  const byMachine = useMemo(() => {
    const m = new Map<string, ScheduleRow[]>();
    for (const s of visibleSchedule) m.set(s.machine_id, [...(m.get(s.machine_id) ?? []), s]);
    return m;
  }, [visibleSchedule]);

  const shown = machines.filter((m) => !search || `${m.machine_code} ${m.machine_name} ${m.department ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const go = (d: string) => router.push(`${pathname}?date=${d}`);

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" onClick={() => go(addDays(day, -1))} aria-label="Previous day"><ChevronLeft /></Button>
            <Input type="date" value={day} onChange={(e) => e.target.value && go(e.target.value)} className="w-40" aria-label="From date" />
            <Button variant="outline" size="icon" onClick={() => go(addDays(day, 1))} aria-label="Next day"><ChevronRight /></Button>
            <Button variant="ghost" size="sm" onClick={() => go(todayIst())}>Today</Button>
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder="Machine…" />
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={customers} />
          <FilterSelect label="Priority" value={priority} onChange={setPriority} options={Object.entries(priorityMeta).map(([value, m]) => ({ value, label: m.label }))} />
        </div>
        <div className="flex items-center gap-4">
          <LiveIndicator live={live} />
          {perms.canAllocate && <Button onClick={() => dialogs.newAssignment({})}><CalendarPlus /> Assign job</Button>}
        </div>
      </div>
      <div className="mb-4"><ToneLegend /></div>

      {operations.length > 0 && (
        <Card className="mb-6 border-pending/40">
          <CardContent className="p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-navy-900">
              <AlertTriangle className="size-4 text-pending" /> {operations.length} operation{operations.length === 1 ? "" : "s"} waiting for a machine
            </div>
            <div className="flex flex-wrap gap-2">
              {operations.slice(0, 30).map((o) => (
                <button key={o.id} type="button" disabled={!perms.canAllocate}
                  onClick={() => dialogs.newAssignment({ operationId: o.id })}
                  className="rounded-md border border-dashed border-idle bg-idle-bg px-2.5 py-1 text-left text-xs hover:border-primary disabled:cursor-default">
                  {o.label}
                </button>
              ))}
              {operations.length > 30 && <span className="text-xs text-muted-foreground">+{operations.length - 30} more</span>}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {shown.map((m) => {
          const rows = (byMachine.get(m.id) ?? []).filter((s) => s.assignment_status !== "completed");
          const current = rows.find((s) => new Date(s.scheduled_start_at).getTime() <= now && new Date(s.scheduled_end_at).getTime() > now);
          const upcoming = rows.filter((s) => s !== current);
          const conflicts = rows.filter((s) => s.has_conflict).length;
          const focus = current ?? upcoming[0];
          return (
            <Card key={m.id} className="flex flex-col overflow-hidden">
              <div className="flex items-start justify-between gap-2 border-b bg-muted/40 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium text-muted-foreground">{m.machine_code}</div>
                  <div className="truncate font-semibold text-navy-900">{m.machine_name}</div>
                  <div className="text-xs text-muted-foreground">{m.department ?? "—"}{m.capacity ? ` · ${formatNumber(m.capacity, 0)} ${m.capacity_basis?.replace("_", " ")}` : ""}</div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <MachineStatusBadge status={m.current_status as MachineStatus} />
                  {conflicts > 0 && <Badge variant="breakdown">{conflicts} overlap</Badge>}
                </div>
              </div>
              <CardContent className="flex flex-1 flex-col gap-3 p-4">
                {focus ? (
                  <button type="button" onClick={() => dialogs.openDetail(focus)}
                    className={cn("rounded-md border border-l-4 p-3 text-left transition-shadow hover:shadow-md", toneClasses[scheduleTone(focus)].chip)}>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{current ? "Scheduled now" : "Next"}</span>
                      <PriorityBadge priority={focus.priority} />
                    </div>
                    <div className="font-mono text-sm font-semibold text-navy-900">{focus.job_number} · {focus.process_name}</div>
                    <div className="truncate text-sm">{focus.customer_name}</div>
                    <div className="truncate text-xs text-muted-foreground">{focus.product_code} — {focus.product_name}</div>
                    <div className="mt-2 grid grid-cols-2 gap-1 text-xs">
                      <span>Qty <b className="tabular-nums">{formatNumber(focus.operation_quantity ?? focus.planned_quantity, 0)}</b></span>
                      <span className="flex items-center gap-1"><User className="size-3" />{focus.operator_name ?? "—"}</span>
                      <span className="col-span-2 flex items-center gap-1"><Clock className="size-3" />{fmtIst(focus.scheduled_start_at)} → {fmtIst(focus.scheduled_end_at)}</span>
                    </div>
                  </button>
                ) : (
                  <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No jobs scheduled from {fmtDay(day)}</div>
                )}
                {upcoming.filter((s) => s !== focus).length > 0 && (
                  <ul className="space-y-1">
                    {upcoming.filter((s) => s !== focus).slice(0, 6).map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => dialogs.openDetail(s)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-muted">
                          <span className={`size-2 shrink-0 rounded-full ${toneClasses[scheduleTone(s)].dot}`} />
                          <span className="font-mono font-medium">{s.job_number}</span>
                          <span className="truncate text-muted-foreground">{s.customer_name}</span>
                          <span className="ml-auto whitespace-nowrap tabular-nums">{fmtIst(s.scheduled_start_at)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {perms.canAllocate && (
                  <Button variant="outline" size="sm" className="mt-auto" onClick={() => dialogs.newAssignment({ machineId: m.id })}>
                    <CalendarPlus /> Assign to {m.machine_code}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {shown.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No active machines match.</p>}
      {dialogs.element}
    </>
  );
}
