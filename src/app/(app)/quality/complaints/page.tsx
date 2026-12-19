import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { LinkTabs } from "@/components/analytics/ui";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, qty, todayIst } from "@/lib/purchase/meta";
import { complaintCategories, complaintCategory, complaintStatus, severities, severityMeta } from "@/lib/quality/meta";
import { newComplaint } from "../actions";

export const metadata: Metadata = { title: "Customer complaints" };
const tabs = [{ id: "open", label: "Open" }, { id: "closed", label: "Closed" }, { id: "all", label: "All" }, { id: "customers", label: "By customer" }];

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["quality.view", "quality.raise", "quality.manage"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  let q = supabase.from("v_customer_complaints").select("*").order("complaint_date", { ascending: false }).order("complaint_number", { ascending: false }).limit(1000);
  if (tab === "open") q = q.not("status", "in", "(closed,cancelled)");
  if (tab === "closed") q = q.in("status", ["closed", "cancelled"]);
  const [{ data }, { data: custs }, { data: prods }, { data: orders }] = await Promise.all([
    q, supabase.from("customers").select("id, customer_name").order("customer_name").limit(3000),
    supabase.from("products").select("id, product_name").eq("is_active", true).order("product_name").limit(5000),
    supabase.from("sales_orders").select("id, order_number, customer_id").order("created_at", { ascending: false }).limit(1000),
  ]);
  const rows = data ?? [];
  const byCust = new Map<string, { name: string; total: number; open: number; qty: number; age: number[]; cats: Map<string, number> }>();
  const ages = (): number[] => [];
  for (const c of rows) {
    const x = byCust.get(c.customer_id) ?? { name: c.customer_name, total: 0, open: 0, qty: 0, age: ages(), cats: new Map<string, number>() };
    x.total++; if (!["closed", "cancelled"].includes(c.status)) x.open++; x.qty += Number(c.affected_quantity ?? 0);
    if (c.status === "closed") x.age.push(Number(c.age_days)); x.cats.set(c.category, (x.cats.get(c.category) ?? 0) + 1); byCust.set(c.customer_id, x);
  }
  const closureDays = 7;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Quality" title="Customer complaints" description="Record what the customer reported, investigate, link an NCR and CAPA, and close with the customer's response."
        actions={(ctx.can("quality.raise") || ctx.can("quality.manage")) && <FormButton label="Record complaint" variant="default" title="New customer complaint" action={newComplaint} idempotent success="Complaint recorded"
          fields={[{ name: "customer_id", label: "Customer", type: "select", required: true, options: (custs ?? []).map((c) => ({ value: c.id, label: c.customer_name })) },
            { name: "complaint_date", label: "Complaint date", type: "date", required: true, defaultValue: todayIst() },
            { name: "category", label: "Category", type: "select", required: true, options: complaintCategories },
            { name: "severity", label: "Severity", type: "select", required: true, defaultValue: "medium", options: severities },
            { name: "description", label: "What the customer reported", type: "textarea", required: true },
            { name: "product_id", label: "Product", type: "select", options: (prods ?? []).map((p) => ({ value: p.id, label: p.product_name })) },
            { name: "sales_order_id", label: "Sales order", type: "select", options: (orders ?? []).map((o) => ({ value: o.id, label: o.order_number })) },
            { name: "affected_quantity", label: "Affected quantity", type: "number", min: 0 }]} />} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/quality/complaints?tab=${id}`} />
      {tab === "customers" ? (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[800px] text-sm">
          <thead><tr><th className="px-3">Customer</th><th className="text-right">Complaints</th><th className="text-right">Open</th><th className="text-right">Affected qty</th><th className="text-right">Avg. days to close</th><th>Main categories</th></tr></thead>
          <tbody>{[...byCust.entries()].sort((a, b) => b[1].total - a[1].total).map(([id, x]) => (
            <tr key={id} className="border-b last:border-0"><td className="px-3 py-2"><Link className="text-primary hover:underline" href={`/sales/customers/${id}`}>{x.name}</Link></td>
              <td className="text-right tabular-nums">{x.total}</td><td className="text-right tabular-nums">{x.open}</td><td className="text-right tabular-nums">{qty(x.qty)}</td>
              <td className="text-right tabular-nums">{x.age.length ? (x.age.reduce((a, b) => a + b, 0) / x.age.length).toFixed(1) : "—"}</td>
              <td className="text-xs">{[...x.cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, k]) => `${complaintCategory(c)} (${k})`).join(", ")}</td></tr>))}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1150px] text-sm">
          <thead><tr><th className="px-3">Complaint</th><th>Date</th><th>Customer</th><th>Category</th><th>Product / order</th><th className="text-right">Qty</th><th>Severity</th><th className="text-right">Age</th><th>NCR</th><th>Status</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/quality/complaints/${c.id}`}>{c.complaint_number}</Link></td>
              <td>{istDate(c.complaint_date)}</td><td>{c.customer_name}</td>
              <td>{complaintCategory(c.category)}<div className="max-w-64 truncate text-[11px] text-muted-foreground">{c.description}</div></td>
              <td className="text-xs">{c.product_name ?? "—"}{c.order_number ? <div className="text-muted-foreground">{c.order_number}</div> : null}</td>
              <td className="text-right tabular-nums">{c.affected_quantity !== null ? qty(c.affected_quantity) : "—"}</td>
              <td><StatusPill meta={severityMeta} status={c.severity} /></td>
              <td className={`text-right tabular-nums ${!["closed", "cancelled"].includes(c.status) && Number(c.age_days) > closureDays ? "font-medium text-destructive" : ""}`}>{c.age_days} d</td>
              <td className="text-xs">{c.ncr_number ? <Link className="text-primary hover:underline" href={`/quality/ncr/${c.ncr_id}`}>{c.ncr_number}</Link> : "—"}</td>
              <td><StatusPill meta={complaintStatus} status={c.status} /></td></tr>))}
            {!rows.length && <tr><td colSpan={10} className="py-10 text-center text-muted-foreground">No complaints here.</td></tr>}</tbody></table></div>
      )}
    </div>
  );
}
