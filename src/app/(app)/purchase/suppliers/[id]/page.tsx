import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ActiveBadge } from "@/components/ui/status-badge";
import { KpiCard, Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { CommandButton } from "@/components/purchase/command-button";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { grnStatus, inr, istDate, poStatus, qty } from "@/lib/purchase/meta";
import { cancelSupplierPayment } from "../../actions";

export const metadata: Metadata = { title: "Supplier" };

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: s }, pos, grns, pays, reels] = await Promise.all([
    supabase.from("v_suppliers").select("*").eq("id", id).maybeSingle(),
    supabase.from("v_purchase_orders").select("id, po_number, po_date, status, grand_total, pending_qty, expected_delivery_date, is_overdue").eq("supplier_id", id).order("po_date", { ascending: false }).limit(200),
    supabase.from("v_goods_receipts").select("id, grn_number, grn_date, po_number, invoice_number, status, accepted_qty, rejected_qty, invoice_value").eq("supplier_id", id).order("grn_date", { ascending: false }).limit(200),
    supabase.from("supplier_payments").select("*").eq("supplier_id", id).order("payment_date", { ascending: false }),
    supabase.from("v_material_lots").select("id").eq("supplier_id", id).limit(5000),
  ]);
  if (!s) notFound();
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader eyebrow={`Supplier · ${s.supplier_code}`} title={s.supplier_name}
        actions={<Link href="/purchase/suppliers" className="text-sm text-primary hover:underline">All suppliers</Link>} />
      <Panel title="Details" actions={<ActiveBadge active={s.is_active} />}>
        <Facts items={[["Contact", s.contact_person], ["Mobile", s.mobile], ["Email", s.email], ["GSTIN", s.gstin], ["PAN", s.pan],
          ["City / state", [s.city, s.state].filter(Boolean).join(", ")], ["Category", s.supplier_category], ["Payment terms", s.payment_terms],
          ["Credit period", s.credit_days !== null ? `${s.credit_days} days` : null], ["Address", s.address], ["Remarks", s.remarks]]} />
      </Panel>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <KpiCard label="Purchase orders" value={s.po_count} />
        <KpiCard label="Open PO value" value={inr(s.open_po_value, 0)} />
        <KpiCard label="Purchases (accepted)" value={inr(s.purchase_value, 0)} />
        <KpiCard label="Paid" value={inr(s.paid_amount, 0)} />
        <KpiCard label="Outstanding" value={inr(s.outstanding_amount, 0)} tone={Number(s.outstanding_amount) > 0 ? "warn" : "good"} emphasis />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Purchase orders">
          <table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">PO</th><th className="font-medium">Date</th><th className="font-medium">Status</th><th className="text-right font-medium">Pending</th><th className="text-right font-medium">Value</th></tr></thead>
            <tbody>{(pos.data ?? []).map((p) => (
              <tr key={p.id} className="border-b last:border-0"><td className="py-1.5"><Link className="text-primary hover:underline" href={`/purchase/orders/${p.id}`}>{p.po_number}</Link></td>
                <td>{istDate(p.po_date)}</td><td><StatusPill meta={poStatus} status={p.status} />{p.is_overdue && <span className="ml-1 text-xs text-breakdown">overdue</span>}</td>
                <td className="text-right tabular-nums">{qty(p.pending_qty)}</td><td className="text-right tabular-nums">{inr(p.grand_total, 0)}</td></tr>))}
              {!pos.data?.length && <tr><td colSpan={5} className="py-4 text-center text-xs text-muted-foreground">No purchase orders.</td></tr>}</tbody></table>
        </Panel>
        <Panel title="Goods received" description={`${reels.data?.length ?? 0} reels / lots in inventory came from this supplier.`}>
          <table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">GRN</th><th className="font-medium">Date</th><th className="font-medium">Invoice</th><th className="font-medium">Status</th><th className="text-right font-medium">Accepted</th><th className="text-right font-medium">Value</th></tr></thead>
            <tbody>{(grns.data ?? []).map((g) => (
              <tr key={g.id} className="border-b last:border-0"><td className="py-1.5"><Link className="text-primary hover:underline" href={`/purchase/grn/${g.id}`}>{g.grn_number}</Link></td>
                <td>{istDate(g.grn_date)}</td><td className="text-xs">{g.invoice_number ?? "—"}</td><td><StatusPill meta={grnStatus} status={g.status} /></td>
                <td className="text-right tabular-nums">{qty(g.accepted_qty)}</td><td className="text-right tabular-nums">{inr(g.invoice_value, 0)}</td></tr>))}
              {!grns.data?.length && <tr><td colSpan={6} className="py-4 text-center text-xs text-muted-foreground">Nothing received yet.</td></tr>}</tbody></table>
        </Panel>
      </div>
      <Panel title="Payments">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">Number</th><th className="font-medium">Date</th><th className="font-medium">Mode</th><th className="font-medium">Reference</th><th className="text-right font-medium">Amount</th><th className="font-medium">By</th><th /></tr></thead>
          <tbody>{(pays.data ?? []).map((p) => (
            <tr key={p.id} className={`border-b last:border-0 ${p.status === "cancelled" ? "text-muted-foreground line-through" : ""}`}>
              <td className="py-1.5">{p.payment_number}</td><td>{istDate(p.payment_date)}</td><td className="text-xs">{String(p.mode).replace("_", " ")}</td><td className="text-xs">{p.reference ?? ""}</td>
              <td className="text-right tabular-nums">{inr(p.amount)}</td><td className="text-xs">{p.created_by_name}</td>
              <td className="text-right">{p.status === "recorded" && ctx.can("purchase.approve") && <CommandButton label="Cancel" variant="ghost" run={cancelSupplierPayment.bind(null, p.id)} reason={{ label: "Reason", required: true }} success="Payment cancelled" />}</td></tr>))}
            {!pays.data?.length && <tr><td colSpan={7} className="py-4 text-center text-xs text-muted-foreground">No payments recorded. Use Payment on the supplier list.</td></tr>}</tbody></table>
      </Panel>
    </div>
  );
}
