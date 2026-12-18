import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadSupervisors, loadTransporters, loadVehicles } from "@/lib/fg/queries";
import type { DispatchItemRow, LoadingSessionRow, PlanItemRow } from "@/lib/fg/types";
import { LoadingList } from "./loading-list";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Vehicle Loading" };

export default async function LoadingPage({ searchParams }: { searchParams: Promise<{ assign?: string }> }) {
  const ctx = await requirePermission("dispatch.view");
  const sp = await searchParams;
  const supabase = await createClient();
  const [sessRes, itemsRes, plansRes, vehicles, transporters, supervisors] = await Promise.all([
    supabase.from("v_loading_sessions").select("*").order("created_at", { ascending: false }).limit(300),
    allRows(supabase.from("v_dispatch_items").select("*").in("dispatch_status", ["approved", "loading", "partially_dispatched"]).gt("reserved_quantity", 0).order("dispatch_number").order("id")),
    allRows(supabase.from("v_loading_plan_items").select("dispatch_item_id, planned_quantity, loaded_quantity, session_status").in("session_status", ["pending", "in_progress", "completed"]).order("id")),
    loadVehicles(supabase), loadTransporters(supabase), loadSupervisors(supabase),
  ]);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Dispatch" title="Vehicle loading" description="Assign a vehicle, load in batches, complete the loading, then confirm dispatch." />
      <LoadingList sessions={(sessRes.data ?? []) as LoadingSessionRow[]} items={(itemsRes.data ?? []) as DispatchItemRow[]}
        plans={(plansRes.data ?? []) as Pick<PlanItemRow, "dispatch_item_id" | "planned_quantity" | "loaded_quantity">[]}
        vehicles={vehicles} transporters={transporters} supervisors={supervisors} me={ctx.userId}
        assignFor={sp.assign ?? null} canEntry={ctx.can("dispatch.entry")} />
    </div>
  );
}
