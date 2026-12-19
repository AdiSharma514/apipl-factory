import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { LinkTabs, Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { AgreementForm } from "@/components/sales/agreement-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { customerOption, productOption } from "@/lib/pick-options";
import { agreementStatus, inr, istDate, qty, todayIst } from "@/lib/sales/meta";
import { cancelPriceAgreement } from "../actions";

export const metadata: Metadata = { title: "Customer pricing" };
const tabs = [{ id: "current", label: "Current prices" }, { id: "history", label: "Price history" }, { id: "all", label: "All agreements" }];

export default async function PricingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["pricing.view", "pricing.manage"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "current";
  const supabase = await createClient();
  const today = todayIst();
  const [{ data: ag }, { data: hist }, { data: cs }, { data: ps }] = await Promise.all([
    allRows(supabase.from("v_price_agreements").select("*").order("customer_name").order("product_name").order("min_quantity").order("effective_from", { ascending: false }).order("id")),
    tab === "history" ? allRows(supabase.from("v_customer_price_history").select("*").order("price_date", { ascending: false }).order("source_id"), 3000) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    allRows(supabase.from("customers").select("id, customer_name, customer_code, contact_person, mobile, gst_number, city, is_active").order("customer_name").order("id")),
    allRows(supabase.from("products").select("id, product_code, product_name, customer_id, length, width, height, dimension_unit, ply, gsm_config, is_active").eq("is_active", true).order("product_name").order("id")),
  ]);
  const f = (r: Record<string, unknown>) => (!sp.customer || r.customer_id === sp.customer) && (!sp.product || r.product_id === sp.product);
  const rows = (ag ?? []).filter(f).filter((a) => tab === "all" || a.is_current || (a.status === "active" && a.effective_from > today));
  const cname = sp.customer ? cs?.find((c) => c.id === sp.customer)?.customer_name : null;
  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Sales" title="Customer pricing" description="Agreed prices per customer and product, with quantity slabs, validity and full revision history. The previous price is shown when quoting or ordering." />
      {ctx.can("pricing.manage") && <Panel title="New or revised price"><AgreementForm customers={(cs ?? []).map((c) => customerOption(c))}
        products={(ps ?? []).map((p) => ({ ...productOption(p), customer_id: p.customer_id }))} initialCustomer={sp.customer} today={today} /></Panel>}
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/sales/pricing?tab=${id}${sp.customer ? `&customer=${sp.customer}` : ""}`} />
      {cname && <p className="text-sm">Showing <span className="font-medium">{cname}</span> · <Link className="text-primary hover:underline" href={`/sales/pricing?tab=${tab}`}>all customers</Link></p>}
      {tab !== "history" ? (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1100px] text-sm">
          <thead><tr><th className="px-3">Customer</th><th>Product</th><th className="text-right">From qty</th><th className="text-right">Rate</th><th>Effective</th><th>Source / reason</th><th>Set by</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id} className={`border-b last:border-0 ${a.status !== "active" ? "text-muted-foreground" : ""}`}>
              <td className="px-3 py-1.5"><Link className="hover:underline" href={`/sales/pricing?tab=${tab}&customer=${a.customer_id}`}>{a.customer_name}</Link></td>
              <td><Link className="text-primary hover:underline" href={`/sales/products/${a.product_id}`}>{a.product_name}</Link></td>
              <td className="text-right tabular-nums">{qty(a.min_quantity)}</td><td className="text-right font-medium tabular-nums">{inr(a.rate)}</td>
              <td className="text-xs">{istDate(a.effective_from)} → {a.effective_to ? istDate(a.effective_to) : "open"}{a.status === "active" && a.effective_from > today ? " · future" : ""}</td>
              <td className="max-w-[260px] text-xs">{a.quotation_label ? `Accepted quotation ${a.quotation_label}` : "Manual"}{a.change_reason ? ` · ${a.change_reason}` : ""}</td>
              <td className="text-xs">{a.created_by_name}</td><td><StatusPill meta={agreementStatus} status={a.status} /></td>
              <td className="text-right">{a.status === "active" && ctx.can("pricing.manage") && <CommandButton label="Cancel" variant="ghost" run={cancelPriceAgreement.bind(null, a.id)} reason={{ label: "Reason", required: true }} success="Agreement cancelled" />}</td></tr>))}
            {!rows.length && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">No prices here.</td></tr>}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1000px] text-sm">
          <thead><tr><th className="px-3">Date</th><th>Customer</th><th>Product</th><th>Kind</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Net rate</th><th>Reference</th><th>Status</th></tr></thead>
          <tbody>{(hist ?? []).filter(f).slice(0, 1500).map((h, i) => (
            <tr key={i} className="border-b last:border-0"><td className="px-3 py-1">{istDate(h.price_date)}</td><td>{String(h.customer_name)}</td><td>{String(h.product_name)}</td><td className="capitalize">{String(h.kind)}</td>
              <td className="text-right tabular-nums">{qty(h.quantity)}</td><td className="text-right tabular-nums">{inr(h.rate)}</td><td className="text-right tabular-nums">{inr(h.net_rate)}</td>
              <td className="text-xs">{String(h.reference ?? "")}</td><td className="text-xs">{String(h.status ?? "").replace(/_/g, " ")}</td></tr>))}</tbody></table></div>
      )}
    </div>
  );
}
