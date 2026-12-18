import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { DispatchDocRow, DocType, LoadingItemRow, LoadingSessionRow, PlanItemRow } from "@/lib/fg/types";
import { LoadingScreen } from "./loading-screen";
import { loadLocationNames } from "@/lib/fg/queries";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Loading" };

export default async function LoadingSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission("dispatch.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: s } = await supabase.from("v_loading_sessions").select("*").eq("id", id).maybeSingle();
  if (!s) notFound();
  const [plansRes, batchesRes, settingRes, weightRes] = await Promise.all([
    allRows(supabase.from("v_loading_plan_items").select("*").eq("loading_session_id", id).order("dispatch_number").order("line_no").order("id")),
    allRows(supabase.from("v_loading_items").select("*").eq("loading_session_id", id).order("created_at", { ascending: false }).order("id")),
    supabase.from("application_settings").select("value").eq("key", "dispatch.required_documents").is("plant_id", null).maybeSingle(),
    supabase.from("loading_sessions").select("loaded_weight_kg, weighbridge_ref, weight_recorded_at").eq("id", id).maybeSingle(),
  ]);
  const plans = (plansRes.data ?? []) as PlanItemRow[];
  const orderIds = [...new Set(plans.map((p) => p.dispatch_order_id))];
  const docsRes = orderIds.length ? await allRows(supabase.from("dispatch_documents").select("*").in("dispatch_order_id", orderIds).order("id")) : { data: [] };
  return (
    <LoadingScreen locNames={await loadLocationNames(supabase)} s={s as LoadingSessionRow} plans={plans} batches={(batchesRes.data ?? []) as LoadingItemRow[]} docs={(docsRes.data ?? []) as DispatchDocRow[]}
      required={(Array.isArray(settingRes.data?.value) ? settingRes.data?.value : ["delivery_challan"]) as DocType[]}
      perms={{ entry: ctx.can("dispatch.entry"), approve: ctx.can("dispatch.approve") }} isSupervisor={s.supervisor_id === ctx.userId}
      weight={{ kg: (weightRes.data?.loaded_weight_kg as number | null) ?? null, ref: (weightRes.data?.weighbridge_ref as string | null) ?? null }} />
  );
}
