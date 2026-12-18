"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { customerOption, productOption } from "@/lib/pick-options";
import { Textarea } from "@/components/ui/textarea";
import { saveSalesOrder } from "../actions";
import { priceContext } from "@/app/(app)/sales/actions";
import { inr, istDate, lineTaxable, r2 } from "@/lib/sales/meta";
import { cn, formatNumber } from "@/lib/utils";

export interface CustomerOpt { id: string; customer_code: string; customer_name: string; payment_terms: string | null; is_active: boolean; contact_person?: string | null; mobile?: string | null; gst_number?: string | null;
  billing_address?: string | null; shipping_address?: string | null; freight_terms?: string | null; default_gst_pct?: number | null; customer_status?: string | null }
export interface ProductOpt {
  id: string; product_code: string; product_name: string; customer_id: string | null; is_active: boolean;
  length: number | null; width: number | null; height: number | null; dimension_unit: string; ply: number;
  gsm_config: string | null; bf_config: string | null; board_spec: string | null; unit_id: string | null;
  product_type?: string | null; hsn_code?: string | null; current_spec_id?: string | null;
}
export interface UnitOpt { id: string; code: string; name: string }

export interface OrderFormValues {
  id?: string;
  status?: string;
  order_number?: string;
  customer_id: string;
  customer_po_number: string;
  po_date: string;
  order_date: string;
  delivery_date: string;
  payment_terms: string;
  remarks: string;
  billing_address?: string; delivery_address?: string; freight_terms?: string; transport_instructions?: string;
  items: ItemValues[];
}

export interface ItemValues {
  key: string;
  id?: string;
  line_no?: number;
  product_id: string;
  description: string;
  length: string; width: string; height: string; dimension_unit: string;
  ply: string; gsm_config: string; bf_config: string; board_spec: string;
  ordered_quantity: string; unit_id: string; delivery_date: string; remarks: string;
  job_quantity?: number;
  custom?: boolean; // custom sheet — no Product Master entry
  rate?: string; discount_pct?: string; gst_pct?: string; freight_amount?: string; spec_revision_id?: string; spec_label?: string;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function emptyItem(): ItemValues {
  return {
    key: crypto.randomUUID(), product_id: "", description: "", length: "", width: "", height: "", dimension_unit: "mm",
    ply: "5", gsm_config: "", bf_config: "", board_spec: "", ordered_quantity: "", unit_id: "", delivery_date: "", remarks: "", custom: false,
    rate: "", discount_pct: "0", gst_pct: "", freight_amount: "0",
  };
}

export function OrderForm({
  initial,
  customers,
  products,
  units,
  basePath = "/planning/orders",
  showPrices = false,
  gstDefaults = { box: 5, sheet: 18 },
  requestId,
}: {
  initial: OrderFormValues;
  customers: CustomerOpt[];
  products: ProductOpt[];
  units: UnitOpt[];
  /** where the order opens after saving (sales or planning screens) */
  basePath?: string;
  /** commercial fields (rate, discount, GST, freight); hidden fields keep the order's stored values */
  showPrices?: boolean;
  gstDefaults?: Record<string, number>;
  requestId?: string;
}) {
  const router = useRouter();
  const editing = !!initial.id;
  const needsReason = editing && initial.status !== "draft";
  const [v, setV] = useState<OrderFormValues>(() => (initial.items.length ? initial : { ...initial, items: [{ ...emptyItem(), key: "item-1" }] }));
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(v.items.map((i) => [i.key, !editing])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const [ctxs, setCtxs] = useState<Record<string, Awaited<ReturnType<typeof priceContext>>>>({});
  const [req] = useState(() => requestId ?? crypto.randomUUID());

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const unitMap = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const customerProducts = (cid: string) =>
    products.filter((p) => p.is_active).sort((a, b) => Number(b.customer_id === cid) - Number(a.customer_id === cid) || a.product_name.localeCompare(b.product_name));

  function setHeader<K extends keyof OrderFormValues>(k: K, val: OrderFormValues[K]) {
    setV((x) => ({ ...x, [k]: val }));
    setErrors((e) => ({ ...e, [k]: "" }));
  }

  function onCustomer(id: string) {
    const c = customers.find((x) => x.id === id);
    setV((x) => ({ ...x, customer_id: id, payment_terms: x.payment_terms || c?.payment_terms || "",
      billing_address: c?.billing_address ?? c?.shipping_address ?? x.billing_address ?? "", delivery_address: c?.shipping_address ?? c?.billing_address ?? x.delivery_address ?? "",
      freight_terms: c?.freight_terms ?? x.freight_terms ?? "" }));
    setErrors((e) => ({ ...e, customer_id: "" }));
  }

  function setItem(key: string, patch: Partial<ItemValues>) {
    setV((x) => ({ ...x, items: x.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(key))));
  }

  function onProduct(key: string, id: string) {
    const p = productMap.get(id);
    if (!p) return setItem(key, { product_id: id });
    const c = customers.find((x) => x.id === v.customer_id);
    setItem(key, {
      product_id: id, description: p.product_name, length: s(p.length), width: s(p.width), height: s(p.height),
      dimension_unit: p.dimension_unit, ply: s(p.ply), gsm_config: s(p.gsm_config), bf_config: s(p.bf_config),
      board_spec: s(p.board_spec), unit_id: s(p.unit_id), spec_revision_id: "",
      gst_pct: String(c?.default_gst_pct ?? gstDefaults[p.product_type ?? "box"] ?? 5),
    });
    if (showPrices && v.customer_id) {
      void priceContext(v.customer_id, id).then((r) => {
        setCtxs((m) => ({ ...m, [key]: r }));
        const agreed = r.ok ? r.data.agreement[0]?.rate : undefined;
        if (agreed !== undefined) setV((x) => ({ ...x, items: x.items.map((i) => (i.key === key && !i.rate ? { ...i, rate: String(agreed) } : i)) }));
      });
    }
  }

  function validate() {
    const e: Record<string, string> = {};
    if (!v.customer_id) e.customer_id = "Select a customer";
    if (!v.customer_po_number.trim()) e.customer_po_number = "Enter the customer's PO number";
    if (v.delivery_date && v.order_date && v.delivery_date < v.order_date) e.delivery_date = "Delivery cannot be before the order date";
    if (v.items.length === 0) e.items = "Add at least one product";
    for (const i of v.items) {
      if (!i.custom && !i.product_id) e[`${i.key}.product_id`] = "Select a product";
      if (i.custom && !(Number(i.length) > 0)) e[`${i.key}.length`] = "Sheet length required";
      if (i.custom && !(Number(i.width) > 0)) e[`${i.key}.width`] = "Sheet width required";
      const q = Number(i.ordered_quantity);
      if (!i.ordered_quantity || !(q > 0)) e[`${i.key}.ordered_quantity`] = "Enter a quantity";
      else if (i.job_quantity && q < i.job_quantity) e[`${i.key}.ordered_quantity`] = `At least ${formatNumber(i.job_quantity, 0)} (already in jobs)`;
      for (const [k, label] of [["gsm_config", "GSM"], ["bf_config", "BF"]] as const) {
        if (!i[k]) continue;
        const parts = i[k].split("/").map((x) => x.trim());
        if (parts.some((x) => !/^\d+(\.\d+)?$/.test(x))) e[`${i.key}.${k}`] = `${label}: numbers separated by /`;
        else if (parts.length !== Number(i.ply)) e[`${i.key}.${k}`] = `${label} needs ${i.ply} values`;
      }
      if (showPrices && i.rate !== "" && i.rate !== undefined && !(Number(i.rate) >= 0)) e[`${i.key}.rate`] = "Rate must be a number";
      if (Object.keys(e).some((k) => k.startsWith(i.key))) setOpen((o) => ({ ...o, [i.key]: true }));
    }
    if (needsReason && reason.trim().length < 3) e.reason = "A reason is required to edit a confirmed order";
    return e;
  }

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      setFormError("Please correct the highlighted fields.");
      return;
    }
    start(async () => {
      const header: Record<string, unknown> = {
        customer_id: v.customer_id, customer_po_number: v.customer_po_number.trim(), po_date: v.po_date, order_date: v.order_date,
        delivery_date: v.delivery_date, payment_terms: v.payment_terms, remarks: v.remarks,
        billing_address: v.billing_address ?? "", delivery_address: v.delivery_address ?? "", freight_terms: v.freight_terms ?? "", transport_instructions: v.transport_instructions ?? "",
        ...(editing ? {} : { client_request_id: req }),
      };
      const items = v.items.map((i) => ({
        id: i.id ?? null, product_id: i.custom ? null : i.product_id, item_type: i.custom ? "sheet" : null, description: i.description, length: i.length, width: i.width, height: i.height,
        dimension_unit: i.dimension_unit, ply: i.ply, gsm_config: i.gsm_config, bf_config: i.bf_config, board_spec: i.board_spec,
        ordered_quantity: Number(i.ordered_quantity), unit_id: i.unit_id, delivery_date: i.delivery_date, remarks: i.remarks,
        ...(i.spec_revision_id ? { spec_revision_id: i.spec_revision_id } : {}),
        // without the price fields on screen the stored prices are kept
        ...(showPrices ? { rate: i.rate ?? "", discount_pct: i.discount_pct || "0", gst_pct: i.gst_pct ?? "", freight_amount: i.freight_amount || "0" } : {}),
      }));
      const res = await saveSalesOrder(initial.id ?? null, header, items, reason);
      if (!res.ok) {
        setFormError(res.error ?? "Could not save the order.");
        return;
      }
      toast.success(editing ? "Order updated" : "Order created as draft");
      router.push(`${basePath}/${res.data ?? initial.id}`);
      router.refresh();
    });
  }

  const total = v.items.reduce((t, i) => t + (Number(i.ordered_quantity) || 0), 0);
  const money = v.items.reduce((t, i) => { const tax = lineTaxable(i.ordered_quantity, i.rate, i.discount_pct, i.freight_amount); return { tax: t.tax + tax, gst: t.gst + r2(tax * Number(i.gst_pct || 0) / 100) }; }, { tax: 0, gst: 0 });
  const err = (k: string) => errors[k] && <p className="text-xs text-breakdown">{errors[k]}</p>;

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Order details</CardTitle>
          <CardDescription>{editing ? `${initial.order_number} · order number is generated automatically` : "The order number is generated when you save."}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="customer">Customer<span className="text-primary">*</span></Label>
            <SearchSelect id="customer" aria-label="Customer" value={v.customer_id} onChange={onCustomer} aria-invalid={!!errors.customer_id || undefined}
              disabled={editing && initial.status !== "draft"} placeholder="Select customer…" searchPlaceholder="Search name, mobile, GSTIN…"
              options={customers.filter((c) => c.is_active || c.id === v.customer_id).map((c) => customerOption(c as unknown as Record<string, unknown>))} />
            {err("customer_id")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="po">Customer PO Number<span className="text-primary">*</span></Label>
            <Input id="po" value={v.customer_po_number} onChange={(e) => setHeader("customer_po_number", e.target.value)} aria-invalid={!!errors.customer_po_number || undefined} />
            {err("customer_po_number")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="po_date">PO Date</Label>
            <Input id="po_date" type="date" value={v.po_date} onChange={(e) => setHeader("po_date", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="order_date">Order Received Date<span className="text-primary">*</span></Label>
            <Input id="order_date" type="date" value={v.order_date} onChange={(e) => setHeader("order_date", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="delivery">Required Delivery Date</Label>
            <Input id="delivery" type="date" value={v.delivery_date} onChange={(e) => setHeader("delivery_date", e.target.value)} aria-invalid={!!errors.delivery_date || undefined} />
            {err("delivery_date")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="terms">Payment Terms</Label>
            <Input id="terms" value={v.payment_terms} onChange={(e) => setHeader("payment_terms", e.target.value)} placeholder="From customer master" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="freight_terms">Freight Terms</Label>
            <Input id="freight_terms" value={v.freight_terms ?? ""} onChange={(e) => setHeader("freight_terms", e.target.value)} placeholder="Ex-works / FOR destination" />
          </div>
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
            <Label htmlFor="transport">Transport Instructions</Label>
            <Input id="transport" value={v.transport_instructions ?? ""} onChange={(e) => setHeader("transport_instructions", e.target.value)} placeholder="Vehicle type, delivery window, documents…" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="billing">Billing Address</Label>
            <Textarea id="billing" rows={2} value={v.billing_address ?? ""} onChange={(e) => setHeader("billing_address", e.target.value)} placeholder="From customer master" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="delivery_address">Delivery Address</Label>
            <Textarea id="delivery_address" rows={2} value={v.delivery_address ?? ""} onChange={(e) => setHeader("delivery_address", e.target.value)} placeholder="From customer master" />
          </div>
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
            <Label htmlFor="remarks">Remarks</Label>
            <Textarea id="remarks" rows={2} value={v.remarks} onChange={(e) => setHeader("remarks", e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Products</CardTitle>
            <CardDescription>Specification is copied from the Product Master and stored with the order; edit it here if this PO differs.</CardDescription>
          </div>
          <div className="flex gap-6 text-right text-sm">
            <div><div className="text-xs text-muted-foreground">Total quantity</div><div className="font-semibold tabular-nums">{formatNumber(total, 0)}</div></div>
            {showPrices && <div><div className="text-xs text-muted-foreground">Order value (incl. GST)</div><div className="font-semibold tabular-nums">{inr(money.tax + money.gst)}</div>
              <div className="text-[11px] text-muted-foreground">taxable {inr(money.tax)}</div></div>}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {v.items.map((i, idx) => {
            const unit = unitMap.get(i.unit_id);
            const isOpen = open[i.key];
            const locked = !!i.job_quantity;
            return (
              <div key={i.key} className="rounded-lg border bg-muted/20">
                <div className="grid gap-3 p-3 sm:grid-cols-12 sm:items-start">
                  <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground sm:col-span-12 lg:hidden">Item {idx + 1}</div>
                  <div className="space-y-1 sm:col-span-5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`${i.key}-product`} className="text-xs">{i.custom ? "Custom sheet description" : "Product"}{!i.custom && <span className="text-primary">*</span>}</Label>
                      <div className="inline-flex rounded border bg-card p-0.5 text-[11px]">
                        {([[false, "Product Master"], [true, "Custom sheet"]] as const).map(([c, l]) => (
                          <button key={l} type="button" disabled={locked}
                            onClick={() => { setItem(i.key, c ? { custom: true, product_id: "", unit_id: units.find((u) => u.code === "SHEET")?.id ?? i.unit_id, height: "" } : { custom: false }); if (c) setOpen((o) => ({ ...o, [i.key]: true })); }}
                            className={cn("rounded px-1.5 py-0.5", i.custom === c ? "bg-navy-900 text-white" : "text-muted-foreground hover:bg-accent")}>{l}</button>
                        ))}
                      </div>
                    </div>
                    {i.custom ? (
                      <Input id={`${i.key}-product`} value={i.description} placeholder="e.g. 5-ply sheet for PO-428 (optional — size is used if blank)"
                        onChange={(e) => setItem(i.key, { description: e.target.value })} disabled={locked} />
                    ) : (
                      <SearchSelect id={`${i.key}-product`} aria-label="Product" value={i.product_id} onChange={(val) => onProduct(i.key, val)} disabled={locked}
                        aria-invalid={!!errors[`${i.key}.product_id`] || undefined} placeholder="Select product…" searchPlaceholder="Search name, size, ply, GSM…"
                        options={customerProducts(v.customer_id).concat(products.filter((p) => !p.is_active && p.id === i.product_id))
                          .map((p) => productOption(p as unknown as Record<string, unknown>, { star: !!p.customer_id && p.customer_id === v.customer_id }))} />
                    )}
                    {err(`${i.key}.product_id`)}
                    {(errors[`${i.key}.length`] || errors[`${i.key}.width`]) && <p className="text-xs text-breakdown">Enter the sheet size below (length × width).</p>}
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <Label htmlFor={`${i.key}-qty`} className="text-xs">Ordered Quantity<span className="text-primary">*</span></Label>
                    <div className="flex">
                      <Input id={`${i.key}-qty`} type="number" inputMode="decimal" min="0" step="1" value={i.ordered_quantity}
                        onChange={(e) => setItem(i.key, { ordered_quantity: e.target.value })} className="rounded-r-none"
                        aria-invalid={!!errors[`${i.key}.ordered_quantity`] || undefined} />
                      <NativeSelect value={i.unit_id} onChange={(e) => setItem(i.key, { unit_id: e.target.value })} className="w-24 rounded-l-none border-l-0" aria-label="Unit">
                        <option value="">Unit</option>
                        {units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                      </NativeSelect>
                    </div>
                    {err(`${i.key}.ordered_quantity`)}
                    {locked && <p className="text-xs text-muted-foreground">{formatNumber(i.job_quantity, 0)} already in jobs</p>}
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <Label htmlFor={`${i.key}-del`} className="text-xs">Target Delivery</Label>
                    <Input id={`${i.key}-del`} type="date" value={i.delivery_date} onChange={(e) => setItem(i.key, { delivery_date: e.target.value })} />
                  </div>
                  <div className="flex items-end justify-end gap-1 sm:col-span-1 sm:pt-5">
                    <Button type="button" variant="ghost" size="icon" onClick={() => setOpen((o) => ({ ...o, [i.key]: !isOpen }))} aria-label="Show specification">
                      <ChevronDown className={cn("transition-transform", isOpen && "rotate-180")} />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" disabled={locked || v.items.length === 1}
                      onClick={() => setV((x) => ({ ...x, items: x.items.filter((y) => y.key !== i.key) }))} aria-label="Remove item"
                      title={locked ? "This item has production jobs" : "Remove"}>
                      <Trash2 className="text-breakdown" />
                    </Button>
                  </div>
                  {showPrices && (
                    <div className="grid gap-2 sm:col-span-12 sm:grid-cols-12">
                      <div className="space-y-1 sm:col-span-3">
                        <Label className="text-xs">Agreed rate ₹</Label>
                        <Input type="number" inputMode="decimal" min="0" step="0.01" value={i.rate ?? ""} onChange={(e) => setItem(i.key, { rate: e.target.value })} aria-label={`Item ${idx + 1} rate`}
                          aria-invalid={!!errors[`${i.key}.rate`] || undefined} placeholder="Customer agreed price" />
                        {err(`${i.key}.rate`)}
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-xs">Discount %</Label>
                        <Input type="number" min="0" max="100" value={i.discount_pct ?? "0"} onChange={(e) => setItem(i.key, { discount_pct: e.target.value })} aria-label={`Item ${idx + 1} discount`} />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-xs">GST %</Label>
                        <NativeSelect value={i.gst_pct ?? ""} onChange={(e) => setItem(i.key, { gst_pct: e.target.value })} aria-label={`Item ${idx + 1} GST`}>
                          <option value="">Default</option>{["0", "5", "12", "18", "28"].map((g) => <option key={g} value={g}>{g}%</option>)}
                        </NativeSelect>
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-xs">Freight ₹ (line)</Label>
                        <Input type="number" min="0" step="0.01" value={i.freight_amount ?? "0"} onChange={(e) => setItem(i.key, { freight_amount: e.target.value })} aria-label={`Item ${idx + 1} freight`} />
                      </div>
                      <div className="flex flex-col justify-end text-right text-sm sm:col-span-3">
                        <span className="text-[11px] text-muted-foreground">Line total incl. GST</span>
                        <span className="font-semibold tabular-nums">{(() => { const t = lineTaxable(i.ordered_quantity, i.rate, i.discount_pct, i.freight_amount); return inr(t + r2(t * Number(i.gst_pct || 0) / 100)); })()}</span>
                      </div>
                      {(() => { const c = ctxs[i.key]; if (!c || !c.ok) return null; const { agreement, last_quoted: lq, last_ordered: lo } = c.data;
                        return (agreement.length || lq || lo) ? <p className="text-[11px] text-muted-foreground sm:col-span-12">
                          {agreement.length > 0 && <>Agreed: {agreement.map((a) => `${inr(a.rate)}${Number(a.min_quantity) > 0 ? ` (≥${Number(a.min_quantity)})` : ""}`).join(", ")} · </>}
                          {lq && <>Last quoted {inr(lq.final_rate ?? lq.rate)} ({lq.number}, {istDate(lq.date)}) · </>}
                          {lo && <>Last ordered {inr(lo.rate)} ({lo.number}, {istDate(lo.date)})</>}</p> : <p className="text-[11px] text-muted-foreground sm:col-span-12">No earlier price for this customer and product.</p>; })()}
                    </div>
                  )}
                  {i.spec_label && <p className="text-[11px] text-muted-foreground sm:col-span-12">Specification {i.spec_label} — kept on this order even if the product gets a new revision.</p>}
                  {!isOpen && (i.product_id || i.custom) && (
                    <div className="text-xs text-muted-foreground sm:col-span-12">
                      {[i.length, i.width, i.height].filter(Boolean).join(" × ")} {i.dimension_unit} · {i.ply} ply
                      {i.gsm_config && ` · GSM ${i.gsm_config}`}{i.bf_config && ` · BF ${i.bf_config}`}{unit && ` · ${unit.code}`}
                    </div>
                  )}
                </div>
                {isOpen && (
                  <div className="grid gap-3 border-t bg-card p-3 sm:grid-cols-6">
                    {!i.custom && (
                      <div className="space-y-1 sm:col-span-6">
                        <Label className="text-xs">Product Description</Label>
                        <Input value={i.description} onChange={(e) => setItem(i.key, { description: e.target.value })} />
                      </div>
                    )}
                    {(i.custom ? (["length", "width"] as const) : (["length", "width", "height"] as const)).map((k) => (
                      <div key={k} className="space-y-1">
                        <Label className="text-xs capitalize">{i.custom ? `Sheet ${k}` : `Box ${k}`}{i.custom && <span className="text-primary">*</span>}</Label>
                        <Input type="number" inputMode="decimal" step="0.01" value={i[k]} onChange={(e) => setItem(i.key, { [k]: e.target.value })}
                          aria-invalid={!!errors[`${i.key}.${k}`] || undefined} />
                      </div>
                    ))}
                    <div className="space-y-1">
                      <Label className="text-xs">Unit</Label>
                      <NativeSelect value={i.dimension_unit} onChange={(e) => setItem(i.key, { dimension_unit: e.target.value })}>
                        <option value="mm">mm</option><option value="cm">cm</option><option value="inch">inch</option>
                      </NativeSelect>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Ply</Label>
                      <NativeSelect value={i.ply} onChange={(e) => setItem(i.key, { ply: e.target.value })}>
                        <option value="3">3 Ply</option><option value="5">5 Ply</option><option value="7">7 Ply</option>
                      </NativeSelect>
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">GSM Configuration</Label>
                      <Input value={i.gsm_config} onChange={(e) => setItem(i.key, { gsm_config: e.target.value })} placeholder="180/120/150/120/180"
                        aria-invalid={!!errors[`${i.key}.gsm_config`] || undefined} />
                      {err(`${i.key}.gsm_config`)}
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">BF Configuration</Label>
                      <Input value={i.bf_config} onChange={(e) => setItem(i.key, { bf_config: e.target.value })} placeholder="20/18/18/18/20"
                        aria-invalid={!!errors[`${i.key}.bf_config`] || undefined} />
                      {err(`${i.key}.bf_config`)}
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">Board Specification</Label>
                      <Input value={i.board_spec} onChange={(e) => setItem(i.key, { board_spec: e.target.value })} />
                    </div>
                    <div className="space-y-1 sm:col-span-6">
                      <Label className="text-xs">Remarks</Label>
                      <Input value={i.remarks} onChange={(e) => setItem(i.key, { remarks: e.target.value })} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {err("items")}
          <Button type="button" variant="outline" onClick={() => {
            const it = emptyItem();
            setV((x) => ({ ...x, items: [...x.items, it] }));
            setOpen((o) => ({ ...o, [it.key]: true }));
          }}>
            <Plus /> Add product
          </Button>
        </CardContent>
      </Card>

      {needsReason && (
        <Card>
          <CardContent className="space-y-1.5">
            <Label htmlFor="reason">Reason for changing a confirmed order<span className="text-primary">*</span></Label>
            <Textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!errors.reason || undefined} />
            {err("reason")}
          </CardContent>
        </Card>
      )}

      {formError && <p role="alert" className="rounded-md border border-breakdown/20 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{formError}</p>}

      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} {editing ? "Save changes" : "Save as draft"}
        </Button>
      </div>
    </form>
  );
}
