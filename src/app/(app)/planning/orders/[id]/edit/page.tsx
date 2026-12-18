import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { OrderItemRow, SalesOrderRow } from "@/lib/planning/types";
import { OrderForm, type ItemValues } from "../../order-form";
import { loadOrderFormOptions } from "../../form-data";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Edit Order" };

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requirePermission("orders.manage");
  const supabase = await createClient();
  const [{ data: order }, { data: items }, opts] = await Promise.all([
    supabase.from("v_sales_orders").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_order_items").select("*").eq("sales_order_id", id).eq("status", "open").order("line_no").order("id")),
    loadOrderFormOptions(supabase),
  ]);
  if (!order) notFound();
  const o = order as SalesOrderRow;
  if (["completed", "cancelled"].includes(o.status)) redirect(`/planning/orders/${id}`);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow={o.order_number} title="Edit order" description={o.status === "draft" ? "Draft order — changes are saved directly." : "Confirmed order — a reason is required and the change is recorded in the order history."} />
      <OrderForm
        {...opts}
        initial={{
          id: o.id, status: o.status, order_number: o.order_number, customer_id: o.customer_id, customer_po_number: o.customer_po_number,
          po_date: s(o.po_date), order_date: s(o.order_date), delivery_date: s(o.delivery_date), payment_terms: s(o.payment_terms), remarks: s(o.remarks),
          items: ((items ?? []) as OrderItemRow[]).map<ItemValues>((i) => ({
            key: i.id, id: i.id, line_no: i.line_no, product_id: i.product_id ?? "", description: s(i.description), length: s(i.length), width: s(i.width),
            height: s(i.height), dimension_unit: i.dimension_unit, ply: s(i.ply), gsm_config: s(i.gsm_config), bf_config: s(i.bf_config),
            board_spec: s(i.board_spec), ordered_quantity: s(Number(i.ordered_quantity)), unit_id: s(i.unit_id), delivery_date: s(i.delivery_date),
            remarks: s(i.remarks), job_quantity: Number(i.job_quantity), custom: !i.product_id,
          })),
        }}
      />
    </div>
  );
}
