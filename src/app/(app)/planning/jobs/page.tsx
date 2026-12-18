import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { JobRow } from "@/lib/planning/types";
import { JobsView } from "./jobs-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Production Jobs" };

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ status?: string; customer?: string }> }) {
  await requirePermission("planning.view");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data, error } = await allRows(supabase
    .from("v_production_jobs")
    .select("id, job_number, sales_order_id, order_number, customer_po_number, customer_id, customer_name, customer_code, product_code, product_name, planned_quantity, unit_code, priority, status, delivery_date, expected_completion_at, planned_start_at, schedule_start, schedule_end, route_summary, operation_count, unassigned_mandatory_count, accepted_quantity, pending_quantity, is_delayed, is_overdue, created_at")
    .order("created_at", { ascending: false })
    .order("id"), 3000);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Production Planning"
        title="Production Jobs"
        description="Executable manufacturing requirements created from customer order items. Create jobs from a confirmed order."
      />
      {error ? (
        <div className="rounded-lg border border-breakdown/30 bg-breakdown-bg p-4 text-sm text-breakdown">Could not load jobs: {error.message}</div>
      ) : (
        <JobsView rows={(data ?? []) as unknown as JobRow[]} initialStatus={sp.status} initialCustomer={sp.customer} />
      )}
    </div>
  );
}
