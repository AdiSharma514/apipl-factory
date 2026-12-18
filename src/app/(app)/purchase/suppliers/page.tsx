import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { SuppliersView } from "./suppliers-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Suppliers" };

export default async function SuppliersPage() {
  const ctx = await requireAny(["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"]);
  const supabase = await createClient();
  const { data } = await allRows(supabase.from("v_suppliers").select("*").order("supplier_code").order("id"));
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Purchase" title="Suppliers"
        description="Supplier master with purchase value and outstanding (accepted goods incl. GST, less payments). Codes are given automatically; suppliers are deactivated, never deleted." />
      <SuppliersView rows={data ?? []} canManage={ctx.can("purchase.manage")} />
    </div>
  );
}
