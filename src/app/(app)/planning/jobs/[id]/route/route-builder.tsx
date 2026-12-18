"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowLeft, ArrowUp, CalendarPlus, GripVertical, Loader2, Lock, Plus, Save, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { AssignDialog, type AssignDialogState } from "@/components/planning/assign-dialog";
import { OperationStatusBadge } from "@/components/planning/badges";
import { inputSourceMeta } from "@/lib/planning/meta";
import { fmtIst } from "@/lib/planning/time";
import type { JobOperationRow, JobStatus, MachineOption, OperationInput, OperatorOption } from "@/lib/planning/types";
import { cn } from "@/lib/utils";
import { saveJobRoute } from "../../../actions";

interface Proc { id: string; process_code: string; process_name: string }
interface Step {
  key: string;
  id?: string;
  process_id: string;
  is_mandatory: boolean;
  input_source: OperationInput;
  planned_quantity: string;
  instructions: string;
  status?: JobOperationRow["status"];
  saved?: JobOperationRow;
}

const TEMPLATES: { name: string; codes: string[] }[] = [
  { name: "Route A — Corrugation → Printing → Slotting → Stitching → FG", codes: ["CORR", "PRN", "SLT", "STC", "FG"] },
  { name: "Route B — Corrugation → Printing → Die Cutting → Pasting → QC → FG", codes: ["CORR", "PRN", "DIE", "PST", "QC", "FG"] },
  { name: "Route C — Printing → Slotting → Stitching → FG (sheets from stock)", codes: ["PRN", "SLT", "STC", "FG"] },
  { name: "Sheet — direct dispatch: Corrugation → FG", codes: ["CORR", "FG"] },
  { name: "Sheet — Corrugation → Printing → Die Cutting → FG", codes: ["CORR", "PRN", "DIE", "FG"] },
  { name: "Sheet — Corrugation → Printing → Folder Gluing → FG", codes: ["CORR", "PRN", "FGL", "FG"] },
  { name: "Sheet — Corrugation → Stitching → FG", codes: ["CORR", "STC", "FG"] },
];

const LOCKED = ["completed", "in_progress", "partially_completed", "skipped"];

export function RouteBuilder({
  job, operations, processes, machines, operators, canAllocate, canApprove,
}: {
  job: { id: string; job_number: string; status: JobStatus; planned_quantity: number };
  operations: JobOperationRow[];
  processes: Proc[];
  machines: (MachineOption & { capacity: number | null; capacity_basis: string | null })[];
  operators: OperatorOption[];
  canAllocate: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const fromServer = (ops: JobOperationRow[]): Step[] =>
    ops.map((o) => ({
      key: o.id, id: o.id, process_id: o.process_id, is_mandatory: o.is_mandatory, input_source: o.input_source,
      planned_quantity: o.planned_quantity != null ? String(Number(o.planned_quantity)) : "", instructions: o.instructions ?? "", status: o.status, saved: o,
    }));
  const initial = useMemo(() => fromServer(operations), [operations]);
  const [steps, setSteps] = useState<Step[]>(initial);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [assign, setAssign] = useState<AssignDialogState | null>(null);
  const [pending, start] = useTransition();
  const [lastServer, setLastServer] = useState(operations);
  if (lastServer !== operations) {
    // server data refreshed after save → resync
    setLastServer(operations);
    setSteps(fromServer(operations));
  }

  const afterPlanning = !["draft", "ready_for_planning"].includes(job.status);
  const blocked = afterPlanning && !canApprove;
  const dirty = JSON.stringify(steps.map(strip)) !== JSON.stringify(initial.map(strip));
  const procMap = new Map(processes.map((p) => [p.id, p]));

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function addProcess(p: Proc) {
    setSteps((s) => [...s, { key: crypto.randomUUID(), process_id: p.id, is_mandatory: true, input_source: s.length === 0 ? "independent" : "previous_operation", planned_quantity: String(job.planned_quantity), instructions: "" }]);
  }

  function applyTemplate(codes: string[]) {
    const lockedSteps = steps.filter((s) => s.status && LOCKED.includes(s.status));
    if (lockedSteps.length) return toast.error("Started operations exist — edit the route step by step instead.");
    const byCode = new Map(processes.map((p) => [p.process_code, p]));
    const missing = codes.filter((c) => !byCode.has(c));
    const next = codes.filter((c) => byCode.has(c)).map((c, i): Step => {
      const existing = steps.find((s) => s.process_id === byCode.get(c)!.id);
      return existing ? { ...existing } : {
        key: crypto.randomUUID(), process_id: byCode.get(c)!.id, is_mandatory: true,
        input_source: i === 0 ? (c === "CORR" ? "independent" : "stock") : "previous_operation",
        planned_quantity: String(job.planned_quantity), instructions: "",
      };
    });
    setSteps(next);
    if (missing.length) toast.warning(`Not in Process Master (or inactive): ${missing.join(", ")}`);
  }

  function update(key: string, patch: Partial<Step>) {
    setSteps((s) => s.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  }

  function move(idx: number, dir: -1 | 1) {
    setSteps((s) => (idx + dir < 0 || idx + dir >= s.length ? s : arrayMove(s, idx, idx + dir)));
  }

  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    setSteps((s) => arrayMove(s, s.findIndex((x) => x.key === e.active.id), s.findIndex((x) => x.key === e.over!.id)));
  }

  function save() {
    setError(null);
    if (steps.length === 0 && job.status !== "draft") return setError("Keep at least one operation.");
    if (steps.some((s) => !s.process_id)) return setError("Select a process for every step.");
    if (steps.some((s) => s.planned_quantity && !(Number(s.planned_quantity) > 0))) return setError("Planned quantities must be greater than zero.");
    const badLock = steps.findIndex((s, i) => s.status && LOCKED.includes(s.status) && s.saved && s.saved.operation_sequence !== i + 1);
    if (badLock >= 0) return setError(`“${procMap.get(steps[badLock].process_id)?.process_name}” has started and must stay at step ${steps[badLock].saved!.operation_sequence}.`);
    if (afterPlanning && reason.trim().length < 3) return setError("Enter the reason for changing the route of a planned job.");
    start(async () => {
      const res = await saveJobRoute(job.id, steps.map((s) => ({
        id: s.id ?? null, process_id: s.process_id, is_mandatory: s.is_mandatory, input_source: s.input_source,
        planned_quantity: s.planned_quantity || null, instructions: s.instructions,
      })), reason);
      if (!res.ok) return setError(res.error ?? "Could not save the route.");
      toast.success("Route saved");
      setReason("");
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {blocked && (
        <div className="rounded-md border border-pending/40 bg-pending-bg px-4 py-3 text-sm">
          This job is already planned. Only a manager (planning approval) can change its route. You can still view it.
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Add processes</CardTitle>
          <CardDescription>Click a process to append it, or start from a standard route.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {processes.map((p) => (
              <Button key={p.id} type="button" variant="outline" size="sm" onClick={() => addProcess(p)} disabled={blocked}>
                <Plus /> {p.process_name}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {TEMPLATES.map((t) => (
              <Button key={t.name} type="button" variant="secondary" size="sm" onClick={() => applyTemplate(t.codes)} disabled={blocked} className="h-auto whitespace-normal py-1.5 text-left">
                <Wand2 className="shrink-0" /> {t.name}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Visual flow */}
      {steps.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-4">
          {steps.map((s, i) => (
            <span key={s.key} className="flex items-center gap-2">
              <span className={cn("rounded-full px-3 py-1 text-sm font-medium", s.is_mandatory ? "bg-navy-900 text-white" : "border border-dashed border-navy-700 text-navy-900")}>
                <span className="mr-1.5 text-xs opacity-60">{i + 1}</span>{procMap.get(s.process_id)?.process_name ?? "?"}
              </span>
              {i < steps.length - 1 && <span className="text-muted-foreground">→</span>}
            </span>
          ))}
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={steps.map((s) => s.key)} strategy={verticalListSortingStrategy}>
          <ol className="space-y-3">
            {steps.map((s, idx) => (
              <SortableStep
                key={s.key}
                step={s}
                index={idx}
                count={steps.length}
                processes={processes}
                disabled={blocked}
                onChange={(p) => update(s.key, p)}
                onRemove={() => setSteps((x) => x.filter((y) => y.key !== s.key))}
                onMove={(d) => move(idx, d)}
                onAssign={
                  canAllocate && s.saved && !dirty && ["pending", "ready"].includes(s.saved.status) && job.status !== "on_hold"
                    ? () =>
                        setAssign(
                          s.saved!.assignment_id
                            ? { mode: "reschedule", assignmentId: s.saved!.assignment_id, operationId: s.saved!.id, machineId: s.saved!.machine_id!, operatorId: s.saved!.operator_id, start: s.saved!.scheduled_start_at, end: s.saved!.scheduled_end_at }
                            : { mode: "assign", operationId: s.saved!.id, start: s.saved!.planned_start_at, end: s.saved!.planned_end_at },
                        )
                    : undefined
                }
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      {steps.length === 0 && (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">No operations yet. Add processes above or apply a standard route.</div>
      )}

      {afterPlanning && !blocked && (
        <Card>
          <CardContent className="space-y-1.5">
            <Label htmlFor="route-reason">Reason for changing the route of a planned job<span className="text-primary">*</span></Label>
            <Textarea id="route-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="The original route and this change are kept in the job history" />
          </CardContent>
        </Card>
      )}

      {error && <p role="alert" className="rounded-md border border-breakdown/20 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <Button asChild variant="ghost"><Link href={`/planning/jobs/${job.id}`}><ArrowLeft /> Back to job</Link></Button>
        <div className="flex items-center gap-3">
          {dirty && <span className="text-xs font-medium text-pending">Unsaved changes — save before assigning machines</span>}
          <Button onClick={save} disabled={pending || blocked || !dirty}>{pending ? <Loader2 className="animate-spin" /> : <Save />} Save route</Button>
        </div>
      </div>

      <AssignDialog
        state={assign}
        onClose={() => setAssign(null)}
        machines={machines}
        operators={operators}
        operations={steps.filter((s) => s.saved).map((s) => ({ id: s.saved!.id, label: `${job.job_number} · ${s.saved!.operation_sequence}. ${s.saved!.process_name}`, process_id: s.process_id, quantity: s.saved!.planned_quantity }))}
        canApprove={canApprove}
      />
    </div>
  );
}

function strip(s: Step) {
  return [s.id ?? null, s.process_id, s.is_mandatory, s.input_source, s.planned_quantity, s.instructions];
}

function SortableStep({
  step: s, index, count, processes, disabled, onChange, onRemove, onMove, onAssign,
}: {
  step: Step; index: number; count: number; processes: Proc[]; disabled: boolean;
  onChange: (p: Partial<Step>) => void; onRemove: () => void; onMove: (d: -1 | 1) => void; onAssign?: () => void;
}) {
  const locked = !!s.status && LOCKED.includes(s.status);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: s.key, disabled: disabled || locked });
  const saved = s.saved;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("rounded-lg border bg-card shadow-xs", isDragging && "z-10 shadow-lg ring-2 ring-primary/40", locked && "bg-muted/40")}
    >
      <div className="flex items-stretch">
        <div className="flex flex-col items-center justify-center gap-1 border-r bg-muted/40 px-2 py-3">
          {locked ? (
            <Lock className="size-4 text-muted-foreground" aria-label="Started — position locked" />
          ) : (
            <button type="button" {...attributes} {...listeners} className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-accent active:cursor-grabbing" aria-label={`Drag step ${index + 1}`} disabled={disabled}>
              <GripVertical className="size-5" />
            </button>
          )}
          <span className="text-sm font-bold text-navy-900">{index + 1}</span>
        </div>
        <div className="grid flex-1 gap-3 p-3 sm:grid-cols-12">
          <div className="space-y-1 sm:col-span-4">
            <Label className="text-xs">Process</Label>
            <NativeSelect value={s.process_id} onChange={(e) => onChange({ process_id: e.target.value })} disabled={disabled || locked}>
              {!processes.some((p) => p.id === s.process_id) && <option value={s.process_id}>{saved?.process_name ?? "Inactive process"}</option>}
              {processes.map((p) => <option key={p.id} value={p.id}>{p.process_name}</option>)}
            </NativeSelect>
          </div>
          <div className="space-y-1 sm:col-span-3">
            <Label className="text-xs">Input</Label>
            <NativeSelect value={s.input_source} onChange={(e) => onChange({ input_source: e.target.value as OperationInput })} disabled={disabled || locked}>
              {Object.entries(inputSourceMeta).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}
            </NativeSelect>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">Planned qty</Label>
            <Input type="number" inputMode="decimal" value={s.planned_quantity} onChange={(e) => onChange({ planned_quantity: e.target.value })} disabled={disabled || locked} />
          </div>
          <div className="flex items-end gap-3 sm:col-span-3">
            <label className="flex h-9 items-center gap-2 text-sm">
              <Checkbox checked={s.is_mandatory} onCheckedChange={(v) => onChange({ is_mandatory: v === true })} disabled={disabled || locked} /> Mandatory
            </label>
            <div className="ml-auto flex">
              <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => onMove(-1)} disabled={disabled || locked || index === 0} aria-label="Move up"><ArrowUp /></Button>
              <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => onMove(1)} disabled={disabled || locked || index === count - 1} aria-label="Move down"><ArrowDown /></Button>
              <Button type="button" variant="ghost" size="icon" className="size-8" onClick={onRemove} disabled={disabled || locked} aria-label="Remove step"><Trash2 className="text-breakdown" /></Button>
            </div>
          </div>
          <div className="space-y-1 sm:col-span-12">
            <Label className="text-xs">Process instructions</Label>
            <Input value={s.instructions} onChange={(e) => onChange({ instructions: e.target.value })} disabled={disabled || locked} placeholder="e.g. 2-colour print, check registration every 500 sheets" />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs sm:col-span-12">
            {saved ? (
              <>
                <OperationStatusBadge status={saved.status} />
                {saved.machine_code ? (
                  <span><span className="font-medium">{saved.machine_name ?? saved.machine_code}</span> · {saved.operator_name ?? "no operator"} · {fmtIst(saved.scheduled_start_at)} → {fmtIst(saved.scheduled_end_at)}</span>
                ) : (
                  <span className={s.is_mandatory ? "text-pending" : "text-muted-foreground"}>No machine assigned</span>
                )}
              </>
            ) : (
              <Badge variant="outline">New — save the route to assign a machine</Badge>
            )}
            {onAssign && (
              <Button type="button" size="sm" variant={saved?.assignment_id ? "outline" : "default"} className="ml-auto h-7" onClick={onAssign}>
                <CalendarPlus /> {saved?.assignment_id ? "Reschedule" : "Assign machine"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
