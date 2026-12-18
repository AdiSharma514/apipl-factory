import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { TransferRow, WipRow } from "@/lib/production/types";
import type { RouteStep } from "@/components/production/transfer-dialog";
import { WipView } from "./wip-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Work in progress" };

export default async function WipPage() {
  const ctx = await requirePermission("wip.view");
  const supabase = await createClient();
  const [wipRes, transfersRes] = await Promise.all([
    allRows(supabase.from("v_wip_balances").select("*").or("input_balance.gt.0,output_balance.gt.0").order("job_number").order("operation_sequence").order("job_operation_id"), 3000),
    supabase.from("v_job_operation_transfers").select("*").order("transferred_at", { ascending: false }).limit(60),
  ]);
  const rows = (wipRes.data ?? []) as WipRow[];
  const jobIds = [...new Set(rows.map((r) => r.production_job_id))];
  const routeRes = jobIds.length
    ? await allRows(supabase.from("v_job_operations").select("id, production_job_id, operation_sequence, process_name, is_mandatory, status, input_source").in("production_job_id", jobIds).neq("status", "cancelled").order("id"))
    : { data: [] };
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Work in progress" title="WIP by process"
        description="Material between processes, from the WIP ledger. 'Waiting' has arrived at a process but is not processed yet; 'Ready to move' is accepted output not yet transferred. Rejected quantity never becomes WIP." />
      <WipView rows={rows} transfers={(transfersRes.data ?? []) as TransferRow[]}
        routes={(routeRes.data ?? []) as (RouteStep & { production_job_id: string })[]}
        perms={{ manage: ctx.can("wip.manage"), approve: ctx.can("production.approve") }} />
    </div>
  );
}
