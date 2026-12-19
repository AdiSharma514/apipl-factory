import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Printer } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { MessageComposer, type Template } from "@/components/sales/message-composer";
import { CommunicationList } from "@/components/sales/communication-list";
import { ArtworkOpenButton } from "@/components/sales/artwork-panel";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDate, istDateTime, itemCategories, label, qty, quotationStatus, todayIst } from "@/lib/sales/meta";
import { convertQuotationForm, quotationForm, quotationStep, reviseQuotationForm } from "../../actions";

export const metadata: Metadata = { title: "Quotation" };
const fmt = (n: unknown) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(n ?? 0));

export default async function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["sales.view", "quotations.manage"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: q } = await supabase.from("v_quotations").select("*").eq("id", id).maybeSingle();
  if (!q) notFound();
  const [{ data: items }, { data: versions }, { data: templates }, { data: cust }] = await Promise.all([
    supabase.from("v_quotation_items").select("*").eq("quotation_id", id).order("line_no"),
    supabase.from("v_quotations").select("id, revision_no, status, effective_status, quotation_date, grand_total, revision_reason, created_by_name, created_at").eq("quotation_number", q.quotation_number).order("revision_no", { ascending: false }),
    supabase.from("message_templates").select("*").eq("is_active", true).order("name"),
    supabase.from("customers").select("mobile, email").eq("id", q.customer_id).maybeSingle(),
  ]);
  const pids = [...new Set((items ?? []).map((i) => i.product_id).filter(Boolean))] as string[];
  const { data: arts } = pids.length ? await supabase.from("product_artworks").select("product_id, version_no, storage_path").eq("status", "approved").in("product_id", pids) : { data: [] };
  const art = new Map((arts ?? []).map((a) => [a.product_id, a]));
  const st = q.effective_status as string;
  const manage = ctx.can("quotations.manage"), approve = ctx.can("quotations.approve");
  const step = (a: string, k: string | null = null) => quotationStep.bind(null, id, a, k);
  const latest = q.is_latest;
  const live = ["approved", "sent", "under_negotiation"].includes(st);
  const values = { contact: q.contact_name ?? "Sir/Madam", quotation_number: label(q), quotation_date: istDate(q.quotation_date), valid_until: istDate(q.valid_until), amount: fmt(q.grand_total),
    items: q.items_text, payment_terms: q.payment_terms ?? "as agreed", delivery_terms: q.delivery_terms ?? "as agreed", user: ctx.fullName, company: "Aditi Products (India) Pvt Ltd", customer: q.customer_name };
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow={`Quotation${q.revision_no ? ` · revision ${q.revision_no}` : ""}`} title={label(q)} description={q.customer_name}
        actions={<>
          <Button asChild variant="outline" size="sm"><a href={`/sales/quotations/${id}/pdf`} target="_blank" rel="noreferrer"><Printer /> PDF</a></Button>
          {st === "draft" && manage && <Button asChild variant="outline" size="sm"><Link href={`/sales/quotations/${id}/edit`}><Pencil /> Edit</Link></Button>}
          {st === "draft" && manage && <CommandButton label="Submit for approval" variant={approve ? "outline" : "default"} run={step("submit")} success="Sent for approval" />}
          {["draft", "pending_approval"].includes(st) && approve && <CommandButton label="Approve" variant="default" run={step("approve", "remarks")} reason={{ label: "Remarks (optional)" }} success="Quotation approved" />}
          {st === "pending_approval" && approve && <CommandButton label="Send back" run={step("return", "remarks")} reason={{ label: "What needs to change?", required: true }} success="Sent back to draft" />}
          {live && manage && latest && <>
            <FormButton label={st === "approved" ? "Mark as sent" : "Sent again"} variant={st === "approved" ? "default" : "outline"} action={quotationForm} extra={{ quotation_id: id, action: "send" }} success="Recorded as sent"
              fields={[{ name: "via", label: "Sent by", type: "select", required: true, defaultValue: "email", options: [{ value: "email", label: "Email" }, { value: "whatsapp", label: "WhatsApp" }, { value: "letter", label: "Hand / courier" }, { value: "other", label: "Other" }] },
                { name: "remarks", label: "Note (optional)", type: "text" }]} />
            {st !== "approved" && <FormButton label="Negotiation note" action={quotationForm} extra={{ quotation_id: id, action: "negotiate" }} success="Noted"
              fields={[{ name: "remarks", label: "What did the customer ask for?", type: "textarea", required: true }]} />}
            <FormButton label="Customer accepted" variant="default" action={quotationForm} extra={{ quotation_id: id, action: "accept" }} success="Accepted — rates saved as the customer's agreed prices"
              description="Accepted rates become the customer's agreed prices from today."
              fields={[{ name: "customer_reference", label: "Customer reference (mail / letter / PO)", type: "text" }, { name: "remarks", label: "Remarks", type: "text" }]} />
            <FormButton label="Customer rejected" action={quotationForm} extra={{ quotation_id: id, action: "reject" }} success="Marked rejected"
              fields={[{ name: "reason", label: "Why was it rejected?", type: "textarea", required: true }]} />
            <FormButton label="Revise" action={reviseQuotationForm} extra={{ quotation_id: id }} success="New revision created as draft"
              description="A new draft revision is made with the same number. This version stays unchanged in the history."
              fields={[{ name: "reason", label: "Reason for revision", type: "textarea", required: true }]} />
          </>}
          {st === "expired" && manage && latest && <FormButton label="Revise with new date" action={reviseQuotationForm} extra={{ quotation_id: id }} success="New revision created as draft"
            fields={[{ name: "reason", label: "Reason for revision", type: "textarea", required: true, defaultValue: "Validity extended" }]} />}
          {st === "accepted" && !q.converted_order_id && ctx.can("orders.manage") && <FormButton label="Convert to sales order" variant="default" action={convertQuotationForm} extra={{ quotation_id: id }} success="Sales order created as draft" idempotent
            description="Items, rates, GST, addresses and terms are copied. The order is saved as a draft for approval."
            fields={[{ name: "customer_po_number", label: "Customer PO number", type: "text", required: true }, { name: "po_date", label: "PO date", type: "date", defaultValue: todayIst() },
              { name: "delivery_date", label: "Required delivery date", type: "date", required: true }, { name: "transport_instructions", label: "Transport instructions", type: "text" }]} />}
          {q.converted_order_id && <Button asChild size="sm"><Link href={`/sales/orders/${q.converted_order_id}`}>Sales order {q.converted_order_number}</Link></Button>}
          {["approved", "sent", "under_negotiation", "accepted"].includes(st) && <MessageComposer templates={(templates ?? []) as Template[]} values={values} customerId={q.customer_id} quotationId={id}
            mobile={cust?.mobile} email={cust?.email} only={["quotation_sent", "remark"]} canLog={manage} />}
          {!["accepted", "revised", "cancelled"].includes(st) && manage && <CommandButton label="Cancel" variant="ghost" run={step("cancel", "reason")} reason={{ label: "Reason", required: true }} success="Quotation cancelled" />}
        </>} />
      {!latest && <p className="rounded-md bg-pending-bg px-3 py-2 text-sm text-pending">This is an earlier version. <Link className="underline" href={`/sales/quotations/${versions?.[0]?.id}`}>Open the latest revision</Link>.</p>}
      <Panel title={q.customer_name} actions={<StatusPill meta={quotationStatus} status={st} />}>
        <Facts items={[["Date", istDate(q.quotation_date)], ["Valid until", istDate(q.valid_until)], ["Contact", q.contact_name], ["Subject", q.subject], ["Payment terms", q.payment_terms],
          ["Delivery terms", q.delivery_terms], ["Billing address", q.billing_address], ["Shipping address", q.shipping_address], ["Created by", q.created_by_name],
          ["Approved", q.approved_at ? `${q.approved_by_name ?? ""} · ${istDateTime(q.approved_at)}` : null], ["Approval remarks", q.approval_remarks],
          ["Sent", q.sent_at ? `${istDateTime(q.sent_at)} by ${q.sent_via}` : null], ["Accepted", q.accepted_at ? `${istDateTime(q.accepted_at)}${q.customer_reference ? ` · ${q.customer_reference}` : ""}` : null],
          ["Rejected", q.rejection_reason], ["Cancelled", q.cancel_reason], ["Revision reason", q.revision_reason]]} />
        {q.negotiation_note && <p className="mt-3 whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2 text-xs">{q.negotiation_note}</p>}
      </Panel>
      <Panel title="Items">
        <div className="overflow-x-auto"><table className="data-table min-w-[1200px] text-sm">
          <thead><tr><th>#</th><th>Item</th><th>Specification</th><th className="text-right">Qty</th><th className="text-right">Basic</th><th className="text-right">Disc</th><th className="text-right">Freight/unit</th>
            <th className="text-right">Final rate</th><th className="text-right">Earlier</th><th className="text-right">GST</th><th className="text-right">Taxable</th><th className="text-right">Total</th></tr></thead>
          <tbody>{(items ?? []).map((i) => (
            <tr key={i.id} className="border-b last:border-0 align-top"><td className="py-1.5 text-xs text-muted-foreground">{i.line_no}</td>
              <td>{i.product_id ? <Link className="text-primary hover:underline" href={`/sales/products/${i.product_id}`}>{i.description}</Link> : i.description}
                <div className="text-xs text-muted-foreground">{itemCategories.find((c) => c.value === i.item_category)?.label}{i.hsn_code ? ` · HSN ${i.hsn_code}` : ""}{i.spec_revision_no ? ` · R${i.spec_revision_no}` : ""}</div>
                {i.product_id && art.get(i.product_id) && <div className="flex items-center gap-1 text-xs">Artwork V{art.get(i.product_id)!.version_no}<ArtworkOpenButton path={art.get(i.product_id)!.storage_path} label="Open" variant="ghost" /></div>}</td>
              <td className="max-w-[300px] text-xs">{i.spec_summary ?? "—"}</td><td className="text-right tabular-nums">{qty(i.quantity, i.unit_code)}</td>
              <td className="text-right tabular-nums">{inr(i.basic_rate)}</td><td className="text-right tabular-nums">{Number(i.discount_pct) ? `${Number(i.discount_pct)}%` : "—"}</td>
              <td className="text-right tabular-nums">{Number(i.freight_per_unit) ? inr(i.freight_per_unit) : "—"}</td><td className="text-right font-medium tabular-nums">{inr(i.final_rate)}</td>
              <td className="text-right text-xs tabular-nums text-muted-foreground">{i.agreed_rate !== null ? `agreed ${inr(i.agreed_rate)}` : ""}{i.previous_rate !== null ? <div>ordered {inr(i.previous_rate)}</div> : null}</td>
              <td className="text-right tabular-nums">{Number(i.gst_pct)}%</td><td className="text-right tabular-nums">{inr(i.taxable_value)}</td><td className="text-right tabular-nums">{inr(i.total_amount)}</td></tr>))}</tbody></table></div>
        <div className="ml-auto mt-3 max-w-xs space-y-1 text-sm">
          {Number(q.freight_charges) > 0 && <div className="flex justify-between"><span>Freight</span><span className="tabular-nums">{inr(q.freight_charges)}</span></div>}
          {Number(q.other_charges) > 0 && <div className="flex justify-between"><span>{q.other_charges_label ?? "Other charges"}</span><span className="tabular-nums">{inr(q.other_charges)}</span></div>}
          {Number(q.discount_amount) > 0 && <div className="flex justify-between"><span>Discount</span><span className="tabular-nums">−{inr(q.discount_amount)}</span></div>}
          <div className="flex justify-between"><span>Taxable value</span><span className="tabular-nums">{inr(q.taxable_value)}</span></div>
          <div className="flex justify-between text-muted-foreground"><span>GST</span><span className="tabular-nums">{inr(q.gst_amount)}</span></div>
          <div className="flex justify-between border-t pt-1 font-semibold"><span>Grand total</span><span className="tabular-nums">{inr(q.grand_total)}</span></div>
        </div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Version history" description="Every revision keeps its own number, items and prices.">
          <ul className="space-y-1.5 text-sm">{(versions ?? []).map((v) => (
            <li key={v.id} className={`flex flex-wrap items-center justify-between gap-2 rounded border p-2 ${v.id === id ? "border-primary" : ""}`}>
              <span><Link className="font-medium text-primary hover:underline" href={`/sales/quotations/${v.id}`}>{label({ quotation_number: q.quotation_number, revision_no: v.revision_no })}</Link>
                <span className="ml-2 text-xs text-muted-foreground">{istDate(v.quotation_date)} · {inr(v.grand_total, 0)}{v.revision_reason ? ` · ${v.revision_reason}` : ""}</span></span>
              <StatusPill meta={quotationStatus} status={v.effective_status} /></li>))}</ul>
        </Panel>
        <Panel title="Communication"><CommunicationList quotationId={id} /></Panel>
      </div>
      {q.terms && <Panel title="Terms and conditions"><p className="whitespace-pre-wrap text-xs text-muted-foreground">{q.terms}</p></Panel>}
    </div>
  );
}
