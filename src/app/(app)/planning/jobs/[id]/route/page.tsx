import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadMachines, loadOperators } from "@/lib/planning/queries";
import type { JobOperationRow, JobRow } from "@/lib/planning/types";
import { formatNumber } from "@/lib/utils";
import { RouteBuilder } from "./route-builder";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Route Builder" };

export default async function RouteBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("planning.manage");
  const supabase = await createClient();
  const [{ data: job }, { data: ops }, { data: processes }, machines, operators] = await Promise.all([
    supabase.from("v_production_jobs").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_job_operations").select("*").eq("production_job_id", id).neq("status", "cancelled").order("operation_sequence").order("id")),
    supabase.from("processes").select("id, process_code, process_name, sequence_no").eq("is_active", true).order("sequence_no"),
    loadMachines(supabase),
    loadOperators(supabase),
  ]);
  if (!job) notFound();
  const j = job as JobRow;
  if (["completed", "cancelled"].includes(j.status)) redirect(`/planning/jobs/${id}`);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow={`${j.job_number} · ${j.customer_name}`}
        title="Production route builder"
        description={`${j.product_name} · ${formatNumber(j.planned_quantity, 0)} ${j.unit_code ?? ""}. Add processes from the Process Master, drag to reorder, then assign machines.`}
      />
      <RouteBuilder
        job={{ id: j.id, job_number: j.job_number, status: j.status, planned_quantity: Number(j.planned_quantity) }}
        operations={(ops ?? []) as JobOperationRow[]}
        processes={(processes ?? []) as { id: string; process_code: string; process_name: string }[]}
        machines={machines}
        operators={operators}
        canAllocate={ctx.can("machine_allocation.manage")}
        canApprove={ctx.can("planning.approve")}
      />
    </div>
  );
}
