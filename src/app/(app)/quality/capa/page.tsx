import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate } from "@/lib/purchase/meta";
import { capaStatus } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "CAPA register" };
const tabs = [{ id: "open", label: "Open" }, { id: "overdue", label: "Overdue" }, { id: "verify", label: "To verify" }, { id: "all", label: "All" }];

export default async function CapaPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  let q = supabase.from("v_quality_capas").select("*").order("target_date").limit(1000);
  if (tab === "open") q = q.in("status", ["open", "in_progress", "not_effective"]);
  if (tab === "overdue") q = q.eq("is_overdue", true);
  if (tab === "verify") q = q.eq("status", "completed");
  const { data } = await q;
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Quality" title="CAPA register" description="Every corrective and preventive action with its owner, target date and effectiveness check. Open the NCR or complaint to work on it." />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/quality/capa?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1000px] text-sm">
          <thead><tr><th className="px-3">CAPA</th><th>For</th><th>Type</th><th>Action</th><th>Owner</th><th>Target</th><th className="text-right">Days left</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((c) => (
            <tr key={c.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium">{c.capa_number}</td>
              <td>{c.ncr_id ? <Link className="text-primary hover:underline" href={`/quality/ncr/${c.ncr_id}`}>{c.ncr_number}</Link> : <Link className="text-primary hover:underline" href={`/quality/complaints/${c.complaint_id}`}>{c.complaint_number}</Link>}</td>
              <td className="capitalize">{c.action_type}</td><td className="max-w-96">{c.action_description}{c.root_cause && <div className="text-[11px] text-muted-foreground">Root cause: {c.root_cause}</div>}</td>
              <td>{c.owner_name ?? "—"}</td><td>{istDate(c.target_date)}</td>
              <td className={`text-right tabular-nums ${c.is_overdue ? "font-medium text-destructive" : ""}`}>{c.days_left ?? "—"}</td>
              <td><StatusPill meta={capaStatus} status={c.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">No CAPA actions here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
