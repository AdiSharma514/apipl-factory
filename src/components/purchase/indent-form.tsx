"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { materialOption } from "@/lib/pick-options";
import { Textarea } from "@/components/ui/textarea";
import { saveIndent } from "@/app/(app)/purchase/actions";
import { WidthInput } from "@/components/ui/width-input";
import { inchesToMm, mmToInches } from "@/lib/units";
import { todayIst } from "@/lib/purchase/meta";

type Opt = { value: string; label: string };
export type MaterialOpt = { id: string; code: string; name: string; category_id: string; unit_id: string; is_paper: boolean; gsm: number | null; bf: number | null };
type Line = { material_id: string; category_id: string; description: string; gsm: string; bf: string; reel_width_mm: string; quantity: string; unit_id: string; preferred_supplier_id: string; remarks: string };
const blank = (): Line => ({ material_id: "", category_id: "", description: "", gsm: "", bf: "", reel_width_mm: "", quantity: "", unit_id: "", preferred_supplier_id: "", remarks: "" });
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function IndentForm({ id, initial, materials, categories, units, suppliers, jobs }: {
  id?: string; initial?: { header: Record<string, unknown>; items: Record<string, unknown>[] };
  materials: MaterialOpt[]; categories: (Opt & { is_paper: boolean })[]; units: Opt[]; suppliers: Opt[]; jobs: Opt[];
}) {
  const router = useRouter();
  const [h, setH] = useState({
    indent_date: s(initial?.header.indent_date) || todayIst(), required_date: s(initial?.header.required_date), priority: s(initial?.header.priority) || "normal",
    reason: s(initial?.header.reason), production_job_id: s(initial?.header.production_job_id),
  });
  const [lines, setLines] = useState<Line[]>(initial?.items.length ? initial.items.map((it) => ({
    material_id: s(it.material_id), category_id: s(it.category_id), description: s(it.description), gsm: s(it.gsm), bf: s(it.bf), reel_width_mm: mmToInches(it.reel_width_mm), // inches on screen, mm when saved
    quantity: s(it.quantity), unit_id: s(it.unit_id), preferred_supplier_id: s(it.preferred_supplier_id), remarks: s(it.remarks) })) : [blank()]);
  const [req] = useState(uid());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, [k]: v };
    if (k === "material_id") {
      const m = materials.find((x) => x.id === v);
      if (m) Object.assign(n, { category_id: m.category_id, unit_id: m.unit_id, description: m.name, gsm: s(m.gsm), bf: s(m.bf) });
    }
    return n;
  }));
  const categoryName = (id: string) => categories.find((c) => c.value === id)?.label;
  const isPaper = (l: Line) => materials.find((m) => m.id === l.material_id)?.is_paper ?? categories.find((c) => c.value === l.category_id)?.is_paper ?? false;
  // GSM / BF / width only matter for paper: the columns show only when a line is paper
  const anyPaper = lines.some((l) => isPaper(l));

  function save() {
    setError(null);
    const items = lines.filter((l) => l.material_id || l.description || l.quantity);
    if (!items.length) { setError("Add at least one material."); return; }
    for (const [i, l] of items.entries()) {
      if (!l.material_id && !l.category_id) { setError(`Line ${i + 1}: choose the material or a category.`); return; }
      if (!(Number(l.quantity) > 0)) { setError(`Line ${i + 1}: enter the quantity.`); return; }
    }
    start(async () => {
      const r = await saveIndent(id ?? null, { ...h, client_request_id: id ? undefined : req }, items.map((l) => ({ ...l, reel_width_mm: l.reel_width_mm ? String(inchesToMm(l.reel_width_mm)) : "" })) as unknown as Record<string, unknown>[]);
      if (!r.ok) { setError(r.error); return; }
      toast.success("Indent saved");
      router.push(`/purchase/indents/${r.data}`);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div><Label>Indent date</Label><Input aria-label="Indent date" type="date" value={h.indent_date} onChange={(e) => setH({ ...h, indent_date: e.target.value })} /></div>
        <div><Label>Required by</Label><Input aria-label="Required by" type="date" value={h.required_date} min={h.indent_date} onChange={(e) => setH({ ...h, required_date: e.target.value })} /></div>
        <div><Label>Priority</Label><NativeSelect aria-label="Priority" value={h.priority} onChange={(e) => setH({ ...h, priority: e.target.value })}>
          <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></NativeSelect></div>
        <div><Label>For job (optional)</Label><SearchSelect aria-label="For job (optional)" value={h.production_job_id} onChange={(val) => setH({ ...h, production_job_id: val })} allowClear placeholder="—"
          searchPlaceholder="Search job, customer…" options={jobs} /></div>
        <div className="sm:col-span-2 lg:col-span-4"><Label>Reason</Label><Textarea aria-label="Reason" rows={2} value={h.reason} onChange={(e) => setH({ ...h, reason: e.target.value })} placeholder="Why is this needed?" /></div>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1100px] text-sm">
          <thead><tr>
            <th className="w-8 px-2">#</th><th>Material (or category)</th><th>Description</th>
            {anyPaper && <><th className="w-20">GSM</th><th className="w-20">BF</th><th className="w-36">Width (inches)</th></>}<th className="w-28">Quantity</th>
            <th className="w-28">Unit</th><th>Preferred supplier</th><th className="w-10" /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b align-top last:border-0">
                <td className="px-2 py-2 text-xs text-muted-foreground">{i + 1}</td>
                <td className="py-1.5 pr-2">
                  <SearchSelect value={l.material_id} onChange={(val) => set(i, "material_id", val)} aria-label="Material" allowClear placeholder="— new / unlisted material —"
                    searchPlaceholder="Search name, GSM, BF…" options={materials.map((m) => materialOption({ id: m.id, material_name: m.name, material_code: m.code, gsm: m.gsm, bf: m.bf, category_name: categoryName(m.category_id) }))} />
                  {!l.material_id && <NativeSelect className="mt-1" value={l.category_id} onChange={(e) => set(i, "category_id", e.target.value)} aria-label="Category">
                    <option value="">Category…</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</NativeSelect>}
                </td>
                <td className="py-1.5 pr-2"><Input value={l.description} onChange={(e) => set(i, "description", e.target.value)} /></td>
                {anyPaper && (isPaper(l) ? <>
                <td className="py-1.5 pr-2"><Input type="number" value={l.gsm} onChange={(e) => set(i, "gsm", e.target.value)} aria-label={`GSM line ${i + 1}`} /></td>
                <td className="py-1.5 pr-2"><Input type="number" value={l.bf} onChange={(e) => set(i, "bf", e.target.value)} aria-label={`BF line ${i + 1}`} /></td>
                <td className="py-1.5 pr-2"><WidthInput value={l.reel_width_mm} onChange={(v) => set(i, "reel_width_mm", v)} aria-label={`Width inches line ${i + 1}`} /></td></> : <td colSpan={3} className="py-1.5 pr-2 text-xs text-muted-foreground">Not paper — no GSM / BF / width</td>)}
                <td className="py-1.5 pr-2"><Input type="number" min={0} value={l.quantity} onChange={(e) => set(i, "quantity", e.target.value)} aria-label="Quantity" /></td>
                <td className="py-1.5 pr-2"><NativeSelect value={l.unit_id} onChange={(e) => set(i, "unit_id", e.target.value)}><option value="">Default</option>{units.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}</NativeSelect></td>
                <td className="py-1.5 pr-2"><SearchSelect aria-label="Preferred supplier" value={l.preferred_supplier_id} onChange={(val) => set(i, "preferred_supplier_id", val)} allowClear placeholder="—" options={suppliers} /></td>
                <td className="py-1.5"><Button size="icon" variant="ghost" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="border-t p-2"><Button variant="ghost" size="sm" onClick={() => setLines([...lines, blank()])}><Plus /> Add line</Button></div>
      </div>
      {error && <p className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save as draft</Button>
        <Button variant="ghost" onClick={() => router.back()}>Cancel</Button>
      </div>
    </div>
  );
}
