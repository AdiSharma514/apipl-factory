import type { Metadata } from "next";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { KpiCard, Panel } from "@/components/analytics/ui";
import { FormButton } from "@/components/purchase/form-button";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { resultMeta } from "@/lib/quality/meta";
import { layerNames } from "@/lib/analytics/meta";
import { inr, istDate, istDateTime, qty, reelStatus } from "@/lib/purchase/meta";
import { correctReelNumber, requestStockAdjustment } from "../../../purchase/actions";
import { fmtWidth, paperKindName } from "@/lib/units";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Reel / lot" };

export default async function ReelPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["materials.view", "materials.manage", "materials.issue", "materials.confirm"]);
  const { id } = await params;
  const supabase = await createClient();
  const canQc = ctx.can("quality.view") || ctx.can("quality.inspect");
  const { data: qcs } = canQc ? await supabase.from("v_quality_inspections").select("id, inspection_number, inspection_date, stage, result, created_by_name, remarks").eq("lot_id", id).order("created_at", { ascending: false })
    : { data: [] as { id: string; inspection_number: string; inspection_date: string; stage: string; result: string; created_by_name: string; remarks: string | null }[] };
  const [{ data: r }, { data: ledger }, { data: issues }, { data: rsv }] = await Promise.all([
    supabase.from("v_material_lots").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_inventory_ledger").select("*").eq("lot_id", id).order("transaction_id").order("transaction_id")),
    allRows(supabase.from("v_material_issue_items").select("*").eq("lot_id", id).order("issue_date").order("id")),
    supabase.from("v_material_reservations").select("*").eq("lot_id", id).order("created_at"),
  ]);
  if (!r) notFound();
  const attrs = Object.entries((r.attributes ?? {}) as Record<string, unknown>).filter(([, v]) => v !== "" && v !== null);
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow={r.is_paper ? "Paper reel" : "Material lot"} title={r.lot_number}
        actions={<><Button asChild variant="outline"><Link href={`/materials/labels?ids=${r.id}`} target="_blank"><Printer /> {r.is_paper ? "Print sticker" : "Print label"}</Link></Button>
        {ctx.can("quality.inspect") && Number(r.stock_balance) > 0 && <Button asChild variant="outline"><Link href={`/quality/inspections/new?stage=${r.is_paper ? "incoming_paper" : "incoming_consumable"}&lot=${r.id}`}>QC inspection</Link></Button>}
        {ctx.isSuperAdmin && r.is_paper && <FormButton label="Correct reel number" variant="ghost" action={correctReelNumber} extra={{ lot_id: r.id }}
          description={`Use only when ${r.lot_number} was entered wrongly. The GRN and history follow the corrected number; the change is logged with your reason.`} success="Reel number corrected"
          fields={[{ name: "new_number", label: "Correct AP number", type: "text", required: true, help: "e.g. AP-33519 or 33519" }, { name: "reason", label: "Reason", type: "textarea", required: true }]} />}
        {ctx.can("materials.manage") && Number(r.stock_balance) > 0 && <FormButton label="Request adjustment" action={requestStockAdjustment} extra={{ lot_id: r.id }} idempotent
          description={`Stock now ${qty(r.stock_balance, r.unit_code)}. The adjustment is posted only after approval.`} success="Adjustment sent for approval"
          fields={[{ name: "quantity", label: "Adjustment (+ found / − short)", type: "number", required: true }, { name: "reason", label: "Reason", type: "textarea", required: true }]} />}</>} />
      {canQc && (qcs ?? []).length > 0 && <div className="flex flex-wrap gap-2 rounded-lg border bg-card px-4 py-2 text-sm"><span className="text-muted-foreground">Quality inspections:</span>
        {(qcs ?? []).map((q) => <Link key={q.id} className="text-primary hover:underline" href={`/quality/inspections/${q.id}`}>{q.inspection_number} ({istDate(q.inspection_date)}) · {resultMeta[q.result]?.label ?? q.result}</Link>)}</div>}
      <Panel title={r.material_name} actions={<StatusPill meta={reelStatus} status={r.status} />}>
        <Facts items={[["Paper type", r.paper_type ? `${paperKindName(r.paper_type)} (${r.paper_type})` : null], ["Mill reel no", r.supplier_reel_number], ["GSM", r.gsm ? Number(r.gsm) : null], ["BF", r.bf ? Number(r.bf) : null], ["Width", r.reel_size_mm ? fmtWidth(r.reel_size_mm) : null],
          ["Layer", r.paper_layer], ["Batch", r.batch_number], ...attrs.map(([k, v]) => [k.replace(/_/g, " "), String(v)] as [string, string]),
          ["Supplier", r.supplier_name], ["GRN", r.grn_id ? <Link key="g" className="text-primary hover:underline" href={`/purchase/grn/${r.grn_id}`}>{r.grn_number}</Link> : r.remarks],
          ["Invoice", r.invoice_number], ["Received", istDate(r.received_date)], ["Age", `${r.age_days} days`], ["Location", r.location_name],
          ["Gross / core", r.gross_weight ? `${qty(r.gross_weight)} / ${qty(r.core_weight)} kg` : null], ["Purchase rate", r.rate !== null ? inr(r.rate) : null], ["Hold / rejection", r.hold_reason]]} />
      </Panel>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <KpiCard label="Original" value={qty(r.received_quantity)} /><KpiCard label="Available" value={qty(r.available)} tone="good" />
        <KpiCard label="Reserved" value={qty(r.reserved_balance)} /><KpiCard label="Issued (on floor)" value={qty(r.floor_balance)} />
        <KpiCard label="Consumed" value={qty(r.consumed)} /><KpiCard label="Wasted" value={qty(r.wastage)} tone={Number(r.wastage) > 0 ? "warn" : "neutral"} />
      </div>
      <Panel title="Movement history" description="Every change to this reel, in order. Balance = weight in the store (incl. reserved).">
        <div className="overflow-x-auto"><table className="data-table min-w-[1000px] text-sm">
          <thead><tr><th>Date</th><th>Type</th><th>Document</th><th>Job</th>
            <th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Floor ±</th><th className="text-right">Balance</th>
            <th>User</th><th>Remarks</th></tr></thead>
          <tbody>{(ledger ?? []).map((t) => (
            <tr key={`${t.transaction_id}`} className="border-b last:border-0"><td className="py-1.5 text-xs">{istDateTime(t.txn_date)}</td><td>{t.transaction_type}</td>
              <td className="text-xs">{t.reference_document}</td><td className="text-xs">{t.job_number ?? ""}</td>
              <td className="text-right tabular-nums">{Number(t.qty_in) ? qty(t.qty_in) : ""}</td><td className="text-right tabular-nums">{Number(t.qty_out) ? qty(t.qty_out) : ""}</td>
              <td className="text-right tabular-nums text-muted-foreground">{Number(t.floor_change) ? qty(t.floor_change) : ""}</td><td className="text-right font-medium tabular-nums">{qty(t.balance_after)}</td>
              <td className="text-xs">{t.user_name}</td><td className="max-w-[240px] truncate text-xs" title={t.remarks ?? ""}>{t.remarks}</td></tr>))}</tbody></table></div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Issues & consumption">
          <table className="data-table text-sm"><thead><tr><th>Issue</th><th>Layer</th><th className="text-right">Issued</th><th className="text-right">Used</th><th className="text-right">Wasted</th><th className="text-right">Returned</th><th className="text-right">Open</th></tr></thead>
            <tbody>{(issues ?? []).map((i) => (
              <tr key={i.id} className="border-b last:border-0"><td className="py-1.5"><Link className="text-primary hover:underline" href={`/materials/issues/${i.issue_id}`}>{i.issue_number}</Link><div className="text-xs text-muted-foreground">{istDate(i.issue_date)}</div></td>
                <td className="text-xs">{i.layer_position ? layerNames[i.layer_position] : ""}</td><td className="text-right tabular-nums">{qty(i.quantity)}</td><td className="text-right tabular-nums">{qty(i.consumed_qty)}</td>
                <td className="text-right tabular-nums">{qty(Number(i.wastage_qty) + Number(i.damaged_qty))}</td><td className="text-right tabular-nums">{qty(i.returned_qty)}</td><td className="text-right font-medium tabular-nums">{qty(i.open_qty)}</td></tr>))}
              {!issues?.length && <tr><td colSpan={7} className="py-4 text-center text-xs text-muted-foreground">Not issued yet.</td></tr>}</tbody></table>
        </Panel>
        <Panel title="Reservations">
          <table className="data-table text-sm"><thead><tr><th>Number</th><th>Job</th><th className="text-right">Quantity</th><th className="text-right">Open</th><th>Status</th></tr></thead>
            <tbody>{(rsv ?? []).map((x) => (
              <tr key={x.id} className="border-b last:border-0"><td className="py-1.5">{x.reservation_number}<div className="text-xs text-muted-foreground">{istDateTime(x.created_at)} · {x.created_by_name}</div></td>
                <td><Link className="text-primary hover:underline" href={`/materials/issues/new?job=${x.production_job_id}`}>{x.job_number}</Link></td><td className="text-right tabular-nums">{qty(x.quantity)}</td>
                <td className="text-right tabular-nums">{qty(x.open_quantity)}</td><td className="text-xs">{x.status}{x.release_reason ? ` — ${x.release_reason}` : ""}</td></tr>))}
              {!rsv?.length && <tr><td colSpan={5} className="py-4 text-center text-xs text-muted-foreground">Never reserved.</td></tr>}</tbody></table>
        </Panel>
      </div>
    </div>
  );
}
