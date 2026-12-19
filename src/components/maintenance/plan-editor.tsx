"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { savePlan } from "@/app/(app)/maintenance/actions";
import { frequencies } from "@/lib/quality/meta";

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Preventive maintenance plan: machine, what, how often (calendar or running hours) and its checklist. */
export function PlanEditor({ id, initial, machines, people }: { id: string | null; initial: Record<string, unknown>; machines: SearchOption[]; people: { id: string; full_name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(["machine_id", "activity", "frequency", "running_hours_interval", "next_due_date", "responsible_id", "estimated_hours", "remarks"]
    .map((k) => [k, s(initial[k])])));
  const [stop, setStop] = useState(initial.stop_machine !== false);
  const [active, setActive] = useState(initial.is_active !== false);
  const [items, setItems] = useState<string[]>(() => { const c = (initial.checklist as { item: string }[] | undefined) ?? []; return c.length ? c.map((x) => x.item) : [""]; });
  const [error, setError] = useState<string | null>(null);
  const L = (label: string, el: React.ReactNode, cls = "") => <label className={`space-y-1 text-sm ${cls}`}><span className="text-xs text-muted-foreground">{label}</span>{el}</label>;

  function save() {
    setError(null);
    if (!f.machine_id) return setError("Choose the machine.");
    if (!f.activity.trim()) return setError("Describe the maintenance activity.");
    if (!f.frequency) return setError("Choose how often.");
    if (f.frequency === "running_hours" && !(Number(f.running_hours_interval) > 0)) return setError("Enter the running-hours interval.");
    const checklist = items.map((x) => x.trim()).filter(Boolean);
    if (!checklist.length) return setError("Add at least one checklist item.");
    start(async () => {
      const r = await savePlan(id, { ...f, stop_machine: stop, is_active: active, checklist });
      if (!r.ok) { setError(r.error); return; }
      toast.success("Plan saved");
      router.push("/maintenance/plans");
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <section className="grid gap-3 rounded-lg border bg-card p-4 md:grid-cols-4">
        {L("Machine *", <SearchSelect value={f.machine_id} onChange={(v) => setF({ ...f, machine_id: v })} options={machines} aria-label="Machine" />, "md:col-span-2")}
        {L("Activity *", <Input value={f.activity} onChange={(e) => setF({ ...f, activity: e.target.value })} aria-label="Activity" placeholder="e.g. Monthly service — single facer" />, "md:col-span-2")}
        {L("Frequency *", <NativeSelect value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })} aria-label="Frequency"><option value="">—</option>{frequencies.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</NativeSelect>)}
        {f.frequency === "running_hours"
          ? L("Every … running hours *", <Input type="number" value={f.running_hours_interval} onChange={(e) => setF({ ...f, running_hours_interval: e.target.value })} aria-label="Running hours interval" />)
          : L("Next due date", <Input type="date" value={f.next_due_date} onChange={(e) => setF({ ...f, next_due_date: e.target.value })} aria-label="Next due date" />)}
        {L("Responsible technician", <NativeSelect value={f.responsible_id} onChange={(e) => setF({ ...f, responsible_id: e.target.value })} aria-label="Responsible"><option value="">Assign later</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</NativeSelect>)}
        {L("Estimated hours", <Input type="number" step="0.25" value={f.estimated_hours} onChange={(e) => setF({ ...f, estimated_hours: e.target.value })} aria-label="Estimated hours" />)}
        {L("Machine during the work", <NativeSelect value={stop ? "1" : "0"} onChange={(e) => setStop(e.target.value === "1")} aria-label="Stops machine"><option value="1">Stopped (planned downtime)</option><option value="0">Keeps running</option></NativeSelect>)}
        {L("Status", <NativeSelect value={active ? "1" : "0"} onChange={(e) => setActive(e.target.value === "1")} aria-label="Active"><option value="1">Active</option><option value="0">Paused</option></NativeSelect>)}
        {L("Remarks", <Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} aria-label="Remarks" />, "md:col-span-2")}
        {f.frequency === "running_hours" && <p className="text-xs text-muted-foreground md:col-span-4">Running hours are measured from the machine&apos;s Running status. A work order is raised when 90% of the interval has run.</p>}
      </section>
      <section className="rounded-lg border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-2"><span className="text-sm font-semibold">Checklist</span>
          <Button size="sm" variant="outline" onClick={() => setItems((x) => [...x, ""])}><Plus /> Add item</Button></div>
        <ul className="divide-y">{items.map((it, i) => (
          <li key={i} className="flex items-center gap-2 px-4 py-2"><span className="w-5 text-xs text-muted-foreground">{i + 1}</span>
            <Input value={it} onChange={(e) => setItems((x) => x.map((y, j) => (j === i ? e.target.value : y)))} aria-label={`Checklist item ${i + 1}`} placeholder="e.g. Grease roll bearings" />
            <Button size="sm" variant="ghost" onClick={() => setItems((x) => x.filter((_, j) => j !== i))} aria-label="Remove item"><Trash2 /></Button></li>))}</ul>
      </section>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Save plan</Button>
    </div>
  );
}
