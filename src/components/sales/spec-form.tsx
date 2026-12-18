"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { Textarea } from "@/components/ui/textarea";
import { saveProductSpec } from "@/app/(app)/sales/actions";
import { boxTypes, jointTypes, layerLabels, layerPositions, productTypes } from "@/lib/sales/meta";

type Layer = { position: string; gsm: string; bf: string };
export type SpecValues = Record<string, string | boolean> & { layers?: never };

function F({ label, children, className, req }: { label: string; children: React.ReactNode; className?: string; req?: boolean }) {
  return <div className={`space-y-1.5 ${className ?? ""}`}><Label className="text-xs">{label}{req && <span className="text-primary">*</span>}</Label>{children}</div>;
}
const asLayers = (ply: number, src?: { position?: string; gsm?: unknown; bf?: unknown }[]): Layer[] =>
  layerPositions(ply).map((p, i) => ({ position: p, gsm: src?.[i]?.gsm != null ? String(src[i].gsm) : "", bf: src?.[i]?.bf != null ? String(src[i].bf) : "" }));

/**
 * Product + specification. mode "new" creates the product with revision 1; "revise" makes a new revision (reason required);
 * "draft" edits a draft revision. Revisions used by approved orders are never changed.
 */
export function SpecForm({ mode, productId, revisionId, product: p0, spec: s0, layers: l0, customers, units, revisionNo }: {
  mode: "new" | "revise" | "draft"; productId?: string; revisionId?: string; product?: Record<string, string>; spec?: Record<string, string | boolean>;
  layers?: { position?: string; gsm?: unknown; bf?: unknown }[]; customers: SearchOption[]; units: { id: string; code: string }[]; revisionNo?: number;
}) {
  const router = useRouter();
  const [pr, setPr] = useState<Record<string, string>>({ product_name: "", customer_id: "", product_type: "box", product_category: "", unit_id: units.find((u) => u.code === "NOS")?.id ?? "", hsn_code: "", description: "", remarks: "", ...p0 });
  const [s, setS] = useState<Record<string, string | boolean>>({
    box_type: "RSC", length: "", width: "", height: "", dimension_unit: "mm", ply: "5", flute_combination: "", burst_strength: "", board_weight_gsm: "", board_thickness_mm: "",
    deckle_mm: "", cutting_length_mm: "", printing_required: false, printing_colours: "", colour_details: "", design_reference: "", joint_type: "", die_cut: false, special_instructions: "", ...s0,
  });
  const [layers, setLayers] = useState<Layer[]>(asLayers(Number(s0?.ply ?? 5), l0));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const setP = (k: string, v: string) => setPr((x) => ({ ...x, [k]: v }));
  const set = (k: string, v: string | boolean) => setS((x) => ({ ...x, [k]: v }));
  const onPly = (v: string) => { set("ply", v); setLayers((ls) => asLayers(Number(v), ls)); };
  const sheet = pr.product_type === "sheet";
  const gsmTotal = layers.reduce((t, l) => t + Number(l.gsm || 0), 0);

  function save(activate: boolean) {
    setError(null);
    if (mode === "new" && !pr.product_name.trim()) return setError("Enter the product name.");
    if (!(Number(s.length) > 0) || !(Number(s.width) > 0)) return setError("Enter the length and width.");
    if (!sheet && pr.product_type === "box" && !(Number(s.height) > 0)) return setError("Enter the box height.");
    for (const [i, l] of layers.entries()) {
      if (l.gsm && (Number(l.gsm) < 40 || Number(l.gsm) > 600)) return setError(`${layerLabels[l.position] ?? `Layer ${i + 1}`}: GSM ${l.gsm} looks wrong (40 to 600).`);
      if (l.bf && (Number(l.bf) < 8 || Number(l.bf) > 60)) return setError(`${layerLabels[l.position] ?? `Layer ${i + 1}`}: BF ${l.bf} looks wrong (8 to 60).`);
    }
    if (mode === "revise" && reason.trim().length < 3) return setError("Give the reason for the new revision.");
    start(async () => {
      const r = await saveProductSpec({
        product_id: productId ?? null, revision_id: mode === "draft" ? revisionId : null, activate, change_reason: reason || null,
        product: mode === "new" ? pr : { product_name: pr.product_name, product_type: pr.product_type, product_category: pr.product_category, unit_id: pr.unit_id, hsn_code: pr.hsn_code, description: pr.description, remarks: pr.remarks },
        spec: { ...s, ply: Number(s.ply), layers: layers.map((l) => ({ position: l.position, gsm: l.gsm === "" ? null : Number(l.gsm), bf: l.bf === "" ? null : Number(l.bf) })) },
      });
      if (!r.ok) return setError(r.error);
      toast.success(activate ? `Specification R${r.data.revision_no} is now current` : `Draft R${r.data.revision_no} saved`);
      router.push(`/sales/products/${r.data.product_id}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle>Product</CardTitle><CardDescription>{mode === "new" ? "The product number is generated automatically." : "Name and commercial details can be changed without a new revision."}</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <F label="Product name" req className="sm:col-span-2"><Input aria-label="Product name" value={pr.product_name} onChange={(e) => setP("product_name", e.target.value)} placeholder="e.g. Solar module box 2279 × 1134" /></F>
          <F label="Customer" className="sm:col-span-2"><SearchSelect aria-label="Customer" value={pr.customer_id} onChange={(v) => setP("customer_id", v)} options={customers} allowClear
            disabled={mode !== "new"} placeholder="Generic product (any customer)" searchPlaceholder="Search customer…" /></F>
          <F label="Type"><NativeSelect aria-label="Product type" value={pr.product_type} onChange={(e) => setP("product_type", e.target.value)}>{productTypes.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</NativeSelect></F>
          <F label="Category"><Input aria-label="Product category" value={pr.product_category} onChange={(e) => setP("product_category", e.target.value)} placeholder="Corrugated box" /></F>
          <F label="Unit"><NativeSelect aria-label="Unit" value={pr.unit_id} onChange={(e) => setP("unit_id", e.target.value)}>{units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</NativeSelect></F>
          <F label="HSN"><Input aria-label="HSN" value={pr.hsn_code} onChange={(e) => setP("hsn_code", e.target.value)} placeholder={sheet ? "4808" : "4819"} /></F>
          <F label="Description" className="sm:col-span-2 lg:col-span-4"><Input aria-label="Description" value={pr.description} onChange={(e) => setP("description", e.target.value)} /></F>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Specification{revisionNo ? ` · revision ${revisionNo}` : ""}</CardTitle>
          <CardDescription>Size, ply and per-layer paper. The product summary (size, GSM / BF) follows the current revision.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {!sheet && <F label="Box type"><Input aria-label="Box type" list="box-types" value={String(s.box_type)} onChange={(e) => set("box_type", e.target.value)} /><datalist id="box-types">{boxTypes.map((b) => <option key={b} value={b} />)}</datalist></F>}
          <F label={sheet ? "Sheet length" : "Length"} req><Input aria-label="Length" type="number" step="0.01" value={String(s.length)} onChange={(e) => set("length", e.target.value)} /></F>
          <F label={sheet ? "Sheet width" : "Width"} req><Input aria-label="Width" type="number" step="0.01" value={String(s.width)} onChange={(e) => set("width", e.target.value)} /></F>
          {!sheet && <F label="Height"><Input aria-label="Height" type="number" step="0.01" value={String(s.height)} onChange={(e) => set("height", e.target.value)} /></F>}
          <F label="Unit"><NativeSelect aria-label="Dimension unit" value={String(s.dimension_unit)} onChange={(e) => set("dimension_unit", e.target.value)}><option value="mm">mm</option><option value="cm">cm</option><option value="inch">inch</option></NativeSelect></F>
          <F label="Ply" req><NativeSelect aria-label="Ply" value={String(s.ply)} onChange={(e) => onPly(e.target.value)}><option value="3">3 ply</option><option value="5">5 ply</option><option value="7">7 ply</option></NativeSelect></F>
          <div className="sm:col-span-2 lg:col-span-6">
            <Label className="text-xs">Paper by layer</Label>
            <div className="mt-1 overflow-x-auto rounded-md border"><table className="w-full min-w-[520px] text-sm"><thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="px-2 py-1 text-left">Layer</th><th className="w-32 px-2 text-left">GSM</th><th className="w-32 px-2 text-left">BF</th></tr></thead>
              <tbody>{layers.map((l, i) => (<tr key={l.position} className="border-t"><td className="px-2 py-1">{layerLabels[l.position] ?? l.position}</td>
                <td className="px-2 py-1"><Input aria-label={`${layerLabels[l.position] ?? l.position} GSM`} type="number" value={l.gsm} onChange={(e) => setLayers((ls) => ls.map((x, j) => (j === i ? { ...x, gsm: e.target.value } : x)))} /></td>
                <td className="px-2 py-1"><Input aria-label={`${layerLabels[l.position] ?? l.position} BF`} type="number" value={l.bf} onChange={(e) => setLayers((ls) => ls.map((x, j) => (j === i ? { ...x, bf: e.target.value } : x)))} /></td></tr>))}</tbody></table></div>
            <p className="mt-1 text-xs text-muted-foreground">GSM: {layers.map((l) => l.gsm || "?").join("/")} · BF: {layers.map((l) => l.bf || "?").join("/")}{gsmTotal ? ` · paper total ${gsmTotal} GSM (before flute take-up)` : ""}</p>
          </div>
          <F label="Flute combination"><Input aria-label="Flute combination" value={String(s.flute_combination)} onChange={(e) => set("flute_combination", e.target.value.toUpperCase())} placeholder={Number(s.ply) === 3 ? "B" : "BC"} /></F>
          <F label="Burst strength (kg/cm²)"><Input aria-label="Burst strength" type="number" step="0.1" value={String(s.burst_strength)} onChange={(e) => set("burst_strength", e.target.value)} /></F>
          <F label="Board weight (GSM)"><Input aria-label="Board weight" type="number" value={String(s.board_weight_gsm)} onChange={(e) => set("board_weight_gsm", e.target.value)} /></F>
          <F label="Board thickness (mm)"><Input aria-label="Board thickness" type="number" step="0.01" value={String(s.board_thickness_mm)} onChange={(e) => set("board_thickness_mm", e.target.value)} /></F>
          <F label="Deckle (mm)"><Input aria-label="Deckle" type="number" value={String(s.deckle_mm)} onChange={(e) => set("deckle_mm", e.target.value)} /></F>
          <F label="Cutting length (mm)"><Input aria-label="Cutting length" type="number" value={String(s.cutting_length_mm)} onChange={(e) => set("cutting_length_mm", e.target.value)} /></F>
          <label className="flex items-center gap-2 text-sm sm:col-span-1"><input type="checkbox" checked={!!s.printing_required} onChange={(e) => set("printing_required", e.target.checked)} /> Printing required</label>
          {s.printing_required && <>
            <F label="Colours"><Input aria-label="Printing colours" type="number" min={1} max={8} value={String(s.printing_colours)} onChange={(e) => set("printing_colours", e.target.value)} /></F>
            <F label="Colour details" className="sm:col-span-2"><Input aria-label="Colour details" value={String(s.colour_details)} onChange={(e) => set("colour_details", e.target.value)} placeholder="Pantone 286 C + black" /></F>
            <F label="Design / artwork reference" className="sm:col-span-2"><Input aria-label="Design reference" value={String(s.design_reference)} onChange={(e) => set("design_reference", e.target.value)} /></F></>}
          <F label="Stitching / pasting"><NativeSelect aria-label="Joint" value={String(s.joint_type)} onChange={(e) => set("joint_type", e.target.value)}>{jointTypes.map((j) => <option key={j.value} value={j.value}>{j.label}</option>)}</NativeSelect></F>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!s.die_cut} onChange={(e) => set("die_cut", e.target.checked)} /> Die-cut</label>
          <F label="Special instructions" className="sm:col-span-2 lg:col-span-6"><Textarea aria-label="Special instructions" rows={2} value={String(s.special_instructions)} onChange={(e) => set("special_instructions", e.target.value)} /></F>
        </CardContent>
      </Card>

      {mode === "revise" && <Card><CardContent className="space-y-1.5 pt-6"><Label className="text-xs">Reason for the new revision<span className="text-primary">*</span></Label>
        <Textarea aria-label="Reason for the new revision" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer changed module size; liner upgraded to 200 GSM" />
        <p className="text-xs text-muted-foreground">The current revision is kept. Orders already approved keep the revision they were made with.</p></CardContent></Card>}

      {error && <p role="alert" className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <Button variant="outline" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        {mode !== "new" && <Button variant="outline" onClick={() => save(false)} disabled={pending}>Save as draft</Button>}
        <Button onClick={() => save(true)} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />}{mode === "new" ? "Create product" : "Save and make current"}</Button>
      </div>
    </div>
  );
}
