import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { DispatchOrderRow } from "@/lib/fg/types";
import { OrdersList } from "./orders-list";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dispatch Orders" };

export default async function DispatchOrdersPage() {
  const ctx = await requirePermission("dispatch.view");
  const supabase = await createClient();
  const { data } = await allRows(supabase.from("v_dispatch_orders").select("*").order("created_at", { ascending: false }).order("id"), 2000);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Dispatch" title="Dispatch orders" description="Planned deliveries against customer orders. Approval reserves the stock."
        actions={ctx.can("dispatch.entry") ? <Button asChild><Link href="/dispatch/orders/new"><Plus /> New dispatch order</Link></Button> : undefined} />
      <OrdersList rows={(data ?? []) as DispatchOrderRow[]} />
    </div>
  );
}
