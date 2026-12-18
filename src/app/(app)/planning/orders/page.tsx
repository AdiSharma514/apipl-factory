import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { SalesOrderRow } from "@/lib/planning/types";
import { OrdersView } from "./orders-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Customer Orders" };

export default async function OrdersPage() {
  const ctx = await requirePermission("orders.view");
  const supabase = await createClient();
  const { data, error } = await allRows(supabase.from("v_sales_orders").select("*").order("created_at", { ascending: false }).order("id"), 2000);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Production Planning"
        title="Customer Orders"
        description="Purchase orders received from customers. Confirmed orders can be converted into production jobs."
        actions={
          ctx.can("orders.manage") && (
            <Button asChild>
              <Link href="/planning/orders/new"><Plus /> New order</Link>
            </Button>
          )
        }
      />
      {error ? (
        <div className="rounded-lg border border-breakdown/30 bg-breakdown-bg p-4 text-sm text-breakdown">Could not load orders: {error.message}</div>
      ) : (
        <OrdersView rows={(data ?? []) as SalesOrderRow[]} />
      )}
    </div>
  );
}
