"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { completeWorkOrder, saveWorkOrder } from "@/app/(app)/maintenance/actions";
import { cn } from "@/lib/utils";

type Item = { item: string; done: boolean; ok: boolean | null; remarks: string | null };

/** Technician's checklist and completion form (works on a phone). */
export function WorkOrderComplete({ id, checklist, initial, editable, stopsMachine }: {
  id: string; checklist: Item[]; initial: { work_done: string; labour_hours: string; external_cost: string; other_cost: string; remarks: string };
  editable: boolean; stopsMachine: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [items, setItems] = useState<Item[]>(checklist.map((c) => ({ ...c, done: !!c.done, remarks: c.remarks ?? "" })));
  const [f, setF] = useState(initial);
  const [next, setNext] = useState("idle");
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<Item>) => setItems((x) => x.map((y, j) => (j === i ? { ...y, ...patch } : y)));
  const payload = () => ({ checklist: items.map((c) => ({ done: c.done, ok: c.ok, remarks: c.remarks })), work_done: f.work_done, labour_hours: f.labour_hours,
    external_cost: f.external_cost, other_cost: f.other_cost, remarks: f.remarks });
  const left = items.filter((c) => !c.done).length;

  function save(complete: boolean) {
    setError(null);
    if (complete) {
      if (left) return setError(`${left} checklist item(s) are not done yet.`);
      if (items.some((c) => c.ok === false && !String(c.remarks ?? "").trim())) return setError("Add a remark for each item found not OK.");
      if (f.work_done.trim().length < 3) return setError("Describe the work done.");
      if (f.labour_hours === "") return setError("Enter the labour hours.");
    }
    start(async () => {
      const r = complete ? await completeWorkOrder(id, { ...payload(), next_status: next }) : await saveWorkOrder(id, payload());
      if (!r.ok) { setError(r.error); toast.error(r.error); return; }
      toast.success(complete ? "Work order completed" : "Progress saved");
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {items.length > 0 && <ul className="divide-y rounded-md border">
        {items.map((c, i) => (
          <li key={i} className={cn("space-y-2 px-3 py-2.5", c.ok === false && "bg-red-50")}>
            <div className="flex items-center gap-3">
              <input type="checkbox" className="size-5" checked={c.done} disabled={!editable} onChange={(e) => set(i, { done: e.target.checked, ok: e.target.checked ? (c.ok ?? true) : c.ok })} aria-label={`Done: ${c.item}`} />
              <span className={cn("flex-1 text-sm", c.done && "text-muted-foreground")}>{c.item}</span>
              <div className="flex gap-1">
                <Button type="button" size="sm" disabled={!editable} variant={c.ok === true ? "default" : "outline"} className={cn(c.ok === true && "bg-emerald-600 hover:bg-emerald-700")} onClick={() => set(i, { ok: true, done: true })}><Check /> OK</Button>
                <Button type="button" size="sm" disabled={!editable} variant={c.ok === false ? "destructive" : "outline"} onClick={() => set(i, { ok: false, done: true })}><X /> Not OK</Button>
              </div>
            </div>
            {c.ok === false && <Input value={c.remarks ?? ""} disabled={!editable} onChange={(e) => set(i, { remarks: e.target.value })} placeholder="What was found / done" aria-label={`Remark: ${c.item}`} />}
          </li>
        ))}
      </ul>}
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-4"><span className="text-xs text-muted-foreground">Work done *</span>
          <Textarea rows={2} value={f.work_done} disabled={!editable} onChange={(e) => setF({ ...f, work_done: e.target.value })} aria-label="Work done" /></label>
        <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Labour hours *</span>
          <Input type="number" inputMode="decimal" step="0.25" value={f.labour_hours} disabled={!editable} onChange={(e) => setF({ ...f, labour_hours: e.target.value })} aria-label="Labour hours" /></label>
        <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">External service cost ₹</span>
          <Input type="number" inputMode="decimal" value={f.external_cost} disabled={!editable} onChange={(e) => setF({ ...f, external_cost: e.target.value })} aria-label="External cost" /></label>
        <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Other cost ₹</span>
          <Input type="number" inputMode="decimal" value={f.other_cost} disabled={!editable} onChange={(e) => setF({ ...f, other_cost: e.target.value })} aria-label="Other cost" /></label>
        {stopsMachine && <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">Machine afterwards</span>
          <NativeSelect value={next} disabled={!editable} onChange={(e) => setNext(e.target.value)} aria-label="Machine status after"><option value="idle">Idle (ready)</option><option value="running">Running</option></NativeSelect></label>}
        <label className="space-y-1 text-sm sm:col-span-4"><span className="text-xs text-muted-foreground">Remarks</span>
          <Input value={f.remarks} disabled={!editable} onChange={(e) => setF({ ...f, remarks: e.target.value })} aria-label="Remarks" /></label>
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {editable && <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => save(false)} disabled={pending}>Save progress</Button>
        <Button onClick={() => save(true)} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Complete work order</Button>
        <span className="self-center text-xs text-muted-foreground">{items.length - left}/{items.length} checklist items done</span>
      </div>}
    </div>
  );
}
