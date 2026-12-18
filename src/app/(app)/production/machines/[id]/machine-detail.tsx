"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Activity, AlertTriangle, ArrowLeft, ClipboardList, ClipboardPlus, History, ListOrdered, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { DataTable } from "@/components/data-table/data-table";
import { PriorityBadge } from "@/components/planning/badges";
import { StatusDialog, type MachineAssignmentOption } from "@/components/production/status-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { downtimeCategoryLabel, entryStatusMeta, entryTypeMeta, machineStatusInfo, minutesLabel, qty } from "@/lib/production/meta";
import type { DowntimeRow, MachineLive, ProductionEntryRow, StatusHistoryRow } from "@/lib/production/types";
import type { OperatorOption } from "@/lib/planning/types";
import { fmtIst } from "@/lib/planning/time";
import { cn } from "@/lib/utils";
import { LIVE_TABLES, MachineCard } from "../../monitor-board";
import type { UpcomingRow } from "./page";

type Tab = "timeline" | "upcoming" | "production" | "downtime";

export function MachineDetail({
  machine: m, assignments, operators, history, entries, downtime, upcoming, canUpdate,
}: {
  machine: MachineLive; assignments: MachineAssignmentOption[]; operators: OperatorOption[];
  history: StatusHistoryRow[]; entries: ProductionEntryRow[]; downtime: DowntimeRow[]; upcoming: UpcomingRow[]; canUpdate: boolean;
}) {
  const live = useRealtimeRefresh(LIVE_TABLES);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("timeline");

  const timeline = useMemo(() => {
    type Ev = { at: string; key: string; kind: "status" | "entry" | "downtime"; node: React.ReactNode; dot: string };
    const ev: Ev[] = [];
    for (const h of history) ev.push({
      at: h.changed_at, key: `s${h.id}`, kind: "status", dot: machineStatusInfo[h.to_status]?.dot ?? "bg-idle",
      node: <>
        <div className="flex flex-wrap items-center gap-2">{h.from_status ? <><MachineStatusBadge status={h.from_status} /><span className="text-muted-foreground">→</span></> : null}<MachineStatusBadge status={h.to_status} />
          {h.duration_minutes !== null && <span className="text-xs text-muted-foreground">for {minutesLabel(h.duration_minutes)}{h.ended_at ? "" : " (now)"}</span>}</div>
        {(h.reason || h.job_number) && <div className="mt-1 text-sm">{h.job_number && <span className="font-mono">{h.job_number} · {h.process_name} </span>}{h.reason}</div>}
        {h.remarks && <div className="text-xs italic text-muted-foreground">{h.remarks}</div>}
        <div className="text-xs text-muted-foreground">{h.changed_by_name ?? "system"}{h.operator_name ? ` · operator ${h.operator_name}` : ""}</div>
      </>,
    });
    for (const e of entries) ev.push({
      at: e.created_at, key: `e${e.id}`, kind: "entry", dot: e.entry_type === "production" ? "bg-navy-700" : "bg-pending",
      node: <>
        <div className="flex flex-wrap items-center gap-2 text-sm"><ClipboardList className="size-3.5 text-muted-foreground" />
          <span className="font-mono">{e.entry_number}</span>
          {e.entry_type !== "production" && <Badge variant={entryTypeMeta[e.entry_type].variant}>{entryTypeMeta[e.entry_type].label}</Badge>}
          {e.entry_status !== "posted" && <Badge variant={entryStatusMeta[e.entry_status].variant}>{entryStatusMeta[e.entry_status].label}</Badge>}
        </div>
        <div className="text-sm"><span className="font-mono">{e.job_number}</span> · {e.process_name}: gross <b>{qty(e.gross_quantity)}</b>, rejected <b className="text-breakdown">{qty(e.rejected_quantity)}</b>, accepted <b className="text-running">{qty(e.accepted_quantity)}</b></div>
        <div className="text-xs text-muted-foreground">{e.created_by_name}{e.shift_name ?? e.shift_code ? ` · ${e.shift_name ?? e.shift_code}` : ""}{e.operator_name ? ` · ${e.operator_name}` : ""}</div>
      </>,
    });
    for (const d of downtime) ev.push({
      at: d.started_at, key: `d${d.id}`, kind: "downtime", dot: d.kind === "breakdown" ? "bg-breakdown" : "bg-service",
      node: <>
        <div className="flex items-center gap-2 text-sm"><Wrench className="size-3.5 text-muted-foreground" /><span className="font-mono">{d.downtime_number}</span>
          <Badge variant={d.downtime_status === "open" ? "breakdown" : "outline"}>{d.downtime_status === "open" ? "Open" : `Closed · ${minutesLabel(d.duration_minutes)}`}</Badge></div>
        <div className="text-sm">{d.category ? downtimeCategoryLabel[d.category] + ": " : ""}{d.reason}</div>
        {d.resolution && <div className="text-xs text-muted-foreground">Resolution: {d.resolution}</div>}
      </>,
    });
    return ev.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  }, [history, entries, downtime]);

  const tabs: { id: Tab; label: string; icon: typeof History; count?: number }[] = [
    { id: "timeline", label: "Activity timeline", icon: History },
    { id: "upcoming", label: "Upcoming jobs", icon: ListOrdered, count: upcoming.length },
    { id: "production", label: "Production history", icon: ClipboardList, count: entries.length },
    { id: "downtime", label: "Downtime history", icon: AlertTriangle, count: downtime.length },
  ];
  const downtimeMinutes = downtime.reduce((s, d) => s + Number(d.duration_minutes ?? d.elapsed_minutes ?? 0), 0);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/production" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Live monitoring</Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-navy-900 sm:text-2xl">{m.machine_name}</h1>
            <MachineStatusBadge status={m.display_status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{[m.department, m.machine_type, m.machine_process_name].filter(Boolean).join(" · ")}{m.capacity ? ` · capacity ${qty(m.capacity)} ${m.capacity_basis?.replace("_", " ")}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LiveIndicator live={live} />
          {canUpdate && <Button variant="outline" onClick={() => setOpen(true)}><Activity /> Update status</Button>}
          {canUpdate && <Button asChild><Link href={`/production/entry?machine=${m.id}`}><ClipboardPlus /> Record production</Link></Button>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1"><MachineCard m={m} canUpdate={false} /></div>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Today</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Kpi label="Accepted today" value={qty(m.accepted_today)} tone="text-running" />
            <Kpi label="Rejected today" value={qty(m.rejected_today)} tone={m.rejected_today > 0 ? "text-breakdown" : undefined} />
            <Kpi label="Jobs in queue" value={String(upcoming.length)} />
            <Kpi label="Downtime (listed)" value={minutesLabel(downtimeMinutes)} />
            <div className="col-span-2 sm:col-span-4">
              <div className="text-xs font-medium text-muted-foreground">Current status</div>
              <div className="mt-1 text-sm">
                <b className={machineStatusInfo[m.current_status].text}>{machineStatusInfo[m.current_status].label}</b> since {fmtIst(m.status_changed_at)}
                {m.status_reason && <> — {m.status_reason}</>}{m.status_updated_by_name && <span className="text-muted-foreground"> (by {m.status_updated_by_name})</span>}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b">
        {tabs.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={cn("-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium",
              tab === t.id ? "border-primary text-navy-900" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="size-4" />{t.label}{t.count !== undefined && <span className="rounded bg-muted px-1.5 text-xs tabular-nums">{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === "timeline" && (
        <Card><CardContent className="p-4 sm:p-6">
          {timeline.length === 0 ? <p className="text-sm text-muted-foreground">No activity yet.</p> : (
            <ol className="relative space-y-5 border-l pl-6">
              {timeline.map((e) => (
                <li key={e.key} className="relative">
                  <span className={cn("absolute -left-[31px] top-1 size-3 rounded-full ring-4 ring-card", e.dot)} />
                  <div className="text-xs font-medium tabular-nums text-muted-foreground">{fmtIst(e.at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</div>
                  <div className="mt-0.5 space-y-0.5">{e.node}</div>
                </li>
              ))}
            </ol>
          )}
        </CardContent></Card>
      )}

      {tab === "upcoming" && (
        <DataTable rows={upcoming} rowKey={(r) => r.id} emptyTitle="No jobs scheduled on this machine"
          columns={[
            { id: "start", header: "Start", cell: (r) => fmtIst(r.scheduled_start_at), sortValue: (r) => r.scheduled_start_at },
            { id: "end", header: "End", cell: (r) => fmtIst(r.scheduled_end_at), hideOnMobile: true },
            { id: "job", header: "Job", cell: (r) => <Link className="font-mono font-medium hover:underline" href={`/production/operations/${r.job_operation_id}`}>{r.job_number}</Link> },
            { id: "proc", header: "Process", cell: (r) => `${r.operation_sequence}. ${r.process_name}` },
            { id: "cust", header: "Customer", cell: (r) => r.customer_name, hideOnMobile: true },
            { id: "qty", header: "Qty", align: "right", cell: (r) => qty(r.operation_quantity ?? r.planned_quantity) },
            { id: "pri", header: "Priority", cell: (r) => <PriorityBadge priority={r.priority} />, hideOnMobile: true },
            { id: "st", header: "State", cell: (r) => <Badge variant={r.assignment_status === "in_progress" ? "running" : "maintenance"}>{r.assignment_status === "in_progress" ? "Started" : "Scheduled"}</Badge> },
          ]} />
      )}

      {tab === "production" && (
        <DataTable rows={entries} rowKey={(r) => r.id} emptyTitle="No production recorded on this machine"
          columns={[
            { id: "no", header: "Entry", cell: (r) => <span className="font-mono text-xs">{r.entry_number}</span>, sortValue: (r) => r.entry_number },
            { id: "date", header: "Date / shift", cell: (r) => <>{r.entry_date}{r.shift_name ?? r.shift_code ? ` · ${r.shift_name ?? r.shift_code}` : ""}</>, sortValue: (r) => r.entry_date },
            { id: "job", header: "Job", cell: (r) => <Link className="font-mono hover:underline" href={`/production/operations/${r.job_operation_id}`}>{r.job_number}</Link> },
            { id: "proc", header: "Process", cell: (r) => r.process_name, hideOnMobile: true },
            { id: "gross", header: "Gross", align: "right", cell: (r) => qty(r.gross_quantity) },
            { id: "rej", header: "Rejected", align: "right", cell: (r) => qty(r.rejected_quantity) },
            { id: "acc", header: "Accepted", align: "right", cell: (r) => <b>{qty(r.accepted_quantity)}</b> },
            { id: "type", header: "Type", cell: (r) => <Badge variant={r.entry_status === "posted" ? entryTypeMeta[r.entry_type].variant : entryStatusMeta[r.entry_status].variant}>{r.entry_status === "posted" ? entryTypeMeta[r.entry_type].label : entryStatusMeta[r.entry_status].label}</Badge>, hideOnMobile: true },
            { id: "by", header: "By", cell: (r) => r.created_by_name, hideOnMobile: true },
          ]} />
      )}

      {tab === "downtime" && (
        <DataTable rows={downtime} rowKey={(r) => r.id} emptyTitle="No downtime recorded"
          columns={[
            { id: "no", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.downtime_number}</span> },
            { id: "start", header: "Started", cell: (r) => fmtIst(r.started_at), sortValue: (r) => r.started_at },
            { id: "kind", header: "Type", cell: (r) => <Badge variant={r.kind === "breakdown" ? "breakdown" : "service"}>{r.kind === "breakdown" ? "Breakdown" : r.kind === "maintenance" ? "Maintenance" : "Other"}</Badge> },
            { id: "cat", header: "Category", cell: (r) => (r.category ? downtimeCategoryLabel[r.category] : "—"), hideOnMobile: true },
            { id: "reason", header: "Reason", cell: (r) => r.reason },
            { id: "dur", header: "Duration", align: "right", cell: (r) => (r.downtime_status === "open" ? <span className="font-medium text-breakdown">{minutesLabel(r.elapsed_minutes)} (open)</span> : minutesLabel(r.duration_minutes)) },
            { id: "res", header: "Resolution", cell: (r) => r.resolution ?? "—", hideOnMobile: true },
          ]} />
      )}

      <StatusDialog open={open} onOpenChange={setOpen} machine={m} assignments={assignments} operators={operators} />
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-xl font-semibold tabular-nums text-navy-900", tone)}>{value}</div>
    </div>
  );
}
