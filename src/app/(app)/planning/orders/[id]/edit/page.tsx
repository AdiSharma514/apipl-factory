import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { SalesOrderRow } from "@/lib/planning/types";
import { OrderForm } from "../../order-form";
import { loadOrderFormOptions, orderToForm } from "../../form-data";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Edit Order" };

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("orders.manage");
  const supabase = await createClient();
  const [{ data: order }, { data: full }, { data: items }, opts] = await Promise.all([
    supabase.from("v_sales_orders").select("*").eq("id", id).maybeSingle(),
    supabase.from("sales_orders").select("billing_address, delivery_address, freight_terms, transport_instructions, closed_at").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_order_items").select("*").eq("sales_order_id", id).eq("status", "open").order("line_no").order("id")),
    loadOrderFormOptions(supabase),
  ]);
  if (!order) notFound();
  const o = order as SalesOrderRow;
  if (["completed", "cancelled"].includes(o.status) || full?.closed_at) redirect(`/planning/orders/${id}`);
  const { gstDefaults, ...rest } = opts;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow={o.order_number} title="Edit order" description={o.status === "draft" ? "Draft order — changes are saved directly." : "Approved order — a reason is required and the change is recorded in the order history. Price changes need an approver."} />
      <OrderForm {...rest} gstDefaults={gstDefaults} showPrices={ctx.can("pricing.view") || ctx.can("orders.approve")}
        initial={orderToForm({ ...o, ...full }, (items ?? []) as Record<string, unknown>[])} />
    </div>
  );
}
