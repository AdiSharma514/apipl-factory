"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import { FilterSelect } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { ToneLegend, useScheduleDialogs, type SchedulePerms } from "@/components/planning/schedule-dialogs";
import type { AssignableOperation } from "@/components/planning/assign-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { priorityMeta, scheduleTone, toneClasses } from "@/lib/planning/meta";
import { addDays, fmtDay, fmtIst, istDayStart, todayIst } from "@/lib/planning/time";
import type { MachineOption, OperatorOption, ScheduleRow } from "@/lib/planning/types";
import { cn, formatNumber } from "@/lib/utils";

type Machine = MachineOption & { capacity: number | null; capacity_basis: string | null; department: string | null };

const ROW_H = 56;
const LABEL_W = 200;
const SNAP_MIN = 15;

interface Drag { id: string; startX: number; startY: number; dx: number; dy: number }

export function GanttView({
  date, days, machines, operators, operations, schedule, perms,
}: {
  date: string; days: number; machines: Machine[]; operators: OperatorOption[];
  operations: (AssignableOperation & { job_number: string; production_job_id: string })[];
  schedule: ScheduleRow[]; perms: SchedulePerms;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const live = useRealtimeRefresh(["machine_assignments", "production_jobs", "machines"]);
  const dialogs = useScheduleDialogs({ machines, operators, operations, perms });
  const [customer, setCustomer] = useState("");
  const [priority, setPriority] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const hourW = days === 1 ? 64 : days === 3 ? 28 : days === 7 ? 13 : 7;
  const pxPerMs = hourW / 3600000;
  const t0 = istDayStart(date).getTime();
  const t1 = istDayStart(addDays(date, days)).getTime();
  const width = (t1 - t0) * pxPerMs;
  const tickHours = days === 1 ? 1 : days === 3 ? 3 : days === 7 ? 6 : 12;

  const customers = useMemo(() => [...new Map(schedule.map((s) => [s.customer_id, s.customer_name])).entries()].map(([value, label]) => ({ value, label })), [schedule]);
  const items = schedule.filter((s) => (!customer || s.customer_id === customer) && (!priority || s.priority === priority));
  const conflicts = items.filter((s) => s.has_conflict);
  const outOfSequence = items.filter((s) => s.sequence_issue);

  const nav = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams({ date, days: String(days), ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, String(v)])) });
    router.push(`${pathname}?${p.toString()}`);
  };

  // scroll to "now" on first render for today
  useEffect(() => {
    if (scroller.current && now >= t0 && now <= t1) scroller.current.scrollLeft = Math.max(0, (now - t0) * pxPerMs - 200);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, days]);

  // ---------------- dragging -----------------
  function onPointerDown(e: React.PointerEvent, s: ScheduleRow) {
    if (!perms.canAllocate || !dialogs.editable(s) || e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: s.id, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!drag) return;
    setDrag({ ...drag, dx: e.clientX - drag.startX, dy: e.clientY - drag.startY });
  }
  function onPointerUp(s: ScheduleRow) {
    if (!drag) return;
    const { dx, dy } = drag;
    setDrag(null);
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return dialogs.openDetail(s);
    const snap = SNAP_MIN * 60000;
    const shift = Math.round(dx / pxPerMs / snap) * snap;
    const start = new Date(new Date(s.scheduled_start_at).getTime() + shift).toISOString();
    const end = new Date(new Date(s.scheduled_end_at).getTime() + shift).toISOString();
    const rowIdx = machines.findIndex((m) => m.id === s.machine_id);
    const targetIdx = Math.min(machines.length - 1, Math.max(0, rowIdx + Math.round(dy / ROW_H)));
    const target = machines[targetIdx];
    if (target && target.id !== s.machine_id) {
      if (!perms.canApprove) return toast.error("Reassigning to another machine needs manager approval.");
      return dialogs.reassign(s, target.id, start, end);
    }
    if (shift !== 0) dialogs.reschedule(s, start, end);
  }

  const ticks: number[] = [];
  for (let t = t0; t < t1; t += tickHours * 3600000) ticks.push(t);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => nav({ date: addDays(date, -Math.max(1, Math.floor(days / 2))) })} aria-label="Earlier"><ChevronLeft /></Button>
          <Input type="date" value={date} onChange={(e) => e.target.value && nav({ date: e.target.value })} className="w-40" aria-label="Start date" />
          <Button variant="outline" size="icon" onClick={() => nav({ date: addDays(date, Math.max(1, Math.floor(days / 2))) })} aria-label="Later"><ChevronRight /></Button>
          <Button variant="ghost" size="sm" onClick={() => nav({ date: todayIst() })}>Today</Button>
          <div className="inline-flex rounded-md border bg-card p-0.5">
            {[1, 3, 7, 14].map((d) => (
              <button key={d} onClick={() => nav({ days: d })} className={cn("rounded px-3 py-1 text-sm", days === d ? "bg-navy-900 text-white" : "hover:bg-accent")}>{d === 1 ? "Day" : `${d} days`}</button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={customers} />
          <FilterSelect label="Priority" value={priority} onChange={setPriority} options={Object.entries(priorityMeta).map(([value, m]) => ({ value, label: m.label }))} />
          <LiveIndicator live={live} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToneLegend />
        {conflicts.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-breakdown-bg px-2.5 py-1 text-xs font-medium text-breakdown">
            <AlertTriangle className="size-3.5" /> {conflicts.length} bookings overlap (allowed by a manager) — outlined in red
          </span>
        )}
        {outOfSequence.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-pending-bg px-2.5 py-1 text-xs font-medium text-pending">
            <AlertTriangle className="size-3.5" /> {outOfSequence.length} booking(s) start before an earlier route step — dashed orange outline
          </span>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex">
          {/* machine labels */}
          <div className="shrink-0 border-r bg-card" style={{ width: LABEL_W }}>
            <div className="flex h-12 items-end border-b bg-muted/60 px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Machine</div>
            {machines.map((m) => (
              <div key={m.id} className="flex flex-col justify-center border-b px-3" style={{ height: ROW_H }}>
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-xs font-semibold text-navy-900">{m.machine_code}</span>
                  <MachineStatusBadge status={m.current_status as MachineStatus} />
                </div>
                <div className="truncate text-[11px] text-muted-foreground">{m.machine_name}</div>
              </div>
            ))}
          </div>
          {/* timeline */}
          <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto">
            <div className="relative" style={{ width }}>
              <div className="sticky top-0 h-12 border-b bg-muted/60">
                {Array.from({ length: days }, (_, i) => addDays(date, i)).map((d, i) => (
                  <div key={d} className={cn("absolute top-0 border-l px-2 pt-1 text-xs font-semibold", d === todayIst() ? "text-primary" : "text-navy-900")}
                    style={{ left: i * 24 * hourW, width: 24 * hourW }}>
                    {fmtDay(d)}
                  </div>
                ))}
                {ticks.map((t) => (
                  <div key={t} className="absolute bottom-0 border-l border-border/70 pl-1 text-[10px] text-muted-foreground tabular-nums" style={{ left: (t - t0) * pxPerMs }}>
                    {fmtIst(new Date(t).toISOString(), { hour: "2-digit", hour12: false })}
                  </div>
                ))}
              </div>
              <div className="relative" style={{ height: machines.length * ROW_H }}>
                {/* grid */}
                {ticks.map((t) => (
                  <div key={t} className={cn("absolute inset-y-0 border-l", (t - t0) % 86400000 === 0 ? "border-border" : "border-border/40")} style={{ left: (t - t0) * pxPerMs }} />
                ))}
                {machines.map((m, i) => (
                  <div key={m.id} className="absolute inset-x-0 border-b" style={{ top: i * ROW_H, height: ROW_H }} />
                ))}
                {/* now line */}
                {now >= t0 && now <= t1 && (
                  <div className="absolute inset-y-0 z-20 w-0.5 bg-primary" style={{ left: (now - t0) * pxPerMs }}>
                    <span className="absolute -top-0.5 -translate-x-1/2 rounded bg-primary px-1 text-[9px] font-semibold text-white">NOW</span>
                  </div>
                )}
                {/* bars */}
                {items.map((s) => {
                  const row = machines.findIndex((m) => m.id === s.machine_id);
                  if (row < 0) return null;
                  const st = Math.max(new Date(s.scheduled_start_at).getTime(), t0);
                  const en = Math.min(new Date(s.scheduled_end_at).getTime(), t1);
                  const left = (st - t0) * pxPerMs;
                  const w = Math.max(6, (en - st) * pxPerMs);
                  const tone = toneClasses[scheduleTone(s)];
                  const dragging = drag?.id === s.id;
                  const movable = perms.canAllocate && dialogs.editable(s);
                  return (
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      onPointerDown={(e) => onPointerDown(e, s)}
                      onPointerMove={onPointerMove}
                      onPointerUp={() => (dragging ? onPointerUp(s) : dialogs.openDetail(s))}
                      onKeyDown={(e) => e.key === "Enter" && dialogs.openDetail(s)}
                      title={`${s.job_number} · ${s.process_name}\n${s.customer_name}\n${formatNumber(s.operation_quantity ?? s.planned_quantity, 0)} ${s.unit_code ?? ""} · ${priorityMeta[s.priority].label} priority\n${fmtIst(s.scheduled_start_at)} → ${fmtIst(s.scheduled_end_at)}${s.sequence_issue ? "\n⚠ Starts before an earlier route step" : ""}`}
                      className={cn(
                        "absolute z-10 flex touch-none select-none flex-col justify-center overflow-hidden rounded-md border px-1.5 text-[11px] leading-tight shadow-sm",
                        tone.bar,
                        s.has_conflict && "outline-2 outline-offset-1 outline-breakdown [background-image:repeating-linear-gradient(135deg,transparent_0_6px,rgba(255,255,255,.18)_6px_12px)]",
                        s.sequence_issue && !s.has_conflict && "outline-2 outline-dashed outline-offset-1 outline-pending",
                        movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                        dragging && "z-30 opacity-90 shadow-xl ring-2 ring-navy-900",
                      )}
                      style={{
                        left, width: w, top: row * ROW_H + 6, height: ROW_H - 12,
                        transform: dragging ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
                      }}
                    >
                      <span className="truncate font-semibold">{s.job_number}{s.priority === "urgent" ? " ⚑" : ""}</span>
                      {w > 70 && <span className="truncate opacity-90">{s.customer_name} · {formatNumber(s.operation_quantity ?? s.planned_quantity, 0)}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
        {items.length === 0 && <p className="border-t py-6 text-center text-sm text-muted-foreground">No jobs scheduled in this window.</p>}
      </div>
      {dialogs.element}
    </div>
  );
}
