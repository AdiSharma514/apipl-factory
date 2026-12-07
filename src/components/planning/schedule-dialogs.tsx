"use client";
import { Fragment, useState, useTransition } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Shuffle, Timer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import { AssignDialog, type AssignDialogState, type AssignableOperation } from "./assign-dialog";
import { FlagBadges, JobStatusBadge, OperationStatusBadge, PriorityBadge } from "./badges";
import { ReasonDialog } from "./reason-dialog";
import { priorityMeta, scheduleTone, toneClasses } from "@/lib/planning/meta";
import { fmtIst } from "@/lib/planning/time";
import type { JobPriority, MachineOption, OperatorOption, ScheduleRow } from "@/lib/planning/types";
import { formatDate, formatNumber } from "@/lib/utils";
import { unassignOperation, updateProductionJob } from "@/app/(app)/planning/actions";

export interface SchedulePerms {
  canAllocate: boolean;
  canApprove: boolean;
  canManage: boolean;
}

/**
 * Shared dialogs for every schedule screen (board, calendar, Gantt):
 * details → reschedule / reassign / remove / priority change.
 */
export function useScheduleDialogs({
  machines, operators, operations, perms,
}: {
  machines: (MachineOption & { capacity?: number | null; capacity_basis?: string | null })[];
  operators: OperatorOption[];
  operations: AssignableOperation[];
  perms: SchedulePerms;
}) {
  const [assign, setAssign] = useState<AssignDialogState | null>(null);
  const [detail, setDetail] = useState<ScheduleRow | null>(null);
  const [removing, setRemoving] = useState<ScheduleRow | null>(null);

  const reschedule = (r: ScheduleRow, start?: string, end?: string) =>
    setAssign({ mode: "reschedule", assignmentId: r.id, operationId: r.job_operation_id, machineId: r.machine_id, operatorId: r.operator_id, start: start ?? r.scheduled_start_at, end: end ?? r.scheduled_end_at, title: `Reschedule ${r.job_number} · ${r.process_name}` });
  const reassign = (r: ScheduleRow, machineId?: string, start?: string, end?: string) =>
    setAssign({ mode: "reassign", assignmentId: r.id, operationId: r.job_operation_id, machineId: machineId ?? "", operatorId: null, start: start ?? r.scheduled_start_at, end: end ?? r.scheduled_end_at, title: `Reassign ${r.job_number} · ${r.process_name}` });
  const newAssignment = (preset: Omit<AssignDialogState, "mode">) => setAssign({ mode: "assign", ...preset });

  const editable = (r: ScheduleRow) => r.assignment_status === "scheduled" && !["completed", "cancelled", "on_hold"].includes(r.job_status);

  const element = (
    <>
      <AssignDialog state={assign} onClose={() => setAssign(null)} machines={machines} operators={operators} operations={operations} canApprove={perms.canApprove} />
      {detail && (
        <DetailDialog
          row={detail}
          onClose={() => setDetail(null)}
          perms={perms}
          editable={editable(detail)}
          onReschedule={() => { setDetail(null); reschedule(detail); }}
          onReassign={() => { setDetail(null); reassign(detail); }}
          onRemove={() => { setDetail(null); setRemoving(detail); }}
        />
      )}
      <ReasonDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} reason="required" destructive
        title={`Remove ${removing?.job_number ?? ""} from ${removing?.machine_code ?? ""}?`}
        description="The slot is released. A planned job returns to Ready for Planning."
        confirmLabel="Remove" successMessage="Assignment removed"
        onConfirm={(r) => unassignOperation(removing!.id, r)}
      />
    </>
  );

  return { element, openDetail: setDetail, reschedule, reassign, newAssignment, editable };
}

function DetailDialog({
  row: r, onClose, perms, editable, onReschedule, onReassign, onRemove,
}: {
  row: ScheduleRow; onClose: () => void; perms: SchedulePerms; editable: boolean;
  onReschedule: () => void; onReassign: () => void; onRemove: () => void;
}) {
  const tone = toneClasses[scheduleTone(r)];
  const [priority, setPriority] = useState<JobPriority>(r.priority);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const planned = !["draft", "ready_for_planning"].includes(r.job_status);

  function savePriority() {
    setError(null);
    if (planned && reason.trim().length < 3) return setError("A reason is required to change a planned job.");
    start(async () => {
      const res = await updateProductionJob(r.production_job_id, { priority }, reason);
      if (res.ok) { toast.success("Priority updated"); onClose(); } else setError(res.error ?? "Could not update priority.");
    });
  }

  const rows: [string, React.ReactNode][] = [
    ["Customer", <>{r.customer_name} <span className="text-muted-foreground">· PO {r.customer_po_number}</span></>],
    ["Product", <>{r.product_code} — {r.product_name}</>],
    ["Operation", <>{r.operation_sequence}. {r.process_name} <OperationStatusBadge status={r.operation_status} /></>],
    ["Quantity", <>{formatNumber(r.operation_quantity ?? r.planned_quantity, 0)} {r.unit_code}</>],
    ["Machine", <>{r.machine_code} — {r.machine_name} <MachineStatusBadge status={r.machine_status as MachineStatus} /></>],
    ["Operator", r.operator_name ?? "Not assigned"],
    ["Scheduled", <>{fmtIst(r.scheduled_start_at)} → {fmtIst(r.scheduled_end_at)}</>],
    ["Delivery", formatDate(r.delivery_date)],
  ];

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className={`size-3 rounded-full ${tone.dot}`} title={tone.label} />
            <span className="font-mono">{r.job_number}</span>
            <JobStatusBadge status={r.job_status} />
            <FlagBadges delayed={r.is_delayed} overdue={r.is_overdue} />
          </DialogTitle>
          <DialogDescription>{tone.label}{r.has_conflict && " · overlaps another booking"}{r.allow_overlap && r.overlap_reason && ` (allowed: ${r.overlap_reason})`}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
            {rows.map(([k, v]) => (
              <Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd className="flex flex-wrap items-center gap-1.5">{v}</dd></Fragment>
            ))}
          </dl>
          {r.sequence_issue && (
            <p className="rounded-md border border-pending/40 bg-pending-bg px-3 py-2 text-sm text-pending">
              Out of sequence: this step is scheduled to start before an earlier step of the same job. Reschedule one of them unless that is intended.
            </p>
          )}
          {r.instructions && <p className="rounded-md bg-muted px-3 py-2 text-sm">{r.instructions}</p>}
          {perms.canManage && !["completed", "cancelled"].includes(r.job_status) && (
            <div className="space-y-2 rounded-md border p-3">
              <Label>Job priority</Label>
              <div className="flex gap-2">
                <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value as JobPriority)}>
                  {Object.entries(priorityMeta).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}
                </NativeSelect>
                <Button variant="outline" onClick={savePriority} disabled={pending || priority === r.priority}>
                  {pending && <Loader2 className="animate-spin" />} Save
                </Button>
              </div>
              {planned && priority !== r.priority && <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required for planned jobs)" />}
              <div className="text-xs text-muted-foreground">Current: <PriorityBadge priority={r.priority} /></div>
            </div>
          )}
          {error && <p className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter className="sm:justify-between">
          <Button asChild variant="ghost"><Link href={`/planning/jobs/${r.production_job_id}`}><ExternalLink /> Open job</Link></Button>
          {perms.canAllocate && editable && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="text-breakdown" onClick={onRemove}><Trash2 /> Remove</Button>
              {perms.canApprove && <Button variant="outline" onClick={onReassign}><Shuffle /> Reassign</Button>}
              <Button onClick={onReschedule}><Timer /> Reschedule</Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ToneLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {(["grey", "blue", "green", "orange", "red", "purple"] as const).map((t) => (
        <span key={t} className="inline-flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ${toneClasses[t].dot}`} />{toneClasses[t].label}</span>
      ))}
    </div>
  );
}
