import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { ExcessButton } from "@/components/purchase/excess-button";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { grnStatus, inr, istDate, istDateTime, paperSpec, poStatus, qty } from "@/lib/purchase/meta";
import { poAction } from "../../actions";

export const metadata: Metadata = { title: "Purchase order" };

export default async function PoPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: po }, { data: items }, { data: grns }, { data: revs }] = await Promise.all([
    supabase.from("v_purchase_orders").select("*").eq("id", id).maybeSingle(),
    supabase.from("v_po_items").select("*").eq("po_id", id).order("line_no"),
    supabase.from("v_goods_receipts").select("*").eq("po_id", id).order("created_at"),
    supabase.from("purchase_order_revisions").select("*").eq("po_id", id).order("revision_no", { ascending: false }),
  ]);
  if (!po) notFound();
  const run = (a: string) => poAction.bind(null, po.id, a);
  const receiving = ["approved", "partially_received"].includes(po.status);
  const gst = Number(po.gst_total);
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow={`Purchase order${po.revision_no ? ` · revision ${po.revision_no}` : ""}`} title={po.po_number}
        actions={<>
          <Button asChild variant="outline" size="sm"><a href={`/purchase/orders/${po.id}/pdf`} target="_blank" rel="noreferrer"><Printer /> PDF</a></Button>
          {ctx.can("purchase.manage") && ["draft", "pending_approval", "approved", "partially_received"].includes(po.status) &&
            <Button asChild variant="outline" size="sm"><Link href={`/purchase/orders/${po.id}/edit`}>{receiving ? "Revise" : "Edit"}</Link></Button>}
          {po.status === "draft" && ctx.can("purchase.manage") && <CommandButton label="Submit for approval" variant="default" run={run("submit")} success="Sent for approval" />}
          {po.status === "pending_approval" && ctx.can("purchase.approve") && <>
            <CommandButton label="Approve" variant="default" run={run("approve")} reason={{ label: "Remarks (optional)" }} success="PO approved" />
            <CommandButton label="Send back" run={run("reject")} reason={{ label: "What needs to change?", required: true }} success="Sent back to draft" /></>}
          {receiving && ctx.can("grn.manage") && <Button asChild size="sm"><Link href={`/purchase/grn/new?po=${po.id}`}>Receive goods (GRN)</Link></Button>}
          {["approved", "partially_received", "fully_received"].includes(po.status) && ctx.can("purchase.approve") &&
            <CommandButton label="Close PO" run={run("close")} reason={{ label: "Reason (pending quantity will not be received)", required: true }} success="PO closed" />}
          {["draft", "pending_approval", "approved"].includes(po.status) && ctx.can("purchase.manage") && !Number(po.grn_count) &&
            <CommandButton label="Cancel PO" variant="ghost" run={run("cancel")} reason={{ label: "Reason", required: true }} success="PO cancelled" />}
        </>} />
      <Panel title={po.supplier_name} description={`${po.supplier_gstin ? `GSTIN ${po.supplier_gstin}` : "GSTIN not recorded"}${po.supplier_state ? ` · ${po.supplier_state}` : ""}`}
        actions={<StatusPill meta={poStatus} status={po.status} />}>
        <Facts items={[["PO date", istDate(po.po_date)], ["Expected delivery", po.expected_delivery_date ? istDate(po.expected_delivery_date) : "—"], ["Delivery location", po.delivery_location],
          ["Payment terms", po.payment_terms], ["GST", po.gst_mode === "intra" ? "CGST + SGST" : "IGST"], ["Created by", po.created_by_name],
          ["Approved", po.approved_at ? `${po.approved_by_name ?? ""} · ${istDateTime(po.approved_at)}` : null], ["Remarks", po.remarks], ["Decision remarks", po.decision_remarks],
          ["Closed / cancelled", po.closed_reason]]} />
        {po.is_overdue && <p className="mt-3 rounded-md bg-breakdown-bg px-3 py-1.5 text-sm text-breakdown">Delivery is overdue — {qty(po.pending_qty)} still pending.</p>}
      </Panel>
      <Panel title="Items" description="Received = accepted after quality inspection. Awaiting = received, inspection pending.">
        <div className="overflow-x-auto"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1150px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">#</th><th className="font-medium">Material</th><th className="font-medium">Spec</th>
            <th className="text-right font-medium">Ordered</th><th className="text-right font-medium">Rate</th><th className="text-right font-medium">Disc</th><th className="text-right font-medium">GST</th>
            <th className="text-right font-medium">Taxable</th><th className="text-right font-medium">Total</th><th className="text-right font-medium">Received</th>
            <th className="text-right font-medium">Awaiting</th><th className="text-right font-medium">Rejected</th><th className="text-right font-medium">Pending</th><th /></tr></thead>
          <tbody>{(items ?? []).map((i) => (
            <tr key={i.id} className="border-b last:border-0"><td className="py-1.5 text-xs text-muted-foreground">{i.line_no}</td>
              <td>{i.material_name}<div className="text-xs text-muted-foreground">{i.description !== i.material_name ? i.description : ""}{i.indent_number ? ` · ${i.indent_number}` : " · direct"}</div></td>
              <td className="text-xs">{paperSpec(i, "reel_width_mm")}</td><td className="text-right tabular-nums">{qty(i.quantity, i.unit_code)}</td>
              <td className="text-right tabular-nums">{inr(i.rate)}</td><td className="text-right tabular-nums">{Number(i.discount_pct) ? `${Number(i.discount_pct)}%` : "—"}</td>
              <td className="text-right tabular-nums">{Number(i.gst_pct)}%</td><td className="text-right tabular-nums">{inr(i.taxable_amount)}</td><td className="text-right tabular-nums">{inr(i.total_amount)}</td>
              <td className="text-right tabular-nums">{qty(i.accepted_qty)}</td><td className="text-right tabular-nums">{qty(i.awaiting_qty)}</td><td className="text-right tabular-nums">{qty(i.rejected_qty)}</td>
              <td className="text-right font-medium tabular-nums">{qty(i.pending_qty)}{Number(i.excess_allowed_qty) > 0 && <div className="text-xs font-normal text-muted-foreground">+{qty(i.excess_allowed_qty)} allowed</div>}</td>
              <td className="text-right">{receiving && ctx.can("purchase.approve") && <ExcessButton poItemId={i.id} label={i.material_name} />}</td></tr>))}</tbody></table></div>
        <div className="ml-auto mt-3 max-w-xs space-y-1 text-sm">
          <div className="flex justify-between"><span>Taxable</span><span className="tabular-nums">{inr(po.taxable_total)}</span></div>
          {po.gst_mode === "intra" ? <><div className="flex justify-between text-muted-foreground"><span>CGST</span><span className="tabular-nums">{inr(gst / 2)}</span></div>
            <div className="flex justify-between text-muted-foreground"><span>SGST</span><span className="tabular-nums">{inr(gst / 2)}</span></div></>
            : <div className="flex justify-between text-muted-foreground"><span>IGST</span><span className="tabular-nums">{inr(gst)}</span></div>}
          {Number(po.freight_charges) > 0 && <div className="flex justify-between"><span>Freight</span><span className="tabular-nums">{inr(po.freight_charges)}</span></div>}
          {Number(po.other_charges) > 0 && <div className="flex justify-between"><span>Other charges</span><span className="tabular-nums">{inr(po.other_charges)}</span></div>}
          <div className="flex justify-between border-t pt-1 font-semibold"><span>Grand total</span><span className="tabular-nums">{inr(po.grand_total)}</span></div>
        </div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Deliveries (GRN)">
          <table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">GRN</th><th className="font-medium">Date</th><th className="font-medium">Invoice</th><th className="font-medium">Status</th><th className="text-right font-medium">Received</th><th className="text-right font-medium">Accepted</th></tr></thead>
            <tbody>{(grns ?? []).map((g) => (
              <tr key={g.id} className="border-b last:border-0"><td className="py-1.5"><Link className="text-primary hover:underline" href={`/purchase/grn/${g.id}`}>{g.grn_number}</Link></td>
                <td>{istDate(g.grn_date)}</td><td className="text-xs">{g.invoice_number ?? "—"}</td><td><StatusPill meta={grnStatus} status={g.status} /></td>
                <td className="text-right tabular-nums">{qty(g.received_qty)}</td><td className="text-right tabular-nums">{g.accepted_qty !== null ? qty(g.accepted_qty) : "—"}</td></tr>))}
              {!grns?.length && <tr><td colSpan={6} className="py-4 text-center text-xs text-muted-foreground">Nothing received yet.</td></tr>}</tbody></table>
        </Panel>
        <Panel title="Revision history" description="Each approved version is kept when the PO is revised.">
          {revs?.length ? <ul className="space-y-2 text-sm">{revs.map((r) => {
            const sn = r.snapshot as { grand_total?: number; expected_delivery_date?: string; items?: { material_id: string; quantity: number; rate: number }[] };
            return <li key={r.id} className="rounded border p-2"><div className="flex justify-between"><span className="font-medium">Revision {r.revision_no}</span><span className="text-xs text-muted-foreground">replaced {istDateTime(r.changed_at)} by {r.changed_by_name}</span></div>
              <div className="text-xs text-muted-foreground">Total then {inr(sn.grand_total)} · {sn.items?.length ?? 0} line(s) · reason: {r.reason}</div></li>;
          })}</ul> : <p className="text-xs text-muted-foreground">Original version — not revised.</p>}
        </Panel>
      </div>
    </div>
  );
}
