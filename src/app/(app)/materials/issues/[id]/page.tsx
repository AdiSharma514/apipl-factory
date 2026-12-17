import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { Facts } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { layerNames } from "@/lib/analytics/meta";
import { istDateTime, qty } from "@/lib/purchase/meta";
import { confirmIssueReceipt } from "../../../purchase/actions";
import { ReturnForm } from "./return-form";

export const metadata: Metadata = { title: "Material issue" };

export default async function IssuePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["materials.issue", "materials.confirm", "materials.view"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: i }, { data: lines }, { data: rets }] = await Promise.all([
    supabase.from("v_material_issues").select("*").eq("id", id).maybeSingle(),
    supabase.from("v_material_issue_items").select("*").eq("issue_id", id).order("line_no"),
    supabase.from("v_material_returns").select("*").eq("issue_id", id).order("return_date"),
  ]);
  if (!i) notFound();
  const ln = lines ?? [];
  const canRecord = ctx.can("materials.issue") || ctx.can("materials.confirm");
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Material issue" title={i.issue_number}
        actions={!i.received_confirmed_at && canRecord && <CommandButton label="Confirm received on the floor" variant="default" run={confirmIssueReceipt.bind(null, i.id)} success="Receipt confirmed" />} />
      <Panel title={`Job ${i.job_number ?? "—"}${i.customer_name ? ` · ${i.customer_name}` : ""}`}>
        <Facts items={[["Issued", istDateTime(i.issue_date)], ["Issued by", i.issued_by_name], ["Operation", i.process_name ? `${i.operation_sequence}. ${i.process_name}` : null], ["Machine", i.machine_name],
          ["Received by", i.received_by_name], ["Confirmed", i.received_confirmed_at ? `${i.confirmed_by_name ?? ""} · ${istDateTime(i.received_confirmed_at)}` : "Not yet"], ["Remarks", i.remarks]]} />
      </Panel>
      <Panel title="Lines" description="Open = issued and not yet consumed, wasted or returned.">
        <div className="overflow-x-auto"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1000px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">#</th><th className="font-medium">Reel / lot</th><th className="font-medium">Material</th><th className="font-medium">Layer</th>
            <th className="text-right font-medium">Issued</th><th className="text-right font-medium">Consumed</th><th className="text-right font-medium">Wastage</th><th className="text-right font-medium">Damaged</th>
            <th className="text-right font-medium">Returned</th><th className="text-right font-medium">Open</th></tr></thead>
          <tbody>{ln.map((l) => (
            <tr key={l.id} className="border-b last:border-0"><td className="py-1.5 text-xs text-muted-foreground">{l.line_no}</td>
              <td className="font-medium"><Link className="text-primary hover:underline" href={`/materials/reels/${l.lot_id}`}>{l.lot_number}</Link></td>
              <td className="text-xs">{l.material_name}{l.gsm ? ` · ${Number(l.gsm)} GSM` : ""}{l.reel_size_mm ? ` · ${Number(l.reel_size_mm)} mm` : ""}</td>
              <td className="text-xs">{l.layer_position ? layerNames[l.layer_position] : ""}</td><td className="text-right tabular-nums">{qty(l.quantity, l.unit_code)}</td>
              <td className="text-right tabular-nums">{qty(l.consumed_qty)}</td><td className="text-right tabular-nums">{qty(l.wastage_qty)}</td><td className="text-right tabular-nums">{qty(l.damaged_qty)}</td>
              <td className="text-right tabular-nums">{qty(l.returned_qty)}</td><td className="text-right font-medium tabular-nums">{qty(l.open_qty)}</td></tr>))}</tbody></table></div>
      </Panel>
      {canRecord && ln.some((l) => Number(l.open_qty) > 0) && (
        <Panel title="Record consumption, wastage and returns" description="Consumed = went into boxes. Wastage = process waste (trim, set-up). Damaged = spoiled / rejected material. Returned = unused, goes back into store stock.">
          <ReturnForm issueId={i.id} lines={ln.filter((l) => Number(l.open_qty) > 0).map((l) => ({ id: l.id, label: `${l.lot_number} · ${l.material_name}${l.layer_position ? ` · ${layerNames[l.layer_position]}` : ""}`, open: Number(l.open_qty), unit: l.unit_code ?? "" }))} />
        </Panel>
      )}
      {(rets ?? []).length > 0 && <Panel title="Recorded">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">Number</th><th className="font-medium">Date / time</th><th className="text-right font-medium">Consumed</th><th className="text-right font-medium">Wastage</th><th className="text-right font-medium">Damaged</th><th className="text-right font-medium">Returned</th><th className="font-medium">By</th><th className="font-medium">Remarks</th></tr></thead>
          <tbody>{(rets ?? []).map((r) => (
            <tr key={r.id} className="border-b last:border-0"><td className="py-1.5">{r.return_number}</td><td className="text-xs">{istDateTime(r.return_date)}</td><td className="text-right tabular-nums">{qty(r.consumed_qty)}</td>
              <td className="text-right tabular-nums">{qty(r.wastage_qty)}</td><td className="text-right tabular-nums">{qty(r.damaged_qty)}</td><td className="text-right tabular-nums">{qty(r.returned_qty)}</td>
              <td className="text-xs">{r.recorded_by_name}</td><td className="text-xs">{r.remarks ?? ""}</td></tr>))}</tbody></table>
      </Panel>}
    </div>
  );
}
