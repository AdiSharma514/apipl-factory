import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDateTime } from "@/lib/purchase/meta";
import { bdStatus, downtimeCategory, minutes, severityMeta } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Breakdowns" };
const tabs = [{ id: "open", label: "Open" }, { id: "resolved", label: "Resolved (to close)" }, { id: "all", label: "All" }];

export default async function BreakdownsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  let q = supabase.from("v_maintenance_breakdowns").select("*").order("reported_at", { ascending: false }).limit(500);
  if (tab === "open") q = q.not("status", "in", "(resolved,closed)");
  if (tab === "resolved") q = q.eq("status", "resolved");
  if (sp.machine) q = q.eq("machine_id", sp.machine);
  const { data } = await q;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Maintenance" title="Breakdowns" description="Reported → Assigned → Under repair → Trial run → Resolved → Closed. Downtime runs from the report until the machine is back."
        actions={(ctx.can("maintenance.request") || ctx.can("production.entry")) && <Button asChild variant="destructive"><Link href="/maintenance/report"><AlertTriangle /> Report breakdown</Link></Button>} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/maintenance/breakdowns?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1200px] text-sm">
          <thead><tr><th className="px-3">Breakdown</th><th>Machine</th><th>Reported</th><th>Problem</th><th>Category</th><th>Severity</th><th>Technician</th>
            <th className="text-right">Response</th><th className="text-right">Repair</th><th className="text-right">Downtime</th><th className="text-right">Cost</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((b) => (
            <tr key={b.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/maintenance/breakdowns/${b.id}`}>{b.breakdown_number}</Link></td>
              <td>{b.machine_name}</td><td className="text-xs">{istDateTime(b.reported_at)}<div className="text-muted-foreground">{b.reported_by_name}</div></td>
              <td className="max-w-72">{b.problem_description}</td><td>{downtimeCategory(b.category)}</td><td><StatusPill meta={severityMeta} status={b.severity} /></td>
              <td>{b.technician_name ?? "—"}</td>
              <td className="text-right tabular-nums">{b.response_minutes !== null ? minutes(b.response_minutes) : "—"}</td>
              <td className="text-right tabular-nums">{b.repair_minutes !== null ? minutes(b.repair_minutes) : "—"}</td>
              <td className="text-right tabular-nums">{minutes(b.downtime_minutes)}</td>
              <td className="text-right tabular-nums">{Number(b.total_cost) ? inr(b.total_cost, 0) : "—"}</td>
              <td><StatusPill meta={bdStatus} status={b.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={12} className="py-10 text-center text-muted-foreground">No breakdowns here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
