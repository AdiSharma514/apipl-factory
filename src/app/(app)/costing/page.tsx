import type { Metadata } from "next";
import Link from "next/link";
import { Receipt, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, Note, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { fmtInr } from "@/lib/analytics/meta";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Manufacturing costing" };
type J = {
  production_job_id: string; job_number: string; job_status: string; customer_name: string; product_code: string; product_name: string; planned_quantity: number;
  estimated_total: number | null; estimated_per_box: number | null; estimate_version: number | null; estimate_complete: boolean | null;
  actual_total: number | null; actual_per_box: number | null; actual_quantity: number | null; actual_version: number | null; actual_complete: boolean | null; actual_status: string | null;
  actual_missing_count: number | null; cost_variance: number | null; cost_variance_pct: number | null; material_variance: number | null; conversion_variance: number | null;
  overhead_variance: number | null; pending_adjustments: number;
};

export default async function CostingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["costing.view"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const [jobs, exp] = await Promise.all([
    allRows(supabase.from("v_job_costing").select("*").order("job_number", { ascending: false }).order("production_job_id"), 3000),
    supabase.from("expense_entries").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);
  const rows = (jobs.data ?? []) as J[];
  const show = sp.show ?? "costed";
  const list = rows.filter((r) => show === "all" || (show === "costed" ? r.estimate_version || r.actual_version : show === "overrun" ? (r.cost_variance_pct ?? 0) > 0 : !r.estimate_version));
  const actual = rows.filter((r) => r.actual_per_box !== null);
  const pendingAdj = rows.reduce((s, r) => s + Number(r.pending_adjustments), 0);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Confidential" title="Manufacturing costing" description="Estimated and actual cost per job. Every calculation is a new version with its inputs kept; actual cost never borrows estimated figures."
        actions={<>
          <Button variant="outline" asChild><Link href="/costing/expenses"><Receipt /> Expenses{exp.count ? ` (${exp.count} to approve)` : ""}</Link></Button>
          <Button variant="outline" asChild><Link href="/costing/setup"><Settings2 /> Cost heads, rates & formulas</Link></Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">
        <KpiCard label="Jobs with an estimate" value={rows.filter((r) => r.estimate_version).length} />
        <KpiCard label="Jobs with actual cost" value={actual.length} sub={`${actual.filter((r) => !r.actual_complete).length} with missing inputs`} />
        <KpiCard label="Actual above estimate" value={actual.filter((r) => (r.cost_variance_pct ?? 0) > 0).length} tone={actual.some((r) => (r.cost_variance_pct ?? 0) > 0) ? "warn" : "good"} href="/costing?show=overrun" />
        <KpiCard label="Average actual cost / box" value={actual.length ? fmtInr(actual.reduce((s, r) => s + Number(r.actual_total), 0) / actual.reduce((s, r) => s + Number(r.actual_quantity), 0), 3) : "—"} hint="Total actual cost ÷ total accepted finished quantity (FG received)" />
        <KpiCard label="Approvals pending" value={(exp.count ?? 0) + pendingAdj} sub={`${exp.count ?? 0} expense(s), ${pendingAdj} adjustment(s)`} tone={(exp.count ?? 0) + pendingAdj ? "warn" : "neutral"} href="/costing/expenses" />
      </div>
      <Panel title="Jobs" actions={<div className="flex gap-1">{[["costed", "Costed"], ["overrun", "Above estimate"], ["none", "Not estimated"], ["all", "All jobs"]].map(([k, l]) => (
        <Link key={k} href={`/costing?show=${k}`} className={k === show ? "rounded bg-navy-900 px-2 py-0.5 text-white" : "rounded bg-muted px-2 py-0.5 hover:bg-accent"}>{l}</Link>))}</div>}>
        <AnalyticsTable initialSort={{ key: "job", dir: "desc" }} rowTone="over"
          cols={[{ key: "job", label: "Job", link: "href" }, { key: "customer", label: "Customer" }, { key: "product", label: "Product" }, { key: "status", label: "Job status" },
            { key: "est_box", label: "Estimated / box", type: "inr", decimals: 3 }, { key: "act_box", label: "Actual / box", type: "inr", decimals: 3 },
            { key: "act_qty", label: "Accepted qty", type: "number" }, { key: "var", label: "Cost variance", type: "inr", help: "(actual − estimate) per box × accepted quantity" },
            { key: "var_pct", label: "Variance %", type: "percent" }, { key: "mat", label: "Material var.", type: "inr", decimals: 0 }, { key: "conv", label: "Conversion var.", type: "inr", decimals: 0 },
            { key: "oh", label: "Overhead var.", type: "inr", decimals: 0 }, { key: "state", label: "Actual" }]}
          rows={list.map((r) => ({ job: r.job_number, href: `/costing/jobs/${r.production_job_id}`, customer: r.customer_name, product: r.product_name ?? r.product_code ?? "Custom sheet",
            status: r.job_status.replace(/_/g, " "), est_box: r.estimated_per_box, act_box: r.actual_per_box, act_qty: r.actual_quantity, var: r.cost_variance, var_pct: r.cost_variance_pct,
            mat: r.material_variance, conv: r.conversion_variance, oh: r.overhead_variance,
            state: !r.actual_version ? "" : `${r.actual_status === "final" ? "Final" : "Calculated"}${r.actual_complete ? "" : ` · ${r.actual_missing_count} missing`}`,
            over: (r.cost_variance_pct ?? 0) > 0 }))} />
        <Note>Cost per box uses accepted finished quantity (FG received), not gross production. {ctx.can("costing.manage") ? "Open a job to calculate or recalculate its cost." : ""}</Note>
      </Panel>
    </div>
  );
}
