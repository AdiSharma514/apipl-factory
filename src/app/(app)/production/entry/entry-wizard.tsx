"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, ArrowRightLeft, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, Loader2, RotateCcw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { PriorityBadge } from "@/components/planning/badges";
import { submitProductionEntry } from "../actions";
import { newRequestId, safeCall } from "@/lib/production/request";
import { dims, qty } from "@/lib/production/meta";
import type { EntryResult, EntryTarget, MachineStatusCode, ShiftOption } from "@/lib/production/types";
import type { OperatorOption } from "@/lib/planning/types";
import { fromIstInput, todayIst } from "@/lib/planning/time";
import { cn, formatTime } from "@/lib/utils";

type MachineLite = { id: string; machine_code: string; machine_name: string; display_status: MachineStatusCode; department: string | null };
type Step = "machine" | "job" | "form" | "confirm" | "done";

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function EntryWizard({
  targets, machines, operators, shifts, initialMachine, initialOperation, canApprove,
}: {
  targets: EntryTarget[]; machines: MachineLite[]; operators: OperatorOption[]; shifts: ShiftOption[];
  initialMachine: string | null; initialOperation: string | null; canApprove: boolean;
}) {
  const router = useRouter();
  const initTarget = targets.find((t) => t.job_operation_id === initialOperation) ?? null;
  const [machineId, setMachineId] = useState<string | null>(initTarget?.machine_id ?? initialMachine);
  const [opId, setOpId] = useState<string | null>(initTarget?.job_operation_id ?? null);
  const [step, setStep] = useState<Step>(initTarget ? "form" : initialMachine ? "job" : "machine");

  const [gross, setGross] = useState("");
  const [rejected, setRejected] = useState("");
  const [rework, setRework] = useState("");
  const [operatorId, setOperatorId] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [entryDate, setEntryDate] = useState(todayIst());
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [remarks, setRemarks] = useState("");
  const [more, setMore] = useState(false);

  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState<{ msg: string; hint?: string; network?: boolean } | null>(null);
  const [overReason, setOverReason] = useState("");
  const [result, setResult] = useState<EntryResult | null>(null);
  const [pending, start] = useTransition();

  const machineTargets = useMemo(() => targets.filter((t) => t.machine_id === machineId)
    .sort((a, b) => Number(b.is_running) - Number(a.is_running) || a.scheduled_start_at.localeCompare(b.scheduled_start_at)), [targets, machineId]);
  const target = targets.find((t) => t.job_operation_id === opId) ?? null;
  const machine = machines.find((m) => m.id === machineId) ?? null;

  // auto-pick when a machine has exactly one job
  useEffect(() => {
    if (step === "job" && machineTargets.length === 1) { setOpId(machineTargets[0].job_operation_id); setStep("form"); }
  }, [step, machineTargets]);
  useEffect(() => { if (target) setOperatorId((o) => o || target.default_operator_id || ""); }, [target]);

  const g = num(gross), r = rejected.trim() === "" ? 0 : num(rejected), rw = rework.trim() === "" ? 0 : num(rework);
  const accepted = Number.isFinite(g) && Number.isFinite(r) ? g - r : NaN;
  const problems: string[] = [];
  if (gross && (!Number.isFinite(g) || g <= 0)) problems.push("Gross quantity must be more than 0.");
  if (Number.isFinite(g) && Number.isFinite(r) && r > g) problems.push("Rejected cannot be more than gross.");
  if (rejected && (!Number.isFinite(r) || r < 0)) problems.push("Rejected cannot be negative.");
  if (rework && (!Number.isFinite(rw) || rw < 0)) problems.push("Rework cannot be negative.");
  if (startTime && endTime && endTime < startTime && !shiftCrossesMidnight(shifts, shiftId)) problems.push("End time is before start time.");
  const warnings: string[] = [];
  if (target && Number.isFinite(g) && target.tracks_input && g > Number(target.input_wip)) warnings.push(`Only ${qty(target.input_wip)} has been transferred to ${target.process_name}. Transfer WIP first.`);
  if (target && Number.isFinite(accepted) && Number(target.accepted_quantity) + accepted > Number(target.target_quantity))
    warnings.push(`This takes accepted to ${qty(Number(target.accepted_quantity) + accepted)} — more than the planned ${qty(target.target_quantity)}. A manager must approve overproduction.`);
  const canContinue = !!target && Number.isFinite(g) && g > 0 && problems.length === 0 && !!operatorId;

  function resetForm(keepJob: boolean) {
    setGross(""); setRejected(""); setRework(""); setRemarks(""); setStartTime(""); setEndTime(""); setOverReason("");
    setError(null); setResult(null); setRequestId(newRequestId());
    if (!keepJob) { setOpId(null); setStep(machineId ? "job" : "machine"); } else setStep("form");
  }

  function toIso(time: string, base: string) {
    if (!time) return null;
    let day = entryDate;
    // night shift: times after midnight belong to the next calendar day of the shift date
    if (base === "end" && startTime && time < startTime) day = addDay(entryDate);
    return fromIstInput(`${day}T${time}`);
  }

  function save(extra: Record<string, unknown> = {}) {
    if (!target) return;
    setError(null);
    start(async () => {
      const res = await safeCall(() => submitProductionEntry({
        client_request_id: requestId,
        job_operation_id: target.job_operation_id,
        machine_id: target.machine_id,
        operator_id: operatorId,
        shift_id: shiftId || null,
        entry_date: entryDate !== todayIst() || shiftId ? entryDate : null,
        start_time: toIso(startTime, "start"),
        end_time: toIso(endTime, "end"),
        gross_quantity: g,
        rejected_quantity: Number.isFinite(r) ? r : 0,
        rework_quantity: Number.isFinite(rw) ? rw : 0,
        remarks,
        ...extra,
      }));
      if (res.ok && res.data) {
        setResult(res.data);
        setStep("done");
        router.refresh();
      } else {
        setError({ msg: res.error ?? "Could not save.", hint: res.hint, network: res.network });
        if (!res.network && res.hint !== "OVERPRODUCTION" && res.hint !== "DUPLICATE_ENTRY") setRequestId(newRequestId());
      }
    });
  }

  // --------------------------------------------------------------------------
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">Production entry</div>
          <h1 className="text-xl font-semibold text-navy-900">Record production</h1>
        </div>
        <Button variant="ghost" size="sm" asChild><Link href="/production/entries">Entries list</Link></Button>
      </div>
      <Breadcrumb step={step} machine={machine} target={target} onMachine={() => { setStep("machine"); setOpId(null); }} onJob={() => { setStep("job"); setOpId(null); }} />

      {step === "machine" && (
        <div className="grid grid-cols-2 gap-3">
          {machines.map((m) => {
            const n = targets.filter((t) => t.machine_id === m.id).length;
            return (
              <button key={m.id} type="button" disabled={n === 0} onClick={() => { setMachineId(m.id); setStep("job"); }}
                className="flex min-h-24 flex-col items-start justify-between rounded-lg border bg-card p-3 text-left shadow-xs transition-shadow hover:shadow-md disabled:opacity-45">
                <div>
                  <div className="font-mono text-sm font-semibold text-navy-900">{m.machine_code}</div>
                  <div className="line-clamp-2 text-xs text-muted-foreground">{m.machine_name}</div>
                </div>
                <div className="mt-2 flex w-full items-center justify-between gap-1">
                  <MachineStatusBadge status={m.display_status} />
                  <span className="text-[11px] text-muted-foreground">{n} job{n === 1 ? "" : "s"}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {step === "job" && (
        <div className="space-y-3">
          {machineTargets.length === 0 && (
            <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">No job on {machine?.machine_code} can take production now. Jobs must be planned and assigned to this machine.</CardContent></Card>
          )}
          {machineTargets.map((t) => (
            <button key={t.job_operation_id} type="button" onClick={() => { setOpId(t.job_operation_id); setStep("form"); }}
              className={cn("w-full rounded-lg border bg-card p-4 text-left shadow-xs hover:shadow-md", t.is_running && "border-running ring-1 ring-running/30")}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-navy-900">{t.job_number}</span>
                <span className="flex items-center gap-1">{t.is_running && <span className="rounded bg-running-bg px-1.5 text-[11px] font-semibold text-running">RUNNING</span>}<PriorityBadge priority={t.priority} /></span>
              </div>
              <div className="text-sm">{t.operation_sequence}. {t.process_name} · {t.customer_name}</div>
              <div className="truncate text-xs text-muted-foreground">{t.product_name}{t.ply ? ` · ${t.ply} ply` : ""}{dims(t) ? ` · ${dims(t)}` : ""}</div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <span>Planned <b className="tabular-nums">{qty(t.target_quantity)}</b></span>
                <span>Done <b className="tabular-nums text-running">{qty(t.accepted_quantity)}</b></span>
                <span>Balance <b className="tabular-nums">{qty(t.balance_quantity)}</b></span>
                {t.tracks_input && <span className="col-span-3 text-muted-foreground">WIP available to process: <b className="text-navy-900">{qty(t.input_wip)}</b></span>}
              </div>
            </button>
          ))}
        </div>
      )}

      {step === "form" && target && (
        <Card>
          <CardContent className="space-y-4 p-4 sm:p-5">
            <JobSummary t={target} />
            <div className="grid grid-cols-2 gap-3">
              <BigNumber id="gross" label="Gross produced" required value={gross} onChange={setGross} autoFocus />
              <BigNumber id="rejected" label="Rejected" value={rejected} onChange={setRejected} />
            </div>
            <div className="flex items-center justify-between rounded-md bg-running-bg px-4 py-3">
              <span className="text-sm font-medium text-running">Accepted (gross − rejected)</span>
              <span className="text-2xl font-semibold tabular-nums text-running">{Number.isFinite(accepted) ? qty(accepted) : "—"}</span>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="operator">Operator<span className="text-primary">*</span></Label>
              <NativeSelect id="operator" value={operatorId} onChange={(e) => setOperatorId(e.target.value)} className="h-11 text-base">
                <option value="">Select operator…</option>
                {operators.map((o) => <option key={o.id} value={o.id}>{o.employee_name} ({o.employee_id})</option>)}
              </NativeSelect>
            </div>
            <button type="button" onClick={() => setMore(!more)} className="flex items-center gap-1 text-sm font-medium text-navy-700">
              {more ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />} Shift, date, time, rework & remarks
            </button>
            {more && (
              <div className="space-y-3 rounded-md border p-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="shift">Shift</Label>
                    <NativeSelect id="shift" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
                      <option value="">Auto (by time)</option>
                      {shifts.map((s) => <option key={s.id} value={s.id}>{s.shift_code} · {formatTime(s.start_time)}–{formatTime(s.end_time)}</option>)}
                    </NativeSelect>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="date">Shift date</Label>
                    <Input id="date" type="date" value={entryDate} max={todayIst()} onChange={(e) => setEntryDate(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="st">Start time</Label>
                    <Input id="st" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="et">End time</Label>
                    <Input id="et" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                  </div>
                </div>
                <BigNumber id="rework" label="Rework (optional)" value={rework} onChange={setRework} small />
                <div className="space-y-1.5">
                  <Label htmlFor="remarks">Remarks</Label>
                  <Textarea id="remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </div>
                <p className="text-xs text-muted-foreground">Times are IST. For the night shift, an end time after midnight is taken as the next morning.</p>
              </div>
            )}
            {problems.map((p) => <p key={p} className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{p}</p>)}
            {warnings.map((p) => <p key={p} className="flex gap-2 rounded-md bg-pending-bg px-3 py-2 text-sm text-pending"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{p}</p>)}
            <Button size="lg" className="h-12 w-full text-base" disabled={!canContinue} onClick={() => { setError(null); setStep("confirm"); }}>
              Review entry <ChevronRight />
            </Button>
          </CardContent>
        </Card>
      )}

      {step === "confirm" && target && (
        <Card>
          <CardContent className="space-y-4 p-4 sm:p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-navy-900"><ClipboardCheck className="size-5 text-primary" /> Check and confirm</div>
            <JobSummary t={target} />
            <div className="grid grid-cols-3 gap-2 text-center">
              <Big label="Gross" value={qty(g)} />
              <Big label="Rejected" value={qty(Number.isFinite(r) ? r : 0)} tone="text-breakdown" />
              <Big label="Accepted" value={qty(accepted)} tone="text-running" />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Operator</dt><dd>{operators.find((o) => o.id === operatorId)?.employee_name}</dd>
              <dt className="text-muted-foreground">Shift</dt><dd>{shiftId ? shifts.find((s) => s.id === shiftId)?.shift_code : "Auto (by time)"} · {entryDate}</dd>
              {(startTime || endTime) && <><dt className="text-muted-foreground">Time</dt><dd>{startTime || "—"} → {endTime || "—"}</dd></>}
              {rw > 0 && <><dt className="text-muted-foreground">Rework</dt><dd>{qty(rw)}</dd></>}
              {remarks && <><dt className="text-muted-foreground">Remarks</dt><dd>{remarks}</dd></>}
              <dt className="text-muted-foreground">After saving</dt><dd><b>{qty(Number(target.accepted_quantity) + (Number.isFinite(accepted) ? accepted : 0))}</b> of {qty(target.target_quantity)} accepted</dd>
            </dl>

            {error && (
              <div className={cn("space-y-3 rounded-md px-3 py-3 text-sm", error.network ? "bg-pending-bg text-pending" : "bg-breakdown-bg text-breakdown")} role="alert">
                <p className="font-medium">{error.msg}</p>
                {error.hint === "OVERPRODUCTION" && (
                  <div className="space-y-2 text-foreground">
                    <Label htmlFor="over">{canApprove ? "Reason for recording more than planned" : "Reason — this will be sent to a manager for approval"}<span className="text-primary">*</span></Label>
                    <Textarea id="over" rows={2} value={overReason} onChange={(e) => setOverReason(e.target.value)} />
                    <Button className="w-full" disabled={pending || overReason.trim().length < 3}
                      onClick={() => save(canApprove ? { overproduction_reason: overReason } : { overproduction_reason: overReason, request_approval: true })}>
                      {pending ? <Loader2 className="animate-spin" /> : <Send />} {canApprove ? "Save with approval" : "Send for manager approval"}
                    </Button>
                  </div>
                )}
                {error.hint === "DUPLICATE_ENTRY" && (
                  <div className="space-y-2 text-foreground">
                    <p className="text-sm">If this really is a second batch with the same numbers, you can save it anyway.</p>
                    <Button variant="outline" className="w-full" disabled={pending} onClick={() => save({ allow_duplicate: true })}>Yes, it is a separate batch — save</Button>
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-2">
              <Button variant="outline" size="lg" className="h-12" disabled={pending} onClick={() => setStep("form")}><ArrowLeft /> Edit</Button>
              <Button size="lg" className="h-12 flex-1 text-base" disabled={pending} onClick={() => save()}>
                {pending ? <Loader2 className="animate-spin" /> : error?.network ? <RotateCcw /> : <CheckCircle2 />}
                {error?.network ? "Try again" : "Confirm & save"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "done" && result && target && (
        <Card className={cn("border-2", result.entry_status === "posted" ? "border-running" : "border-pending")}>
          <CardContent className="space-y-4 p-5 text-center">
            {result.entry_status === "posted" ? <CheckCircle2 className="mx-auto size-12 text-running" /> : <Send className="mx-auto size-12 text-pending" />}
            <div>
              <div className="text-lg font-semibold text-navy-900">{result.entry_status === "posted" ? "Production saved" : "Sent for manager approval"}</div>
              <div className="font-mono text-sm text-muted-foreground">{result.entry_number}{result.duplicate_request ? " · already saved earlier" : ""}</div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Big label="This entry" value={qty(result.accepted_quantity)} tone="text-running" />
              <Big label="Total accepted" value={`${qty(result.operation_accepted)}`} />
              <Big label="Balance" value={qty(result.balance_quantity)} tone={Number(result.balance_quantity) === 0 ? "text-[#7c3aed]" : undefined} />
            </div>
            <p className="text-sm text-muted-foreground">{result.job_number} · {result.process_name}: {qty(result.operation_accepted)} of {qty(result.target_quantity)} accepted · {qty(result.output_wip)} ready to move to the next process</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button size="lg" className="h-12" onClick={() => resetForm(true)}>Another entry, same job</Button>
              <Button size="lg" variant="outline" className="h-12" onClick={() => { resetForm(false); setMachineId(null); setStep("machine"); }}>Other machine</Button>
              {Number(result.output_wip) > 0 && (
                <Button size="lg" variant="outline" className="h-12 sm:col-span-2" asChild>
                  <Link href={`/production/operations/${target.job_operation_id}?transfer=1`}><ArrowRightLeft /> Transfer WIP to next process</Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function shiftCrossesMidnight(shifts: ShiftOption[], id: string) {
  const s = shifts.find((x) => x.id === id);
  return !id || (s ? s.end_time < s.start_time : true);
}
function addDay(ymd: string) {
  const d = new Date(`${ymd}T12:00:00+05:30`); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function Breadcrumb({ step, machine, target, onMachine, onJob }: { step: Step; machine: MachineLite | null; target: EntryTarget | null; onMachine: () => void; onJob: () => void }) {
  if (step === "machine") return <p className="mb-3 text-sm text-muted-foreground">1. Choose the machine</p>;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1 text-sm">
      <button type="button" onClick={onMachine} className="rounded bg-muted px-2 py-1 font-mono font-medium hover:bg-accent">{machine?.machine_code ?? "Machine"}</button>
      {step !== "job" && target && <><ChevronRight className="size-4 text-muted-foreground" /><button type="button" onClick={onJob} className="rounded bg-muted px-2 py-1 font-mono font-medium hover:bg-accent">{target.job_number}</button></>}
      {step === "job" && <span className="text-muted-foreground">· 2. Choose the job</span>}
    </div>
  );
}

function JobSummary({ t }: { t: EntryTarget }) {
  return (
    <div className="rounded-md bg-muted/60 p-3 text-sm">
      <div className="flex items-center justify-between"><span className="font-mono font-semibold">{t.job_number}</span><span className="text-xs text-muted-foreground">{t.machine_code}</span></div>
      <div>{t.operation_sequence}. {t.process_name} · {t.customer_name}</div>
      <div className="truncate text-xs text-muted-foreground">{t.product_name}{t.ply ? ` · ${t.ply} ply` : ""}{dims(t) ? ` · ${dims(t)}` : ""}</div>
      <div className="mt-1 text-xs">Planned {qty(t.target_quantity)} · accepted so far <b>{qty(t.accepted_quantity)}</b> · balance <b>{qty(t.balance_quantity)}</b>{t.tracks_input ? ` · WIP available ${qty(t.input_wip)}` : ""}</div>
    </div>
  );
}

function BigNumber({ id, label, value, onChange, required, autoFocus, small }: { id: string; label: string; value: string; onChange: (v: string) => void; required?: boolean; autoFocus?: boolean; small?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}{required && <span className="text-primary">*</span>}</Label>
      <Input id={id} inputMode="decimal" type="number" min={0} step="any" value={value} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)} className={cn("tabular-nums", small ? "h-10" : "h-14 text-2xl font-semibold")} />
    </div>
  );
}

function Big({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md border bg-card p-2">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-semibold tabular-nums text-navy-900", tone)}>{value}</div>
    </div>
  );
}
