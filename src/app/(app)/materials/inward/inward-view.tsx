"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { WidthInput } from "@/components/ui/width-input";
import { qty, todayIst } from "@/lib/purchase/meta";
import { fmtWidth, inchesToMm } from "@/lib/units";
import { stockInward } from "../../purchase/actions";

type Item = { id: string; name: string; categoryId: string; unit: string; attributes: Record<string, string> };
type Cat = { id: string; name: string; unitId: string; keys: string[] };
type Loc = { id: string; code: string; name: string };
type Saved = { id: string; lot: string; what: string; qty: string; supplier: string; reel: boolean };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const KEY_LABEL: Record<string, string> = { wire_type: "Wire type", gauge: "Gauge", shade: "Shade", brand: "Brand", gum_type: "Gum type", size: "Size", colour: "Colour",
  machine: "Machine", part_no: "Part no.", specification: "Specification" };
const keyLabel = (k: string) => KEY_LABEL[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function Field({ label, children, className = "", hint }: { label: string; children: React.ReactNode; className?: string; hint?: string }) {
  return <div className={className}><Label className="mb-1 block text-xs">{label}</Label>{children}{hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}</div>;
}

export function InwardView({ tab: initialTab, nextReel, items, paperGsm, categories, units, suppliers, locations }: {
  tab: "reel" | "item"; nextReel: string | null; items: Item[]; paperGsm: number[]; categories: Cat[]; units: { id: string; code: string; name: string }[]; suppliers: string[]; locations: Loc[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState(initialTab);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [req, setReq] = useState(uid());
  const loc = (code: string) => locations.find((l) => l.code === code)?.id ?? locations[0]?.id ?? "";
  // shared between entries: the truck / invoice usually brings many reels or items
  const [common, setCommon] = useState({ supplier: "", invoice: "", date: todayIst() });
  const [reel, setReel] = useState({ ap: "", kind: "SK", gsm: "", bf: "", width: "", weight: "", millReel: "", remarks: "", rate: "", location: loc("PAPER-GODOWN") });
  const [it, setIt] = useState({ category: categories[0]?.id ?? "", item: "", newName: "", unitId: "", attrs: {} as Record<string, string>, quantity: "", batch: "", remarks: "", rate: "", location: loc("CONSUMABLES") });
  const firstRef = useRef<HTMLInputElement>(null);
  const isNewSupplier = common.supplier.trim() !== "" && !suppliers.some((s) => s.toLowerCase().replace(/[^a-z0-9]/g, "") === common.supplier.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const cat = categories.find((c) => c.id === it.category);
  const catItems = useMemo(() => items.filter((x) => x.categoryId === it.category), [items, it.category]);
  const chosen = items.find((x) => x.id === it.item);
  const isNewItem = it.item === "__new";
  const unitCode = isNewItem ? units.find((u) => u.id === (it.unitId || cat?.unitId))?.code ?? "" : chosen?.unit ?? "";

  function done(r: { id: string; lot_number: string; material_name: string; supplier_created: boolean; material_created: boolean; material_id: string }, row: Omit<Saved, "id" | "lot">) {
    setSaved((s) => [{ id: r.id, lot: r.lot_number, ...row }, ...s]);
    setReq(uid());
    toast.success(`${r.lot_number} saved${r.material_created ? ` · new item “${r.material_name}” added` : ""}${r.supplier_created ? " · new supplier added" : ""}`);
    router.refresh();
    setTimeout(() => firstRef.current?.focus(), 50);
  }

  function saveReel() {
    setError(null);
    const w = inchesToMm(reel.width);
    if (!reel.gsm || (reel.kind !== "LWC" && !reel.bf) || !w || !Number(reel.weight)) { setError(`Enter GSM${reel.kind !== "LWC" ? ", BF" : ""}, width and weight.`); return; }
    start(async () => {
      const r = await stockInward({ kind: "reel", client_request_id: req, lot_number: reel.ap.trim() || null, paper_kind: reel.kind, gsm: reel.gsm, bf: reel.kind === "LWC" ? null : reel.bf,
        width_mm: w, weight_kg: reel.weight, supplier_reel_number: reel.millReel || null, storage_location_id: reel.location || null, remarks: reel.remarks || null,
        supplier_name: common.supplier || null, invoice_number: common.invoice || null, received_date: common.date, rate: reel.rate || null });
      if (!r.ok) { setError(r.error); return; }
      done(r.data, { what: `${reel.gsm} GSM${reel.kind !== "LWC" ? ` · ${reel.bf} BF` : ""} · ${reel.kind} · ${fmtWidth(w)}`, qty: `${qty(Number(reel.weight))} kg`, supplier: common.supplier, reel: true });
      // the next reel is usually the same paper: keep the spec, clear what changes reel to reel
      setReel((cur) => ({ ...cur, ap: "", weight: "", millReel: "", remarks: "" }));
    });
  }

  function saveItem() {
    setError(null);
    if (!it.item) { setError("Choose the item, or “New item”."); return; }
    if (isNewItem && !it.newName.trim()) { setError("Enter the name of the new item."); return; }
    if (!Number(it.quantity)) { setError("Enter the quantity."); return; }
    const name = isNewItem ? it.newName.trim() : chosen?.name ?? "";
    start(async () => {
      const r = await stockInward({ kind: "item", client_request_id: req, quantity: it.quantity, batch_number: it.batch || null, storage_location_id: it.location || null, remarks: it.remarks || null,
        ...(isNewItem ? { new_material: { material_name: name, category_id: it.category, unit_id: it.unitId || cat?.unitId || null, attributes: Object.fromEntries(Object.entries(it.attrs).filter(([, v]) => v.trim())) } } : { material_id: it.item }),
        supplier_name: common.supplier || null, invoice_number: common.invoice || null, received_date: common.date, rate: it.rate || null });
      if (!r.ok) { setError(r.error); return; }
      done(r.data, { what: name, qty: `${qty(Number(it.quantity))} ${unitCode.toLowerCase()}`, supplier: common.supplier, reel: false });
      setIt((cur) => ({ ...cur, item: r.data.material_id, newName: "", attrs: {}, quantity: "", batch: "", remarks: "" }));
    });
  }

  const reels = saved.filter((s) => s.reel);
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); if (tab === "reel") { saveReel(); } else { saveItem(); } } };

  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b" role="tablist">
        {([["reel", "Paper reel"], ["item", "Other stock"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setError(null); }}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>))}
      </div>

      <div className="rounded-lg border bg-card p-4" onKeyDown={onEnter}>
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Supplier and invoice — kept for the next entries</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Mill / supplier" hint={isNewSupplier ? "Not in the list — it will be added as a new supplier" : undefined}>
            <Input list="inward-suppliers" value={common.supplier} onChange={(e) => setCommon({ ...common, supplier: e.target.value })} placeholder="Type to search" aria-label="Mill / supplier" />
            <datalist id="inward-suppliers">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
          </Field>
          <Field label="Invoice / challan no."><Input value={common.invoice} onChange={(e) => setCommon({ ...common, invoice: e.target.value })} aria-label="Invoice number" /></Field>
          <Field label="Received on"><Input type="date" value={common.date} max={todayIst()} onChange={(e) => setCommon({ ...common, date: e.target.value })} aria-label="Received on" /></Field>
        </div>

        <div className="my-4 border-t" />
        {tab === "reel" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="AP number" hint={`Type the number on the label, or leave blank for ${nextReel ?? "the next number"}`}>
                <Input ref={firstRef} value={reel.ap} onChange={(e) => setReel({ ...reel, ap: e.target.value.toUpperCase() })} placeholder={nextReel ? `Auto: ${nextReel}` : "Auto"} aria-label="AP number" autoFocus />
              </Field>
              <Field label="Paper type">
                <NativeSelect value={reel.kind} onChange={(e) => setReel({ ...reel, kind: e.target.value })} aria-label="Paper type">
                  <option value="SK">Semi Kraft (SK)</option><option value="VK">Virgin Kraft (VK)</option><option value="LWC">LWC (no BF)</option></NativeSelect>
              </Field>
              <Field label="GSM"><Input type="number" min={1} list="inward-gsm" value={reel.gsm} onChange={(e) => setReel({ ...reel, gsm: e.target.value })} aria-label="GSM" />
                <datalist id="inward-gsm">{paperGsm.map((g) => <option key={g} value={g} />)}</datalist></Field>
              <Field label="BF"><Input type="number" min={1} value={reel.kind === "LWC" ? "" : reel.bf} disabled={reel.kind === "LWC"} onChange={(e) => setReel({ ...reel, bf: e.target.value })} aria-label="BF" placeholder={reel.kind === "LWC" ? "—" : ""} /></Field>
              <Field label="Width (inches)"><WidthInput value={reel.width} onChange={(v) => setReel({ ...reel, width: v })} aria-label="Width inches" /></Field>
              <Field label="Weight (kg)"><Input type="number" min={0} step="0.1" value={reel.weight} onChange={(e) => setReel({ ...reel, weight: e.target.value })} aria-label="Weight kg" /></Field>
              <Field label="Rate ₹ per kg (optional)"><Input type="number" min={0} step="0.01" value={reel.rate} onChange={(e) => setReel({ ...reel, rate: e.target.value })} aria-label="Rate" /></Field>
              <Field label="Mill reel no. (optional)"><Input value={reel.millReel} onChange={(e) => setReel({ ...reel, millReel: e.target.value })} aria-label="Mill reel number" /></Field>
              <Field label="Put in"><NativeSelect value={reel.location} onChange={(e) => setReel({ ...reel, location: e.target.value })} aria-label="Location">{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</NativeSelect></Field>
              <Field label="Remarks" className="sm:col-span-2"><Input value={reel.remarks} onChange={(e) => setReel({ ...reel, remarks: e.target.value })} aria-label="Remarks" /></Field>
              <div className="flex items-end"><Button className="w-full" onClick={saveReel} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save reel</Button></div>
            </div>
          </>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Category">
              <NativeSelect value={it.category} onChange={(e) => setIt({ ...it, category: e.target.value, item: "", attrs: {}, unitId: "" })} aria-label="Category">
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect>
            </Field>
            <Field label="Item" className="lg:col-span-2">
              <SearchSelect value={it.item} onChange={(v) => setIt({ ...it, item: v, rate: v === it.item ? it.rate : "" })} aria-label="Item" placeholder="Choose the item…"
                options={[...catItems.map((x) => ({ value: x.id, label: x.name, hint: Object.values(x.attributes ?? {}).filter(Boolean).join(" · ") || undefined })), { value: "__new", label: "+ New item…" }]} />
            </Field>
            <Field label={`Quantity${unitCode ? ` (${unitCode.toLowerCase()})` : ""}`}><Input ref={firstRef} type="number" min={0} step="any" value={it.quantity} onChange={(e) => setIt({ ...it, quantity: e.target.value })} aria-label="Quantity" /></Field>
            {isNewItem && <>
              <Field label="New item name" className="lg:col-span-2" hint="e.g. Maize starch 50 kg bag, Stitching wire 18 G galvanised, Bearing 6205"><Input value={it.newName} onChange={(e) => setIt({ ...it, newName: e.target.value })} aria-label="New item name" autoFocus /></Field>
              <Field label="Unit"><NativeSelect value={it.unitId || cat?.unitId || ""} onChange={(e) => setIt({ ...it, unitId: e.target.value })} aria-label="Unit">
                <option value="">Choose…</option>{units.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}</NativeSelect></Field>
              {(cat?.keys ?? []).map((k) => (
                <Field key={k} label={keyLabel(k)}><Input value={it.attrs[k] ?? ""} onChange={(e) => setIt({ ...it, attrs: { ...it.attrs, [k]: e.target.value } })} aria-label={keyLabel(k)} /></Field>))}
            </>}
            <Field label={`Rate ₹ per ${unitCode.toLowerCase() || "unit"} (optional)`}><Input type="number" min={0} step="0.01" value={it.rate} onChange={(e) => setIt({ ...it, rate: e.target.value })} aria-label="Rate" /></Field>
            <Field label="Batch / lot no. (optional)"><Input value={it.batch} onChange={(e) => setIt({ ...it, batch: e.target.value })} aria-label="Batch number" /></Field>
            <Field label="Put in"><NativeSelect value={it.location} onChange={(e) => setIt({ ...it, location: e.target.value })} aria-label="Location">{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</NativeSelect></Field>
            <Field label="Remarks" className="sm:col-span-2"><Input value={it.remarks} onChange={(e) => setIt({ ...it, remarks: e.target.value })} aria-label="Remarks" /></Field>
            <div className="flex items-end"><Button className="w-full" onClick={saveItem} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save stock</Button></div>
          </div>
        )}
        {error && <p className="mt-3 rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      </div>

      {saved.length > 0 && (
        <div className="rounded-lg border bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <h2 className="font-semibold">Entered now ({saved.length})</h2>
            <span className="flex-1" />
            {reels.length > 0 && <Button asChild size="sm"><Link href={`/materials/labels?ids=${[...reels].reverse().map((s) => s.id).join(",")}`} target="_blank"><Printer /> Stickers for {reels.length} reel{reels.length > 1 ? "s" : ""}</Link></Button>}
          </div>
          <div className="overflow-x-auto"><table className="data-table text-sm">
            <thead><tr><th className="px-4">Number</th><th>What</th><th className="text-right">Quantity</th><th>Supplier</th><th /></tr></thead>
            <tbody>{saved.map((s) => (
              <tr key={s.id}><td className="whitespace-nowrap px-4 font-medium"><Link className="text-primary hover:underline" href={`/materials/reels/${s.id}`}>{s.lot}</Link></td><td className="text-xs">{s.what}</td>
                <td className="text-right tabular-nums">{s.qty}</td><td className="text-xs">{s.supplier || "—"}</td>
                <td className="text-right">{s.reel && <Button asChild size="sm" variant="ghost"><Link href={`/materials/labels?ids=${s.id}`} target="_blank" aria-label={`Sticker ${s.lot}`}><Printer /> Sticker</Link></Button>}</td></tr>))}</tbody>
          </table></div>
        </div>)}
    </div>
  );
}
