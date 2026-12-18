import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { OrderItemDispatchRow } from "@/lib/fg/types";
import { CustomerTracking } from "./customer-tracking";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Customer deliveries" };

export default async function CustomerDeliveriesPage() {
  await requirePermission("dispatch.view");
  const supabase = await createClient();
  const { data } = await allRows(supabase.from("v_order_item_dispatch").select("*").order("customer_name").order("order_number").order("line_no").order("order_item_id"), 10000);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Dispatch" title="Customer-wise dispatch tracking"
        description="For every open order: ordered, produced, in finished goods, reserved, loaded, dispatched and still pending — each calculated from its own records." />
      <CustomerTracking rows={(data ?? []) as OrderItemDispatchRow[]} />
    </div>
  );
}
