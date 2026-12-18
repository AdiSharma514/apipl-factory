import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadTransporters } from "@/lib/fg/queries";
import type { OrderItemDispatchRow } from "@/lib/fg/types";
import { DispatchOrderForm } from "./dispatch-order-form";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "New dispatch order" };

export default async function NewDispatchOrderPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const ctx = await requirePermission("dispatch.entry");
  const sp = await searchParams;
  const supabase = await createClient();
  const [itemsRes, transporters, custRes] = await Promise.all([
    allRows(supabase.from("v_order_item_dispatch").select("*").gt("pending_dispatch", 0).order("order_number").order("line_no").order("order_item_id")),
    loadTransporters(supabase),
    allRows(supabase.from("customers").select("id, shipping_address, billing_address, contact_person, mobile").order("id")),
  ]);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader eyebrow="Dispatch" title="New dispatch order" description="Choose the customer order and how much of each item to send. A manager's approval reserves the stock." />
      <DispatchOrderForm items={(itemsRes.data ?? []) as OrderItemDispatchRow[]} transporters={transporters}
        customers={(custRes.data ?? []) as { id: string; shipping_address: string | null; billing_address: string | null; contact_person: string | null; mobile: string | null }[]}
        initialOrder={sp.order ?? null} canApprove={ctx.can("dispatch.approve")} />
    </div>
  );
}
