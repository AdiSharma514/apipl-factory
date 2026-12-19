import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { OrderForm } from "@/app/(app)/planning/orders/order-form";
import { loadOrderFormOptions, orderToForm } from "@/app/(app)/planning/orders/form-data";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Edit sales order" };

export default async function EditSalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission("orders.manage");
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: o }, { data: items }, opts] = await Promise.all([
    supabase.from("sales_orders").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_order_items").select("*").eq("sales_order_id", id).eq("status", "open").order("line_no").order("id")),
    loadOrderFormOptions(supabase),
  ]);
  if (!o) notFound();
  if (["completed", "cancelled"].includes(o.status) || o.closed_at) redirect(`/sales/orders/${id}`);
  const { gstDefaults, ...rest } = opts;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow={o.order_number} title="Edit sales order"
        description={o.status === "draft" ? "Draft — changes are saved directly. A changed order waiting for approval must be submitted again." : "Approved order — a reason is required; price or discount changes need an approver and are recorded in the history."} />
      <OrderForm {...rest} gstDefaults={gstDefaults} basePath="/sales/orders" showPrices={ctx.can("pricing.view") || ctx.can("orders.approve")}
        initial={orderToForm(o, (items ?? []) as Record<string, unknown>[])} />
    </div>
  );
}
