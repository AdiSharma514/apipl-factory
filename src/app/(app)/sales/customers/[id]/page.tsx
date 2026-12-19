import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FilePlus2, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { KpiCard, LinkTabs, Panel } from "@/components/analytics/ui";
import { FormButton } from "@/components/purchase/form-button";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { MessageComposer, type Template } from "@/components/sales/message-composer";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import {
  agreementStatus, channels, commTypes, creditNoteStatus, customerStatus, inr, istDate, label, orderStage, quotationStatus, receiptStatus, qty, specLine, todayIst,
} from "@/lib/sales/meta";
import { logCommunicationForm, setCustomerStatusForm } from "../../actions";
import { CommunicationList } from "@/components/sales/communication-list";

export const metadata: Metadata = { title: "Customer" };

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["customers.view", "sales.view"]);
  const { id } = await params;
  const sp = await searchParams;
  const money = ctx.can("pricing.view") || ctx.can("receipts.manage");
  const tabs = [{ id: "overview", label: "Overview" }, { id: "products", label: "Products & specifications" }, { id: "quotations", label: "Quotations" },
    { id: "orders", label: "Orders" }, ...(money ? [{ id: "account", label: "Outstanding" }, { id: "pricing", label: "Pricing" }] : []), { id: "communication", label: "Communication" }];
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "overview";
  const supabase = await createClient();
  const [{ data: c }, { data: dir }, { data: contacts }, { data: addresses }, { data: bal }, { data: templates }] = await Promise.all([
    supabase.from("customers").select("*").eq("id", id).maybeSingle(),
    supabase.from("v_customer_directory").select("*").eq("id", id).maybeSingle(),
    supabase.from("customer_contacts").select("*").eq("customer_id", id).order("is_primary", { ascending: false }).order("created_at"),
    supabase.from("customer_addresses").select("*").eq("customer_id", id).eq("is_active", true).order("address_type").order("is_default", { ascending: false }),
    money ? supabase.from("v_customer_outstanding").select("*").eq("customer_id", id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("message_templates").select("*").eq("is_active", true).order("name"),
  ]);
  if (!c) notFound();
  const primary = contacts?.find((x) => x.is_primary) ?? contacts?.[0];
  const tplValues = { customer: c.customer_name, contact: primary?.contact_name ?? c.contact_person ?? "Sir/Madam", company: "Aditi Products (India) Pvt Ltd", user: ctx.fullName,
    outstanding: bal ? new Intl.NumberFormat("en-IN").format(Number(bal.outstanding)) : undefined, overdue: bal ? new Intl.NumberFormat("en-IN").format(Number(bal.overdue)) : undefined };
  const canComm = ctx.can("customers.manage") || ctx.can("quotations.manage") || ctx.can("orders.manage") || ctx.can("receipts.manage");
  const overLimit = bal && bal.credit_limit !== null && Number(bal.outstanding) + Number(bal.open_order_value) > Number(bal.credit_limit);

  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Customer" title={c.customer_name} description={[c.company_name !== c.customer_name && c.company_name, c.city, c.state].filter(Boolean).join(" · ") || undefined}
        actions={<>
          {ctx.can("quotations.manage") && c.customer_status !== "inactive" && <Button asChild size="sm"><Link href={`/sales/quotations/new?customer=${c.id}`}><FilePlus2 /> Quotation</Link></Button>}
          {ctx.can("orders.manage") && c.customer_status !== "inactive" && <Button asChild size="sm" variant="outline"><Link href={`/sales/orders/new?customer=${c.id}`}><Plus /> Sales order</Link></Button>}
          <MessageComposer templates={(templates ?? []) as Template[]} values={tplValues} customerId={c.id} mobile={primary?.mobile ?? c.mobile} email={primary?.email ?? c.email} canLog={canComm}
            only={money ? ["payment_followup", "remark"] : ["remark"]} />
          {ctx.can("customers.manage") && <>
            <Button asChild size="sm" variant="outline"><Link href={`/sales/customers/${c.id}/edit`}><Pencil /> Edit</Link></Button>
            <FormButton label="Change status" title="Customer status" description="Orders cannot be approved for a customer on hold or inactive. New quotations need an active customer."
              action={setCustomerStatusForm} extra={{ customer_id: c.id }} success="Status changed"
              fields={[{ name: "status", label: "Status", type: "select", required: true, defaultValue: c.customer_status,
                options: [{ value: "active", label: "Active" }, { value: "on_hold", label: "On hold" }, { value: "inactive", label: "Inactive" }] },
                { name: "reason", label: "Reason (required for on hold / inactive)", type: "textarea" }]} /></>}
        </>} />
      <div className="flex flex-wrap items-center gap-2"><StatusPill meta={customerStatus} status={c.customer_status} />
        {c.status_reason && c.customer_status !== "active" && <span className="text-sm text-muted-foreground">{c.status_reason}</span>}</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <KpiCard label="Products" value={dir?.product_count ?? 0} href={`/sales/customers/${id}?tab=products`} />
        <KpiCard label="Open orders" value={dir?.open_orders ?? 0} href={`/sales/customers/${id}?tab=orders`} />
        {bal && <KpiCard label="Outstanding" value={inr(bal.outstanding, 0)} tone={overLimit ? "bad" : "neutral"} sub={bal.credit_limit !== null ? `Limit ${inr(bal.credit_limit, 0)}` : "No credit limit"} href={`/sales/customers/${id}?tab=account`} />}
        {bal && <KpiCard label="Overdue" value={inr(bal.overdue, 0)} tone={Number(bal.overdue) > 0 ? "bad" : "good"} sub={c.credit_period_days ? `Credit period ${c.credit_period_days} days` : "No credit period set"} />}
        {bal && <KpiCard label="Approved, not dispatched" value={inr(bal.open_order_value, 0)} hint="Value of approved open orders still to be dispatched (credit exposure)." />}
      </div>
      <LinkTabs tabs={tabs} active={tab} hrefFor={(t) => `/sales/customers/${id}?tab=${t}`} />

      {tab === "overview" && <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Details">
          <Facts items={[["GSTIN", c.gst_number], ["PAN", c.pan], ["Category", c.customer_category], ["PIN", c.pin_code], ["Payment terms", c.payment_terms],
            ["Credit period", c.credit_period_days ? `${c.credit_period_days} days` : null], ["Credit limit", money && c.credit_limit !== null ? inr(c.credit_limit, 0) : null],
            ["Default GST", c.default_gst_pct !== null ? `${Number(c.default_gst_pct)}%` : "By product type"], ["Freight terms", c.freight_terms],
            ["Preferred transporter", dir?.preferred_transporter], ["Alternate mobile", c.alt_mobile], ["Special instructions", c.special_instructions]]} />
        </Panel>
        <Panel title="Contacts">
          <ul className="divide-y text-sm">{(contacts ?? []).map((x) => (
            <li key={x.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span><span className="font-medium">{x.contact_name}</span>{x.is_primary && <span className="ml-1.5 rounded bg-muted px-1 text-[11px]">primary</span>}
              {x.designation && <span className="text-muted-foreground"> · {x.designation}</span>}</span>
              <span className="text-muted-foreground">{[x.mobile && <a key="m" className="hover:underline" href={`tel:${x.mobile}`}>{x.mobile}</a>, x.email && <a key="e" className="ml-2 hover:underline" href={`mailto:${x.email}`}>{x.email}</a>]}</span></li>))}
            {!contacts?.length && <li className="py-2 text-xs text-muted-foreground">No contacts recorded.</li>}</ul>
        </Panel>
        <Panel title="Addresses" className="lg:col-span-2">
          <div className="grid gap-2 md:grid-cols-2">{(addresses ?? []).map((a) => (
            <div key={a.id} className="rounded-md border p-2 text-sm"><div className="text-xs font-semibold capitalize text-muted-foreground">{a.address_type}{a.label ? ` · ${a.label}` : ""}{a.is_default ? " · default" : ""}</div>
              <div>{a.address}</div><div className="text-xs text-muted-foreground">{[a.city, a.state, a.pin_code].filter(Boolean).join(", ")}{a.gstin ? ` · GSTIN ${a.gstin}` : ""}</div></div>))}
            {!addresses?.length && <p className="text-xs text-muted-foreground">No addresses recorded — orders need a billing and delivery address before approval.</p>}</div>
        </Panel>
      </div>}

      {tab === "products" && <ProductsTab id={id} canManage={ctx.can("products.manage")} />}
      {tab === "quotations" && <QuotationsTab id={id} />}
      {tab === "orders" && <OrdersTab id={id} />}
      {tab === "account" && money && <AccountTab id={id} bal={bal as Record<string, unknown> | null} />}
      {tab === "pricing" && money && <PricingTab id={id} canManage={ctx.can("pricing.manage")} />}
      {tab === "communication" && <Panel title="Communication history" description="System entries (quotation sent, accepted, order approved) and calls, visits and messages recorded by the team."
        actions={canComm && <FormButton label="Record communication" action={logCommunicationForm} extra={{ customer_id: id }} success="Recorded"
          fields={[{ name: "comm_type", label: "Type", type: "select", required: true, defaultValue: "call", options: Object.entries(commTypes).map(([value, l]) => ({ value, label: l })) },
            { name: "channel", label: "Channel", type: "select", required: true, defaultValue: "phone", options: Object.entries(channels).map(([value, l]) => ({ value, label: l })) },
            { name: "contact_name", label: "Spoke with", type: "text", defaultValue: primary?.contact_name ?? "" }, { name: "subject", label: "Subject", type: "text" },
            { name: "message", label: "What was discussed / committed", type: "textarea", required: true }, { name: "follow_up_date", label: "Follow up on", type: "date" }]} />}>
        <CommunicationList customerId={id} />
      </Panel>}
    </div>
  );
}

async function ProductsTab({ id, canManage }: { id: string; canManage: boolean }) {
  const supabase = await createClient();
  const { data: prods } = await allRows(supabase.from("products").select("id, product_name, product_type, product_category, is_active, length, width, height, dimension_unit, ply, gsm_config, bf_config, current_spec_id, hsn_code")
    .eq("customer_id", id).order("product_name").order("id"));
  const ids = (prods ?? []).map((p) => p.current_spec_id).filter(Boolean);
  const { data: revs } = ids.length ? await supabase.from("product_spec_revisions").select("id, revision_no, flute_combination, box_type, printing_required, printing_colours, joint_type").in("id", ids) : { data: [] };
  const r = new Map((revs ?? []).map((x) => [x.id, x]));
  return (
    <Panel title="Products and specifications" description="Every product carries its specification revisions; orders keep the revision they were approved with."
      actions={canManage && <Button asChild size="sm"><Link href={`/sales/products/new?customer=${id}`}><Plus /> Product</Link></Button>}>
      <div className="overflow-x-auto"><table className="data-table min-w-[900px] text-sm"><thead><tr><th>Product</th><th>Type</th><th>Specification</th><th>Revision</th><th>Printing</th><th>Status</th></tr></thead>
        <tbody>{(prods ?? []).map((p) => { const x = r.get(p.current_spec_id); return (
          <tr key={p.id} className="border-b last:border-0"><td className="py-1.5"><Link className="font-medium text-primary hover:underline" href={`/sales/products/${p.id}`}>{p.product_name}</Link></td>
            <td className="capitalize">{p.product_type}</td><td className="text-xs">{specLine({ ...p, flute_combination: x?.flute_combination })}</td>
            <td>{x ? `R${x.revision_no}` : "—"}</td><td className="text-xs">{x?.printing_required ? `${x.printing_colours ?? ""} colour` : "Plain"}</td>
            <td>{p.is_active ? "Active" : "Inactive"}</td></tr>); })}
          {!prods?.length && <tr><td colSpan={6} className="py-6 text-center text-xs text-muted-foreground">No products for this customer yet.</td></tr>}</tbody></table></div>
    </Panel>
  );
}

async function QuotationsTab({ id }: { id: string }) {
  const supabase = await createClient();
  const { data } = await supabase.from("v_quotations").select("*").eq("customer_id", id).order("quotation_date", { ascending: false }).order("revision_no", { ascending: false }).limit(300);
  return (
    <Panel title="Quotation history">
      <div className="overflow-x-auto"><table className="data-table min-w-[800px] text-sm"><thead><tr><th>Quotation</th><th>Date</th><th>Valid until</th><th>Items</th><th className="text-right">Value</th><th>Status</th><th>Order</th></tr></thead>
        <tbody>{(data ?? []).map((q) => (
          <tr key={q.id} className="border-b last:border-0"><td className="py-1.5"><Link className="font-medium text-primary hover:underline" href={`/sales/quotations/${q.id}`}>{label(q)}</Link></td>
            <td>{istDate(q.quotation_date)}</td><td>{istDate(q.valid_until)}</td><td className="max-w-[320px] truncate text-xs">{q.items_text}</td>
            <td className="text-right tabular-nums">{inr(q.grand_total, 0)}</td><td><StatusPill meta={quotationStatus} status={q.effective_status} /></td>
            <td>{q.converted_order_id ? <Link className="text-primary hover:underline" href={`/sales/orders/${q.converted_order_id}`}>{q.converted_order_number}</Link> : "—"}</td></tr>))}
          {!data?.length && <tr><td colSpan={7} className="py-6 text-center text-xs text-muted-foreground">No quotations.</td></tr>}</tbody></table></div>
    </Panel>
  );
}

async function OrdersTab({ id }: { id: string }) {
  const supabase = await createClient();
  const { data } = await supabase.from("v_sales_order_board").select("*").eq("customer_id", id).order("order_date", { ascending: false }).limit(300);
  return (
    <Panel title="Order history" description="Stage and quantities follow production and dispatch automatically.">
      <div className="overflow-x-auto"><table className="data-table min-w-[900px] text-sm"><thead><tr><th>Order</th><th>PO</th><th>Date</th><th>Delivery</th><th className="text-right">Quantity</th>
        <th className="text-right">Dispatched</th><th className="text-right">Value</th><th>Stage</th></tr></thead>
        <tbody>{(data ?? []).map((o) => (
          <tr key={o.id} className="border-b last:border-0"><td className="py-1.5"><Link className="font-medium text-primary hover:underline" href={`/sales/orders/${o.id}`}>{o.order_number}</Link></td>
            <td>{o.customer_po_number}</td><td>{istDate(o.order_date)}</td><td className={o.is_overdue ? "font-medium text-breakdown" : ""}>{istDate(o.delivery_date)}</td>
            <td className="text-right tabular-nums">{qty(o.net_quantity)}</td><td className="text-right tabular-nums">{qty(o.dispatched_quantity)}</td>
            <td className="text-right tabular-nums">{inr(o.total_value, 0)}</td><td><StatusPill meta={orderStage} status={o.stage} /></td></tr>))}
          {!data?.length && <tr><td colSpan={8} className="py-6 text-center text-xs text-muted-foreground">No orders.</td></tr>}</tbody></table></div>
    </Panel>
  );
}

async function AccountTab({ id, bal }: { id: string; bal: Record<string, unknown> | null }) {
  const supabase = await createClient();
  const [{ data: sales }, { data: rec }, { data: cn }] = await Promise.all([
    supabase.from("v_sales_dispatch_lines").select("*").eq("customer_id", id).order("sale_date", { ascending: false }).limit(200),
    supabase.from("v_customer_receipts").select("*").eq("customer_id", id).order("receipt_date", { ascending: false }).limit(200),
    supabase.from("v_credit_notes").select("*").eq("customer_id", id).order("note_date", { ascending: false }).limit(200),
  ]);
  return (
    <div className="space-y-4">
      {bal && <Panel title="Account summary" description="Outstanding = opening balance + dispatched value (at the order price incl. GST) − receipts − approved credit notes. Returns change it only through an approved credit note.">
        <Facts items={[["Opening balance", inr(bal.opening_balance)], ["Dispatched value", inr(bal.sales_value)], ["Receipts", inr(bal.receipts)], ["Approved credit notes", inr(bal.credit_notes)],
          ["Outstanding", inr(bal.outstanding)], ["Overdue", inr(bal.overdue)], ["Last sale", istDate(bal.last_sale_date)], ["Last receipt", istDate(bal.last_receipt_date)]]} />
        <div className="mt-3 flex gap-2"><Button asChild size="sm" variant="outline"><Link href={`/sales/receipts?customer=${id}`}>Receipts & credit notes</Link></Button></div>
      </Panel>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Dispatched sales">
          <table className="data-table text-sm"><thead><tr><th>Date</th><th>Order</th><th>Product</th><th className="text-right">Qty</th><th className="text-right">Value</th></tr></thead>
            <tbody>{(sales ?? []).map((s) => (<tr key={s.transaction_id} className="border-b last:border-0"><td className="py-1">{istDate(s.sale_date)}</td><td>{s.order_number}</td><td className="text-xs">{s.product_name}</td>
              <td className="text-right tabular-nums">{qty(s.quantity)}</td><td className="text-right tabular-nums">{inr(s.total_value, 0)}</td></tr>))}
              {!sales?.length && <tr><td colSpan={5} className="py-4 text-center text-xs text-muted-foreground">Nothing dispatched yet.</td></tr>}</tbody></table>
        </Panel>
        <Panel title="Receipts and credit notes">
          <table className="data-table text-sm"><thead><tr><th>Date</th><th>Document</th><th>Detail</th><th className="text-right">Amount</th><th>Status</th></tr></thead>
            <tbody>{[...(rec ?? []).map((r) => ({ k: r.id, d: r.receipt_date, n: r.receipt_number, t: `${r.mode.replace(/_/g, " ")}${r.reference ? ` · ${r.reference}` : ""}`, a: r.amount, s: <StatusPill meta={receiptStatus} status={r.status} /> })),
              ...(cn ?? []).map((n) => ({ k: n.id, d: n.note_date, n: n.credit_note_number, t: n.reason, a: -Number(n.total_amount), s: <StatusPill meta={creditNoteStatus} status={n.status} /> }))]
              .sort((a, b) => String(b.d).localeCompare(String(a.d))).map((x) => (
                <tr key={x.k} className="border-b last:border-0"><td className="py-1">{istDate(x.d)}</td><td>{x.n}</td><td className="max-w-[200px] truncate text-xs">{x.t}</td>
                  <td className="text-right tabular-nums">{inr(Math.abs(Number(x.a)), 0)}</td><td>{x.s}</td></tr>))}
              {!rec?.length && !cn?.length && <tr><td colSpan={5} className="py-4 text-center text-xs text-muted-foreground">No receipts or credit notes.</td></tr>}</tbody></table>
        </Panel>
      </div>
    </div>
  );
}

async function PricingTab({ id, canManage }: { id: string; canManage: boolean }) {
  const supabase = await createClient();
  const [{ data: ag }, { data: hist }] = await Promise.all([
    supabase.from("v_price_agreements").select("*").eq("customer_id", id).order("product_name").order("min_quantity").order("effective_from", { ascending: false }),
    supabase.from("v_customer_price_history").select("*").eq("customer_id", id).order("price_date", { ascending: false }).limit(200),
  ]);
  const today = todayIst();
  return (
    <div className="space-y-4">
      <Panel title="Price agreements" description="Agreed rates per product, with quantity slabs and validity. Accepted quotations add an agreement automatically."
        actions={canManage && <Button asChild size="sm"><Link href={`/sales/pricing?customer=${id}&new=1`}><Plus /> Agreement</Link></Button>}>
        <div className="overflow-x-auto"><table className="data-table min-w-[800px] text-sm"><thead><tr><th>Product</th><th className="text-right">From qty</th><th className="text-right">Rate</th><th>Effective</th><th>Source</th><th>Status</th></tr></thead>
          <tbody>{(ag ?? []).map((a) => (<tr key={a.id} className={`border-b last:border-0 ${a.status !== "active" ? "text-muted-foreground" : ""}`}><td className="py-1.5">{a.product_name}</td>
            <td className="text-right tabular-nums">{qty(a.min_quantity)}</td><td className="text-right font-medium tabular-nums">{inr(a.rate)}</td>
            <td className="text-xs">{istDate(a.effective_from)} → {a.effective_to ? istDate(a.effective_to) : "open"}{a.status === "active" && a.effective_from > today ? " (future)" : ""}</td>
            <td className="text-xs">{a.quotation_label ? `Quotation ${a.quotation_label}` : "Manual"}{a.change_reason ? ` · ${a.change_reason}` : ""}</td>
            <td><StatusPill meta={agreementStatus} status={a.status} /></td></tr>))}
            {!ag?.length && <tr><td colSpan={6} className="py-4 text-center text-xs text-muted-foreground">No price agreements.</td></tr>}</tbody></table></div>
      </Panel>
      <Panel title="Price history" description="Agreed, quoted and ordered prices for this customer, newest first.">
        <div className="overflow-x-auto"><table className="data-table min-w-[800px] text-sm"><thead><tr><th>Date</th><th>Kind</th><th>Product</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Net rate</th><th>Reference</th></tr></thead>
          <tbody>{(hist ?? []).map((h, i) => (<tr key={i} className="border-b last:border-0"><td className="py-1">{istDate(h.price_date)}</td><td className="capitalize">{h.kind}</td><td>{h.product_name}</td>
            <td className="text-right tabular-nums">{qty(h.quantity)}</td><td className="text-right tabular-nums">{inr(h.rate)}</td><td className="text-right tabular-nums">{inr(h.net_rate)}</td><td className="text-xs">{h.reference}</td></tr>))}
            {!hist?.length && <tr><td colSpan={7} className="py-4 text-center text-xs text-muted-foreground">No prices yet.</td></tr>}</tbody></table></div>
      </Panel>
    </div>
  );
}

