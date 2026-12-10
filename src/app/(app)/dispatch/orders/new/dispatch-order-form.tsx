"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { saveDispatchOrder } from "../../actions";
import type { OrderItemDispatchRow } from "@/lib/fg/types";
import { dims, qty } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import { todayIst } from "@/lib/planning/time";

type Cust = { id: string; shipping_address: string | null; billing_address: string | null; contact_person: string | null; mobile: string | null };

export function DispatchOrderForm({ items, transporters, customers, initialOrder, canApprove }: {
  items: OrderItemDispatchRow[]; transporters: { id: string; transporter_name: string }[]; customers: Cust[]; initialOrder: string | null; canApprove: boolean;
}) {
  const router = useRouter();
  const orders = useMemo(() => {
    const m = new Map<string, { id: string; label: string; customer_id: string }>();
    for (const i of items) m.set(i.sales_order_id, { id: i.sales_order_id, label: `${i.order_number} · ${i.customer_name}${i.customer_po_number ? ` · PO ${i.customer_po_number}` : ""}`, customer_id: i.customer_id });
    return [...m.values()];
  }, [items]);
  const [orderId, setOrderId] = useState(orders.some((o) => o.id === initialOrder) ? initialOrder! : "");
  const lines = items.filter((i) => i.sales_order_id === orderId);
  const cust = customers.find((c) => c.id === orders.find((o) => o.id === orderId)?.customer_id);
  const [qtyBy, setQtyBy] = useState<Record<string, string>>({});
  const [excess, setExcess] = useState<Record<string, string>>({});
  const [f, setF] = useState({ planned_dispatch_date: todayIst(), delivery_address: "", contact_person: "", contact_number: "", transporter_id: "", priority: "normal", remarks: "" });
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const [pending, start] = useTransition();

  function pickOrder(id: string) {
    setOrderId(id); setError(null);
    const its = items.filter((i) => i.sales_order_id === id);
    setQtyBy(Object.fromEntries(its.map((i) => [i.order_item_id, String(Math.max(0, Math.min(Number(i.pending_dispatch), Number(i.fg_available) || Number(i.pending_dispatch))))])));
    const c = customers.find((x) => x.id === its[0]?.customer_id);
    setF((p) => ({ ...p, delivery_address: c?.shipping_address ?? c?.billing_address ?? "", contact_person: c?.contact_person ?? "", contact_number: c?.mobile ?? "" }));
  }
  if (orderId && Object.keys(qtyBy).length === 0 && lines.length) pickOrder(orderId);

  function save() {
    const chosen = lines.filter((l) => Number(qtyBy[l.order_item_id] || 0) > 0);
    if (!orderId) { setError("Choose the customer order."); return; }
    if (!chosen.length) { setError("Enter a quantity for at least one item."); return; }
    setError(null);
    start(async () => {
      const r = await safeCall(() => saveDispatchOrder(null, { ...f, sales_order_id: orderId, client_request_id: requestId },
        chosen.map((l) => ({ order_item_id: l.order_item_id, planned_quantity: Number(qtyBy[l.order_item_id]), excess_reason: excess[l.order_item_id] }))));
      if (r.ok && r.data) { toast.success("Dispatch order created — waiting for approval"); router.push(`/dispatch/orders/${r.data}`); }
      else setError(r.error ?? "Could not save.");
    });
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Customer order</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <NativeSelect value={orderId} onChange={(e) => pickOrder(e.target.value)} className="h-11">
            <option value="">Select an order with quantity still to dispatch…</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </NativeSelect>
          {orderId && (
            <div className="space-y-2">
              {lines.map((l) => {
                const q = Number(qtyBy[l.order_item_id] || 0);
                const over = q > Number(l.pending_dispatch);
                return (
                  <div key={l.order_item_id} className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                    <div className="text-sm">
                      <div className="font-medium">Line {l.line_no} · {l.product_name}</div>
                      <div className="text-xs text-muted-foreground">{[l.product_code, l.ply ? `${l.ply} ply` : null, dims(l), l.board_spec].filter(Boolean).join(" · ")}</div>
                      <div className="mt-1 flex flex-wrap gap-x-4 text-xs">
                        <span>Ordered <b>{qty(l.ordered_quantity)}</b></span><span>Dispatched <b>{qty(l.dispatched)}</b></span>
                        <span>Pending <b>{qty(l.pending_dispatch)}</b></span><span>FG available <b className="text-running">{qty(l.fg_available)}</b></span>
                        {Number(l.reserved) > 0 && <span>Reserved <b>{qty(l.reserved)}</b></span>}
                        {l.delivery_date && <span>Due <b>{l.delivery_date}</b></span>}
                      </div>
                    </div>
                    <div className="space-y-1 sm:w-48">
                      <Label htmlFor={`q-${l.order_item_id}`} className="text-xs">Quantity to dispatch</Label>
                      <Input id={`q-${l.order_item_id}`} type="number" inputMode="decimal" min={0} value={qtyBy[l.order_item_id] ?? ""} className="h-11 text-lg tabular-nums"
                        onChange={(e) => setQtyBy({ ...qtyBy, [l.order_item_id]: e.target.value })} />
                      {over && (canApprove
                        ? <Input placeholder="Reason for sending more than the order" value={excess[l.order_item_id] ?? ""} onChange={(e) => setExcess({ ...excess, [l.order_item_id]: e.target.value })} />
                        : <p className="text-xs text-breakdown">More than pending — needs a manager.</p>)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Delivery</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="pd">Planned dispatch date*</Label><Input id="pd" type="date" value={f.planned_dispatch_date} onChange={(e) => setF({ ...f, planned_dispatch_date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="pr">Priority</Label><NativeSelect id="pr" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></NativeSelect></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="ad">Delivery address</Label><Textarea id="ad" rows={2} value={f.delivery_address} onChange={(e) => setF({ ...f, delivery_address: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="cp">Contact person</Label><Input id="cp" value={f.contact_person} onChange={(e) => setF({ ...f, contact_person: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="cn">Contact number</Label><Input id="cn" type="tel" value={f.contact_number} onChange={(e) => setF({ ...f, contact_number: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="tr">Transporter</Label><NativeSelect id="tr" value={f.transporter_id} onChange={(e) => setF({ ...f, transporter_id: e.target.value })}>
            <option value="">Decide later</option>{transporters.map((t) => <option key={t.id} value={t.id}>{t.transporter_name}</option>)}</NativeSelect></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="rm">Remarks</Label><Textarea id="rm" rows={2} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></div>
        </CardContent>
      </Card>
      {cust === undefined && orderId && null}
      {error && <p role="alert" className="whitespace-pre-line rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="flex justify-end"><Button size="lg" onClick={save} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />} Create dispatch order</Button></div>
    </div>
  );
}
