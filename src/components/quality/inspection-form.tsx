"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ArtworkOpenButton } from "@/components/sales/artwork-panel";
import { recordInspection, type InspectionFormData } from "@/app/(app)/quality/actions";
import { conversionSteps, defectCategories, resultsFor, stageLabel } from "@/lib/quality/meta";
import { cn } from "@/lib/utils";

type Val = { value: string; ok: boolean | null; remarks: string };
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 }));

/** Shop-floor inspection form: large controls, limits shown beside every value, out-of-limit values flagged as they are typed. */
export function InspectionForm({ stage, subject, form, facts, operations, machines, locations, artworkPath, defaultQty }: {
  stage: string; subject: Record<string, string>; form: InspectionFormData; facts: [string, string][];
  operations: { id: string; label: string; machine_id: string | null }[]; machines: { id: string; label: string }[];
  locations: { id: string; label: string }[]; artworkPath: string | null; defaultQty: number | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [req] = useState(() => crypto.randomUUID());
  const [vals, setVals] = useState<Record<string, Val>>(() => Object.fromEntries(form.parameters.map((p) => [p.parameter_id, { value: "", ok: null, remarks: "" }])));
  const [defects, setDefects] = useState<{ defect_category: string; quantity: string; remarks: string }[]>([]);
  const [result, setResult] = useState("");
  const [remarks, setRemarks] = useState("");
  const [deviation, setDeviation] = useState("");
  const [op, setOp] = useState(subject.job_operation_id ?? operations[0]?.id ?? "");
  const [machine, setMachine] = useState(subject.machine_id ?? operations.find((o) => o.id === (subject.job_operation_id ?? operations[0]?.id))?.machine_id ?? "");
  const [step, setStep] = useState(stage === "conversion" ? conversionSteps[0] : "");
  const [qty, setQty] = useState({ inspected: defaultQty ? String(defaultQty) : "", sample: "", passed: "", rejected: "", rework: "" });
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const isFg = stage === "finished_goods", inProcess = !stage.startsWith("incoming") && !isFg;
  const showQty = isFg || inProcess;

  const within = (pid: string) => {
    const p = form.parameters.find((x) => x.parameter_id === pid)!; const v = vals[pid];
    if (p.value_type === "pass_fail") return v.ok;
    if (p.value_type !== "number" || v.value.trim() === "" || (p.min === null && p.max === null)) return null;
    const n = Number(v.value); if (!Number.isFinite(n)) return null;
    return (p.min === null || n >= p.min) && (p.max === null || n <= p.max);
  };
  const outOfSpec = useMemo(() => form.parameters.filter((p) => p.mandatory && within(p.parameter_id) === false).map((p) => p.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vals]);
  const t = form.template;
  const sampleHint = t && (t.sample_pct || t.sample_min) && qty.inspected
    ? Math.min(Math.max(Math.ceil((Number(qty.inspected) * Number(t.sample_pct ?? 0)) / 100), Number(t.sample_min ?? 0)), Number(t.sample_max ?? Infinity), Number(qty.inspected)) : null;
  const passedAuto = isFg && qty.inspected && !qty.passed ? Math.max(Number(qty.inspected) - Number(qty.rejected || 0) - Number(qty.rework || 0), 0) : null;
  const set = (pid: string, patch: Partial<Val>) => setVals((s) => ({ ...s, [pid]: { ...s[pid], ...patch } }));

  function submit() {
    setError(null);
    for (const p of form.parameters) {
      const v = vals[p.parameter_id];
      if (!p.mandatory) continue;
      if (p.value_type === "pass_fail" && v.ok === null) return setError(`Mark "${p.name}" as OK or Not OK.`);
      if (p.value_type !== "pass_fail" && !v.value.trim()) return setError(`Enter "${p.name}".`);
    }
    if (!result) return setError("Choose the inspection result.");
    if (result === "accepted" && outOfSpec.length) return setError(`${outOfSpec.join(", ")} outside the limits — choose "with deviation", rework, hold or rejected.`);
    if (result === "accepted_deviation" && deviation.trim().length < 3) return setError("Give the reason for accepting with deviation.");
    if (["rejected", "hold", "rework"].includes(result) && remarks.trim().length < 3) return setError("Describe what was wrong in the remarks.");
    const payload = {
      ...subject, stage, client_request_id: req, result, remarks: remarks.trim() || null, deviation_reason: deviation.trim() || null,
      job_operation_id: inProcess ? op || null : null, machine_id: inProcess ? machine || null : null, process_step: step || null,
      inspected_quantity: qty.inspected || null, sample_quantity: qty.sample || null, passed_quantity: qty.passed || null,
      rejected_quantity: qty.rejected || null, rework_quantity: qty.rework || null, fg_location_id: isFg ? loc || null : null,
      values: form.parameters.map((p) => ({ parameter_id: p.parameter_id, value: vals[p.parameter_id].value, ok: vals[p.parameter_id].ok, remarks: vals[p.parameter_id].remarks })),
      defects: defects.filter((d) => d.defect_category),
    };
    start(async () => {
      let r;
      try { r = await recordInspection(payload); } catch { r = { ok: false as const, error: "No connection — please try again (it will not be saved twice)." }; }
      if (!r.ok) { setError(r.error); toast.error(r.error); return; }
      toast.success("Inspection saved");
      router.push(`/quality/inspections/${r.data}`);
    });
  }

  return (
    <div className="space-y-4 pb-24">
      <section className="rounded-lg border bg-card p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{stageLabel(stage)}</span>
          <span className="text-sm font-medium">{t?.name}</span>
          {artworkPath && <span className="ml-auto"><ArtworkOpenButton path={artworkPath} label="Approved artwork" /></span>}
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
          {facts.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>)}
        </dl>
        {(t?.instructions || t?.sampling_frequency) && (
          <p className="mt-3 rounded bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
            {t?.sampling_frequency && <><b>Sampling:</b> {t.sampling_frequency}{t.sample_pct ? ` · ${t.sample_pct}% (min ${t.sample_min ?? 0}${t.sample_max ? `, max ${t.sample_max}` : ""})` : ""}{t.accept_defects !== null && t.accept_defects !== undefined ? ` · accept with ≤ ${t.accept_defects} defectives` : ""}. </>}
            {t?.instructions}
          </p>
        )}
      </section>

      {inProcess && (
        <section className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-3">
          {operations.length > 0 && <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Operation</span>
            <NativeSelect value={op} onChange={(e) => { setOp(e.target.value); const m = operations.find((o) => o.id === e.target.value)?.machine_id; if (m) setMachine(m); }} aria-label="Operation">
              <option value="">—</option>{operations.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</NativeSelect></label>}
          <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Machine</span>
            <NativeSelect value={machine} onChange={(e) => setMachine(e.target.value)} aria-label="Machine">
              <option value="">—</option>{machines.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</NativeSelect></label>
          {stage === "conversion" && <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Process</span>
            <NativeSelect value={step} onChange={(e) => setStep(e.target.value)} aria-label="Process">{conversionSteps.map((s) => <option key={s}>{s}</option>)}</NativeSelect></label>}
        </section>
      )}

      <section className="rounded-lg border bg-card">
        <div className="border-b px-4 py-2 text-sm font-semibold">Checks</div>
        <ul className="divide-y">
          {form.parameters.map((p) => {
            const v = vals[p.parameter_id]; const w = within(p.parameter_id);
            const lim = p.min !== null && p.max !== null ? `${fmt(p.min)} – ${fmt(p.max)}` : p.min !== null ? `≥ ${fmt(p.min)}` : p.max !== null ? `≤ ${fmt(p.max)}` : null;
            return (
              <li key={p.parameter_id} className={cn("grid gap-2 px-4 py-3 sm:grid-cols-[1fr_minmax(0,320px)]", w === false && "bg-red-50")}>
                <div>
                  <div className="text-sm font-medium">{p.name}{p.mandatory && <span className="text-destructive"> *</span>}</div>
                  <div className="text-xs text-muted-foreground">
                    {lim && <>Limit {lim}{p.unit ? ` ${p.unit}` : ""}{p.target !== null ? ` · target ${fmt(p.target)}` : ""}</>}
                    {!lim && p.value_type === "number" && p.unit && <>in {p.unit}</>}
                    {p.instructions && <div>{p.instructions}</div>}
                  </div>
                </div>
                <div className="space-y-1.5">
                  {p.value_type === "number" && (
                    <div className="flex items-center gap-2">
                      <Input inputMode="decimal" type="number" step="any" value={v.value} onChange={(e) => set(p.parameter_id, { value: e.target.value })} aria-label={p.name}
                        className={cn("h-11 text-base", w === false && "border-destructive", w === true && "border-emerald-500")} />
                      <span className="w-10 text-xs text-muted-foreground">{p.unit}</span>
                      {w === true && <Check className="size-5 text-emerald-600" aria-label="within limits" />}{w === false && <X className="size-5 text-destructive" aria-label="outside limits" />}
                    </div>
                  )}
                  {p.value_type === "pass_fail" && (
                    <div className="grid grid-cols-2 gap-2">
                      <Button type="button" size="default" variant={v.ok === true ? "default" : "outline"} className={cn("h-11", v.ok === true && "bg-emerald-600 hover:bg-emerald-700")} onClick={() => set(p.parameter_id, { ok: true })}><Check /> OK</Button>
                      <Button type="button" size="default" variant={v.ok === false ? "destructive" : "outline"} className="h-11" onClick={() => set(p.parameter_id, { ok: false })}><X /> Not OK</Button>
                    </div>
                  )}
                  {p.value_type === "choice" && (
                    <NativeSelect value={v.value} onChange={(e) => set(p.parameter_id, { value: e.target.value })} aria-label={p.name} className="h-11">
                      <option value="">—</option>{(p.choices ?? []).map((c) => <option key={c}>{c}</option>)}</NativeSelect>
                  )}
                  {p.value_type === "text" && <Input value={v.value} onChange={(e) => set(p.parameter_id, { value: e.target.value })} aria-label={p.name} className="h-11" />}
                  {(w === false || v.ok === false) && <Input placeholder="What did you see?" value={v.remarks} onChange={(e) => set(p.parameter_id, { remarks: e.target.value })} aria-label={`${p.name} remarks`} />}
                </div>
              </li>
            );
          })}
          {!form.parameters.length && <li className="px-4 py-6 text-sm text-muted-foreground">This template has no checks.</li>}
        </ul>
      </section>

      <section className="space-y-2 rounded-lg border bg-card p-4">
        <div className="flex items-center justify-between"><div className="text-sm font-semibold">Defects found</div>
          <Button type="button" size="sm" variant="outline" onClick={() => setDefects((d) => [...d, { defect_category: "", quantity: "", remarks: "" }])}><Plus /> Add defect</Button></div>
        {defects.map((d, i) => (
          <div key={i} className="grid grid-cols-[1fr_90px_auto] gap-2 sm:grid-cols-[220px_110px_1fr_auto]">
            <NativeSelect value={d.defect_category} onChange={(e) => setDefects((x) => x.map((y, j) => (j === i ? { ...y, defect_category: e.target.value } : y)))} aria-label="Defect">
              <option value="">Defect…</option>{defectCategories.map((c) => <option key={c}>{c}</option>)}</NativeSelect>
            <Input type="number" inputMode="numeric" placeholder="Qty" value={d.quantity} onChange={(e) => setDefects((x) => x.map((y, j) => (j === i ? { ...y, quantity: e.target.value } : y)))} aria-label="Defect quantity" />
            <Input className="col-span-3 sm:col-span-1" placeholder="Remarks" value={d.remarks} onChange={(e) => setDefects((x) => x.map((y, j) => (j === i ? { ...y, remarks: e.target.value } : y)))} aria-label="Defect remarks" />
            <Button type="button" size="sm" variant="ghost" className="row-start-1 col-start-3 sm:col-start-4" onClick={() => setDefects((x) => x.filter((_, j) => j !== i))} aria-label="Remove defect"><Trash2 /></Button>
          </div>
        ))}
        {!defects.length && <p className="text-xs text-muted-foreground">Values outside their limits are recorded as defects automatically.</p>}
      </section>

      {showQty && (
        <section className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-4 sm:grid-cols-5">
          <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Inspected qty{isFg && " *"}</span>
            <Input type="number" inputMode="numeric" value={qty.inspected} onChange={(e) => setQty({ ...qty, inspected: e.target.value })} aria-label="Inspected quantity" className="h-11" /></label>
          <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Sample qty{sampleHint ? ` (suggested ${sampleHint})` : ""}</span>
            <Input type="number" inputMode="numeric" value={qty.sample} onChange={(e) => setQty({ ...qty, sample: e.target.value })} aria-label="Sample quantity" className="h-11" /></label>
          <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Passed{passedAuto !== null ? ` (= ${passedAuto.toLocaleString("en-IN")})` : ""}</span>
            <Input type="number" inputMode="numeric" value={qty.passed} placeholder={passedAuto !== null ? String(passedAuto) : ""} onChange={(e) => setQty({ ...qty, passed: e.target.value })} aria-label="Passed quantity" className="h-11" /></label>
          <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Rejected</span>
            <Input type="number" inputMode="numeric" value={qty.rejected} onChange={(e) => setQty({ ...qty, rejected: e.target.value })} aria-label="Rejected quantity" className="h-11" /></label>
          <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Rework</span>
            <Input type="number" inputMode="numeric" value={qty.rework} onChange={(e) => setQty({ ...qty, rework: e.target.value })} aria-label="Rework quantity" className="h-11" /></label>
          {isFg && <label className="col-span-2 space-y-1 text-sm sm:col-span-2"><span className="text-xs text-muted-foreground">FG store location *</span>
            <NativeSelect value={loc} onChange={(e) => setLoc(e.target.value)} aria-label="FG location" className="h-11">{locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</NativeSelect></label>}
          {isFg && <p className="col-span-2 self-end text-xs text-muted-foreground sm:col-span-3">Only the passed quantity goes to saleable stock (rework counts once released). Rejected and rework quantities wait on quality hold for a disposition.</p>}
        </section>
      )}

      <section className="space-y-3 rounded-lg border bg-card p-4">
        <div className="text-sm font-semibold">Result</div>
        {outOfSpec.length > 0 && <p className="rounded bg-red-50 px-3 py-2 text-sm text-destructive">Outside limits: {outOfSpec.join(", ")}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {resultsFor(stage).map((r) => (
            <button key={r.value} type="button" onClick={() => setResult(r.value)} disabled={r.value === "accepted" && outOfSpec.length > 0}
              className={cn("min-h-12 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-40",
                result === r.value ? (r.value === "accepted" ? "border-emerald-600 bg-emerald-600 text-white" : r.value === "rejected" ? "border-destructive bg-destructive text-white" : "border-primary bg-primary text-primary-foreground") : "bg-background hover:border-primary")}>
              {r.label}</button>
          ))}
        </div>
        {result === "accepted_deviation" && <label className="block space-y-1 text-sm"><span className="text-xs text-muted-foreground">Deviation reason * (needs Quality Manager approval unless you can approve)</span>
          <Textarea value={deviation} onChange={(e) => setDeviation(e.target.value)} aria-label="Deviation reason" rows={2} /></label>}
        <label className="block space-y-1 text-sm"><span className="text-xs text-muted-foreground">Remarks{["rejected", "hold", "rework"].includes(result) ? " *" : ""}</span>
          <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} aria-label="Remarks" rows={2} /></label>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </section>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 p-3 backdrop-blur md:static md:border-0 md:bg-transparent md:p-0">
        <Button className="h-12 w-full md:w-auto md:px-10" onClick={submit} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Save inspection</Button>
      </div>
    </div>
  );
}
