"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRightLeft, CheckCircle2, ClipboardPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/data-table/data-table";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { JobStatusBadge, PriorityBadge } from "@/components/planning/badges";
import { ReasonDialog } from "@/components/planning/reason-dialog";
import { TransferDialog } from "@/components/production/transfer-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { completeOperation } from "../../actions";
import { dims, entryStatusMeta, entryTypeMeta, operationDisplayMeta, qty } from "@/lib/production/meta";
import { safeCall } from "@/lib/production/request";
import type { OperationDisplayStatus, ProductionEntryRow, TransferRow, WipRow } from "@/lib/production/types";
import type { JobPriority, JobStatus } from "@/lib/planning/types";
import { inputSourceMeta } from "@/lib/planning/meta";
import { fmtIst } from "@/lib/planning/time";
import { cn } from "@/lib/utils";

export interface OperationRow {
  id: string; production_job_id: string; job_number: string; job_status: JobStatus; operation_sequence: number; process_name: string; process_code: string;
  status: string; display_status: OperationDisplayStatus; is_mandatory: boolean; input_source: "previous_operation" | "independent" | "stock";
  planned_quantity: number | null; target_quantity: number; accepted_quantity: number; rejected_quantity: number; gross_quantity: number; balance_quantity: number;
  input_wip: number; output_wip: number; entry_count: number; machine_id: string | null; machine_code: string | null; machine_name: string | null; machine_status: string | null;
  operator_name: string | null; scheduled_start_at: string | null; scheduled_end_at: string | null; actual_start_at: string | null; actual_end_at: string | null;
  is_running: boolean; completion_reason: string | null; instructions: string | null; assignment_id: string | null;
}
export interface JobHeader {
  id: string; job_number: string; status: JobStatus; priority: JobPriority; planned_quantity: number; delivery_date: string | null;
  specification: Record<string, string | number | null>; customer_name: string | null; order_number: string | null;
}
export interface LedgerRow { id: number; bucket: "input" | "output"; txn_type: string; quantity: number; created_at: string; production_entry_id: string | null; transfer_id: string | null }

const txnLabel: Record<string, string> = {
  production_accepted: "Accepted production", production_consumed: "Consumed by production", transfer_in: "Received (transfer)",
  transfer_out: "Moved on (transfer)", adjustment: "Correction", reversal: "Reversal",
};

export function OperationDetail({
  op, job, route, wip, entries, transfers, ledger, openTransfer, perms,
}: {
  op: OperationRow; job: JobHeader; route: OperationRow[]; wip: WipRow[]; entries: ProductionEntryRow[]; transfers: TransferRow[]; ledger: LedgerRow[];
  openTransfer: boolean; perms: { entry: boolean; wip: boolean; approve: boolean; planning: boolean };
}) {
  const live = useRealtimeRefresh(["production_entries", "wip_transactions", "job_operations", "machines"]);
  const [transferOpen, setTransferOpen] = useState(openTransfer && perms.wip && Number(op.output_wip) > 0);
  const [completeOpen, setCompleteOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  // "?transfer=1" (from the entry screen) opens the dialog once; drop it so a refresh does not reopen it
  useEffect(() => { if (openTransfer) router.replace(pathname, { scroll: false }); }, [openTransfer, pathname, router]);
  const meta = operationDisplayMeta[op.display_status] ?? operationDisplayMeta.pending;
  const spec = job?.specification ?? {};
  const closed = ["completed", "cancelled", "skipped"].includes(op.status);
  const jobActive = ["planned", "partially_started", "in_production"].includes(op.job_status);
  const short = Number(op.accepted_quantity) < Number(op.target_quantity) || Number(op.input_wip) > 0;
  const pct = Number(op.target_quantity) > 0 ? Math.min(100, (Number(op.accepted_quantity) / Number(op.target_quantity)) * 100) : 0;
  const wipById = new Map(wip.map((w) => [w.job_operation_id, w]));

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href={perms.planning ? `/planning/jobs/${op.production_job_id}` : "/wip"} className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Job {op.job_number}</Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-navy-900 sm:text-2xl"><span className="font-mono">{op.job_number}</span> · {op.operation_sequence}. {op.process_name}</h1>
            <Badge variant={meta.variant} dot>{meta.label}</Badge>
            {!op.is_mandatory && <Badge variant="outline">Optional</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {job?.customer_name} · {String(spec.product_name ?? spec.description ?? "")}{spec.ply ? ` · ${spec.ply} ply` : ""}{dims(spec as never) ? ` · ${dims(spec as never)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LiveIndicator live={live} />
          {perms.entry && !closed && jobActive && op.machine_id && (
            <Button asChild><Link href={`/production/entry?operation=${op.id}`}><ClipboardPlus /> Record production</Link></Button>
          )}
          {perms.wip && Number(op.output_wip) > 0 && jobActive && <Button variant="outline" onClick={() => setTransferOpen(true)}><ArrowRightLeft /> Transfer WIP</Button>}
          {perms.entry && !closed && jobActive && Number(op.accepted_quantity) > 0 && (
            <Button variant="outline" onClick={() => setCompleteOpen(true)}><CheckCircle2 /> Complete operation</Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Quantities</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Kpi label="Planned" value={qty(op.target_quantity)} />
              <Kpi label="Gross produced" value={qty(op.gross_quantity)} />
              <Kpi label="Rejected" value={qty(op.rejected_quantity)} tone={Number(op.rejected_quantity) ? "text-breakdown" : undefined} />
              <Kpi label="Accepted" value={qty(op.accepted_quantity)} tone="text-running" />
              <Kpi label="Balance to produce" value={qty(op.balance_quantity)} />
              <Kpi label="WIP waiting here (input)" value={op.input_source === "previous_operation" && op.operation_sequence > 1 ? qty(op.input_wip) : "—"} />
              <Kpi label="Ready to move (output)" value={qty(op.output_wip)} tone={Number(op.output_wip) > 0 ? "text-maintenance" : undefined} />
              <Kpi label="Entries" value={String(op.entry_count)} />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Progress (accepted ÷ planned)</span><b className="tabular-nums">{pct.toFixed(1)}%</b></div>
              <div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-running" style={{ width: `${pct}%` }} /></div>
            </div>
            {op.completion_reason && <p className="text-sm"><span className="text-muted-foreground">Completion note:</span> {op.completion_reason}</p>}
            {op.instructions && <p className="text-sm"><span className="text-muted-foreground">Instructions:</span> {op.instructions}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Machine & timing</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Machine">{op.machine_id ? <Link className="hover:underline" href={`/production/machines/${op.machine_id}`}>{op.machine_name ?? op.machine_code}</Link> : "Not assigned"} {op.machine_status && <MachineStatusBadge status={op.machine_status} />}</Row>
            <Row label="Operator">{op.operator_name ?? "—"}</Row>
            <Row label="Input">{inputSourceMeta[op.input_source]?.short}</Row>
            <Row label="Scheduled">{fmtIst(op.scheduled_start_at)} → {fmtIst(op.scheduled_end_at)}</Row>
            <Row label="Actual start">{fmtIst(op.actual_start_at)}</Row>
            <Row label="Actual end">{fmtIst(op.actual_end_at)}</Row>
            <Row label="Job">{job && <span className="flex flex-wrap items-center gap-1"><JobStatusBadge status={job.status} /><PriorityBadge priority={job.priority} /></span>}</Row>
            <Row label="Order">{job?.order_number ?? "—"}</Row>
            <Row label="Delivery">{job?.delivery_date ?? "—"}</Row>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Route & WIP position</CardTitle></CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2 md:flex-row md:items-stretch">
            {route.map((r, i) => {
              const w = wipById.get(r.id);
              const m = operationDisplayMeta[r.display_status] ?? operationDisplayMeta.pending;
              return (
                <div key={r.id} className="flex flex-1 items-center gap-2">
                  <Link href={`/production/operations/${r.id}`}
                    className={cn("flex-1 rounded-md border p-3 text-sm hover:shadow-sm", r.id === op.id && "border-primary ring-1 ring-primary/40")}>
                    <div className="flex items-center justify-between gap-1"><b>{r.operation_sequence}. {r.process_name}</b><Badge variant={m.variant}>{m.label}</Badge></div>
                    <div className="mt-1 grid grid-cols-2 gap-x-2 text-xs text-muted-foreground">
                      <span>Accepted <b className="text-foreground">{qty(r.accepted_quantity)}</b></span>
                      <span>Waiting <b className="text-foreground">{qty(Number(w?.input_balance ?? 0))}</b></span>
                      <span>To move <b className="text-foreground">{qty(Number(w?.output_balance ?? 0))}</b></span>
                      <span>{r.machine_name ?? r.machine_code ?? "—"}</span>
                    </div>
                  </Link>
                  {i < route.length - 1 && <span className="hidden text-muted-foreground md:block">→</span>}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="space-y-2">
          <h2 className="font-semibold text-navy-900">Production entries</h2>
          <DataTable rows={entries} rowKey={(r) => r.id} pageSize={15} emptyTitle="No production recorded yet"
            columns={[
              { id: "no", header: "Entry", cell: (r) => <span className="font-mono text-xs">{r.entry_number}</span> },
              { id: "d", header: "Date", cell: (r) => `${r.entry_date}${r.shift_name ?? r.shift_code ? ` · ${r.shift_name ?? r.shift_code}` : ""}` },
              { id: "g", header: "Gross", align: "right", cell: (r) => qty(r.gross_quantity) },
              { id: "r", header: "Rej.", align: "right", cell: (r) => qty(r.rejected_quantity) },
              { id: "a", header: "Acc.", align: "right", cell: (r) => <b>{qty(r.accepted_quantity)}</b> },
              { id: "t", header: "", cell: (r) => r.entry_status !== "posted" ? <Badge variant={entryStatusMeta[r.entry_status].variant}>{entryStatusMeta[r.entry_status].label}</Badge>
                : r.entry_type !== "production" ? <Badge variant={entryTypeMeta[r.entry_type].variant}>{entryTypeMeta[r.entry_type].label}</Badge> : r.is_reversed ? <Badge variant="outline">Reversed</Badge> : null },
              { id: "b", header: "By", cell: (r) => <span className="text-xs">{r.created_by_name}</span>, hideOnMobile: true },
            ]} />
        </section>
        <section className="space-y-2">
          <h2 className="font-semibold text-navy-900">Transfers</h2>
          <DataTable rows={transfers} rowKey={(r) => r.id} pageSize={15} emptyTitle="No WIP moved in or out yet"
            columns={[
              { id: "no", header: "Transfer", cell: (r) => <span className="font-mono text-xs">{r.transfer_number}</span> },
              { id: "dir", header: "Direction", cell: (r) => r.from_operation_id === op.id ? <span>Out → {r.to_sequence}. {r.to_process_name}</span> : <span>In ← {r.from_sequence}. {r.from_process_name}</span> },
              { id: "q", header: "Qty", align: "right", cell: (r) => <b>{qty(r.quantity)}</b> },
              { id: "x", header: "", cell: (r) => r.is_exception ? <Badge variant="pending" title={r.exception_reason ?? ""}>Exception</Badge> : null },
              { id: "w", header: "When", cell: (r) => <span className="text-xs">{fmtIst(r.transferred_at)} · {r.created_by_name}</span>, hideOnMobile: true },
            ]} />
          <h2 className="pt-4 font-semibold text-navy-900">WIP ledger</h2>
          <DataTable rows={ledger} rowKey={(r) => String(r.id)} pageSize={15} emptyTitle="No WIP movements"
            columns={[
              { id: "w", header: "When", cell: (r) => <span className="text-xs">{fmtIst(r.created_at)}</span> },
              { id: "b", header: "Bucket", cell: (r) => r.bucket === "input" ? "Waiting (input)" : "Ready to move (output)" },
              { id: "t", header: "Movement", cell: (r) => txnLabel[r.txn_type] ?? r.txn_type },
              { id: "q", header: "Qty", align: "right", cell: (r) => <b className={Number(r.quantity) < 0 ? "text-breakdown" : "text-running"}>{Number(r.quantity) > 0 ? "+" : ""}{qty(r.quantity)}</b> },
            ]} />
        </section>
      </div>

      <TransferDialog open={transferOpen} onOpenChange={setTransferOpen} canApprove={perms.approve}
        source={{ id: op.id, job_number: op.job_number, operation_sequence: op.operation_sequence, process_name: op.process_name, output_balance: Number(op.output_wip) }}
        route={route.map((r) => ({ id: r.id, operation_sequence: r.operation_sequence, process_name: r.process_name, is_mandatory: r.is_mandatory, status: r.status, input_source: r.input_source }))} />
      <ReasonDialog open={completeOpen} onOpenChange={setCompleteOpen} title={`Complete ${op.operation_sequence}. ${op.process_name}?`}
        description={short
          ? `Only ${qty(op.accepted_quantity)} of ${qty(op.target_quantity)} accepted${Number(op.input_wip) > 0 ? ` and ${qty(op.input_wip)} WIP not processed` : ""}. Completing closes the operation — give the reason (short close).`
          : `${qty(op.accepted_quantity)} accepted. No more production can be recorded after completion${op.is_running ? "; the machine will be set to Idle" : ""}.`}
        reason={short ? "required" : "optional"} confirmLabel="Complete operation" successMessage="Operation completed"
        onConfirm={async (reason) => { const r = await safeCall(() => completeOperation(op.id, reason)); return { ok: r.ok, error: r.error }; }} />
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-lg font-semibold tabular-nums text-navy-900", tone)}>{value}</div>
    </div>
  );
}
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-3"><span className="text-muted-foreground">{label}</span><span className="flex items-center gap-1 text-right">{children}</span></div>;
}
