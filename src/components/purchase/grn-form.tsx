"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { saveGrn } from "@/app/(app)/purchase/actions";
import { qty, todayIst } from "@/lib/purchase/meta";
import { WidthInput } from "@/components/ui/width-input";
import { inchesToMm, mmToInches } from "@/lib/units";

type Opt = { value: string; label: string };
export type GrnPoLine = { po_item_id: string; material: string; is_paper: boolean; unit: string; pending: number; ordered: number; gsm: string; bf: string; width: string };
type Reel = { reel_number: string; supplier_reel_number: string; paper_layer: string; gsm: string; bf: string; width_in: string; gross_weight: string; core_weight: string; storage_location_id: string };
type Line = { include: boolean; received_qty: string; batch_number: string; storage_location_id: string; reels: Reel[] };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const net = (r: Reel) => Math.max(0, Number(r.gross_weight || 0) - Number(r.core_weight || 0));

export function GrnForm({ id, poId, poNumber, supplier, lines: poLines, locations, initial, defaultPaperLoc, defaultConsLoc, nextReel, reelPrefix = "AP-" }: {
  nextReel?: string; reelPrefix?: string; id?: string; poId: string; poNumber: string; supplier: string; lines: GrnPoLine[]; locations: Opt[];
  initial?: { header: Record<string, string>; lines: Record<string, Line> }; defaultPaperLoc?: string; defaultConsLoc?: string;
}) {
  const router = useRouter();
  const [h, setH] = useState<Record<string, string>>({ grn_date: todayIst(), invoice_number: "", invoice_date: "", vehicle_number: "", received_by_name: "", remarks: "", ...initial?.header });
  const blankReel = (l: GrnPoLine): Reel => ({ reel_number: "", supplier_reel_number: "", paper_layer: "", gsm: l.gsm, bf: l.bf, width_in: mmToInches(l.width), gross_weight: "", core_weight: "", storage_location_id: "" });
  const [lines, setLines] = useState<Record<string, Line>>(() => Object.fromEntries(poLines.map((l) => [l.po_item_id, initial?.lines[l.po_item_id] ?? {
    include: !initial, received_qty: "", batch_number: "", storage_location_id: l.is_paper ? defaultPaperLoc ?? "" : defaultConsLoc ?? "", reels: l.is_paper ? [blankReel(l)] : [] }])));
  const [req] = useState(uid());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const upd = (k: string, f: (l: Line) => Line) => setLines((s) => ({ ...s, [k]: f(s[k]) }));
  const setReel = (k: string, i: number, f: keyof Reel, v: string) => upd(k, (l) => ({ ...l, reels: l.reels.map((r, j) => (j === i ? { ...r, [f]: v } : r)) }));
  const lineQty = (l: GrnPoLine) => (l.is_paper ? lines[l.po_item_id].reels.reduce((s, r) => s + net(r), 0) : Number(lines[l.po_item_id].received_qty || 0));

  function save() {
    setError(null);
    const items: Record<string, unknown>[] = [];
    const norm = (v: string) => { const t = v.trim().toUpperCase().replace(/\s/g, ""); return /^([A-Z]+-?)?\d+$/.test(t) && (t.startsWith(reelPrefix.replace(/[^A-Z]/gi, "").toUpperCase()) || /^\d+$/.test(t)) ? reelPrefix + t.replace(/\D/g, "") : t; };
    const seen = new Map<string, string>();
    for (const pl of poLines) {
      const l = lines[pl.po_item_id];
      if (!l.include) continue;
      if (pl.is_paper) {
        const reels = l.reels.filter((r) => r.gross_weight);
        if (!reels.length) { setError(`${pl.material}: enter at least one reel (gross weight).`); return; }
        for (const [i, r] of reels.entries()) {
          if (Number(r.gross_weight) <= Number(r.core_weight || 0)) { setError(`${pl.material} reel ${i + 1}: gross weight must be more than core weight.`); return; }
          if (!r.gsm || !inchesToMm(r.width_in)) { setError(`${pl.material} reel ${i + 1}: GSM and width (inches) are required.`); return; }
          if (r.reel_number.trim()) {
            const n = norm(r.reel_number);
            if (seen.has(n)) { setError(`Reel number ${n} is entered twice (${seen.get(n)} and ${pl.material} reel ${i + 1}).`); return; }
            seen.set(n, `${pl.material} reel ${i + 1}`);
          }
        }
        items.push({ po_item_id: pl.po_item_id, storage_location_id: l.storage_location_id || null, reels: reels.map(({ width_in, ...r }) => ({ ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.trim() === "" ? null : v.trim()])), reel_width_mm: inchesToMm(width_in) })) });
      } else {
        if (!(Number(l.received_qty) > 0)) { setError(`${pl.material}: enter the received quantity.`); return; }
        items.push({ po_item_id: pl.po_item_id, received_qty: l.received_qty, batch_number: l.batch_number || null, storage_location_id: l.storage_location_id || null });
      }
    }
    if (!items.length) { setError("Tick at least one PO line that was delivered."); return; }
    start(async () => {
      const r = await saveGrn(id ?? null, { ...h, po_id: poId, client_request_id: id ? undefined : req }, items);
      if (!r.ok) { setError(r.error); return; }
      toast.success("GRN saved as draft");
      router.push(`/purchase/grn/${r.data}`);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2"><Label>Supplier / PO</Label><p className="pt-2 text-sm font-medium">{supplier} · {poNumber}</p></div>
        <div><Label>GRN date</Label><Input aria-label="GRN date" type="date" value={h.grn_date} max={todayIst()} onChange={(e) => setH({ ...h, grn_date: e.target.value })} /></div>
        <div><Label>Vehicle number</Label><Input aria-label="Vehicle number" value={h.vehicle_number} onChange={(e) => setH({ ...h, vehicle_number: e.target.value.toUpperCase() })} placeholder="RJ14 GB 1234" /></div>
        <div><Label>Supplier invoice number</Label><Input aria-label="Supplier invoice number" value={h.invoice_number} onChange={(e) => setH({ ...h, invoice_number: e.target.value })} /></div>
        <div><Label>Invoice date</Label><Input aria-label="Invoice date" type="date" value={h.invoice_date} max={h.grn_date} onChange={(e) => setH({ ...h, invoice_date: e.target.value })} /></div>
        <div><Label>Received by</Label><Input aria-label="Received by" value={h.received_by_name} onChange={(e) => setH({ ...h, received_by_name: e.target.value })} placeholder="Your name if blank" /></div>
        <div><Label>Remarks</Label><Input aria-label="Remarks" value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} /></div>
      </div>

      {poLines.map((pl) => {
        const l = lines[pl.po_item_id];
        const q = lineQty(pl);
        return (
          <div key={pl.po_item_id} className={`rounded-lg border bg-card ${l.include ? "" : "opacity-60"}`}>
            <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
              <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4" checked={l.include} onChange={(e) => upd(pl.po_item_id, (x) => ({ ...x, include: e.target.checked }))} />{pl.material}</label>
              <span className="text-xs text-muted-foreground">Ordered {qty(pl.ordered, pl.unit)} · pending {qty(pl.pending, pl.unit)}</span>
              <span className="flex-1" />
              {l.include && <span className={`text-sm font-medium tabular-nums ${q > pl.pending ? "text-breakdown" : ""}`}>This GRN: {qty(q, pl.unit)}{q > pl.pending && " — above pending; needs approval"}</span>}
            </div>
            {l.include && (pl.is_paper ? (
              <div className="overflow-x-auto p-2">
                <table className="data-table min-w-[1320px] text-sm">
                  <thead><tr><th className="w-8 px-1">#</th><th className="w-32">AP no.</th><th>Mill reel no</th><th className="w-28">Layer</th><th className="w-24">GSM</th>
                    <th className="w-20">BF</th><th className="w-40">Width (inches)</th><th className="w-24">Gross kg</th><th className="w-24">Core kg</th><th className="w-24 text-right">Net kg</th><th className="w-44">Location</th><th className="w-20" /></tr></thead>
                  <tbody>{l.reels.map((r, i) => (
                    <tr key={i}>
                      <td className="px-1 text-xs text-muted-foreground">{i + 1}</td>
                      <td className="py-1 pr-1"><Input value={r.reel_number} onChange={(e) => setReel(pl.po_item_id, i, "reel_number", e.target.value.toUpperCase())} placeholder="Auto" aria-label={`AP number ${i + 1}`} /></td>
                      <td className="py-1 pr-1"><Input value={r.supplier_reel_number} onChange={(e) => setReel(pl.po_item_id, i, "supplier_reel_number", e.target.value)} aria-label={`Mill reel number ${i + 1}`} /></td>
                      <td className="py-1 pr-1"><NativeSelect value={r.paper_layer} onChange={(e) => setReel(pl.po_item_id, i, "paper_layer", e.target.value)}><option value="">—</option><option value="liner">Liner</option><option value="fluting">Fluting</option><option value="any">Any</option></NativeSelect></td>
                      <td className="py-1 pr-1"><Input type="number" value={r.gsm} onChange={(e) => setReel(pl.po_item_id, i, "gsm", e.target.value)} /></td>
                      <td className="py-1 pr-1"><Input type="number" value={r.bf} onChange={(e) => setReel(pl.po_item_id, i, "bf", e.target.value)} /></td>
                      <td className="py-1 pr-1"><WidthInput value={r.width_in} onChange={(v) => setReel(pl.po_item_id, i, "width_in", v)} aria-label={`Width inches ${i + 1}`} /></td>
                      <td className="py-1 pr-1"><Input type="number" min={0} value={r.gross_weight} onChange={(e) => setReel(pl.po_item_id, i, "gross_weight", e.target.value)} aria-label={`Gross weight ${i + 1}`} /></td>
                      <td className="py-1 pr-1"><Input type="number" min={0} value={r.core_weight} onChange={(e) => setReel(pl.po_item_id, i, "core_weight", e.target.value)} aria-label={`Core weight ${i + 1}`} /></td>
                      <td className="py-1 pr-2 text-right tabular-nums">{qty(net(r))}</td>
                      <td className="py-1 pr-1"><NativeSelect value={r.storage_location_id} onChange={(e) => setReel(pl.po_item_id, i, "storage_location_id", e.target.value)}><option value="">Same as line</option>{locations.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></td>
                      <td className="py-1 whitespace-nowrap">
                        <Button size="icon" variant="ghost" aria-label="Copy reel" onClick={() => upd(pl.po_item_id, (x) => ({ ...x, reels: [...x.reels.slice(0, i + 1), { ...r, reel_number: "", supplier_reel_number: "", gross_weight: "" }, ...x.reels.slice(i + 1)] }))}><Copy /></Button>
                        <Button size="icon" variant="ghost" aria-label="Remove reel" disabled={l.reels.length === 1} onClick={() => upd(pl.po_item_id, (x) => ({ ...x, reels: x.reels.filter((_, j) => j !== i) }))}><Trash2 /></Button></td>
                    </tr>))}</tbody>
                </table>
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <Button size="sm" variant="ghost" onClick={() => upd(pl.po_item_id, (x) => ({ ...x, reels: [...x.reels, { ...(x.reels.at(-1) ?? blankReel(pl)), reel_number: "", supplier_reel_number: "", gross_weight: "" }] }))}><Plus /> Add reel</Button>
                  <span className="text-xs text-muted-foreground">{l.reels.filter((r) => r.gross_weight).length} reel(s). Type the AP number from the reel label, or leave it blank and the next number{nextReel ? ` (from ${nextReel})` : ""} is given when the GRN is received.</span>
                  <span className="flex-1" />
                  <Label className="text-xs">Line location</Label>
                  <NativeSelect className="w-56" value={l.storage_location_id} onChange={(e) => upd(pl.po_item_id, (x) => ({ ...x, storage_location_id: e.target.value }))}><option value="">—</option>{locations.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect>
                </div>
              </div>
            ) : (
              <div className="grid gap-3 p-4 sm:grid-cols-3">
                <div><Label>Received quantity ({pl.unit})</Label><Input type="number" min={0} value={l.received_qty} onChange={(e) => upd(pl.po_item_id, (x) => ({ ...x, received_qty: e.target.value }))} aria-label={`Received ${pl.material}`} /></div>
                <div><Label>Batch</Label><Input aria-label="Batch" value={l.batch_number} onChange={(e) => upd(pl.po_item_id, (x) => ({ ...x, batch_number: e.target.value }))} /></div>
                <div><Label>Location</Label><NativeSelect aria-label="Location" value={l.storage_location_id} onChange={(e) => upd(pl.po_item_id, (x) => ({ ...x, storage_location_id: e.target.value }))}><option value="">—</option>{locations.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></div>
              </div>
            ))}
          </div>
        );
      })}
      {error && <p className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save GRN (draft)</Button>
        <Button variant="ghost" onClick={() => router.back()}>Cancel</Button>
      </div>
      <p className="text-xs text-muted-foreground">Nothing goes into stock yet. After saving: <b>Receive</b> (blank AP numbers are filled in, quantity checked against the PO) → <b>Quality inspection</b> → accepted material is added to inventory.</p>
    </div>
  );
}
