import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { JobRow, OrderItemRow } from "@/lib/planning/types";
import { formatDate, formatNumber } from "@/lib/utils";
import { CreateJobsForm } from "./create-jobs-form";

export const metadata: Metadata = { title: "Create Production Jobs" };

export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ item?: string; duplicate?: string }> }) {
  const ctx = await requirePermission("planning.manage");
  const { item: itemId, duplicate } = await searchParams;
  const supabase = await createClient();

  const source = duplicate
    ? ((await supabase.from("v_production_jobs").select("*").eq("id", duplicate).maybeSingle()).data as JobRow | null)
    : null;

  // Duplicate without a target item: pick an open order item for the same product
  if (!itemId) {
    if (!source) notFound();
    let q = supabase.from("v_order_items").select("*");
    q = source.product_id ? q.eq("product_id", source.product_id) : q.eq("customer_id", source.customer_id).eq("item_type", "sheet");
    const { data } = await q
      .eq("status", "open")
      .in("order_status", ["confirmed", "in_production", "partially_completed"])
      .order("created_at", { ascending: false });
    const candidates = (data ?? []) as OrderItemRow[];
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader eyebrow={`Duplicate ${source.job_number}`} title="Choose the order for the repeat job"
          description={source.product_id ? `The specification and route of ${source.job_number} (${source.product_code}) will be copied. A job must belong to a confirmed order item.` : `The route of ${source.job_number} will be copied; the new sheet keeps its own size and specification.`} />
        {candidates.length === 0 ? (
          <Card><CardContent className="text-sm text-muted-foreground">
            No confirmed order has an open {source.product_id ? `item for ${source.product_code}` : "custom sheet line for this customer"}. Create and confirm the repeat order first, then come back here.{" "}
            <Link className="text-primary hover:underline" href="/planning/orders/new">New order</Link>
          </CardContent></Card>
        ) : (
          <div className="space-y-2">
            {candidates.map((c) => (
              <Link key={c.id} href={`/planning/jobs/new?item=${c.id}&duplicate=${source.id}`}
                className="flex items-center justify-between gap-4 rounded-lg border bg-card p-4 hover:border-primary hover:shadow-sm">
                <div>
                  <div className="font-medium">{c.order_number} · item {c.line_no} <span className="text-muted-foreground">· PO {c.customer_po_number}</span></div>
                  <div className="text-xs text-muted-foreground">{c.customer_name} · delivery {formatDate(c.delivery_date)}</div>
                </div>
                <div className="text-right text-sm">
                  <div className="font-semibold tabular-nums">{formatNumber(c.remaining_quantity, 0)}</div>
                  <div className="text-xs text-muted-foreground">remaining</div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  const { data: item } = await supabase.from("v_order_items").select("*").eq("id", itemId).maybeSingle();
  if (!item) notFound();
  const it = item as OrderItemRow;

  let prevQ = supabase.from("v_production_jobs").select("id, job_number, customer_name, route_summary, created_at");
  prevQ = it.product_id ? prevQ.eq("product_id", it.product_id) : prevQ.eq("customer_id", it.customer_id).eq("item_type", "sheet");
  const { data: previous } = await prevQ
    .neq("status", "cancelled")
    .gt("operation_count", 0)
    .order("created_at", { ascending: false })
    .limit(20);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader eyebrow={`${it.order_number} · item ${it.line_no}`} title="Create production jobs"
        description="Split the order quantity into one or more jobs. Each job keeps a frozen copy of the specification." />
      <CreateJobsForm
        item={it}
        sourceJob={source ? { id: source.id, job_number: source.job_number, route_summary: source.route_summary } : null}
        previousJobs={(previous ?? []) as { id: string; job_number: string; customer_name: string; route_summary: string | null }[]}
        canApprove={ctx.can("orders.approve")}
      />
    </div>
  );
}
