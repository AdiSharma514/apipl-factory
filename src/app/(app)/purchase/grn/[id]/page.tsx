import type { Metadata } from "next";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtInches, fmtWidth } from "@/lib/units";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { InspectionForm } from "@/components/purchase/inspection-form";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { resultMeta } from "@/lib/quality/meta";
import { grnStatus, inr, istDate, istDateTime, qty, qualityStatus } from "@/lib/purchase/meta";
import { cancelGrn, receiveGrn } from "../../actions";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Goods receipt" };

export default async function GrnPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"]);
  const { id } = await params;
  const supabase = await createClient();
  const canQc = ctx.can("quality.view") || ctx.can("quality.inspect");
  const [{ data: g }, { data: items }, { data: reels }, { data: qcRows }] = await Promise.all([
    supabase.from("v_goods_receipts").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_grn_items").select("*").eq("grn_id", id).order("line_no").order("id")),
    allRows(supabase.from("v_grn_reels").select("*").eq("grn_id", id).order("reel_no").order("id")),
    canQc ? supabase.from("v_quality_inspections").select("id, lot_id, inspection_number, result").eq("grn_id", id).order("created_at") : Promise.resolve({ data: [] as { id: string; lot_id: string; inspection_number: string; result: string }[] }),
  ]);
  const qcByLot = new Map<string, { id: string; inspection_number: string; result: string }>();
  for (const q of qcRows ?? []) qcByLot.set(q.lot_id, q);
  if (!g) notFound();
  const rl = reels ?? [];
  const it = items ?? [];
  const inspected = ["accepted", "partially_accepted", "rejected"].includes(g.status);
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Goods receipt" title={g.grn_number}
        actions={<>
          {["accepted", "partially_accepted"].includes(g.status) && rl.length > 0 && <Button asChild variant="outline"><Link href={`/materials/labels?grn=${g.id}`} target="_blank"><Printer /> Reel stickers</Link></Button>}
          {ctx.can("grn.manage") && <>
          {g.status === "draft" && <CommandButton label="Mark received" variant="default" run={receiveGrn.bind(null, g.id)}  success="GRN received" />}
          {["draft", "received"].includes(g.status) && <CommandButton label="Cancel GRN" variant="ghost" run={cancelGrn.bind(null, g.id)} reason={{ label: "Reason", required: true }} success="GRN cancelled" />}
        </>}</>} />
      <Panel title={g.supplier_name} description={<>PO <Link className="text-primary hover:underline" href={`/purchase/orders/${g.po_id}`}>{g.po_number}</Link></>} actions={<StatusPill meta={grnStatus} status={g.status} />}>
        <Facts items={[["GRN date", istDate(g.grn_date)], ["Invoice", g.invoice_number], ["Invoice date", g.invoice_date ? istDate(g.invoice_date) : null], ["Vehicle", g.vehicle_number],
          ["Received by", g.received_by_name], ["Received at", g.received_at ? istDateTime(g.received_at) : null], ["Inspected by", g.inspected_by_name],
          ["Inspected at", g.inspected_at ? istDateTime(g.inspected_at) : null], ["Stock updated", g.stock_updated_at ? istDateTime(g.stock_updated_at) : null],
          ["Value (accepted, incl. GST)", g.invoice_value !== null ? inr(g.invoice_value) : null], ["Remarks", g.remarks], ["Inspection remarks", g.inspection_remarks], ["Cancelled", g.cancel_reason]]} />
      </Panel>
      <Panel title="Lines">
        <div className="overflow-x-auto"><table className="data-table min-w-[900px] text-sm">
          <thead><tr><th>#</th><th>Material</th><th>Batch</th><th>Location</th>
            <th className="text-right">PO qty</th><th className="text-right">Received</th><th className="text-right">Accepted</th><th className="text-right">Rejected</th>
            <th className="text-right">Rate</th><th>Rejection reason</th></tr></thead>
          <tbody>{it.map((i) => (
            <tr key={i.id} className="border-b last:border-0"><td className="py-1.5 text-xs text-muted-foreground">{i.line_no}</td><td>{i.material_name}</td>
              <td className="text-xs">{i.batch_number ?? ""}</td><td className="text-xs">{i.location_name ?? ""}</td><td className="text-right tabular-nums">{qty(i.po_quantity)}</td>
              <td className="text-right tabular-nums">{qty(i.received_qty, i.unit_code)}</td><td className="text-right tabular-nums">{i.accepted_qty !== null ? qty(i.accepted_qty) : "—"}</td>
              <td className="text-right tabular-nums">{i.rejected_qty !== null ? qty(i.rejected_qty) : "—"}</td><td className="text-right tabular-nums">{inr(i.rate)}</td>
              <td className="max-w-[260px] text-xs">{i.rejection_reason ?? ""}</td></tr>))}</tbody></table></div>
      </Panel>
      {g.status === "received" && ctx.can("grn.manage") ? (
        <Panel title="Quality inspection" description="Only accepted quantity goes into available inventory.">
          <InspectionForm grnId={g.id} reels={rl.map((r) => ({ id: r.id, reel_code: r.reel_code, supplier_reel_number: r.supplier_reel_number, material: r.material_name,
            spec: [`${Number(r.gsm)} GSM`, r.bf && `${Number(r.bf)} BF`, fmtWidth(r.reel_width_mm)].filter(Boolean).join(" · "), net: Number(r.net_weight) }))}
            items={it.filter((i) => !i.is_paper).map((i) => ({ id: i.id, material: i.material_name, received: Number(i.received_qty), unit: i.unit_code ?? "", batch: i.batch_number }))} />
        </Panel>
      ) : rl.length > 0 && (
        <Panel title={`Reels (${rl.length})`} description={g.status === "draft" ? "Reels without a typed AP number get the next number when the GRN is marked received." : undefined}>
          <div className="overflow-x-auto"><table className="data-table min-w-[1000px] text-sm">
            <thead><tr><th>AP no.</th><th>Mill reel</th><th>Material</th><th>Layer</th>
              <th className="text-right">GSM</th><th className="text-right">BF</th><th className="text-right">Width</th><th className="text-right">Gross</th>
              <th className="text-right">Core</th><th className="text-right">Net</th><th>Location</th><th>Quality</th>{canQc && <th>QC measurement</th>}</tr></thead>
            <tbody>{rl.map((r) => (
              <tr key={r.id} className="border-b last:border-0">
                <td className="py-1.5 font-medium">{r.lot_id ? <Link className="text-primary hover:underline" href={`/materials/reels/${r.lot_id}`}>{r.reel_code}</Link> : r.reel_code ?? <span className="text-muted-foreground">on receipt</span>}</td>
                <td className="text-xs">{r.supplier_reel_number ?? ""}</td><td className="text-xs">{r.material_name}</td><td className="text-xs">{r.paper_layer ?? ""}</td>
                <td className="text-right tabular-nums">{Number(r.gsm)}</td><td className="text-right tabular-nums">{r.bf ? Number(r.bf) : "—"}</td><td className="text-right tabular-nums">{fmtInches(r.reel_width_mm)}<div className="text-xs text-muted-foreground">{Math.round(Number(r.reel_width_mm))} mm</div></td>
                <td className="text-right tabular-nums">{qty(r.gross_weight)}</td><td className="text-right tabular-nums">{qty(r.core_weight)}</td><td className="text-right font-medium tabular-nums">{qty(r.net_weight)}</td>
                <td className="text-xs">{r.location_name ?? ""}</td><td><StatusPill meta={qualityStatus} status={r.quality_status} />{r.rejection_reason && <div className="text-xs text-muted-foreground">{r.rejection_reason}</div>}</td>
                {canQc && <td className="text-xs">{r.lot_id ? (qcByLot.get(r.lot_id)
                  ? <Link className="text-primary hover:underline" href={`/quality/inspections/${qcByLot.get(r.lot_id)!.id}`}>{qcByLot.get(r.lot_id)!.inspection_number} · {resultMeta[qcByLot.get(r.lot_id)!.result]?.label}</Link>
                  : ctx.can("quality.inspect") ? <Link className="text-primary hover:underline" href={`/quality/inspections/new?stage=incoming_paper&lot=${r.lot_id}`}>Inspect</Link> : "—") : "—"}</td>}</tr>))}</tbody></table></div>
          {inspected && <p className="mt-2 text-xs text-muted-foreground">Rejected reels are not in stock. Return them to the supplier against this GRN.</p>}
        </Panel>
      )}
    </div>
  );
}
