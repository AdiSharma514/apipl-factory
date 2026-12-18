import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadCalcSettings } from "@/lib/corrugation/settings";
import { loadMachines, loadOperators } from "@/lib/planning/queries";
import { PlanReview, type DbItem, type DbSize } from "./plan-review";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Corrugation Plan" };

export default async function CorrugationPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("planning.view");
  const supabase = await createClient();
  const { data: plan } = await supabase.from("corrugation_plans").select("*").eq("id", id).maybeSingle();
  if (!plan) notFound();
  const { data: items } = await allRows(supabase.from("corrugation_plan_items").select("*").eq("plan_id", id).order("serial_no").order("id"));
  const itemIds = (items ?? []).map((i) => i.id as string);
  const [{ data: sizes }, settings, { data: customers }, { data: products }, { data: jobs }, machines, operators] = await Promise.all([
    itemIds.length ? supabase.from("corrugation_plan_sizes").select("*").in("item_id", itemIds).order("line_no") : Promise.resolve({ data: [] }),
    loadCalcSettings(supabase),
    allRows(supabase.from("customers").select("id, customer_code, customer_name, contact_person, mobile, gst_number").eq("is_active", true).order("customer_name").order("id")),
    allRows(supabase.from("products").select("id, product_code, product_name, customer_id, length, width, height, ply, product_type, dimension_unit, gsm_config").eq("is_active", true).order("product_name").order("id")),
    allRows(supabase.from("v_production_jobs").select("id, job_number, product_id, customer_id, planned_quantity, status, sales_order_id, order_number").order("job_number", { ascending: false }).order("id"), 2000),
    loadMachines(supabase),
    loadOperators(supabase),
  ]);

  const byItem = new Map<string, DbSize[]>();
  for (const s of (sizes ?? []) as DbSize[]) byItem.set(s.item_id, [...(byItem.get(s.item_id) ?? []), s]);
  const dbItems: DbItem[] = ((items ?? []) as Omit<DbItem, "sizes">[]).map((i) => ({ ...i, sizes: byItem.get(i.id) ?? [] }));

  let sourceUrl: string | null = null;
  if (plan.source_path) {
    try {
      const { data } = await supabase.storage.from("planning-documents").createSignedUrl(plan.source_path as string, 600);
      sourceUrl = data?.signedUrl ?? null;
    } catch {
      sourceUrl = null; // storage unavailable — the plan itself still opens
    }
  }

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Corrugation Plan" title={`${plan.plan_number} · ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${plan.plan_date}T00:00:00+05:30`))}`}
        description={plan.status === "draft" ? "Review the customer, product and job for every line, then apply the plan." : plan.status === "applied" ? "Applied — orders and jobs were created from this plan." : "Cancelled."} />
      <PlanReview
        plan={plan as never}
        items={dbItems}
        settings={settings}
        customers={(customers ?? []) as never}
        products={(products ?? []) as never}
        jobs={(jobs ?? []) as never}
        machines={machines}
        operators={operators}
        sourceUrl={sourceUrl}
        canManage={ctx.can("planning.manage")}
        canApply={ctx.can("planning.manage") && ctx.can("orders.manage") && ctx.can("orders.approve")}
        canSchedule={ctx.can("machine_allocation.manage")}
      />
    </div>
  );
}
