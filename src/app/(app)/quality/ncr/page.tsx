import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { LinkTabs } from "@/components/analytics/ui";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, qty } from "@/lib/purchase/meta";
import { defectCategories, ncrStatus } from "@/lib/quality/meta";
import { createNcr } from "../actions";

export const metadata: Metadata = { title: "Non-conformance reports" };
const tabs = [{ id: "open", label: "Open" }, { id: "overdue", label: "Overdue" }, { id: "closed", label: "Closed" }, { id: "all", label: "All" }];

export default async function NcrListPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  let q = supabase.from("v_quality_ncrs").select("*").order("created_at", { ascending: false }).limit(500);
  if (tab === "open") q = q.not("status", "in", "(closed,cancelled)");
  if (tab === "overdue") q = q.eq("is_overdue", true);
  if (tab === "closed") q = q.in("status", ["closed", "cancelled"]);
  const [{ data }, { data: people }] = await Promise.all([q, supabase.rpc("qm_people", { p_kind: "all" })]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Quality" title="Non-conformance reports (NCR)" description="Open → Investigation → Corrective action → Verification → Closed. Raised from failed inspections, complaints or by hand."
        actions={(ctx.can("quality.inspect") || ctx.can("quality.manage")) && <FormButton label="New NCR" variant="default" title="Raise an NCR" action={createNcr} success="NCR raised"
          fields={[{ name: "defect_category", label: "Defect category", type: "select", required: true, options: defectCategories.map((c) => ({ value: c, label: c })) },
            { name: "defect_description", label: "What is wrong", type: "textarea", required: true },
            { name: "department", label: "Department where found", type: "text" }, { name: "defective_quantity", label: "Defective quantity", type: "number", min: 0 },
            { name: "containment_action", label: "Immediate containment action", type: "textarea" },
            { name: "responsible_person_id", label: "Responsible person", type: "select", options: ((people ?? []) as { id: string; full_name: string }[]).map((p) => ({ value: p.id, label: p.full_name })) },
            { name: "target_closure_date", label: "Target closure date", type: "date" }]} />} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/quality/ncr?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1150px] text-sm">
          <thead><tr><th className="px-3">NCR</th><th>Date</th><th>Source</th><th>Defect</th><th>Item</th><th>Customer / supplier</th><th className="text-right">Qty</th>
            <th>Responsible</th><th>Target</th><th className="text-right">CAPA</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((n) => (
            <tr key={n.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/quality/ncr/${n.id}`}>{n.ncr_number}</Link></td>
              <td>{istDate(n.ncr_date)}</td><td className="text-xs">{n.inspection_number ?? n.complaint_number ?? "Manual"}</td>
              <td>{n.defect_category}<div className="max-w-64 truncate text-[11px] text-muted-foreground">{n.defect_description}</div></td>
              <td className="text-xs">{n.product_name ?? n.lot_number ?? n.job_number ?? "—"}</td><td className="text-xs">{n.customer_name ?? n.supplier_name ?? "—"}</td>
              <td className="text-right tabular-nums">{n.defective_quantity !== null ? qty(n.defective_quantity) : "—"}</td>
              <td className="text-xs">{n.responsible_person_name ?? n.responsible_department ?? "—"}</td>
              <td className={n.is_overdue ? "font-medium text-destructive" : ""}>{istDate(n.target_closure_date)}</td>
              <td className="text-right tabular-nums">{n.capa_count ? `${n.capa_count - n.capa_open}/${n.capa_count}` : "—"}</td>
              <td><StatusPill meta={ncrStatus} status={n.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={11} className="py-10 text-center text-muted-foreground">No NCRs here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
