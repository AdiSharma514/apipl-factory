import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { KpiCard, LinkTabs } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { creditNoteStatus, inr, istDate, paymentModes, receiptStatus, todayIst } from "@/lib/sales/meta";
import { cancelReceipt, createCreditNote, creditNoteStep, recordReceipt } from "../actions";

export const metadata: Metadata = { title: "Receipts & outstanding" };
const tabs = [{ id: "outstanding", label: "Outstanding" }, { id: "receipts", label: "Receipts" }, { id: "credit", label: "Credit notes" }];

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["receipts.manage", "pricing.view", "credit_notes.approve"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "outstanding";
  const supabase = await createClient();
  const [{ data: bal }, { data: rec }, { data: cn }, { data: rets }] = await Promise.all([
    allRows(supabase.from("v_customer_outstanding").select("*").order("customer_name").order("customer_id")),
    allRows(supabase.from("v_customer_receipts").select("*").order("receipt_date", { ascending: false }).order("id"), 3000),
    allRows(supabase.from("v_credit_notes").select("*").order("note_date", { ascending: false }).order("id"), 3000),
    supabase.from("customer_returns").select("id, return_number, customer_id, return_date").order("return_date", { ascending: false }).limit(300),
  ]);
  const f = (r: Record<string, unknown>) => !sp.customer || r.customer_id === sp.customer;
  const B = (bal ?? []).filter(f);
  const custOpts = (bal ?? []).map((b) => ({ value: String(b.customer_id), label: String(b.customer_name) }));
  const pendingCn = (cn ?? []).filter((n) => n.status === "pending_approval").length;
  const manage = ctx.can("receipts.manage");
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Sales" title="Receipts & outstanding" description="Outstanding = opening balance + dispatched value (order price incl. GST) − receipts − approved credit notes. Returned goods reduce it only through an approved credit note."
        actions={manage && <>
          <FormButton label="Record receipt" variant="default" action={recordReceipt} success="Receipt recorded" idempotent
            fields={[{ name: "customer_id", label: "Customer", type: "select", required: true, options: custOpts, defaultValue: sp.customer }, { name: "amount", label: "Amount ₹", type: "number", required: true, min: 1 },
              { name: "receipt_date", label: "Date", type: "date", required: true, defaultValue: todayIst() }, { name: "mode", label: "Mode", type: "select", required: true, defaultValue: "bank_transfer", options: paymentModes },
              { name: "reference", label: "UTR / cheque no.", type: "text" }, { name: "remarks", label: "Remarks", type: "text" }]} />
          <FormButton label="Raise credit note" action={createCreditNote} success="Credit note raised — waiting for approval" idempotent
            description="A credit note reduces the customer's outstanding only after it is approved by someone else."
            fields={[{ name: "customer_id", label: "Customer", type: "select", required: true, options: custOpts, defaultValue: sp.customer },
              { name: "return_id", label: "Against return (optional)", type: "select", options: [{ value: "", label: "—" }, ...(rets ?? []).map((r) => ({ value: r.id, label: `${r.return_number} · ${istDate(r.return_date)} · ${custOpts.find((c) => c.value === r.customer_id)?.label ?? ""}` }))] },
              { name: "taxable_value", label: "Taxable value ₹", type: "number", required: true, min: 1 }, { name: "gst_pct", label: "GST %", type: "select", required: true, defaultValue: "5", options: ["0", "5", "12", "18", "28"].map((g) => ({ value: g, label: `${g}%` })) },
              { name: "note_date", label: "Date", type: "date", required: true, defaultValue: todayIst() }, { name: "reason", label: "Reason", type: "textarea", required: true }]} /></>} />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Total outstanding" value={inr(B.reduce((s, b) => s + Number(b.outstanding), 0), 0)} />
        <KpiCard label="Overdue" value={inr(B.reduce((s, b) => s + Number(b.overdue), 0), 0)} tone="bad" />
        <KpiCard label="Received this month" value={inr((rec ?? []).filter((r) => r.status === "recorded" && String(r.receipt_date).slice(0, 7) === todayIst().slice(0, 7)).reduce((s, r) => s + Number(r.amount), 0), 0)} tone="good" />
        <KpiCard label="Credit notes to approve" value={pendingCn} tone={pendingCn ? "warn" : "neutral"} href="/sales/receipts?tab=credit" />
      </div>
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/sales/receipts?tab=${id}${sp.customer ? `&customer=${sp.customer}` : ""}`} />
      {tab === "outstanding" && <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1100px] text-sm">
        <thead><tr><th className="px-3">Customer</th><th className="text-right">Opening</th><th className="text-right">Dispatched value</th><th className="text-right">Receipts</th><th className="text-right">Credit notes</th>
          <th className="text-right">Outstanding</th><th className="text-right">Overdue</th><th className="text-right">Credit limit</th><th className="text-right">Open orders</th><th>Last receipt</th></tr></thead>
        <tbody>{B.filter((b) => Number(b.outstanding) !== 0 || Number(b.sales_value) !== 0 || sp.customer).map((b) => { const over = b.credit_limit !== null && Number(b.outstanding) + Number(b.open_order_value) > Number(b.credit_limit); return (
          <tr key={b.customer_id} className="border-b last:border-0"><td className="px-3 py-1.5"><Link className="text-primary hover:underline" href={`/sales/customers/${b.customer_id}?tab=account`}>{b.customer_name}</Link></td>
            <td className="text-right tabular-nums">{inr(b.opening_balance, 0)}</td><td className="text-right tabular-nums">{inr(b.sales_value, 0)}</td><td className="text-right tabular-nums">{inr(b.receipts, 0)}</td>
            <td className="text-right tabular-nums">{inr(b.credit_notes, 0)}</td><td className="text-right font-semibold tabular-nums">{inr(b.outstanding, 0)}</td>
            <td className={`text-right tabular-nums ${Number(b.overdue) > 0 ? "text-breakdown" : ""}`}>{inr(b.overdue, 0)}</td>
            <td className={`text-right tabular-nums ${over ? "font-semibold text-breakdown" : ""}`}>{b.credit_limit === null ? "—" : inr(b.credit_limit, 0)}</td>
            <td className="text-right tabular-nums">{inr(b.open_order_value, 0)}</td><td>{istDate(b.last_receipt_date)}</td></tr>); })}</tbody></table></div>}
      {tab === "receipts" && <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1000px] text-sm">
        <thead><tr><th className="px-3">Receipt</th><th>Date</th><th>Customer</th><th>Mode</th><th>Reference</th><th className="text-right">Amount</th><th>Status</th><th>By</th><th /></tr></thead>
        <tbody>{(rec ?? []).filter(f).map((r) => (<tr key={r.id} className="border-b last:border-0"><td className="px-3 py-1.5 font-medium">{r.receipt_number}</td><td>{istDate(r.receipt_date)}</td><td>{r.customer_name}</td>
          <td className="capitalize">{String(r.mode).replace(/_/g, " ")}</td><td className="text-xs">{r.reference ?? "—"}</td><td className="text-right tabular-nums">{inr(r.amount)}</td>
          <td><StatusPill meta={receiptStatus} status={r.status} />{r.cancel_reason && <div className="text-[11px] text-muted-foreground">{r.cancel_reason}</div>}</td><td className="text-xs">{r.created_by_name}</td>
          <td>{r.status === "recorded" && manage && <CommandButton label="Cancel" variant="ghost" run={cancelReceipt.bind(null, r.id)} reason={{ label: "Reason", required: true }} success="Receipt cancelled" />}</td></tr>))}</tbody></table></div>}
      {tab === "credit" && <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1100px] text-sm">
        <thead><tr><th className="px-3">Credit note</th><th>Date</th><th>Customer</th><th>Against</th><th>Reason</th><th className="text-right">Taxable</th><th className="text-right">GST</th><th className="text-right">Total</th><th>Status</th><th /></tr></thead>
        <tbody>{(cn ?? []).filter(f).map((n) => (<tr key={n.id} className="border-b last:border-0"><td className="px-3 py-1.5 font-medium">{n.credit_note_number}</td><td>{istDate(n.note_date)}</td><td>{n.customer_name}</td>
          <td className="text-xs">{[n.return_number, n.order_number].filter(Boolean).join(" · ") || "—"}</td><td className="max-w-[260px] text-xs">{n.reason}</td>
          <td className="text-right tabular-nums">{inr(n.taxable_value)}</td><td className="text-right tabular-nums">{inr(n.gst_amount)}</td><td className="text-right font-medium tabular-nums">{inr(n.total_amount)}</td>
          <td><StatusPill meta={creditNoteStatus} status={n.status} /><div className="text-[11px] text-muted-foreground">{n.created_by_name}{n.approved_by_name ? ` → ${n.approved_by_name}` : ""}</div></td>
          <td className="whitespace-nowrap text-right">{n.status === "pending_approval" && ctx.can("credit_notes.approve") && <CommandButton label="Approve" variant="default" run={creditNoteStep.bind(null, n.id, "approve")} confirm="The customer's outstanding is reduced by this credit note." success="Credit note approved" />}
            {n.status !== "cancelled" && (manage || ctx.can("credit_notes.approve")) && <CommandButton label="Cancel" variant="ghost" run={creditNoteStep.bind(null, n.id, "cancel")} reason={{ label: "Reason", required: true }} success="Credit note cancelled" />}</td></tr>))}</tbody></table></div>}
    </div>
  );
}
