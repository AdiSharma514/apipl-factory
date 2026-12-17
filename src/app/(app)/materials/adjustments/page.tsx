import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { CommandButton } from "@/components/purchase/command-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { adjustmentStatus, istDateTime, qty } from "@/lib/purchase/meta";
import { decideStockAdjustment } from "../../purchase/actions";

export const metadata: Metadata = { title: "Stock adjustments" };

export default async function AdjustmentsPage() {
  const ctx = await requireAny(["materials.manage", "materials.approve"]);
  const supabase = await createClient();
  const { data } = await supabase.from("v_stock_adjustments").select("*").order("requested_at", { ascending: false }).limit(500);
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Inventory" title="Stock adjustments"
        description="Physical count differences, damage found in the store, weighbridge corrections. Requested from a reel's page with a reason; stock changes only when an authorised user approves." />
      <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1000px] text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Number</th><th className="font-medium">Requested</th><th className="font-medium">Reel / lot</th>
          <th className="text-right font-medium">Adjustment</th><th className="font-medium">Reason</th><th className="font-medium">Status</th><th className="font-medium">Decision</th><th className="px-3" /></tr></thead>
        <tbody>{(data ?? []).map((a) => (
          <tr key={a.id} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{a.adjustment_number}</td>
            <td className="text-xs">{istDateTime(a.requested_at)}<div className="text-muted-foreground">{a.requested_by_name}</div></td>
            <td><Link className="text-primary hover:underline" href={`/materials/reels/${a.lot_id}`}>{a.lot_number}</Link><div className="text-xs text-muted-foreground">{a.material_name}</div></td>
            <td className={`text-right font-medium tabular-nums ${Number(a.quantity) < 0 ? "text-breakdown" : "text-running"}`}>{Number(a.quantity) > 0 ? "+" : ""}{qty(a.quantity, a.unit_code)}</td>
            <td className="max-w-[300px] text-xs">{a.reason}</td><td><StatusPill meta={adjustmentStatus} status={a.status} /></td>
            <td className="text-xs">{a.decided_at ? `${a.decided_by_name ?? ""} · ${istDateTime(a.decided_at)}` : ""}{a.decision_remarks ? <div className="text-muted-foreground">{a.decision_remarks}</div> : null}</td>
            <td className="px-3 text-right whitespace-nowrap">{a.status === "pending" && ctx.can("materials.approve") && <>
              <CommandButton label="Approve" variant="default" run={decideStockAdjustment.bind(null, a.id, true)} reason={{ label: "Remarks (optional)" }} success="Adjustment posted" />
              <CommandButton label="Reject" variant="ghost" run={decideStockAdjustment.bind(null, a.id, false)} reason={{ label: "Reason", required: true }} success="Adjustment rejected" /></>}</td></tr>))}
          {!data?.length && <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">No adjustments. To request one, open the reel / lot and choose “Request adjustment”.</td></tr>}</tbody></table></div>
    </div>
  );
}
