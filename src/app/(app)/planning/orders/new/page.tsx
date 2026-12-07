import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { todayIst } from "@/lib/planning/time";
import { OrderForm, emptyItem } from "../order-form";
import { loadOrderFormOptions } from "../form-data";

export const metadata: Metadata = { title: "New Customer Order" };

export default async function NewOrderPage() {
  await requirePermission("orders.manage");
  const supabase = await createClient();
  const opts = await loadOrderFormOptions(supabase);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Customer Orders" title="New customer order" description="Enter the purchase order exactly as received. It is saved as a draft until a manager confirms it." />
      {opts.customers.length === 0 || opts.products.length === 0 ? (
        <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          Add at least one customer and one product in Masters before creating orders.
        </div>
      ) : (
        <OrderForm
          {...opts}
          initial={{ customer_id: "", customer_po_number: "", po_date: "", order_date: todayIst(), delivery_date: "", payment_terms: "", remarks: "", items: [emptyItem()] }}
        />
      )}
    </div>
  );
}
