"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { setMachineStatus } from "@/app/(app)/production/actions";
import { downtimeCategoryLabel, machineStatusInfo, machineStatusOrder, statusRules } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import type { MachineStatusCode } from "@/lib/production/types";
import type { OperatorOption } from "@/lib/planning/types";
import { fmtIst } from "@/lib/planning/time";
import { cn } from "@/lib/utils";

export interface MachineAssignmentOption {
  assignment_id: string;
  job_number: string;
  process_name: string;
  operation_sequence: number;
  status: string;
  scheduled_start_at: string | null;
  operator_id: string | null;
  customer_name?: string | null;
}

export interface StatusDialogMachine {
  id: string;
  machine_code: string;
  machine_name: string;
  current_status: MachineStatusCode;
  assignment_id: string | null;
  is_current_assignment?: boolean;
  operator_id: string | null;
  downtime_id: string | null;
  downtime_reason?: string | null;
}

export function StatusDialog({
  open, onOpenChange, machine, assignments, operators, initialStatus,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  machine: StatusDialogMachine | null;
  assignments: MachineAssignmentOption[];
  operators: OperatorOption[];
  initialStatus?: MachineStatusCode;
}) {
  const [status, setStatus] = useState<MachineStatusCode | null>(null);
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [resolution, setResolution] = useState("");
  const [category, setCategory] = useState("");
  const [assignmentId, setAssignmentId] = useState("");
  const [operatorId, setOperatorId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(newRequestId);
  const [networkFailed, setNetworkFailed] = useState(false);
  const [pending, start] = useTransition();

  const runnable = useMemo(() => assignments.filter((a) => ["ready", "in_progress", "partially_completed"].includes(a.status)), [assignments]);

  useEffect(() => {
    if (!open || !machine) return;
    setStatus(initialStatus ?? null);
    setReason(""); setRemarks(""); setResolution(""); setCategory(""); setError(null); setNetworkFailed(false);
    setRequestId(newRequestId());
    const cur = machine.assignment_id && assignments.some((a) => a.assignment_id === machine.assignment_id) ? machine.assignment_id : runnable[0]?.assignment_id ?? "";
    setAssignmentId(cur);
    setOperatorId(machine.operator_id ?? assignments.find((a) => a.assignment_id === cur)?.operator_id ?? "");
  }, [open, machine, initialStatus, assignments, runnable]);

  if (!machine) return null;
  const underRepair = (machine.current_status === "breakdown" || machine.current_status === "maintenance") && !!machine.downtime_id;
  const choices = machineStatusOrder.filter((s) => s !== machine.current_status);

  function submit() {
    if (!status || !machine) { setError("Choose the new status."); return; }
    if (underRepair && resolution.trim().length < 3) { setError(`Describe how the ${machine.current_status} was resolved.`); return; }
    if (statusRules[status].needsReason && reason.trim().length < 3) { setError("Please enter a reason (at least 3 characters)."); return; }
    if (status === "breakdown" && !category) { setError("Select the breakdown category."); return; }
    if (status === "running" && !assignmentId) { setError("Select the job to run."); return; }
    if (status === "running" && !operatorId) { setError("Select the operator."); return; }
    if (status === "changeover" && !assignmentId && reason.trim().length < 3) { setError("Select the next job or give a reason."); return; }
    setError(null);
    start(async () => {
      const res = await safeCall(() => setMachineStatus(machine.id, status, {
        reason, remarks, resolution: underRepair ? resolution : undefined,
        assignment_id: status === "running" || status === "planned" ? assignmentId : null,
        next_assignment_id: status === "changeover" ? assignmentId || null : null,
        operator_id: ["running", "changeover", "planned"].includes(status) ? operatorId || null : null,
        downtime_category: status === "breakdown" || status === "maintenance" ? category || null : null,
        client_request_id: requestId,
      }));
      if (res.ok) {
        toast.success(`${machine.machine_name ?? machine.machine_code} is now ${machineStatusInfo[status].label}${res.data?.duplicate_request ? " (already saved)" : ""}`);
        onOpenChange(false);
      } else {
        setNetworkFailed(!!res.network);
        setError(res.error ?? "Could not change the status.");
      }
    });
  }

  const showJob = status === "running" || status === "planned" || status === "changeover";
  const jobOptions = status === "running" ? runnable : assignments;

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Update status — {machine.machine_name ?? machine.machine_code}</DialogTitle>
          <DialogDescription className="flex items-center gap-2">{machine.machine_name} · now <MachineStatusBadge status={machine.current_status} /></DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {underRepair && (
            <div className="space-y-1.5 rounded-md border border-breakdown/40 bg-breakdown-bg/50 p-3">
              <Label htmlFor="resolution">How was it resolved?<span className="text-primary">*</span></Label>
              {machine.downtime_reason && <p className="text-xs text-muted-foreground">Problem: {machine.downtime_reason}</p>}
              <Textarea id="resolution" rows={2} value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="e.g. Replaced ink pump motor and tested" />
            </div>
          )}

          <div>
            <Label className="mb-2 block">New status</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {choices.map((s) => (
                <button key={s} type="button" onClick={() => setStatus(s)}
                  className={cn("flex items-center gap-2 rounded-md border px-3 py-2.5 text-left text-sm font-medium transition-colors",
                    status === s ? "border-navy-900 bg-navy-900 text-white" : "bg-card hover:bg-muted")}>
                  <span className={cn("size-2.5 shrink-0 rounded-full", machineStatusInfo[s].dot)} />
                  {machineStatusInfo[s].label}
                </button>
              ))}
            </div>
            {status && <p className="mt-2 text-xs text-muted-foreground">{statusRules[status].hint}</p>}
          </div>

          {showJob && (
            <div className="space-y-1.5">
              <Label htmlFor="job">{status === "changeover" ? "Next job" : "Job"}{status === "running" && <span className="text-primary">*</span>}</Label>
              {jobOptions.length === 0 ? (
                <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                  {status === "running" ? "No job on this machine is ready to run (waiting for WIP or not planned). Assign a job in Production Planning." : "No jobs are assigned to this machine."}
                </p>
              ) : (
                <NativeSelect id="job" value={assignmentId} onChange={(e) => {
                  setAssignmentId(e.target.value);
                  const a = assignments.find((x) => x.assignment_id === e.target.value);
                  if (a?.operator_id && !operatorId) setOperatorId(a.operator_id);
                }}>
                  {status !== "running" && <option value="">—</option>}
                  {jobOptions.map((a) => (
                    <option key={a.assignment_id} value={a.assignment_id}>
                      {a.job_number} · {a.operation_sequence}. {a.process_name}{a.customer_name ? ` · ${a.customer_name}` : ""}{a.scheduled_start_at ? ` · ${fmtIst(a.scheduled_start_at)}` : ""}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </div>
          )}

          {(status === "running" || status === "changeover" || status === "planned") && (
            <div className="space-y-1.5">
              <Label htmlFor="operator">Operator{status === "running" && <span className="text-primary">*</span>}</Label>
              <NativeSelect id="operator" value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
                <option value="">Select operator…</option>
                {operators.map((o) => <option key={o.id} value={o.id}>{o.employee_name}</option>)}
              </NativeSelect>
            </div>
          )}

          {(status === "breakdown" || status === "maintenance") && (
            <div className="space-y-1.5">
              <Label htmlFor="category">Category{status === "breakdown" && <span className="text-primary">*</span>}</Label>
              <NativeSelect id="category" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Select…</option>
                {Object.entries(downtimeCategoryLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </NativeSelect>
            </div>
          )}

          {status && (
            <div className="space-y-1.5">
              <Label htmlFor="reason">
                {status === "breakdown" ? "What happened?" : status === "changeover" ? "Changeover reason" : "Reason"}
                {statusRules[status].needsReason && <span className="text-primary">*</span>}
              </Label>
              <Textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          )}
          {status && (
            <div className="space-y-1.5">
              <Label htmlFor="remarks">Remarks</Label>
              <Textarea id="remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </div>
          )}
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !status}>
            {pending ? <Loader2 className="animate-spin" /> : networkFailed ? <RotateCcw /> : null}
            {networkFailed ? "Try again" : "Save status"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
