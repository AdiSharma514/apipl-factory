"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Clock, ClipboardPlus, Gauge, RefreshCw, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { PriorityBadge } from "@/components/planning/badges";
import { StatusDialog, type MachineAssignmentOption } from "@/components/production/status-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { downtimeCategoryLabel, dims, machineStatusInfo, machineStatusOrder, qty } from "@/lib/production/meta";
import type { MachineLive, MachineStatusCode } from "@/lib/production/types";
import type { OperatorOption } from "@/lib/planning/types";
import { fmtIst } from "@/lib/planning/time";
import { cn, timeAgo } from "@/lib/utils";

export const LIVE_TABLES = ["machines", "production_entries", "downtime_entries", "machine_assignments", "job_operations", "machine_status_logs"];

export function MonitorBoard({
  machines, assignments, operators, canUpdate,
}: {
  machines: MachineLive[];
  assignments: (MachineAssignmentOption & { machine_id: string })[];
  operators: OperatorOption[];
  canUpdate: boolean;
}) {
  const live = useRealtimeRefresh(LIVE_TABLES);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [dept, setDept] = useState("");
  const [process, setProcess] = useState("");
  const [dialogFor, setDialogFor] = useState<MachineLive | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(t); }, []);

  const counts = useMemo(() => {
    const c = Object.fromEntries(machineStatusOrder.map((s) => [s, 0])) as Record<MachineStatusCode, number>;
    for (const m of machines) c[m.display_status] = (c[m.display_status] ?? 0) + 1;
    return c;
  }, [machines]);
  const departments = [...new Set(machines.map((m) => m.department).filter(Boolean))] as string[];
  const processes = [...new Set(machines.map((m) => m.machine_process_name).filter(Boolean))] as string[];

  const q = search.trim().toLowerCase();
  const shown = machines.filter((m) =>
    (!status || m.display_status === status) && (!dept || m.department === dept) && (!process || m.machine_process_name === process) &&
    (!q || [m.machine_code, m.machine_name, m.job_number, m.customer_name, m.product_name, m.operator_name].some((v) => v?.toLowerCase().includes(q))));

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => setStatus("")}
          className={cn("rounded-md border px-3 py-1.5 text-xs font-medium", !status ? "border-navy-900 bg-navy-900 text-white" : "bg-card hover:bg-muted")}>
          All <span className="ml-1 tabular-nums">{machines.length}</span>
        </button>
        {machineStatusOrder.map((s) => (
          <button key={s} type="button" onClick={() => setStatus(status === s ? "" : s)}
            className={cn("inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium",
              status === s ? "border-navy-900 bg-navy-900 text-white" : "bg-card hover:bg-muted", counts[s] === 0 && status !== s && "opacity-60")}>
            <span className={cn("size-2 rounded-full", machineStatusInfo[s].dot)} />
            {machineStatusInfo[s].label}
            <span className="tabular-nums">{counts[s]}</span>
          </button>
        ))}
      </div>
      <div className="mb-5 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <SearchInput value={search} onChange={setSearch} placeholder="Machine, job, customer, operator…" />
          {departments.length > 1 && <FilterSelect label="Department" value={dept} onChange={setDept} options={departments.map((d) => ({ value: d, label: d }))} />}
          {processes.length > 1 && <FilterSelect label="Process" value={process} onChange={setProcess} options={processes.map((d) => ({ value: d, label: d }))} />}
        </div>
        <LiveIndicator live={live} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {shown.map((m) => <MachineCard key={m.id} m={m} canUpdate={canUpdate} onUpdate={() => setDialogFor(m)} />)}
      </div>
      {shown.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">No machines match the filters.</p>}

      <StatusDialog
        open={!!dialogFor}
        onOpenChange={(o) => !o && setDialogFor(null)}
        machine={dialogFor}
        assignments={dialogFor ? assignments.filter((a) => a.machine_id === dialogFor.id) : []}
        operators={operators}
      />
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={cn("truncate text-sm font-semibold tabular-nums text-navy-900", tone)}>{value}</div>
    </div>
  );
}

export function MachineCard({ m, canUpdate, onUpdate, compact }: { m: MachineLive; canUpdate: boolean; onUpdate?: () => void; compact?: boolean }) {
  const info = machineStatusInfo[m.display_status] ?? machineStatusInfo.idle;
  const pct = Math.min(Number(m.progress_pct ?? 0), 100);
  const size = dims(m);
  const hasJob = !!m.job_number;
  return (
    <Card className={cn("flex flex-col overflow-hidden border-l-4", info.tile)}>
      <div className="flex items-start justify-between gap-2 px-4 pb-2 pt-3">
        <Link href={`/production/machines/${m.id}`} className="min-w-0 hover:underline">
          <div className="font-mono text-xs font-semibold text-muted-foreground">{m.machine_code}</div>
          <div className="truncate font-semibold text-navy-900">{m.machine_name}</div>
        </Link>
        <div className="flex flex-col items-end gap-1">
          <MachineStatusBadge status={m.display_status} />
          <span className="text-[11px] text-muted-foreground" title={fmtIst(m.status_changed_at)}>{timeAgo(m.status_changed_at)}</span>
        </div>
      </div>

      {m.current_status === "breakdown" || m.current_status === "maintenance" ? (
        <div className={cn("mx-4 mb-2 rounded-md px-3 py-2 text-xs", m.current_status === "breakdown" ? "bg-breakdown-bg text-breakdown" : "bg-service-bg text-service")}>
          <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5" />
            {m.downtime_category ? downtimeCategoryLabel[m.downtime_category] : machineStatusInfo[m.current_status].label}
            {m.downtime_started_at && <span className="font-normal">· {timeAgo(m.downtime_started_at).replace(" ago", "")}</span>}
          </div>
          <div className="mt-0.5 line-clamp-2">{m.downtime_reason ?? m.status_reason}</div>
        </div>
      ) : m.status_reason && m.current_status !== "running" ? (
        <div className="mx-4 mb-2 line-clamp-2 rounded-md bg-muted px-3 py-1.5 text-xs text-muted-foreground">{m.status_reason}</div>
      ) : null}

      <div className="flex flex-1 flex-col gap-3 px-4 pb-3">
        {hasJob ? (
          <>
            <div>
              <div className="flex items-center justify-between gap-2">
                <Link href={m.operation_id ? `/production/operations/${m.operation_id}` : "#"} className="font-mono text-sm font-semibold text-navy-900 hover:underline">
                  {m.job_number}
                </Link>
                {m.priority && m.priority !== "normal" && <PriorityBadge priority={m.priority} />}
              </div>
              <div className="truncate text-sm">{m.customer_name}</div>
              <div className="truncate text-xs text-muted-foreground">
                {m.product_name}{m.ply ? ` · ${m.ply} ply` : ""}{size ? ` · ${size}` : ""}
              </div>
              <div className="mt-1 text-xs"><span className="text-muted-foreground">Process</span> <b>{m.operation_sequence}. {m.process_name}</b>
                {!m.is_current_assignment && <span className="ml-1 text-muted-foreground">(next)</span>}
              </div>
            </div>
            {!compact && (
              <div className="grid grid-cols-3 gap-x-3 gap-y-2">
                <Stat label="Planned" value={qty(m.planned_quantity)} />
                <Stat label="Produced" value={qty(m.gross_quantity)} />
                <Stat label="Rejected" value={qty(m.rejected_quantity)} tone={m.rejected_quantity > 0 ? "text-breakdown" : undefined} />
                <Stat label="Accepted" value={qty(m.accepted_quantity)} tone="text-running" />
                <Stat label="Balance" value={qty(m.balance_quantity)} />
                <Stat label="Today" value={qty(m.accepted_today)} />
              </div>
            )}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1 text-muted-foreground"><Gauge className="size-3" /> Progress</span>
                <span className="font-semibold tabular-nums">{m.progress_pct ?? 0}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full transition-all", pct >= 100 ? "bg-[#7c3aed]" : info.bar)} style={{ width: `${pct}%` }} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1 truncate"><User className="size-3 shrink-0" />{m.operator_name ?? "No operator"}</span>
              <span className="flex items-center gap-1 truncate"><Clock className="size-3 shrink-0" />Start {fmtIst(m.actual_start_at ?? m.scheduled_start_at)}</span>
              <span className={cn("col-span-2 flex items-center gap-1 truncate", m.is_delayed && "font-medium text-breakdown")}>
                <ArrowRight className="size-3 shrink-0" />Expected {fmtIst(m.expected_completion_at)}{m.is_delayed ? " · delayed" : ""}
              </span>
              <span className="col-span-2 flex items-center gap-1 truncate"><RefreshCw className="size-3 shrink-0" />Updated {timeAgo(m.last_updated_at ?? m.status_changed_at)}{m.status_updated_by_name ? ` by ${m.status_updated_by_name}` : ""}</span>
            </div>
            {m.status_remarks && <p className="line-clamp-2 text-xs italic text-muted-foreground">“{m.status_remarks}”</p>}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
            No job assigned{m.next_job_number ? "" : " — free for planning"}
          </div>
        )}
        {m.next_job_number && hasJob && m.is_current_assignment && (
          <div className="truncate text-[11px] text-muted-foreground">Next: <span className="font-mono">{m.next_job_number}</span> · {m.next_process_name} · {fmtIst(m.next_start_at)}</div>
        )}
        {!compact && (
          <div className="mt-auto flex gap-2 pt-1">
            {canUpdate && onUpdate && <Button size="sm" variant="outline" className="flex-1" onClick={onUpdate}>Update status</Button>}
            {canUpdate && hasJob && (
              <Button size="sm" variant="outline" asChild className="flex-1">
                <Link href={`/production/entry?machine=${m.id}`}><ClipboardPlus /> Production</Link>
              </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
