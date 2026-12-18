"use client";
import { useMemo, useState, useTransition } from "react";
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
import { savePurchaseOrder } from "@/app/(app)/purchase/actions";
import { WidthInput } from "@/components/ui/width-input";
import { inchesToMm, mmToInches } from "@/lib/units";
import { inr, todayIst } from "@/lib/purchase/meta";
import type { MaterialOpt } from "./indent-form";

type Sup = { value: string; label: string; state: string | null; payment_terms: string | null };
export type PoLine = { id?: string; indent_item_id?: string; indent_label?: string; material_id: string; description: string; gsm: string; bf: string; reel_width_mm: string;
  quantity: string; rate: string; gst_pct: string; discount_pct: string; received?: number };
const blank = (): PoLine => ({ material_id: "", description: "", gsm: "", bf: "", reel_width_mm: "", quantity: "", rate: "", gst_pct: "18", discount_pct: "0" });
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function PoForm({ id, revision, header, lines: initialLines, materials, suppliers, companyState, canDirect }: {
  id?: string; revision?: boolean; header?: Record<string, string>; lines: PoLine[];
  materials: (MaterialOpt & { reel_size_mm: number | null })[]; suppliers: Sup[]; companyState: string; canDirect: boolean;
}) {
  const router = useRouter();
  const [h, setH] = useState<Record<string, string>>({
    supplier_id: "", po_date: todayIst(), delivery_location: "Factory — raw material store", expected_delivery_date: "", payment_terms: "", freight_charges: "0", other_charges: "0", remarks: "",
    ...header,
  });
  // on screen the width is in inches; it is saved in mm
  const [lines, setLines] = useState<PoLine[]>(initialLines.length ? initialLines.map((l) => ({ ...l, reel_width_mm: mmToInches(l.reel_width_mm) })) : [blank()]);
  const [reason, setReason] = useState("");
  const [req] = useState(uid());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const sup = suppliers.find((s) => s.value === h.supplier_id);
  const intra = !sup?.state || sup.state.toLowerCase() === companyState.toLowerCase();
  const set = (i: number, k: keyof PoLine, v: string) => setLines((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, [k]: v };
    if (k === "material_id") {
      const m = materials.find((x) => x.id === v);
      if (m) Object.assign(n, { description: m.name, gsm: String(m.gsm ?? ""), bf: String(m.bf ?? ""), reel_width_mm: mmToInches(m.reel_size_mm), gst_pct: m.is_paper ? "12" : n.gst_pct });
    }
    return n;
  }));
  const calc = (l: PoLine) => {
    const tax = r2(Number(l.quantity || 0) * Number(l.rate || 0) * (1 - Number(l.discount_pct || 0) / 100));
    const gst = r2(tax * Number(l.gst_pct || 0) / 100);
    return { tax, gst, total: tax + gst };
  };
  const totals = useMemo(() => lines.reduce((t, l) => { const c = calc(l); return { tax: t.tax + c.tax, gst: t.gst + c.gst }; }, { tax: 0, gst: 0 }), [lines]);
  const grand = totals.tax + totals.gst + Number(h.freight_charges || 0) + Number(h.other_charges || 0);
  const paper = (l: PoLine) => materials.find((m) => m.id === l.material_id)?.is_paper ?? false;
  // GSM / BF / width only matter for paper: the columns show only when a line is paper
  const anyPaper = lines.some((l) => paper(l));

  function save() {
    setError(null);
    if (!h.supplier_id) { setError("Select the supplier."); return; }
    const items = lines.filter((l) => l.material_id || l.quantity);
    if (!items.length) { setError("Add at least one item."); return; }
    for (const [i, l] of items.entries()) {
      if (!l.material_id) { setError(`Line ${i + 1}: select the material.`); return; }
      if (!(Number(l.quantity) > 0)) { setError(`Line ${i + 1}: enter the quantity.`); return; }
      if (l.rate === "" || Number(l.rate) < 0) { setError(`Line ${i + 1}: enter the rate.`); return; }
      if (l.received && Number(l.quantity) < l.received) { setError(`Line ${i + 1}: ${l.received} already received — quantity cannot be lower.`); return; }
      if (!l.indent_item_id && !canDirect) { setError(`Line ${i + 1}: has no approved indent. Only users allowed to place direct POs can add it.`); return; }
    }
    if (revision && reason.trim().length < 3) { setError("Give the reason for revising this approved purchase order."); return; }
    start(async () => {
      const r = await savePurchaseOrder(id ?? null, { ...h, client_request_id: id ? undefined : req },
        items.map(({ indent_label: _l, received: _r, ...rest }) => ({ ...rest, reel_width_mm: rest.reel_width_mm ? String(inchesToMm(rest.reel_width_mm)) : "" }) as unknown as Record<string, unknown>), revision ? reason : undefined);
      if (!r.ok) { setError(r.error); return; }
      toast.success(revision ? "PO revised — sent for approval again" : "Purchase order saved");
      router.push(`/purchase/orders/${r.data}`);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2"><Label>Supplier</Label>
          <SearchSelect aria-label="Supplier" value={h.supplier_id} placeholder="Select supplier…" searchPlaceholder="Search supplier…"
            onChange={(val) => { const s = suppliers.find((x) => x.value === val); setH({ ...h, supplier_id: val, payment_terms: h.payment_terms || s?.payment_terms || "" }); }}
            options={suppliers.map((s) => ({ value: s.value, label: s.label, hint: [s.state, s.payment_terms].filter(Boolean).join(" · ") || undefined }))} />
          {sup && <p className="mt-1 text-xs text-muted-foreground">{sup.state ?? "State not set"} · {intra ? "CGST + SGST" : "IGST"}</p>}</div>
        <div><Label>PO date</Label><Input aria-label="PO date" type="date" value={h.po_date} onChange={(e) => setH({ ...h, po_date: e.target.value })} /></div>
        <div><Label>Expected delivery</Label><Input aria-label="Expected delivery" type="date" value={h.expected_delivery_date} min={h.po_date} onChange={(e) => setH({ ...h, expected_delivery_date: e.target.value })} /></div>
        <div className="sm:col-span-2"><Label>Delivery location</Label><Input aria-label="Delivery location" value={h.delivery_location} onChange={(e) => setH({ ...h, delivery_location: e.target.value })} /></div>
        <div className="sm:col-span-2"><Label>Payment terms</Label><Input aria-label="Payment terms" value={h.payment_terms} onChange={(e) => setH({ ...h, payment_terms: e.target.value })} /></div>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1250px] text-sm">
          <thead><tr>
            <th className="w-8 px-2">#</th><th>Material</th>{anyPaper && <><th className="w-20">GSM</th><th className="w-20">BF</th><th className="w-36">Width (inches)</th></>}
            <th className="w-28">Quantity</th><th className="w-28">Rate ₹</th><th className="w-20">Disc %</th><th className="w-20">GST %</th>
            <th className="w-28 text-right">Taxable</th><th className="w-28 text-right">Total</th><th className="w-10" /></tr></thead>
          <tbody>
            {lines.map((l, i) => { const c = calc(l); return (
              <tr key={i} className="border-b align-top last:border-0">
                <td className="px-2 py-2 text-xs text-muted-foreground">{i + 1}</td>
                <td className="py-1.5 pr-2">
                  <SearchSelect value={l.material_id} onChange={(val) => set(i, "material_id", val)} disabled={!!l.received} aria-label={`Material line ${i + 1}`} placeholder="Select material…"
                    searchPlaceholder="Search name, GSM, BF…" options={materials.map((m) => materialOption({ id: m.id, material_name: m.name, material_code: m.code, gsm: m.gsm, bf: m.bf }))} />
                  <div className="mt-0.5 text-xs text-muted-foreground">{l.indent_label ? `From ${l.indent_label}` : "Direct (no indent)"}{l.received ? ` · ${l.received} received` : ""}</div>
                </td>
                {anyPaper && (paper(l) ? <>
                <td className="py-1.5 pr-2"><Input type="number" value={l.gsm} onChange={(e) => set(i, "gsm", e.target.value)} aria-label={`GSM line ${i + 1}`} /></td>
                <td className="py-1.5 pr-2"><Input type="number" value={l.bf} onChange={(e) => set(i, "bf", e.target.value)} aria-label={`BF line ${i + 1}`} /></td>
                <td className="py-1.5 pr-2"><WidthInput value={l.reel_width_mm} onChange={(v) => set(i, "reel_width_mm", v)} aria-label={`Width inches line ${i + 1}`} /></td></> : <td colSpan={3} className="py-1.5 pr-2 text-xs text-muted-foreground">Not paper — no GSM / BF / width</td>)}
                <td className="py-1.5 pr-2"><Input type="number" min={0} value={l.quantity} onChange={(e) => set(i, "quantity", e.target.value)} aria-label="Quantity" /></td>
                <td className="py-1.5 pr-2"><Input type="number" min={0} step="0.01" value={l.rate} onChange={(e) => set(i, "rate", e.target.value)} aria-label="Rate" /></td>
                <td className="py-1.5 pr-2"><Input type="number" min={0} max={100} value={l.discount_pct} onChange={(e) => set(i, "discount_pct", e.target.value)} /></td>
                <td className="py-1.5 pr-2"><NativeSelect value={l.gst_pct} onChange={(e) => set(i, "gst_pct", e.target.value)}>{["0", "5", "12", "18", "28"].map((g) => <option key={g} value={g}>{g}%</option>)}</NativeSelect></td>
                <td className="py-2 pr-2 text-right tabular-nums">{inr(c.tax)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{inr(c.total)}</td>
                <td className="py-1.5"><Button size="icon" variant="ghost" aria-label="Remove line" disabled={lines.length === 1 || !!l.received} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button></td>
              </tr>); })}
          </tbody>
        </table>
        {canDirect && <div className="border-t p-2"><Button variant="ghost" size="sm" onClick={() => setLines([...lines, blank()])}><Plus /> Add direct line</Button></div>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <div><Label>Remarks / terms printed on the PO</Label><Textarea aria-label="Remarks / terms printed on the PO" rows={3} value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} /></div>
          {revision && <div><Label>Reason for revision (required)</Label><Textarea aria-label="Reason for revision (required)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rate revised by mill from 1 Dec" />
            <p className="mt-1 text-xs text-muted-foreground">The current version is kept in the revision history and the PO goes back for approval.</p></div>}
        </div>
        <div className="space-y-1.5 rounded-lg border bg-card p-4 text-sm">
          <div className="flex justify-between"><span>Taxable value</span><span className="tabular-nums">{inr(totals.tax)}</span></div>
          {intra ? <>
            <div className="flex justify-between text-muted-foreground"><span>CGST</span><span className="tabular-nums">{inr(totals.gst / 2)}</span></div>
            <div className="flex justify-between text-muted-foreground"><span>SGST</span><span className="tabular-nums">{inr(totals.gst / 2)}</span></div>
          </> : <div className="flex justify-between text-muted-foreground"><span>IGST</span><span className="tabular-nums">{inr(totals.gst)}</span></div>}
          <div className="flex items-center justify-between gap-2"><span>Freight</span><Input className="h-8 w-32 text-right" type="number" min={0} value={h.freight_charges} onChange={(e) => setH({ ...h, freight_charges: e.target.value })} /></div>
          <div className="flex items-center justify-between gap-2"><span>Other charges</span><Input className="h-8 w-32 text-right" type="number" min={0} value={h.other_charges} onChange={(e) => setH({ ...h, other_charges: e.target.value })} /></div>
          <div className="flex justify-between border-t pt-2 text-base font-semibold"><span>Grand total</span><span className="tabular-nums">{inr(grand)}</span></div>
        </div>
      </div>
      {error && <p className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />}{revision ? "Save revision" : "Save"}</Button>
        <Button variant="ghost" onClick={() => router.back()}>Cancel</Button>
      </div>
    </div>
  );
}
