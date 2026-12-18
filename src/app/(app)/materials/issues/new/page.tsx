import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate } from "@/lib/purchase/meta";
import { IssueWorkbench } from "./issue-workbench";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Issue material" };
const RELEASED = ["planned", "partially_started", "in_production", "on_hold"];

export default async function NewIssuePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["materials.issue"]);
  const sp = await searchParams;
  const supabase = await createClient();
  if (!sp.job) {
    const { data } = await supabase.from("v_production_jobs").select("id, job_number, customer_name, product_name, planned_quantity, status, schedule_start").in("status", RELEASED).order("schedule_start", { ascending: true, nullsFirst: false }).limit(200);
    return (
      <div className="mx-auto max-w-[1100px]">
        <PageHeader eyebrow="Inventory" title="Issue material to production" description="Choose the released production job. Draft jobs and jobs not yet planned cannot receive material." />
        <div className="divide-y rounded-lg border bg-card">
          {(data ?? []).map((j) => (
            <Link key={j.id} href={`/materials/issues/new?job=${j.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-muted/50">
              <span><span className="font-medium text-primary">{j.job_number}</span> · {j.customer_name} · {j.product_name}</span>
              <span className="text-sm text-muted-foreground">{Number(j.planned_quantity).toLocaleString("en-IN")} pcs · {String(j.status).replace(/_/g, " ")}{j.schedule_start ? ` · starts ${istDate(j.schedule_start)}` : ""}</span>
            </Link>))}
          {!data?.length && <p className="px-4 py-10 text-center text-sm text-muted-foreground">No released production jobs.</p>}
        </div>
      </div>
    );
  }
  const [req, { data: job }, { data: ops }, { data: cons }, { data: machines }] = await Promise.all([
    supabase.rpc("job_material_requirement", { p_job_id: sp.job }),
    supabase.from("v_production_jobs").select("id, job_number, customer_name, product_name, planned_quantity, status").eq("id", sp.job).maybeSingle(),
    allRows(supabase.from("v_job_operations").select("id, operation_sequence, process_name, machine_id, machine_name").eq("production_job_id", sp.job).order("operation_sequence").order("id")),
    allRows(supabase.from("v_material_lots").select("id, lot_number, material_code, material_name, category_name, batch_number, attributes, available, unit_code, location_code, received_date").eq("is_paper", false).gt("available", 0).order("received_date").order("id")),
    supabase.from("machines").select("id, machine_name").eq("is_active", true).order("machine_name"),
  ]);
  if (req.error || !job) return <p className="p-6 text-sm">{req.error?.message ?? "Job not found."}</p>;
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Issue material" title={`${job.job_number} · ${job.customer_name}`}
        description={`${job.product_name} · ${Number(job.planned_quantity).toLocaleString("en-IN")} pcs · ${String(job.status).replace(/_/g, " ")}. Reserve reels to keep them for this job (stock is not reduced); issue to hand them over (stock is reduced).`}
        actions={<Link href="/materials/issues/new" className="text-sm text-primary hover:underline">Other job</Link>} />
      <IssueWorkbench jobId={job.id} req={req.data as never}
        operations={(ops ?? []).map((o) => ({ value: o.id, label: `${o.operation_sequence}. ${o.process_name}${o.machine_name ? ` (${o.machine_name})` : ""}`, machine_id: o.machine_id as string | null }))}
        machines={(machines ?? []).map((m) => ({ value: m.id, label: m.machine_name }))}
        consumables={(cons ?? []).map((c) => ({ id: c.id, label: `${c.material_name} · ${c.lot_number}${c.batch_number ? ` · batch ${c.batch_number}` : ""}`, available: Number(c.available), unit: c.unit_code ?? "" }))} />
    </div>
  );
}
