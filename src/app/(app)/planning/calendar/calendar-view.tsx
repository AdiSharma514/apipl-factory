"use client";
import { useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, GripVertical, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FilterSelect } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { ToneLegend, useScheduleDialogs, type SchedulePerms } from "@/components/planning/schedule-dialogs";
import type { AssignableOperation } from "@/components/planning/assign-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { priorityMeta, scheduleTone, toneClasses } from "@/lib/planning/meta";
import { addDays, fmtDay, fmtIst, istDate, istDayStart, monthStart, todayIst } from "@/lib/planning/time";
import type { MachineOption, OperatorOption, ScheduleRow } from "@/lib/planning/types";
import { cn } from "@/lib/utils";

export type CalendarMode = "day" | "week" | "month";
type Machine = MachineOption & { capacity: number | null; capacity_basis: string | null; department: string | null };
type DragPayload = { kind: "assignment"; id: string } | { kind: "operation"; id: string };


function daysCovered(s: ScheduleRow, from: string, count: number) {
  const out: string[] = [];
  const startDay = istDate(s.scheduled_start_at);
  const endDay = istDate(new Date(new Date(s.scheduled_end_at).getTime() - 1));
  for (let i = 0; i < count; i++) {
    const d = addDays(from, i);
    if (d >= startDay && d <= endDay) out.push(d);
  }
  return out;
}

export function CalendarView({
  view, group, date, from, days, machines, operators, operations, schedule, perms,
}: {
  view: CalendarMode; group: "machine" | "customer"; date: string; from: string; days: number;
  machines: Machine[]; operators: OperatorOption[];
  operations: (AssignableOperation & { job_number: string; production_job_id: string })[];
  schedule: ScheduleRow[]; perms: SchedulePerms;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const live = useRealtimeRefresh(["machine_assignments", "production_jobs", "job_operations"]);
  const [machineFilter, setMachineFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [dragOver, setDragOver] = useState<string | null>(null);
  const dialogs = useScheduleDialogs({ machines, operators, operations, perms });
  const today = todayIst();

  const nav = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ view, date, group, ...patch });
    router.push(`${pathname}?${p.toString()}`);
  };
  const step = view === "day" ? 1 : view === "week" ? 7 : 0;
  const prev = () => nav({ date: view === "month" ? addDays(monthStart(date), -1).slice(0, 8) + "01" : addDays(date, -step) });
  const next = () => nav({ date: view === "month" ? addDays(monthStart(date), 32).slice(0, 8) + "01" : addDays(date, step) });

  const filtered = schedule.filter(
    (s) => (!machineFilter || s.machine_id === machineFilter) && (!customerFilter || s.customer_id === customerFilter) && (!priorityFilter || s.priority === priorityFilter),
  );
  const customers = useMemo(() => [...new Map(schedule.map((s) => [s.customer_id, s.customer_name])).entries()].map(([value, label]) => ({ value, label })), [schedule]);

  const rows =
    group === "machine"
      ? machines.filter((m) => !machineFilter || m.id === machineFilter).map((m) => ({ id: m.id, title: m.machine_code, subtitle: m.machine_name, items: filtered.filter((s) => s.machine_id === m.id) }))
      : customers.filter((c) => !customerFilter || c.value === customerFilter).map((c) => ({ id: c.value, title: c.label, subtitle: "", items: filtered.filter((s) => s.customer_id === c.value) }));

  const dayList = Array.from({ length: view === "month" ? days : view === "week" ? 7 : 1 }, (_, i) => addDays(from, i));

  // ---------------- drag & drop -----------------
  function onDragStart(e: React.DragEvent, payload: DragPayload) {
    e.dataTransfer.setData("application/json", JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "move";
  }

  function onDrop(e: React.DragEvent, targetDay: string, targetRowId?: string) {
    e.preventDefault();
    setDragOver(null);
    if (!perms.canAllocate) return toast.error("You do not have permission to change the schedule.");
    let payload: DragPayload;
    try { payload = JSON.parse(e.dataTransfer.getData("application/json")); } catch { return; }

    if (payload.kind === "operation") {
      const machineId = group === "machine" ? targetRowId : undefined;
      const start = new Date(`${targetDay}T08:00:00+05:30`).toISOString();
      const end = new Date(`${targetDay}T16:00:00+05:30`).toISOString();
      return dialogs.newAssignment({ operationId: payload.id, machineId, start, end });
    }

    const s = schedule.find((x) => x.id === payload.id);
    if (!s) return;
    if (!dialogs.editable(s)) return toast.error("Only scheduled (not started) jobs can be moved.");
    const shift = istDayStart(targetDay).getTime() - istDayStart(istDate(s.scheduled_start_at)).getTime();
    const start = new Date(new Date(s.scheduled_start_at).getTime() + shift).toISOString();
    const end = new Date(new Date(s.scheduled_end_at).getTime() + shift).toISOString();
    if (group === "machine" && targetRowId && targetRowId !== s.machine_id) {
      if (!perms.canApprove) return toast.error("Reassigning to another machine needs manager approval.");
      return dialogs.reassign(s, targetRowId, start, end);
    }
    if (shift === 0) return;
    dialogs.reschedule(s, start, end);
  }

  const dropProps = (cellKey: string, d: string, rowId?: string) => ({
    onDragOver: (e: React.DragEvent) => { if (perms.canAllocate) { e.preventDefault(); setDragOver(cellKey); } },
    onDragLeave: () => setDragOver((k) => (k === cellKey ? null : k)),
    onDrop: (e: React.DragEvent) => onDrop(e, d, rowId),
  });

  function Chip({ s, showTime = true, showMachine = false }: { s: ScheduleRow; showTime?: boolean; showMachine?: boolean }) {
    const tone = toneClasses[scheduleTone(s)];
    const movable = perms.canAllocate && dialogs.editable(s);
    return (
      <button
        type="button"
        draggable={movable}
        onDragStart={(e) => onDragStart(e, { kind: "assignment", id: s.id })}
        onClick={() => dialogs.openDetail(s)}
        className={cn("group flex w-full flex-col rounded border border-l-[3px] px-1.5 py-1 text-left text-[11px] leading-tight shadow-xs hover:shadow-md", tone.chip, s.has_conflict && "ring-1 ring-breakdown", s.sequence_issue && "outline-1 outline-dashed outline-pending", movable && "cursor-grab active:cursor-grabbing")}
        title={`${s.job_number} · ${s.process_name} · ${s.customer_name}\n${fmtIst(s.scheduled_start_at)} → ${fmtIst(s.scheduled_end_at)}`}
      >
        <span className="flex items-center gap-1 font-semibold">
          <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} />
          <span className="truncate font-mono">{s.job_number.replace(/^JOB-/, "")}</span>
          {s.sequence_issue && <span className="ml-auto text-pending" title="Starts before an earlier route step">⚠</span>}
          {s.priority === "urgent" && <span className="ml-auto text-breakdown">!</span>}
        </span>
        <span className="truncate">{showMachine ? `${s.machine_code} · ` : ""}{s.process_name}{group === "machine" ? ` · ${s.customer_name}` : ""}</span>
        {showTime && <span className="text-muted-foreground tabular-nums">{fmtIst(s.scheduled_start_at, { hour: "2-digit", minute: "2-digit", hour12: false })}–{fmtIst(s.scheduled_end_at, { hour: "2-digit", minute: "2-digit", hour12: false })}</span>}
      </button>
    );
  }

  const title =
    view === "day" ? fmtDay(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : view === "week" ? `${fmtDay(from, { day: "numeric", month: "short" })} – ${fmtDay(addDays(from, 6), { day: "numeric", month: "short", year: "numeric" })}`
    : fmtDay(monthStart(date), { month: "long", year: "numeric" });

  return (
    <div className="grid gap-4 2xl:grid-cols-[1fr_280px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" onClick={prev} aria-label="Previous"><ChevronLeft /></Button>
            <Button variant="outline" size="sm" onClick={() => nav({ date: today })}>Today</Button>
            <Button variant="outline" size="icon" onClick={next} aria-label="Next"><ChevronRight /></Button>
            <h2 className="ml-1 text-lg font-semibold text-navy-900">{title}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border bg-card p-0.5">
              {(["day", "week", "month"] as const).map((v) => (
                <button key={v} onClick={() => nav({ view: v })} className={cn("rounded px-3 py-1 text-sm capitalize", view === v ? "bg-navy-900 text-white" : "hover:bg-accent")}>{v}</button>
              ))}
            </div>
            {view !== "month" && (
              <div className="inline-flex rounded-md border bg-card p-0.5">
                {(["machine", "customer"] as const).map((g) => (
                  <button key={g} onClick={() => nav({ group: g })} className={cn("rounded px-3 py-1 text-sm", group === g ? "bg-navy-900 text-white" : "hover:bg-accent")}>{g === "machine" ? "Machine-wise" : "Customer-wise"}</button>
                ))}
              </div>
            )}
            <LiveIndicator live={live} />
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <FilterSelect label="Machine" value={machineFilter} onChange={setMachineFilter} options={machines.map((m) => ({ value: m.id, label: `${m.machine_code} — ${m.machine_name}` }))} />
          <FilterSelect label="Customer" value={customerFilter} onChange={setCustomerFilter} options={customers} />
          <FilterSelect label="Priority" value={priorityFilter} onChange={setPriorityFilter} options={Object.entries(priorityMeta).map(([value, m]) => ({ value, label: m.label }))} />
        </div>
        <ToneLegend />

        {view === "month" ? (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <div className="grid min-w-[760px] grid-cols-7 border-b bg-muted/60 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-2">{d}</div>)}
            </div>
            <div className="grid min-w-[760px] grid-cols-7">
              {dayList.map((d) => {
                const items = filtered.filter((s) => istDate(s.scheduled_start_at) === d);
                const inMonth = d.slice(0, 7) === date.slice(0, 7);
                const key = `m-${d}`;
                return (
                  <div key={d} {...dropProps(key, d)} className={cn("min-h-28 border-b border-r p-1.5", !inMonth && "bg-muted/30", dragOver === key && "bg-primary/10")}>
                    <div className={cn("mb-1 text-xs", d === today ? "inline-flex size-6 items-center justify-center rounded-full bg-primary font-semibold text-white" : inMonth ? "font-medium" : "text-muted-foreground")}>{Number(d.slice(8))}</div>
                    <div className="space-y-1">
                      {items.slice(0, 4).map((s) => <Chip key={s.id} s={s} showTime={false} showMachine />)}
                      {items.length > 4 && <button className="text-[11px] text-primary hover:underline" onClick={() => nav({ view: "day", date: d })}>+{items.length - 4} more</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
              <thead>
                <tr className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="sticky left-0 z-10 w-44 bg-muted px-3 py-2 text-left font-semibold">{group === "machine" ? "Machine" : "Customer"}</th>
                  {dayList.map((d) => (
                    <th key={d} className={cn("px-2 py-2 text-left font-semibold", d === today && "text-primary")}>
                      <button onClick={() => nav({ view: "day", date: d })} className="hover:underline">{fmtDay(d)}</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr><td colSpan={dayList.length + 1} className="py-10 text-center text-muted-foreground">Nothing scheduled in this period.</td></tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="sticky left-0 z-10 bg-card px-3 py-2">
                      <div className="font-mono text-xs font-semibold text-navy-900">{r.title}</div>
                      {r.subtitle && <div className="truncate text-xs text-muted-foreground">{r.subtitle}</div>}
                    </td>
                    {dayList.map((d) => {
                      const key = `${r.id}-${d}`;
                      const items = r.items.filter((s) => daysCovered(s, d, 1).length > 0);
                      return (
                        <td key={d} {...dropProps(key, d, group === "machine" ? r.id : undefined)}
                          className={cn("group/cell relative border-l p-1", d === today && "bg-primary/[0.03]", dragOver === key && "bg-primary/10")}>
                          <div className="min-h-16 space-y-1">
                            {items.map((s) => <Chip key={s.id} s={s} />)}
                          </div>
                          {perms.canAllocate && group === "machine" && (
                            <button type="button" aria-label="Assign a job here"
                              onClick={() => dialogs.newAssignment({ machineId: r.id, start: new Date(`${d}T08:00:00+05:30`).toISOString(), end: new Date(`${d}T16:00:00+05:30`).toISOString() })}
                              className="absolute bottom-1 right-1 hidden rounded bg-card p-0.5 text-muted-foreground shadow-xs hover:text-primary group-hover/cell:block">
                              <Plus className="size-3.5" />
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Card className="h-fit 2xl:sticky 2xl:top-20">
        <CardHeader><CardTitle>Unscheduled operations ({operations.length})</CardTitle></CardHeader>
        <CardContent className="max-h-[70vh] space-y-1.5 overflow-y-auto">
          {operations.length === 0 && <p className="text-sm text-muted-foreground">Everything is scheduled.</p>}
          {operations.map((o) => (
            <div key={o.id} draggable={perms.canAllocate} onDragStart={(e) => onDragStart(e, { kind: "operation", id: o.id })}
              onClick={() => perms.canAllocate && dialogs.newAssignment({ operationId: o.id })}
              className={cn("flex items-center gap-1.5 rounded border border-dashed border-idle bg-idle-bg px-2 py-1.5 text-xs", perms.canAllocate && "cursor-grab hover:border-primary")}>
              {perms.canAllocate && <GripVertical className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate">{o.label}</span>
            </div>
          ))}
          {perms.canAllocate && operations.length > 0 && <p className="pt-1 text-[11px] text-muted-foreground">Drag onto a machine and day (machine-wise view), or click to assign.</p>}
        </CardContent>
      </Card>
      {dialogs.element}
    </div>
  );
}

