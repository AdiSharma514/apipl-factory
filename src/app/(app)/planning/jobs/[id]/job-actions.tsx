"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { CalendarCheck, Copy, Loader2, MoreHorizontal, Pause, Pencil, Play, Route, Send, Undo2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ReasonDialog } from "@/components/planning/reason-dialog";
import { jobStatusMeta, priorityMeta } from "@/lib/planning/meta";
import { fromIstInput, toIstInput } from "@/lib/planning/time";
import type { JobPriority, JobStatus } from "@/lib/planning/types";
import { setJobStatus, updateProductionJob } from "../../actions";

interface JobInfo {
  id: string; job_number: string; status: JobStatus; status_before_hold: JobStatus | null; priority: JobPriority; planned_quantity: number;
  planned_start_at: string | null; expected_completion_at: string | null; delivery_date: string | null; remarks: string | null;
  unassigned: number; operation_count: number;
}

type DialogKind = null | "ready" | "draft" | "planned" | "unplan" | "hold" | "resume" | "cancel";

export function JobActions({ job, canManage, canApprove, canApproveQty }: { job: JobInfo; canManage: boolean; canApprove: boolean; canApproveQty: boolean }) {
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [editing, setEditing] = useState(false);
  const closed = ["completed", "cancelled"].includes(job.status);
  const s = job.status;

  const primary =
    s === "draft" ? { kind: "ready" as const, label: "Ready for planning", icon: Send, disabled: job.operation_count === 0, hint: "Build the route first" }
    : s === "ready_for_planning" ? { kind: "planned" as const, label: "Mark planned", icon: CalendarCheck, disabled: job.unassigned > 0, hint: `${job.unassigned} operation(s) need a machine` }
    : s === "on_hold" ? { kind: "resume" as const, label: "Resume", icon: Play, disabled: false, hint: "" }
    : null;

  return (
    <>
      {canManage && !closed && (
        <Button asChild variant="outline"><Link href={`/planning/jobs/${job.id}/route`}><Route /> Route builder</Link></Button>
      )}
      {canManage && primary && (
        <Button onClick={() => setDialog(primary.kind)} disabled={primary.disabled} title={primary.disabled ? primary.hint : undefined}>
          <primary.icon /> {primary.label}
        </Button>
      )}
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="More job actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!closed && <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> Edit quantity, priority & dates</DropdownMenuItem>}
            <DropdownMenuItem asChild><Link href={`/planning/jobs/new?duplicate=${job.id}`}><Copy /> Duplicate for repeat order</Link></DropdownMenuItem>
            {s === "ready_for_planning" && <DropdownMenuItem onSelect={() => setDialog("draft")}><Undo2 /> Back to draft</DropdownMenuItem>}
            {s === "planned" && canApprove && <DropdownMenuItem onSelect={() => setDialog("unplan")}><Undo2 /> Un-plan (back to Ready)</DropdownMenuItem>}
            {!closed && s !== "on_hold" && <DropdownMenuItem onSelect={() => setDialog("hold")}><Pause /> Put on hold</DropdownMenuItem>}
            {!closed && canApprove && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDialog("cancel")} className="text-breakdown focus:text-breakdown"><XCircle className="!text-breakdown" /> Cancel job</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <ReasonDialog open={dialog === "ready"} onOpenChange={(o) => !o && setDialog(null)} reason="none"
        title="Send to planning?" description="The job and its route are ready for machine allocation." confirmLabel="Ready for planning"
        successMessage="Job is ready for planning" onConfirm={() => setJobStatus(job.id, "ready_for_planning")} />
      <ReasonDialog open={dialog === "draft"} onOpenChange={(o) => !o && setDialog(null)} reason="optional"
        title="Back to draft?" confirmLabel="Back to draft" successMessage="Job returned to draft" onConfirm={(r) => setJobStatus(job.id, "draft", r)} />
      <ReasonDialog open={dialog === "planned"} onOpenChange={(o) => !o && setDialog(null)} reason="none"
        title="Mark job as planned?" description="All mandatory operations have machines. The first operation becomes Ready; later ones wait for WIP from the previous step. Machine status is not changed."
        confirmLabel="Mark planned" successMessage="Job planned" onConfirm={() => setJobStatus(job.id, "planned")} />
      <ReasonDialog open={dialog === "unplan"} onOpenChange={(o) => !o && setDialog(null)} reason="required"
        title="Un-plan this job?" description="Machine assignments stay; the job goes back to Ready for Planning." confirmLabel="Un-plan"
        successMessage="Job returned to Ready for Planning" onConfirm={(r) => setJobStatus(job.id, "ready_for_planning", r)} />
      <ReasonDialog open={dialog === "hold"} onOpenChange={(o) => !o && setDialog(null)} reason="required"
        title="Put job on hold?" description="No machines can be assigned while the job is on hold." confirmLabel="Put on hold"
        successMessage="Job on hold" onConfirm={(r) => setJobStatus(job.id, "on_hold", r)} />
      <ReasonDialog open={dialog === "resume"} onOpenChange={(o) => !o && setDialog(null)} reason="optional"
        title="Resume job?" description={`The job returns to “${jobStatusMeta[job.status_before_hold ?? "ready_for_planning"].label}”.`} confirmLabel="Resume"
        successMessage="Job resumed" onConfirm={(r) => setJobStatus(job.id, job.status_before_hold ?? "ready_for_planning", r)} />
      <ReasonDialog open={dialog === "cancel"} onOpenChange={(o) => !o && setDialog(null)} reason="required" destructive
        title={`Cancel ${job.job_number}?`} description="Machine schedules are released and the quantity returns to the order. This cannot be undone."
        confirmLabel="Cancel job" successMessage="Job cancelled" onConfirm={(r) => setJobStatus(job.id, "cancelled", r)} />

      {editing && <EditJobDialog job={job} canApproveQty={canApproveQty} onClose={() => setEditing(false)} />}
    </>
  );
}

function EditJobDialog({ job, canApproveQty, onClose }: { job: JobInfo; canApproveQty: boolean; onClose: () => void }) {
  const [qty, setQty] = useState(String(job.planned_quantity));
  const [priority, setPriority] = useState<JobPriority>(job.priority);
  const [start, setStart] = useState(toIstInput(job.planned_start_at));
  const [end, setEnd] = useState(toIstInput(job.expected_completion_at));
  const [delivery, setDelivery] = useState(job.delivery_date ?? "");
  const [remarks, setRemarks] = useState(job.remarks ?? "");
  const [reason, setReason] = useState("");
  const [exception, setException] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startT] = useTransition();
  const planned = !["draft", "ready_for_planning"].includes(job.status);
  const needsException = !!error && /exceeds/i.test(error);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!(Number(qty) > 0)) return setError("Quantity must be greater than zero.");
    startT(async () => {
      const res = await updateProductionJob(job.id, {
        planned_quantity: Number(qty), priority, planned_start_at: fromIstInput(start), expected_completion_at: fromIstInput(end),
        delivery_date: delivery || null, remarks,
      }, reason, exception);
      if (res.ok) {
        toast.success("Job updated");
        onClose();
      } else setError(res.error ?? "Could not save.");
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader>
            <DialogTitle>Edit {job.job_number}</DialogTitle>
            <DialogDescription>{planned ? "This job is planned — a reason is required and the change is logged." : "Changes are logged in the job history."}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>Quantity</Label><Input type="number" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Priority</Label>
              <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value as JobPriority)}>
                {Object.entries(priorityMeta).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1.5"><Label>Planned start</Label><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Expected completion</Label><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Delivery date</Label><Input type="date" value={delivery} onChange={(e) => setDelivery(e.target.value)} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Remarks</Label><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
            {planned && (
              <div className="space-y-1.5 sm:col-span-2"><Label>Reason<span className="text-primary">*</span></Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
            )}
            {needsException && canApproveQty && (
              <div className="space-y-1.5 sm:col-span-2"><Label>Quantity exception reason (manager approval)</Label><Textarea rows={2} value={exception} onChange={(e) => setException(e.target.value)} /></div>
            )}
            {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown sm:col-span-2">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending && <Loader2 className="animate-spin" />} Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
