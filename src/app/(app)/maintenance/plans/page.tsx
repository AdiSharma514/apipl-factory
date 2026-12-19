import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { ActiveBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate } from "@/lib/purchase/meta";
import { frequency, hours } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Preventive maintenance plans" };

export default async function PlansPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const sp = await searchParams;
  const supabase = await createClient();
  let q = supabase.from("v_maintenance_plans").select("*").order("machine_name").order("activity");
  if (sp.machine) q = q.eq("machine_id", sp.machine);
  const { data } = await q;
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Maintenance" title="Preventive maintenance plans" description="Daily to annual, or every N running hours. Work orders are generated automatically for plans falling due."
        actions={ctx.can("maintenance.manage") && <Button asChild><Link href="/maintenance/plans/new"><Plus /> New plan</Link></Button>} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1050px] text-sm">
          <thead><tr><th className="px-3">Plan</th><th>Machine</th><th>Activity</th><th>Frequency</th><th>Next due</th><th>Last done</th><th>Responsible</th><th className="text-right">Checklist</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((p) => (
            <tr key={p.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium">{ctx.can("maintenance.manage") ? <Link className="text-primary hover:underline" href={`/maintenance/plans/${p.id}`}>{p.plan_number}</Link> : p.plan_number}</td>
              <td>{p.machine_name}</td><td>{p.activity}</td>
              <td>{p.frequency === "running_hours" ? `Every ${p.running_hours_interval} running h` : frequency(p.frequency)}</td>
              <td className={p.is_overdue ? "font-medium text-destructive" : ""}>{p.frequency === "running_hours" ? `${hours(p.running_hours_since)} run of ${p.running_hours_interval}` : istDate(p.next_due_date)}</td>
              <td>{p.last_done_at ? istDate(p.last_done_at) : "—"}</td><td>{p.responsible_name ?? "—"}</td>
              <td className="text-right tabular-nums">{(p.checklist as unknown[]).length}</td><td><ActiveBadge active={p.is_active} /></td></tr>))}
            {!data?.length && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">No preventive maintenance plans yet.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
