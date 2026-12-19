import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, Copy, Factory, Pencil, XCircle } from "lucide-react";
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
import { approvalStatus, inr, istDate, istDateTime, orderStage, qty, stageOrder } from "@/lib/sales/meta";
import { approveOrderForm, cancelItemQuantityForm, cancelOrder, closeOrder, rejectOrder, submitOrder } from "../../actions";

export const metadata: Metadata = { title: "Sales order" };
type Check = { errors: { code: string; message: string }[]; warnings: { code: string; message: string }[]; order_value: number; approval_limit?: number | null };
const fmt = (n: unknown) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(n ?? 0));

export default async function SalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["sales.view", "orders.view"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: o } = await supabase.from("v_sales_order_board").select("*").eq("id", id).maybeSingle();
  if (!o) notFound();
  const money = ctx.can("pricing.view") || ctx.can("orders.approve");
  const [{ data: arts }, { data: lines }, { data: jobs }, { data: templates }, { data: cust }, { data: chk }, { data: history }] = await Promise.all([
    supabase.from("order_items").select("id, product_id, artwork:product_artworks(version_no, status, storage_path)").eq("sales_order_id", id),
    supabase.from("v_sales_order_lines").select("*").eq("sales_order_id", id).order("line_no"),
    supabase.from("v_production_jobs").select("id, job_number, status, planned_quantity, order_item_id").eq("sales_order_id", id).order("job_number"),
    supabase.from("message_templates").select("*").eq("is_active", true).order("name"),
    supabase.from("customers").select("mobile, email, contact_person").eq("id", o.customer_id).maybeSingle(),
    o.status === "draft" ? supabase.rpc("check_sales_order", { p_order: id }) : Promise.resolve({ data: o.approval_check }),
    supabase.from("planning_change_logs").select("*").or(`sales_order_id.eq.${id},entity_id.eq.${id}`).order("changed_at", { ascending: false }).limit(50),
  ]);
  const check = (chk as Check | null) ?? null;
  const st = o.stage as string;
  const open = !["closed", "cancelled"].includes(st);
  const draft = o.status === "draft";
  const approver = ctx.can("orders.approve");
  const warn = (c: string) => check?.warnings?.some((w) => w.code === c);
  const L = (lines ?? []) as Record<string, unknown>[];
  const lineArt = new Map((arts ?? []).map((a) => [a.id, a.artwork as unknown as { version_no: number; status: string; storage_path: string } | null]));
  // before approval the line shows the product's current approved artwork
  const pids = [...new Set(L.map((l) => l.product_id).filter(Boolean))] as string[];
  const { data: cur } = pids.length ? await supabase.from("product_artworks").select("product_id, version_no, storage_path").eq("status", "approved").in("product_id", pids) : { data: [] };
  const curArt = new Map((cur ?? []).map((a) => [a.product_id, a]));
  const values = { contact: cust?.contact_person ?? "Sir/Madam", order_number: o.order_number, customer_po: o.customer_po_number, delivery_date: istDate(o.delivery_date),
    amount: fmt(o.total_value), items: L.map((l) => `${l.product_name} × ${fmt(l.net_quantity)}`).join(", "), dispatched: fmt(o.dispatched_quantity), pending: fmt(o.pending_dispatch),
    ready: fmt(o.ready_quantity), user: ctx.fullName, company: "Aditi Products (India) Pvt Ltd", customer: o.customer_name };
  const stageIdx = stageOrder.indexOf(st as (typeof stageOrder)[number]);

  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      <PageHeader eyebrow={`Sales order${o.quotation_label ? ` · from quotation ${o.quotation_label}` : ""}`} title={o.order_number} description={`${o.customer_name} · PO ${o.customer_po_number}`}
        actions={<>
          {open && ctx.can("orders.manage") && <Button asChild size="sm" variant="outline"><Link href={`/sales/orders/${id}/edit`}><Pencil /> Edit</Link></Button>}
          {draft && o.approval_status !== "pending" && ctx.can("orders.manage") && <CommandButton label="Submit for approval" variant={approver ? "outline" : "default"} run={submitOrder.bind(null, id)} success="Sent for approval" />}
          {draft && approver && !check?.errors?.length && <FormButton label="Approve order" variant="default" action={approveOrderForm} extra={{ order_id: id }} success="Order approved — available for production planning"
            description={check?.warnings?.length ? "This order needs an authorised override. Give the reason for each warning." : "The order becomes available for production planning."}
            fields={[...(warn("price") ? [{ name: "price_override_reason", label: "Reason for price below the agreed price", type: "textarea" as const, required: true }] : []),
              ...(warn("credit") ? [{ name: "credit_override_reason", label: "Reason for exceeding the credit limit", type: "textarea" as const, required: true }] : []),
              ...(warn("artwork") ? [{ name: "artwork_override_reason", label: "Reason for approving a printed product without customer-approved artwork", type: "textarea" as const, required: true }] : []),
              { name: "remarks", label: "Approval remarks", type: "text" as const }]} />}
          {draft && o.approval_status === "pending" && approver && <CommandButton label="Send back" run={rejectOrder.bind(null, id)} reason={{ label: "What needs to change?", required: true }} success="Sent back" />}
          {ctx.can("planning.manage") && ["approved", "production_planning", "in_production", "partially_ready"].includes(st) && <Button asChild size="sm" variant="outline"><Link href={`/planning/orders/${id}`}><Factory /> Plan production</Link></Button>}
          {ctx.can("orders.manage") && <Button asChild size="sm" variant="outline"><Link href={`/sales/orders/new?repeat=${id}`}><Copy /> Repeat order</Link></Button>}
          <MessageComposer templates={(templates ?? []) as Template[]} values={values} customerId={o.customer_id} orderId={id} mobile={cust?.mobile} email={cust?.email}
            only={["order_confirmation", "delivery_commitment", "dispatch_notification", "remark"]} canLog={ctx.can("orders.manage") || ctx.can("quotations.manage")} />
          {!draft && open && approver && <CommandButton label="Close order" run={closeOrder.bind(null, id)} reason={{ label: "Reason (required if not everything is dispatched — the rest is cancelled)" }} success="Order closed" />}
          {open && approver && !["fully_dispatched", "partially_dispatched"].includes(st) && <CommandButton label="Cancel order" variant="ghost" icon={<XCircle />} run={cancelOrder.bind(null, id)}
            reason={{ label: "Reason for cancelling (unstarted jobs are cancelled too)", required: true }} success="Order cancelled" />}
        </>} />

      {/* stage tracker */}
      <div className="overflow-x-auto rounded-lg border bg-card p-3">
        <ol className="flex min-w-[900px] items-center gap-1 text-[11px]">{stageOrder.map((s, i) => (
          <li key={s} className={`flex-1 rounded px-2 py-1.5 text-center ${st === "cancelled" ? "bg-muted text-muted-foreground" : i < stageIdx ? "bg-running-bg text-running" : i === stageIdx ? "bg-navy-900 font-semibold text-white" : "bg-muted/60 text-muted-foreground"}`}>
            {orderStage[s].label}</li>))}</ol>
        {st === "cancelled" && <p className="mt-2 text-sm text-breakdown">Cancelled: {o.cancelled_reason}</p>}
        {o.is_overdue && <p className="mt-2 flex items-center gap-1.5 text-sm text-breakdown"><AlertTriangle className="size-4" /> Delivery date {istDate(o.delivery_date)} has passed — {qty(o.pending_dispatch)} still to dispatch.</p>}
      </div>

      {(draft || o.approval_check) && check && <Panel title={draft ? "Approval checks" : "Checks at approval"} actions={<StatusPill meta={approvalStatus} status={o.approval_status} />}
        description={money ? `Order value ${inr(check.order_value)}${check.approval_limit !== undefined && check.approval_limit !== null ? ` · your approval limit ${inr(check.approval_limit, 0)}` : ""}` : undefined}>
        <ul className="space-y-1 text-sm">
          {check.errors?.map((e, i) => <li key={`e${i}`} className="flex gap-2 text-breakdown"><XCircle className="mt-0.5 size-4 shrink-0" />{e.message}</li>)}
          {check.warnings?.map((w, i) => <li key={`w${i}`} className="flex gap-2 text-pending"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{w.message} <span className="text-xs text-muted-foreground">— needs an authorised user and a reason</span></li>)}
          {!check.errors?.length && !check.warnings?.length && <li className="flex gap-2 text-running"><CheckCircle2 className="size-4" /> All checks passed.</li>}
        </ul>
        {(o.price_override_reason || o.credit_override_reason || o.artwork_override_reason || o.approval_remarks) && <Facts items={[["Price override", o.price_override_reason], ["Credit override", o.credit_override_reason], ["Artwork override", o.artwork_override_reason], ["Remarks", o.approval_remarks]]} />}
      </Panel>}

      <Panel title="Order" actions={<StatusPill meta={orderStage} status={st} />}>
        <Facts items={[["Order date", istDate(o.order_date)], ["Customer PO", `${o.customer_po_number}${o.po_date ? ` · ${istDate(o.po_date)}` : ""}`], ["Expected delivery", istDate(o.delivery_date)],
          ["Payment terms", o.payment_terms], ["Freight terms", o.freight_terms], ["Transport", o.transport_instructions], ["Billing address", o.billing_address], ["Delivery address", o.delivery_address],
          ["Created by", o.created_by_name], ["Approved", o.confirmed_at ? `${o.approved_by_name ?? ""} · ${istDateTime(o.confirmed_at)}` : null],
          ["Closed", o.closed_at ? `${istDateTime(o.closed_at)}${o.close_reason ? ` · ${o.close_reason}` : ""}` : null], ["Remarks", o.remarks],
          ...(money ? [["Taxable value", inr(o.taxable_value)], ["GST", inr(o.gst_amount)], ["Order value", inr(o.total_value)]] as [string, string][] : [])]} />
      </Panel>

      <Panel title="Items and tracking" description="Pending production = ordered − cancelled − planned. Pending dispatch = ordered − cancelled − dispatched (returns come back into pending).">
        <div className="overflow-x-auto"><table className="data-table min-w-[1500px] text-sm">
          <thead><tr><th>#</th><th>Product / specification</th><th>Delivery</th>{money && <><th className="text-right">Rate</th><th className="text-right">GST</th><th className="text-right">Value</th></>}
            <th className="text-right">Ordered</th><th className="text-right">Cancelled</th><th className="text-right">Planned</th><th className="text-right">Produced</th><th className="text-right">QA passed</th>
            <th className="text-right">In FG</th><th className="text-right">Reserved / loaded</th><th className="text-right">Dispatched</th><th className="text-right">Pending prod.</th><th className="text-right">Pending disp.</th><th /></tr></thead>
          <tbody>{L.map((l) => (
            <tr key={String(l.order_item_id)} className={`border-b last:border-0 align-top ${l.item_status !== "open" ? "text-muted-foreground line-through" : ""}`}>
              <td className="py-1.5 text-xs text-muted-foreground">{String(l.line_no)}</td>
              <td>{l.product_id ? <Link className="text-primary hover:underline" href={`/sales/products/${l.product_id}`}>{String(l.product_name)}</Link> : String(l.product_name ?? "Custom sheet")}
                <div className="text-xs text-muted-foreground">{[[l.length, l.width, l.height].filter((x) => Number(x) > 0).map(Number).join(" × "), l.ply && `${l.ply} ply`, l.gsm_config && `GSM ${l.gsm_config}`,
                  l.spec_revision_no && `R${l.spec_revision_no}`, l.hsn_code && `HSN ${l.hsn_code}`].filter(Boolean).join(" · ")}</div>
                {l.agreed_rate !== null && l.rate !== null && Number(l.rate) < Number(l.agreed_rate) && money && <div className="text-xs text-pending">Below agreed {inr(l.agreed_rate)}</div>}
                {(() => { const a = lineArt.get(String(l.order_item_id)); const c = !a && l.product_id ? curArt.get(String(l.product_id)) : null; const x = a ?? c;
                  return x ? <div className="mt-1 flex items-center gap-1 text-xs">Artwork V{x.version_no}{a ? (a.status === "superseded" ? " (kept for this order)" : "") : " (current)"}<ArtworkOpenButton path={x.storage_path} label="Open" variant="ghost" /></div> : null; })()}</td>
              <td className={l.is_overdue ? "font-medium text-breakdown" : ""}>{istDate(l.delivery_date)}</td>
              {money && <><td className="text-right tabular-nums">{l.rate === null ? <span className="text-breakdown">no price</span> : inr(l.rate)}{Number(l.discount_pct) ? <div className="text-xs text-muted-foreground">−{Number(l.discount_pct)}%</div> : null}</td>
                <td className="text-right tabular-nums">{l.gst_pct === null ? "—" : `${Number(l.gst_pct)}%`}</td><td className="text-right tabular-nums">{inr(l.total_value, 0)}</td></>}
              <td className="text-right tabular-nums">{qty(l.ordered_quantity, l.unit_code)}</td><td className="text-right tabular-nums">{Number(l.cancelled_quantity) ? qty(l.cancelled_quantity) : "—"}</td>
              <td className="text-right tabular-nums">{qty(l.planned_quantity)}<div className="text-[11px] text-muted-foreground">{String(l.job_count)} job(s)</div></td>
              <td className="text-right tabular-nums">{qty(l.produced_quantity)}</td><td className="text-right tabular-nums">{qty(l.quality_approved)}</td>
              <td className="text-right tabular-nums">{qty(l.fg_available)}</td><td className="text-right tabular-nums">{qty(Number(l.reserved) + Number(l.loaded))}</td>
              <td className="text-right tabular-nums">{qty(l.dispatched)}</td>
              <td className="text-right font-medium tabular-nums">{qty(l.pending_production)}</td><td className="text-right font-medium tabular-nums">{qty(l.pending_dispatch)}</td>
              <td className="text-right">{!draft && open && approver && l.item_status === "open" && Number(l.net_quantity) > Math.max(Number(l.planned_quantity), Number(l.dispatched)) &&
                <FormButton label="Cancel qty" size="sm" variant="ghost" action={cancelItemQuantityForm} extra={{ item_id: l.order_item_id }} success="Quantity cancelled"
                  description={`Up to ${qty(Number(l.net_quantity) - Math.max(Number(l.planned_quantity), Number(l.dispatched)))} can be cancelled (not yet planned or dispatched).`}
                  fields={[{ name: "quantity", label: "Quantity to cancel", type: "number", required: true, min: 1 }, { name: "reason", label: "Reason", type: "textarea", required: true }]} />}</td>
            </tr>))}</tbody></table></div>
        {(jobs?.length ?? 0) > 0 && <div className="mt-3 flex flex-wrap gap-2 text-xs">{jobs!.map((j) => (
          <Link key={j.id} href={`/planning/jobs/${j.id}`} className="rounded border px-2 py-1 hover:bg-muted">{j.job_number} · {qty(j.planned_quantity)} · {String(j.status).replace(/_/g, " ")}</Link>))}</div>}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Communication"><CommunicationList orderId={id} limit={30} /></Panel>
        <Panel title="History" description="Every change, approval, cancellation and closure with the reason given.">
          <ul className="space-y-1.5 text-sm">{(history ?? []).map((h) => (
            <li key={h.id} className="rounded border p-2"><div className="flex justify-between text-xs text-muted-foreground"><span className="font-medium text-navy-900">{String(h.change_type ?? "").replace(/_/g, " ")}</span><span>{istDateTime(h.changed_at)}{h.changed_by_name ? ` · ${h.changed_by_name}` : ""}</span></div>
              {h.change_reason && <div className="text-xs">{h.change_reason}</div>}</li>))}
            {!history?.length && <li className="text-xs text-muted-foreground">No changes recorded.</li>}</ul>
        </Panel>
      </div>
    </div>
  );
}
