"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { saveTemplate } from "@/app/(app)/quality/actions";
import { defectCategories, limitSources, stages, valueTypes } from "@/lib/quality/meta";

type Param = {
  name: string; unit: string; value_type: string; choices: string; limit_source: string; min_value: string; max_value: string; target_value: string;
  tol_type: string; tol_minus: string; tol_plus: string; mandatory: boolean; defect_category: string; frequency: string; instructions: string;
};
const blank: Param = { name: "", unit: "", value_type: "number", choices: "", limit_source: "fixed", min_value: "", max_value: "", target_value: "", tol_type: "abs", tol_minus: "", tol_plus: "", mandatory: true, defect_category: "", frequency: "", instructions: "" };
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Inspection template: header (where it applies, sampling) and its parameters. Limits come from the specification wherever a source is chosen. */
export function TemplateEditor({ id, initial, params: initialParams, categories, customers, products }: {
  id: string | null; initial: Record<string, unknown>; params: Record<string, unknown>[];
  categories: { id: string; name: string }[]; customers: SearchOption[]; products: SearchOption[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [h, setH] = useState<Record<string, string>>(() => Object.fromEntries(["name", "stage", "material_category_id", "product_category", "ply", "customer_id", "product_id",
    "sampling_frequency", "sample_pct", "sample_min", "sample_max", "accept_defects", "instructions"].map((k) => [k, s(initial[k])])));
  const [active, setActive] = useState(initial.is_active !== false);
  const [rows, setRows] = useState<Param[]>(() => initialParams.length ? initialParams.map((p) => ({
    ...blank, ...Object.fromEntries(Object.keys(blank).map((k) => [k, k === "mandatory" ? p.mandatory !== false : k === "choices" ? ((p.choices as string[] | null) ?? []).join(", ") : s(p[k])])),
  }) as Param) : [{ ...blank }]);
  const [error, setError] = useState<string | null>(null);
  const setRow = (i: number, patch: Partial<Param>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) => setRows((r) => { const a = [...r]; const t = a[i + d]; if (!t) return r; a[i + d] = a[i]; a[i] = t; return a; });

  function save() {
    setError(null);
    if (!h.name.trim()) return setError("Give the template a name.");
    if (!h.stage) return setError("Choose the inspection stage.");
    const ps = rows.filter((r) => r.name.trim());
    if (!ps.length) return setError("Add at least one parameter.");
    start(async () => {
      const r = await saveTemplate(id, { ...h, is_active: active }, ps.map((p) => ({ ...p, choices: p.choices ? p.choices.split(",").map((c) => c.trim()).filter(Boolean) : null })));
      if (!r.ok) { setError(r.error); return; }
      toast.success("Template saved");
      router.push(`/quality/templates/${r.data}`);
      router.refresh();
    });
  }

  const L = (label: string, el: React.ReactNode, cls = "") => <label className={`space-y-1 text-sm ${cls}`}><span className="text-xs text-muted-foreground">{label}</span>{el}</label>;
  return (
    <div className="space-y-4">
      <section className="grid gap-3 rounded-lg border bg-card p-4 md:grid-cols-4">
        {L("Template name *", <Input value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} aria-label="Template name" />, "md:col-span-2")}
        {L("Inspection stage *", <NativeSelect value={h.stage} onChange={(e) => setH({ ...h, stage: e.target.value })} aria-label="Stage"><option value="">—</option>{stages.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</NativeSelect>)}
        {L("Active", <NativeSelect value={active ? "1" : "0"} onChange={(e) => setActive(e.target.value === "1")} aria-label="Active"><option value="1">Active</option><option value="0">Inactive</option></NativeSelect>)}
        {h.stage.startsWith("incoming") && L("Material category", <NativeSelect value={h.material_category_id} onChange={(e) => setH({ ...h, material_category_id: e.target.value })} aria-label="Material category">
          <option value="">Any</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect>)}
        {!h.stage.startsWith("incoming") && <>
          {L("Customer (optional)", <SearchSelect value={h.customer_id} onChange={(v) => setH({ ...h, customer_id: v })} options={customers} allowClear placeholder="All customers" aria-label="Customer" />)}
          {L("Product (optional)", <SearchSelect value={h.product_id} onChange={(v) => setH({ ...h, product_id: v })} options={products} allowClear placeholder="All products" aria-label="Product" />)}
          {L("Product category", <Input value={h.product_category} onChange={(e) => setH({ ...h, product_category: e.target.value })} aria-label="Product category" placeholder="e.g. Solar" />)}
          {L("Ply", <NativeSelect value={h.ply} onChange={(e) => setH({ ...h, ply: e.target.value })} aria-label="Ply"><option value="">Any</option>{[2, 3, 5, 7].map((p) => <option key={p} value={p}>{p} ply</option>)}</NativeSelect>)}
        </>}
        {L("Sampling frequency", <Input value={h.sampling_frequency} onChange={(e) => setH({ ...h, sampling_frequency: e.target.value })} aria-label="Sampling frequency" placeholder="e.g. Every reel / start, middle, end of run" />, "md:col-span-2")}
        {L("Sample %", <Input type="number" value={h.sample_pct} onChange={(e) => setH({ ...h, sample_pct: e.target.value })} aria-label="Sample percent" />)}
        {L("Min / max sample", <div className="flex gap-1"><Input type="number" value={h.sample_min} onChange={(e) => setH({ ...h, sample_min: e.target.value })} aria-label="Minimum sample" />
          <Input type="number" value={h.sample_max} onChange={(e) => setH({ ...h, sample_max: e.target.value })} aria-label="Maximum sample" /></div>)}
        {L("Accept with ≤ defectives", <Input type="number" value={h.accept_defects} onChange={(e) => setH({ ...h, accept_defects: e.target.value })} aria-label="Acceptance number" />)}
        {L("Instructions", <Textarea rows={2} value={h.instructions} onChange={(e) => setH({ ...h, instructions: e.target.value })} aria-label="Instructions" />, "md:col-span-3")}
        <p className="text-xs text-muted-foreground md:col-span-4">The most specific active template is used: product → customer → category / ply → general. Tolerances are this company's settings — no universal limits are built in.</p>
      </section>

      <section className="rounded-lg border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-2"><span className="text-sm font-semibold">Parameters</span>
          <Button size="sm" variant="outline" onClick={() => setRows((r) => [...r, { ...blank }])}><Plus /> Add parameter</Button></div>
        <div className="divide-y">
          {rows.map((p, i) => (
            <div key={i} className="grid gap-2 px-4 py-3 md:grid-cols-12">
              <div className="flex items-center gap-1 md:col-span-3">
                <span className="w-5 text-xs text-muted-foreground">{i + 1}</span>
                <Input value={p.name} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="Parameter name" aria-label={`Parameter ${i + 1} name`} />
              </div>
              <NativeSelect className="md:col-span-2" value={p.value_type} onChange={(e) => setRow(i, { value_type: e.target.value })} aria-label="Value type">{valueTypes.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</NativeSelect>
              {p.value_type === "number" ? <>
                <Input className="md:col-span-1" value={p.unit} onChange={(e) => setRow(i, { unit: e.target.value })} placeholder="Unit" aria-label="Unit" />
                <NativeSelect className="md:col-span-3" value={p.limit_source} onChange={(e) => setRow(i, { limit_source: e.target.value })} aria-label="Limit source">{limitSources.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</NativeSelect>
                {p.limit_source === "fixed" ? <div className="flex gap-1 md:col-span-3">
                  <Input type="number" value={p.min_value} onChange={(e) => setRow(i, { min_value: e.target.value })} placeholder="Min" aria-label="Minimum" />
                  <Input type="number" value={p.max_value} onChange={(e) => setRow(i, { max_value: e.target.value })} placeholder="Max" aria-label="Maximum" />
                  <Input type="number" value={p.target_value} onChange={(e) => setRow(i, { target_value: e.target.value })} placeholder="Target" aria-label="Target" /></div>
                  : <div className="flex gap-1 md:col-span-3">
                    <NativeSelect value={p.tol_type} onChange={(e) => setRow(i, { tol_type: e.target.value })} aria-label="Tolerance type" className="w-20"><option value="abs">±</option><option value="pct">%</option></NativeSelect>
                    <Input type="number" value={p.tol_minus} onChange={(e) => setRow(i, { tol_minus: e.target.value })} placeholder="− tol" aria-label="Minus tolerance" />
                    <Input type="number" value={p.tol_plus} onChange={(e) => setRow(i, { tol_plus: e.target.value })} placeholder="+ tol" aria-label="Plus tolerance" /></div>}
              </> : p.value_type === "choice" ? <Input className="md:col-span-7" value={p.choices} onChange={(e) => setRow(i, { choices: e.target.value })} placeholder="Choices, separated by commas" aria-label="Choices" />
                : <div className="md:col-span-7" />}
              <label className="flex items-center gap-2 text-xs md:col-span-2"><input type="checkbox" checked={p.mandatory} onChange={(e) => setRow(i, { mandatory: e.target.checked })} /> Mandatory</label>
              <NativeSelect className="md:col-span-3" value={p.defect_category} onChange={(e) => setRow(i, { defect_category: e.target.value })} aria-label="Defect if out of limits">
                <option value="">Defect if not OK…</option>{defectCategories.map((c) => <option key={c}>{c}</option>)}</NativeSelect>
              <Input className="md:col-span-2" value={p.frequency} onChange={(e) => setRow(i, { frequency: e.target.value })} placeholder="Frequency" aria-label="Frequency" />
              <Input className="md:col-span-4" value={p.instructions} onChange={(e) => setRow(i, { instructions: e.target.value })} placeholder="How to check" aria-label="Instructions" />
              <div className="flex justify-end gap-1 md:col-span-1">
                <Button size="sm" variant="ghost" onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp /></Button>
                <Button size="sm" variant="ghost" onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown /></Button>
                <Button size="sm" variant="ghost" onClick={() => setRows((r) => r.filter((_, j) => j !== i))} aria-label="Remove parameter"><Trash2 /></Button>
              </div>
            </div>
          ))}
        </div>
      </section>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2"><Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Save template</Button>
        <p className="self-center text-xs text-muted-foreground">Past inspections keep their own copy of names and limits.</p></div>
    </div>
  );
}
