import type { Metadata } from "next";
import Link from "next/link";
import { Wrench } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDate } from "@/lib/purchase/meta";
import { woPriority, woSource, woStatus } from "@/lib/quality/meta";
import { generatePmWorkOrders } from "../actions";

export const metadata: Metadata = { title: "Work orders" };
const tabs = [{ id: "open", label: "Open" }, { id: "mine", label: "Assigned to me" }, { id: "pm", label: "Preventive" }, { id: "overdue", label: "Overdue" },
  { id: "completed", label: "Completed (to close)" }, { id: "all", label: "All" }];

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : ctx.can("maintenance.manage") ? "open" : "mine";
  const supabase = await createClient();
  let q = supabase.from("v_maintenance_work_orders").select("*").order("created_at", { ascending: false }).limit(500);
  const open = ["open", "assigned", "in_progress", "on_hold"];
  if (tab === "open") q = q.in("status", open);
  if (tab === "mine") q = q.eq("assigned_to", ctx.userId).in("status", open);
  if (tab === "pm") q = q.eq("source", "preventive").in("status", open);
  if (tab === "overdue") q = q.eq("is_overdue", true);
  if (tab === "completed") q = q.eq("status", "completed");
  if (sp.machine) q = q.eq("machine_id", sp.machine);
  const { data } = await q;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Maintenance" title="Work orders" description="Preventive work orders are generated from the maintenance plans (one per plan and due date); breakdown work orders come from the breakdown; anyone on the floor can request work."
        actions={<>{ctx.can("maintenance.request") && <Button asChild variant="outline"><Link href="/maintenance/report?kind=request"><Wrench /> Request maintenance</Link></Button>}
          {ctx.can("maintenance.manage") && <CommandButton label="Generate due PM work orders" run={generatePmWorkOrders} success="Preventive work orders are up to date" />}</>} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/maintenance/work-orders?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1150px] text-sm">
          <thead><tr><th className="px-3">Work order</th><th>Machine</th><th>Type</th><th>Description</th><th>Priority</th><th>Due / planned</th><th>Technician</th>
            <th className="text-right">Checklist</th><th className="text-right">Cost</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((w) => (
            <tr key={w.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/maintenance/work-orders/${w.id}`}>{w.work_order_number}</Link></td>
              <td>{w.machine_name}</td><td className="text-xs">{woSource[w.source]}{w.plan_number ? <div className="text-muted-foreground">{w.plan_number}</div> : null}</td>
              <td className="max-w-80">{w.description}</td><td><StatusPill meta={woPriority} status={w.priority} /></td>
              <td className={w.is_overdue ? "font-medium text-destructive" : ""}>{w.due_date ? istDate(w.due_date) : w.planned_end ? istDate(w.planned_end) : "—"}</td>
              <td>{w.assigned_to_name ?? "—"}</td><td className="text-right tabular-nums">{w.checklist_total ? `${w.checklist_done}/${w.checklist_total}` : "—"}</td>
              <td className="text-right tabular-nums">{Number(w.total_cost) ? inr(w.total_cost, 0) : "—"}</td><td><StatusPill meta={woStatus} status={w.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={10} className="py-10 text-center text-muted-foreground">No work orders here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
