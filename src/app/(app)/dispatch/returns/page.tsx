import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { LoadingSessionRow, PlanItemRow, ReturnItemRow, ReturnRow } from "@/lib/fg/types";
import { ReturnsView } from "./returns-view";
import { loadLocationNames } from "@/lib/fg/queries";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Returns" };

export default async function ReturnsPage() {
  const ctx = await requirePermission("fg.view");
  const supabase = await createClient();
  const [retRes, itemsRes, sessRes, plansRes] = await Promise.all([
    allRows(supabase.from("v_customer_returns").select("*").order("created_at", { ascending: false }).order("id"), 1000),
    allRows(supabase.from("v_return_items").select("*").order("id")),
    supabase.from("v_loading_sessions").select("*").eq("status", "dispatched").gt("dispatched_quantity", 0).order("dispatched_at", { ascending: false }).limit(300),
    allRows(supabase.from("v_loading_plan_items").select("*").eq("session_status", "dispatched").gt("dispatched_quantity", 0).order("id")),
  ]);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Dispatch" title="Returns & reversals"
        description="Goods coming back are held as Returned – Pending Inspection. They become available stock only after an authorised inspection; damaged goods are kept separately." />
      <ReturnsView returns={(retRes.data ?? []) as ReturnRow[]} items={(itemsRes.data ?? []) as ReturnItemRow[]} sessions={(sessRes.data ?? []) as LoadingSessionRow[]}
        plans={(plansRes.data ?? []) as PlanItemRow[]} perms={{ receive: ctx.can("dispatch.approve"), inspect: ctx.can("fg.approve") }} locNames={await loadLocationNames(supabase)} />
    </div>
  );
}
