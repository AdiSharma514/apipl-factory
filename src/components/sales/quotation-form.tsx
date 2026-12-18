"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { History, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { Textarea } from "@/components/ui/textarea";
import { priceContext, saveQuotation } from "@/app/(app)/sales/actions";
import { productOption } from "@/lib/pick-options";
import { blankQuoteLine, inr, istDate, itemCategories, lineTaxable, r2, type QuoteLine } from "@/lib/sales/meta";

export type QCustomer = { id: string; customer_name: string; customer_status: string; payment_terms: string | null; contact_person: string | null; mobile: string | null; gst_number: string | null;
  billing_address: string | null; shipping_address: string | null; default_gst_pct: number | null; contacts: { id: string; contact_name: string; is_primary: boolean }[] };
export type QProduct = Record<string, unknown> & { id: string; product_name: string; customer_id: string | null; product_type: string; unit_id: string | null; hsn_code: string | null; current_spec_id: string | null; spec_summary: string | null; is_active: boolean };
export type QLine = QuoteLine;
type Ctx = Awaited<ReturnType<typeof priceContext>>;

const key = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const blankLine = blankQuoteLine;

function F({ label, children, className, req }: { label: string; children: React.ReactNode; className?: string; req?: boolean }) {
  return <div className={`space-y-1.5 ${className ?? ""}`}><Label className="text-xs">{label}{req && <span className="text-primary">*</span>}</Label>{children}</div>;
}

function PriceHint({ ctx }: { ctx: Ctx | undefined }) {
  if (!ctx) return null;
  if (!ctx.ok) return <p className="text-[11px] text-muted-foreground">Prices hidden (no pricing permission).</p>;
  const { agreement, last_quoted: lq, last_ordered: lo } = ctx.data;
  if (!agreement.length && !lq && !lo) return <p className="text-[11px] text-muted-foreground">No earlier price for this customer.</p>;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground"><History className="size-3" />
      {agreement.length > 0 && <span>Agreed: {agreement.map((a) => `${inr(a.rate)}${Number(a.min_quantity) > 0 ? ` (≥${Number(a.min_quantity)})` : ""}`).join(", ")}</span>}
      {lq && <span>Last quoted {inr(lq.final_rate ?? lq.rate)} on {lq.number} ({istDate(lq.date)}, {lq.status.replace(/_/g, " ")})</span>}
      {lo && <span>Last ordered {inr(lo.rate)} on {lo.number} ({istDate(lo.date)})</span>}
    </div>
  );
}

export function QuotationForm({ id, initial, lines: l0, customers, products, units, gstDefaults, revisionLabel }: {
  id?: string; initial?: Record<string, string>; lines?: QLine[]; customers: QCustomer[]; products: QProduct[]; units: { id: string; code: string }[];
  gstDefaults: Record<string, number>; revisionLabel?: string;
}) {
  const router = useRouter();
  const [h, setH] = useState<Record<string, string>>({
    customer_id: "", contact_id: "", quotation_date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()), valid_until: "", subject: "",
    billing_address: "", shipping_address: "", payment_terms: "", delivery_terms: "", freight_charges: "0", other_charges: "0", other_charges_label: "", discount_amount: "0", remarks: "", ...initial,
  });
  const [lines, setLines] = useState<QLine[]>(l0?.length ? l0 : [blankLine()]);
  const [ctxs, setCtxs] = useState<Record<string, Ctx>>({});
  const [req] = useState(key());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cust = customers.find((c) => c.id === h.customer_id);
  const pmap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const gstFor = (type: string | undefined) => String(cust?.default_gst_pct ?? gstDefaults[type ?? "box"] ?? 5);

  // previous prices for every product line of this customer
  useEffect(() => {
    if (!h.customer_id) return;
    const need = lines.filter((l) => l.product_id && !ctxs[`${h.customer_id}|${l.product_id}`]);
    for (const l of need) void priceContext(h.customer_id, l.product_id).then((r) => setCtxs((c) => ({ ...c, [`${h.customer_id}|${l.product_id}`]: r })));
  }, [h.customer_id, lines, ctxs]);

  function onCustomer(cid: string) {
    const c = customers.find((x) => x.id === cid);
    setH((x) => ({ ...x, customer_id: cid, contact_id: c?.contacts.find((k) => k.is_primary)?.id ?? c?.contacts[0]?.id ?? "", billing_address: c?.billing_address ?? "",
      shipping_address: c?.shipping_address ?? c?.billing_address ?? "", payment_terms: c?.payment_terms ?? x.payment_terms }));
  }
  const setL = (k: string, patch: Partial<QLine>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  function onProduct(k: string, pid: string) {
    const p = pmap.get(pid);
    if (!p) return setL(k, { product_id: pid });
    const ctxKey = `${h.customer_id}|${pid}`;
    const agreed = ctxs[ctxKey]?.ok ? (ctxs[ctxKey] as { ok: true; data: { agreement: { rate: number }[] } }).data.agreement[0]?.rate : undefined;
    setL(k, { product_id: pid, description: p.product_name, unit_id: p.unit_id ?? "", hsn_code: p.hsn_code ?? "", gst_pct: gstFor(p.product_type),
      item_category: p.product_type === "sheet" ? "corrugated_sheet" : p.product_type === "box" ? "corrugated_box" : "custom", ...(agreed ? { basic_rate: String(agreed) } : {}) });
  }

  const calc = (l: QLine) => {
    const q = Number(l.quantity || 0);
    const tax = lineTaxable(q, l.basic_rate, l.discount_pct, Number(l.freight_per_unit || 0) * q);
    const gst = r2(tax * Number(l.gst_pct || 0) / 100);
    return { tax, gst, total: r2(tax + gst), final: r2(Number(l.basic_rate || 0) * (1 - Number(l.discount_pct || 0) / 100) + Number(l.freight_per_unit || 0)) };
  };
  const t = useMemo(() => {
    const sums = lines.reduce((s, l) => { const c = calc(l); return { tax: s.tax + c.tax, gst: s.gst + c.gst }; }, { tax: 0, gst: 0 });
    const top = Math.max(0, ...lines.map((l) => Number(l.gst_pct || 0)));
    const extra = Number(h.freight_charges || 0) + Number(h.other_charges || 0) - Number(h.discount_amount || 0);
    const taxable = r2(sums.tax + extra), gst = r2(sums.gst + extra * top / 100);
    return { lines: r2(sums.tax), taxable, gst, grand: r2(taxable + gst), top };
  }, [lines, h.freight_charges, h.other_charges, h.discount_amount]);

  function save() {
    setError(null);
    if (!h.customer_id) return setError("Select the customer.");
    const items = lines.filter((l) => l.product_id || l.description.trim() || l.quantity);
    if (!items.length) return setError("Add at least one item.");
    for (const [i, l] of items.entries()) {
      if (!l.product_id && !l.description.trim()) return setError(`Item ${i + 1}: choose a product or describe the item.`);
      if (!(Number(l.quantity) > 0)) return setError(`Item ${i + 1}: enter the quantity.`);
      if (l.basic_rate === "" || Number(l.basic_rate) < 0) return setError(`Item ${i + 1}: enter the basic rate.`);
    }
    if (h.valid_until && h.valid_until < h.quotation_date) return setError("Valid until is before the quotation date.");
    if (t.taxable < 0) return setError("The discount is larger than the quotation value.");
    start(async () => {
      const r = await saveQuotation(id ?? null, { ...h, client_request_id: id ? undefined : req }, items.map(({ key: _k, ...x }) => x));
      if (!r.ok) return setError(r.error);
      toast.success(id ? "Quotation saved" : "Quotation created as draft");
      router.push(`/sales/quotations/${r.data}`);
      router.refresh();
    });
  }

  const custProducts = products.filter((p) => (p.is_active && (!p.customer_id || p.customer_id === h.customer_id)))
    .sort((a, b) => Number(b.customer_id === h.customer_id) - Number(a.customer_id === h.customer_id) || a.product_name.localeCompare(b.product_name));

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle>Quotation{revisionLabel ? ` · ${revisionLabel}` : ""}</CardTitle><CardDescription>The quotation number is generated when you save. Addresses and terms come from the customer and can be changed.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <F label="Customer" req className="sm:col-span-2"><SearchSelect aria-label="Customer" value={h.customer_id} onChange={onCustomer} disabled={!!id} placeholder="Select customer…" searchPlaceholder="Search name, mobile, GSTIN…"
            options={customers.filter((c) => c.customer_status === "active" || c.id === h.customer_id).map((c) => ({ value: c.id, label: c.customer_name, hint: [c.contact_person, c.mobile].filter(Boolean).join(" · ") || undefined, keywords: [c.gst_number, c.mobile].filter(Boolean).join(" ") }))} /></F>
          <F label="Contact person"><NativeSelect aria-label="Contact person" value={h.contact_id} onChange={(e) => setH({ ...h, contact_id: e.target.value })}>
            <option value="">—</option>{cust?.contacts.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}</NativeSelect></F>
          <F label="Subject"><Input aria-label="Subject" value={h.subject} onChange={(e) => setH({ ...h, subject: e.target.value })} placeholder="e.g. Boxes for 550 W modules" /></F>
          <F label="Quotation date" req><Input aria-label="Quotation date" type="date" value={h.quotation_date} onChange={(e) => setH({ ...h, quotation_date: e.target.value })} /></F>
          <F label="Valid until"><Input aria-label="Valid until" type="date" value={h.valid_until} min={h.quotation_date} onChange={(e) => setH({ ...h, valid_until: e.target.value })} /><p className="text-[11px] text-muted-foreground">Blank = default validity from settings</p></F>
          <F label="Payment terms"><Input aria-label="Payment terms" value={h.payment_terms} onChange={(e) => setH({ ...h, payment_terms: e.target.value })} /></F>
          <F label="Delivery terms"><Input aria-label="Delivery terms" value={h.delivery_terms} onChange={(e) => setH({ ...h, delivery_terms: e.target.value })} placeholder="e.g. 10–12 days from PO" /></F>
          <F label="Billing address" className="sm:col-span-2"><Textarea aria-label="Billing address" rows={2} value={h.billing_address} onChange={(e) => setH({ ...h, billing_address: e.target.value })} /></F>
          <F label="Shipping address" className="sm:col-span-2"><Textarea aria-label="Shipping address" rows={2} value={h.shipping_address} onChange={(e) => setH({ ...h, shipping_address: e.target.value })} /></F>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Items</CardTitle><CardDescription>Choose the customer&apos;s product (specification is printed from its current revision) or describe a custom item. Previous prices are shown under each product.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {lines.map((l, i) => { const c = calc(l); const p = pmap.get(l.product_id); return (
            <div key={l.key} className="rounded-lg border bg-muted/20 p-3">
              <div className="grid gap-3 sm:grid-cols-12">
                <F label={`Item ${i + 1} · type`} className="sm:col-span-2"><NativeSelect aria-label={`Item ${i + 1} type`} value={l.item_category} onChange={(e) => setL(l.key, { item_category: e.target.value })}>
                  {itemCategories.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</NativeSelect></F>
                <F label="Product (blank for a custom item)" className="sm:col-span-5">
                  <SearchSelect aria-label={`Item ${i + 1} product`} value={l.product_id} onChange={(v) => onProduct(l.key, v)} allowClear disabled={!h.customer_id} placeholder={h.customer_id ? "Select product…" : "Select the customer first"}
                    searchPlaceholder="Search name, size, GSM…" options={custProducts.map((x) => productOption(x, { star: !!x.customer_id }))} />
                  {p?.spec_summary && <p className="text-[11px] text-muted-foreground">{p.spec_summary}</p>}
                  {l.product_id && <PriceHint ctx={ctxs[`${h.customer_id}|${l.product_id}`]} />}
                </F>
                <F label="Description" req={!l.product_id} className="sm:col-span-5"><Input aria-label={`Item ${i + 1} description`} value={l.description} onChange={(e) => setL(l.key, { description: e.target.value })} placeholder="Printed on the quotation" /></F>
                <F label="Quantity" req className="sm:col-span-2"><div className="flex"><Input aria-label={`Item ${i + 1} quantity`} type="number" min={0} value={l.quantity} onChange={(e) => setL(l.key, { quantity: e.target.value })} className="rounded-r-none" />
                  <NativeSelect aria-label="Unit" value={l.unit_id} onChange={(e) => setL(l.key, { unit_id: e.target.value })} className="w-20 rounded-l-none border-l-0"><option value="">NOS</option>{units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</NativeSelect></div></F>
                <F label="Basic rate ₹" req className="sm:col-span-2"><Input aria-label={`Item ${i + 1} basic rate`} type="number" min={0} step="0.01" value={l.basic_rate} onChange={(e) => setL(l.key, { basic_rate: e.target.value })} /></F>
                <F label="Discount %" className="sm:col-span-1"><Input aria-label={`Item ${i + 1} discount`} type="number" min={0} max={100} value={l.discount_pct} onChange={(e) => setL(l.key, { discount_pct: e.target.value })} /></F>
                <F label="Freight / unit ₹" className="sm:col-span-2"><Input aria-label={`Item ${i + 1} freight per unit`} type="number" min={0} step="0.01" value={l.freight_per_unit} onChange={(e) => setL(l.key, { freight_per_unit: e.target.value })} /></F>
                <F label="GST %" className="sm:col-span-1"><NativeSelect aria-label={`Item ${i + 1} GST`} value={l.gst_pct || gstFor(p?.product_type)} onChange={(e) => setL(l.key, { gst_pct: e.target.value })}>{["0", "5", "12", "18", "28"].map((g) => <option key={g} value={g}>{g}%</option>)}</NativeSelect></F>
                <F label="HSN" className="sm:col-span-1"><Input aria-label={`Item ${i + 1} HSN`} value={l.hsn_code} onChange={(e) => setL(l.key, { hsn_code: e.target.value })} /></F>
                <div className="flex items-end justify-between gap-2 text-sm sm:col-span-3">
                  <div><div className="text-[11px] text-muted-foreground">Final rate {inr(c.final)} · GST {inr(c.gst)}</div><div className="font-semibold tabular-nums">{inr(c.total)}</div></div>
                  <Button size="icon" variant="ghost" aria-label="Remove item" disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 className="text-breakdown" /></Button>
                </div>
              </div>
            </div>); })}
          <Button variant="outline" onClick={() => setLines([...lines, { ...blankLine(), gst_pct: "" }])}><Plus /> Add item</Button>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          <F label="Remarks (printed)"><Textarea aria-label="Remarks" rows={2} value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} /></F>
          <F label="Terms and conditions (printed; blank = default terms from settings)"><Textarea aria-label="Terms" rows={4} value={h.terms ?? ""} onChange={(e) => setH({ ...h, terms: e.target.value })} /></F>
        </div>
        <div className="space-y-1.5 rounded-lg border bg-card p-4 text-sm">
          <div className="flex justify-between"><span>Items (taxable)</span><span className="tabular-nums">{inr(t.lines)}</span></div>
          <div className="flex items-center justify-between gap-2"><span>Freight</span><Input aria-label="Freight charges" className="h-8 w-32 text-right" type="number" min={0} value={h.freight_charges} onChange={(e) => setH({ ...h, freight_charges: e.target.value })} /></div>
          <div className="flex items-center justify-between gap-2"><Input aria-label="Other charges label" className="h-8 w-36" placeholder="Other charges" value={h.other_charges_label} onChange={(e) => setH({ ...h, other_charges_label: e.target.value })} />
            <Input aria-label="Other charges" className="h-8 w-32 text-right" type="number" min={0} value={h.other_charges} onChange={(e) => setH({ ...h, other_charges: e.target.value })} /></div>
          <div className="flex items-center justify-between gap-2"><span>Discount</span><Input aria-label="Discount amount" className="h-8 w-32 text-right" type="number" min={0} value={h.discount_amount} onChange={(e) => setH({ ...h, discount_amount: e.target.value })} /></div>
          <div className="flex justify-between border-t pt-1"><span>Taxable value</span><span className="tabular-nums">{inr(t.taxable)}</span></div>
          <div className="flex justify-between text-muted-foreground"><span>GST{t.top ? ` (charges at ${t.top}%)` : ""}</span><span className="tabular-nums">{inr(t.gst)}</span></div>
          <div className="flex justify-between border-t pt-2 text-base font-semibold"><span>Grand total</span><span className="tabular-nums">{inr(t.grand)}</span></div>
        </div>
      </div>
      {error && <p role="alert" className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <Button variant="outline" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        <Button onClick={save} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />}{id ? "Save draft" : "Create draft"}</Button>
      </div>
    </div>
  );
}
