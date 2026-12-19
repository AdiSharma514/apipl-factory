import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, qty, todayIst } from "@/lib/purchase/meta";
import { resultMeta, stageLabel } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Inspections" };
const tabs = [{ id: "all", label: "All" }, { id: "incoming", label: "Incoming" }, { id: "process", label: "In-process" }, { id: "fg", label: "Finished goods" },
  { id: "approval", label: "Deviations to approve" }, { id: "failed", label: "Failed / hold / rework" }];

export default async function InspectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "all";
  const to = sp.to || todayIst();
  const from = sp.from || new Date(new Date(`${to}T12:00:00+05:30`).getTime() - 30 * 864e5).toISOString().slice(0, 10);
  const supabase = await createClient();
  let q = supabase.from("v_quality_inspections").select("id, inspection_number, inspection_date, stage, process_step, status, result, result_label, out_of_spec, lot_number, material_name, supplier_name, job_number, product_name, customer_name, machine_name, receipt_number, inspected_quantity, passed_quantity, rejected_quantity, rework_quantity, defects, ncr_number, created_by_name")
    .order("created_at", { ascending: false }).limit(500);
  if (tab !== "approval") q = q.gte("inspection_date", from).lte("inspection_date", to);
  if (tab === "incoming") q = q.in("stage", ["incoming_paper", "incoming_consumable"]);
  if (tab === "process") q = q.in("stage", ["corrugation", "printing", "conversion", "stitching", "pasting"]);
  if (tab === "fg") q = q.eq("stage", "finished_goods");
  if (tab === "approval") q = q.eq("status", "awaiting_approval");
  if (tab === "failed") q = q.in("result", ["rejected", "hold", "rework"]);
  if (sp.q) q = q.or(`inspection_number.ilike.%${sp.q.replace(/[,()%]/g, "")}%,lot_number.ilike.%${sp.q.replace(/[,()%]/g, "")}%,job_number.ilike.%${sp.q.replace(/[,()%]/g, "")}%`);
  const { data } = await q;
  const href = (id: string) => `/quality/inspections?tab=${id}&from=${from}&to=${to}`;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Quality" title="Inspections" description="Every inspection is permanent: values, limits and template are stored as they were at the time."
        actions={ctx.can("quality.inspect") && <Button asChild><Link href="/quality/inspections/new"><Plus /> New inspection</Link></Button>} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={href} />
      <form className="mb-3 flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="tab" value={tab} />
        <label className="space-y-1"><span className="text-xs text-muted-foreground">From</span><Input type="date" name="from" defaultValue={from} aria-label="From" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">To</span><Input type="date" name="to" defaultValue={to} aria-label="To" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Inspection, reel or job</span><Input name="q" defaultValue={sp.q ?? ""} aria-label="Search" placeholder="QI…, AP-…, JOB…" /></label>
        <Button variant="outline">Apply</Button>
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1150px] text-sm">
          <thead><tr><th className="px-3">Inspection</th><th>Date</th><th>Stage</th><th>Item</th><th>Supplier / customer</th><th>Machine</th>
            <th className="text-right">Inspected</th><th className="text-right">Passed</th><th className="text-right">Rej. / rework</th><th>Defects</th><th>Result</th><th>Inspector</th></tr></thead>
          <tbody>{(data ?? []).map((r) => (
            <tr key={r.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/quality/inspections/${r.id}`}>{r.inspection_number}</Link>
                {r.ncr_number && <div className="text-[11px] text-destructive">{r.ncr_number}</div>}</td>
              <td>{istDate(r.inspection_date)}</td>
              <td>{stageLabel(r.stage)}{r.process_step && <div className="text-[11px] text-muted-foreground">{r.process_step}</div>}</td>
              <td>{r.lot_number ?? r.receipt_number ?? r.job_number}<div className="text-[11px] text-muted-foreground">{r.material_name ?? r.product_name}{r.receipt_number && r.job_number ? ` · ${r.job_number}` : ""}</div></td>
              <td>{r.supplier_name ?? r.customer_name ?? "—"}</td><td>{r.machine_name ?? "—"}</td>
              <td className="text-right tabular-nums">{r.inspected_quantity !== null ? qty(r.inspected_quantity) : "—"}</td>
              <td className="text-right tabular-nums">{r.passed_quantity !== null ? qty(r.passed_quantity) : "—"}</td>
              <td className="text-right tabular-nums">{Number(r.rejected_quantity ?? 0) + Number(r.rework_quantity ?? 0) ? `${qty(r.rejected_quantity ?? 0)} / ${qty(r.rework_quantity ?? 0)}` : "—"}</td>
              <td className="max-w-48 text-xs">{r.defects ?? "—"}</td>
              <td><StatusPill meta={resultMeta} status={r.result} />{r.status === "awaiting_approval" && <div className="mt-0.5 text-[11px] text-pending">awaiting approval</div>}</td>
              <td className="text-xs">{r.created_by_name}</td></tr>))}
            {!data?.length && <tr><td colSpan={12} className="py-10 text-center text-muted-foreground">No inspections here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
