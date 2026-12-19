import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { todayIst } from "@/lib/sales/meta";
import { OrderForm } from "@/app/(app)/planning/orders/order-form";
import { loadOrderFormOptions, orderToForm } from "@/app/(app)/planning/orders/form-data";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "New sales order" };

/** Direct order, or a repeat of an earlier order (?repeat=<order>): items and specifications are copied, prices come from the current agreement. */
export default async function NewSalesOrderPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePermission("orders.manage");
  const sp = await searchParams;
  const supabase = await createClient();
  const opts = await loadOrderFormOptions(supabase);
  const blank = { customer_id: "", customer_po_number: "", po_date: "", order_date: todayIst(), delivery_date: "", payment_terms: "", remarks: "", items: [] };
  let initial = blank as ReturnType<typeof orderToForm> | typeof blank;
  let title = "New sales order";
  if (sp.repeat) {
    const [{ data: o }, { data: items }] = await Promise.all([
      supabase.from("sales_orders").select("*").eq("id", sp.repeat).maybeSingle(),
      allRows(supabase.from("v_order_items").select("*").eq("sales_order_id", sp.repeat).eq("status", "open").order("line_no").order("id")),
    ]);
    if (o) {
      const f = orderToForm(o, (items ?? []) as Record<string, unknown>[]);
      // a repeat takes today's product specification and agreed price, never the old line's revision
      initial = { ...f, id: undefined as unknown as string, status: undefined as unknown as string, order_number: undefined as unknown as string, customer_po_number: "", po_date: "", order_date: todayIst(), delivery_date: "",
        remarks: `Repeat of ${o.order_number}`, items: f.items.map((i) => {
          const p = opts.products.find((x) => x.id === i.product_id);
          return { ...i, key: crypto.randomUUID(), id: undefined, job_quantity: 0, spec_revision_id: "", spec_label: "", rate: "",
            ...(p ? { length: String(p.length ?? ""), width: String(p.width ?? ""), height: String(p.height ?? ""), ply: String(p.ply), gsm_config: p.gsm_config ?? "", bf_config: p.bf_config ?? "" } : {}) };
        }) } as unknown as ReturnType<typeof orderToForm>;
      title = `Repeat order for ${o.order_number}`;
    }
  } else if (sp.customer) {
    const c = opts.customers.find((x) => x.id === sp.customer);
    if (c) initial = { ...blank, customer_id: c.id, payment_terms: c.payment_terms ?? "", billing_address: c.billing_address ?? c.shipping_address ?? "", delivery_address: c.shipping_address ?? c.billing_address ?? "", freight_terms: c.freight_terms ?? "" } as typeof blank;
  }
  const { gstDefaults, ...rest } = opts;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Sales orders" title={title} description="Saved as a draft. Submit it for approval: the customer, specification, price, delivery date and credit limit are checked before approval." />
      <OrderForm {...rest} gstDefaults={gstDefaults} basePath="/sales/orders" showPrices={ctx.can("pricing.view") || ctx.can("orders.approve")}
        initial={initial as Parameters<typeof OrderForm>[0]["initial"]} />
    </div>
  );
}
