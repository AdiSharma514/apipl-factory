"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { Textarea } from "@/components/ui/textarea";
import { savePriceAgreement } from "@/app/(app)/sales/actions";

/** New or revised customer price: one rate, or quantity slabs (from-quantity → rate). The running agreement ends the day before. */
export function AgreementForm({ customers, products, initialCustomer, today }: { customers: SearchOption[]; products: (SearchOption & { customer_id: string | null })[]; initialCustomer?: string; today: string }) {
  const router = useRouter();
  const [v, setV] = useState({ customer_id: initialCustomer ?? "", product_id: "", effective_from: today, effective_to: "", remarks: "", change_reason: "" });
  const [slabs, setSlabs] = useState([{ min_quantity: "0", rate: "" }]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const list = products.filter((p) => !p.customer_id || p.customer_id === v.customer_id);
  function save() {
    setError(null);
    if (!v.customer_id || !v.product_id) return setError("Select the customer and product.");
    if (slabs.some((s) => !(Number(s.rate) > 0))) return setError("Each rate must be greater than zero.");
    start(async () => {
      const r = await savePriceAgreement({ ...v, effective_to: v.effective_to || null, slabs: slabs.map((s) => ({ min_quantity: Number(s.min_quantity || 0), rate: Number(s.rate) })) });
      if (!r.ok) return setError(r.error);
      toast.success(`${r.data} rate(s) saved`);
      setSlabs([{ min_quantity: "0", rate: "" }]); setV({ ...v, product_id: "", change_reason: "", remarks: "" });
      router.refresh();
    });
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1"><Label className="text-xs">Customer</Label><SearchSelect aria-label="Customer" value={v.customer_id} onChange={(x) => setV({ ...v, customer_id: x, product_id: "" })} options={customers} placeholder="Select customer…" /></div>
        <div className="space-y-1"><Label className="text-xs">Product</Label><SearchSelect aria-label="Product" value={v.product_id} onChange={(x) => setV({ ...v, product_id: x })} options={list} disabled={!v.customer_id} placeholder="Select product…" /></div>
        <div className="space-y-1"><Label className="text-xs">Effective from</Label><Input aria-label="Effective from" type="date" value={v.effective_from} onChange={(e) => setV({ ...v, effective_from: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">Effective to (optional)</Label><Input aria-label="Effective to" type="date" value={v.effective_to} min={v.effective_from} onChange={(e) => setV({ ...v, effective_to: e.target.value })} /></div>
      </div>
      <div className="space-y-1.5"><Label className="text-xs">Rates (₹ per unit, before GST)</Label>
        {slabs.map((s, i) => (<div key={i} className="flex items-center gap-2 text-sm"><span className="w-24 text-xs text-muted-foreground">{i === 0 ? "From quantity" : ""}</span>
          <Input aria-label={`Slab ${i + 1} from quantity`} className="w-32" type="number" min={0} value={s.min_quantity} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, min_quantity: e.target.value } : x)))} />
          <span className="text-xs">→ ₹</span><Input aria-label={`Slab ${i + 1} rate`} className="w-32" type="number" min={0} step="0.01" value={s.rate} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} />
          <Button size="icon" variant="ghost" aria-label="Remove slab" disabled={slabs.length === 1} onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}><Trash2 /></Button></div>))}
        <Button size="sm" variant="ghost" onClick={() => setSlabs([...slabs, { min_quantity: "", rate: "" }])}><Plus /> Quantity slab</Button></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label className="text-xs">Reason (required when a price already exists)</Label><Textarea aria-label="Reason" rows={2} value={v.change_reason} onChange={(e) => setV({ ...v, change_reason: e.target.value })} placeholder="e.g. Paper price increase from 1 Jan" /></div>
        <div className="space-y-1"><Label className="text-xs">Remarks</Label><Textarea aria-label="Remarks" rows={2} value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} /></div>
      </div>
      {error && <p role="alert" className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <Button onClick={save} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />} Save price</Button>
      <p className="text-xs text-muted-foreground">Approved sales orders keep the price they were approved with — a new price only applies to new quotations and orders.</p>
    </div>
  );
}
