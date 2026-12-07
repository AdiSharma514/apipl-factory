"use client";
import { useMemo, useState, useTransition } from "react";
import { AlertTriangle, CalendarClock, Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { assignOperation, reassignOperation, rescheduleAssignment } from "@/app/(app)/planning/actions";
import { fromIstInput, toIstInput } from "@/lib/planning/time";
import type { MachineOption, OperatorOption } from "@/lib/planning/types";

export interface AssignableOperation {
  id: string;
  label: string;          // "JOB-2627-0001 · 2. Printing"
  process_id: string;
  quantity: number | null;
}

export type AssignMode = "assign" | "reschedule" | "reassign";

export interface AssignDialogState {
  mode: AssignMode;
  operationId?: string;
  assignmentId?: string;
  machineId?: string;
  operatorId?: string | null;
  start?: string | null;   // ISO
  end?: string | null;     // ISO
  title?: string;
}

/**
 * One dialog for the three scheduling actions:
 *  - assign:     operation → machine + time   (machine_allocation.manage)
 *  - reschedule: same machine, new time       (reason required)
 *  - reassign:   another machine              (planning.approve, reason required)
 * Conflicts are checked by the database; its message is shown here.
 */
export function AssignDialog({
  state,
  onClose,
  machines,
  operators,
  operations = [],
  canApprove,
}: {
  state: AssignDialogState | null;
  onClose: () => void;
  machines: (MachineOption & { capacity?: number | null; capacity_basis?: string | null })[];
  operators: OperatorOption[];
  operations?: AssignableOperation[];
  canApprove: boolean;
}) {
  if (!state) return null;
  return <AssignDialogInner key={JSON.stringify(state)} state={state} onClose={onClose} machines={machines} operators={operators} operations={operations} canApprove={canApprove} />;
}

function AssignDialogInner({
  state,
  onClose,
  machines,
  operators,
  operations,
  canApprove,
}: {
  state: AssignDialogState;
  onClose: () => void;
  machines: (MachineOption & { capacity?: number | null; capacity_basis?: string | null })[];
  operators: OperatorOption[];
  operations: AssignableOperation[];
  canApprove: boolean;
}) {
  const [operationId, setOperationId] = useState(state.operationId ?? "");
  const [machineId, setMachineId] = useState(state.machineId ?? "");
  const [operatorId, setOperatorId] = useState(state.operatorId ?? "");
  const [start, setStart] = useState(toIstInput(state.start));
  const [end, setEnd] = useState(toIstInput(state.end));
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [overlapReason, setOverlapReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const op = operations.find((o) => o.id === operationId);
  const machine = machines.find((m) => m.id === machineId);
  const sortedMachines = useMemo(() => {
    if (!op) return machines;
    return [...machines].sort((a, b) => Number(b.process_id === op.process_id) - Number(a.process_id === op.process_id));
  }, [machines, op]);

  const estimateHours =
    machine?.capacity && op?.quantity && machine.capacity_basis === "per_hour" ? Math.max(0.25, Math.ceil((op.quantity / machine.capacity) * 4) / 4) : null;

  function onMachine(id: string) {
    setMachineId(id);
    const m = machines.find((x) => x.id === id);
    if (m?.default_operator_id && !operatorId) setOperatorId(m.default_operator_id);
  }

  function applyEstimate() {
    if (!start || !estimateHours) return;
    const s = new Date(fromIstInput(start)!);
    setEnd(toIstInput(new Date(s.getTime() + estimateHours * 3600000).toISOString()));
  }

  const title =
    state.title ??
    (state.mode === "assign" ? "Assign to machine" : state.mode === "reschedule" ? "Reschedule" : "Reassign to another machine");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const s = fromIstInput(start);
    const en = fromIstInput(end);
    if (state.mode === "assign" && !operationId) return setError("Select the operation to schedule.");
    if (state.mode !== "reschedule" && !machineId) return setError("Select a machine.");
    if (!s || !en) return setError("Enter scheduled start and end.");
    if (new Date(en) <= new Date(s)) return setError("End must be after start.");
    if (state.mode !== "assign" && reason.trim().length < 3) return setError("A reason is required.");
    if (allowOverlap && overlapReason.trim().length < 3) return setError("Explain why an overlapping schedule is allowed.");

    startTransition(async () => {
      const res =
        state.mode === "assign"
          ? await assignOperation({ operationId, machineId, operatorId: operatorId || null, start: s, end: en, allowOverlap, overlapReason, remarks })
          : state.mode === "reschedule"
            ? await rescheduleAssignment({ assignmentId: state.assignmentId!, start: s, end: en, reason, operatorId: operatorId || null, allowOverlap: allowOverlap || undefined, overlapReason })
            : await reassignOperation({ assignmentId: state.assignmentId!, machineId, operatorId: operatorId || null, start: s, end: en, reason, allowOverlap, overlapReason });
      if (res.ok) {
        toast.success(state.mode === "assign" ? "Machine assigned" : state.mode === "reschedule" ? "Schedule updated" : "Reassigned");
        onClose();
      } else setError(res.error ?? "Could not save.");
    });
  }

  const conflict = error && /conflict/i.test(error);

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarClock className="size-4 text-primary" /> {title}
            </DialogTitle>
            <DialogDescription>
              Times are in IST. Assigning a machine does not start production or change the machine&apos;s live status.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {state.mode === "assign" && !state.operationId && (
              <div className="space-y-1.5">
                <Label htmlFor="a-op">Operation<span className="text-primary">*</span></Label>
                <NativeSelect id="a-op" value={operationId} onChange={(e) => setOperationId(e.target.value)}>
                  <option value="">Select a job operation…</option>
                  {operations.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </NativeSelect>
                {operations.length === 0 && <p className="text-xs text-muted-foreground">No unscheduled operations. Build job routes first.</p>}
              </div>
            )}
            {state.mode === "assign" && state.operationId && op && <p className="rounded-md bg-muted px-3 py-2 text-sm">{op.label}</p>}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="a-machine">Machine{state.mode !== "reschedule" && <span className="text-primary">*</span>}</Label>
                <NativeSelect id="a-machine" value={machineId} onChange={(e) => onMachine(e.target.value)} disabled={state.mode === "reschedule"}>
                  <option value="">Select machine…</option>
                  {sortedMachines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.machine_code} — {m.machine_name}
                      {op && m.process_id === op.process_id ? " ✓" : ""}
                    </option>
                  ))}
                </NativeSelect>
                {op && <p className="text-xs text-muted-foreground">✓ marks machines whose primary process matches.</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-operator">Operator</Label>
                <NativeSelect id="a-operator" value={operatorId ?? ""} onChange={(e) => setOperatorId(e.target.value)}>
                  <option value="">— Not assigned —</option>
                  {operators.map((o) => (
                    <option key={o.id} value={o.id}>{o.employee_name} ({o.employee_id})</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-start">Scheduled start<span className="text-primary">*</span></Label>
                <Input id="a-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} step={900} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-end">Scheduled end<span className="text-primary">*</span></Label>
                <Input id="a-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} step={900} />
                {estimateHours && start && (
                  <button type="button" onClick={applyEstimate} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                    <Wand2 className="size-3" /> Use capacity estimate ({estimateHours} h)
                  </button>
                )}
              </div>
            </div>

            {state.mode !== "assign" ? (
              <div className="space-y-1.5">
                <Label htmlFor="a-reason">Reason<span className="text-primary">*</span></Label>
                <Textarea id="a-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Recorded in the planning history" />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="a-remarks">Remarks</Label>
                <Input id="a-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </div>
            )}

            {canApprove && (conflict || allowOverlap) && (
              <div className="space-y-2 rounded-md border border-pending/40 bg-pending-bg/50 p-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox checked={allowOverlap} onCheckedChange={(v) => setAllowOverlap(v === true)} /> Allow overlap on this machine (manager approval)
                </label>
                {allowOverlap && (
                  <Input value={overlapReason} onChange={(e) => setOverlapReason(e.target.value)} placeholder="Why can this machine run both? (required)" />
                )}
              </div>
            )}

            {error && (
              <p role="alert" className="flex gap-2 rounded-md border border-breakdown/20 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              {state.mode === "assign" ? "Assign" : state.mode === "reschedule" ? "Reschedule" : "Reassign"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
