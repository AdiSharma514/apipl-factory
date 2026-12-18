import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { DispatchDocRow, DispatchItemRow, DispatchOrderRow, PlanItemRow, DocType } from "@/lib/fg/types";
import { DispatchOrderDetail, type StockCheckRow, type LogRow } from "./order-detail";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dispatch order" };

export default async function DispatchOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission("dispatch.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: order } = await supabase.from("v_dispatch_orders").select("*").eq("id", id).maybeSingle();
  if (!order) notFound();
  const [itemsRes, checkRes, docsRes, logsRes, plansRes, settingRes] = await Promise.all([
    allRows(supabase.from("v_dispatch_items").select("*").eq("dispatch_order_id", id).order("line_no").order("id")),
    supabase.rpc("dispatch_stock_check", { p_dispatch_order_id: id }),
    allRows(supabase.from("dispatch_documents").select("*").eq("dispatch_order_id", id).order("uploaded_at").order("id")),
    allRows(supabase.from("dispatch_status_logs").select("*").eq("entity_type", "dispatch_order").eq("entity_id", id).order("changed_at", { ascending: false }).order("id")),
    allRows(supabase.from("v_loading_plan_items").select("*").eq("dispatch_order_id", id).order("id")),
    supabase.from("application_settings").select("value").eq("key", "dispatch.required_documents").is("plant_id", null).maybeSingle(),
  ]);
  const plans = (plansRes.data ?? []) as PlanItemRow[];
  const sessionIds = [...new Set(plans.map((p) => p.loading_session_id))];
  const sessionsRes = sessionIds.length ? await allRows(supabase.from("v_loading_sessions").select("*").in("id", sessionIds).order("id")) : { data: [] };
  return (
    <DispatchOrderDetail
      order={order as DispatchOrderRow} items={(itemsRes.data ?? []) as DispatchItemRow[]} check={(checkRes.data ?? []) as StockCheckRow[]}
      docs={(docsRes.data ?? []) as DispatchDocRow[]} logs={(logsRes.data ?? []) as LogRow[]} plans={plans}
      sessions={(sessionsRes.data ?? []) as import("@/lib/fg/types").LoadingSessionRow[]}
      required={(Array.isArray(settingRes.data?.value) ? settingRes.data?.value : ["delivery_challan"]) as DocType[]}
      perms={{ entry: ctx.can("dispatch.entry"), approve: ctx.can("dispatch.approve") }} />
  );
}
