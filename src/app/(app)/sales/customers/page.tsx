import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiCard, LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { customerStatus, inr, istDate } from "@/lib/sales/meta";

export const metadata: Metadata = { title: "Customers" };
const tabs = [{ id: "active", label: "Active" }, { id: "on_hold", label: "On hold" }, { id: "inactive", label: "Inactive" }, { id: "all", label: "All" }];

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["customers.view", "sales.view"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "active";
  const q = (sp.q ?? "").trim().toLowerCase();
  const money = ctx.can("pricing.view") || ctx.can("receipts.manage");
  const supabase = await createClient();
  const [{ data: rows }, { data: bal }] = await Promise.all([
    allRows(supabase.from("v_customer_directory").select("*").order("customer_name").order("id")),
    money ? allRows(supabase.from("v_customer_outstanding").select("customer_id, outstanding, overdue, credit_limit").order("customer_id")) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const b = new Map((bal ?? []).map((x) => [String(x.customer_id), x]));
  const all = rows ?? [];
  const list = all.filter((c) => (tab === "all" || c.customer_status === tab)
    && (!q || [c.customer_name, c.company_name, c.city, c.contact_person, c.mobile, c.gst_number, c.customer_category].some((x) => String(x ?? "").toLowerCase().includes(q))));
  const outstanding = [...b.values()].reduce((s, x) => s + Number(x.outstanding ?? 0), 0);
  const overdue = [...b.values()].reduce((s, x) => s + Number(x.overdue ?? 0), 0);
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Sales" title="Customers" description="Customer master with contacts, addresses, commercial terms, specifications, quotations, orders and outstanding."
        actions={ctx.can("customers.manage") && <Button asChild><Link href="/sales/customers/new"><Plus /> New customer</Link></Button>} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Active customers" value={all.filter((c) => c.customer_status === "active").length} />
        <KpiCard label="On hold" value={all.filter((c) => c.customer_status === "on_hold").length} tone={all.some((c) => c.customer_status === "on_hold") ? "warn" : "neutral"} href="/sales/customers?tab=on_hold" />
        {money && <KpiCard label="Total outstanding" value={inr(outstanding, 0)} />}
        {money && <KpiCard label="Overdue (past credit period)" value={inr(overdue, 0)} tone={overdue > 0 ? "bad" : "good"} />}
      </div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/sales/customers?tab=${id}${q ? `&q=${encodeURIComponent(q)}` : ""}`} />
        <form className="flex gap-2"><input type="hidden" name="tab" value={tab} />
          <Input name="q" defaultValue={sp.q ?? ""} placeholder="Search name, city, mobile, GSTIN…" aria-label="Search customers" className="w-72" />
          <Button variant="outline" size="icon" aria-label="Search"><Search /></Button></form>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1100px] text-sm">
          <thead><tr><th className="px-3">Customer</th><th>City</th><th>Contact</th><th>GSTIN</th><th>Category</th><th>Terms</th>
            <th className="text-right">Products</th><th className="text-right">Open orders</th><th>Last order</th>
            {money && <><th className="text-right">Outstanding</th><th className="text-right">Overdue</th></>}<th>Status</th></tr></thead>
          <tbody>{list.map((c) => { const x = b.get(String(c.id)); const over = x && x.credit_limit !== null && Number(x.outstanding) > Number(x.credit_limit);
            return (
            <tr key={c.id} className="border-b last:border-0">
              <td className="px-3 py-2"><Link className="font-medium text-primary hover:underline" href={`/sales/customers/${c.id}`}>{c.customer_name}</Link>
                {c.company_name && c.company_name !== c.customer_name && <div className="text-xs text-muted-foreground">{c.company_name}</div>}</td>
              <td>{[c.city, c.state].filter(Boolean).join(", ") || "—"}</td>
              <td>{c.contact_person ?? "—"}<div className="text-xs text-muted-foreground">{c.mobile}</div></td>
              <td className="font-mono text-xs">{c.gst_number ?? "—"}</td><td>{c.customer_category ?? "—"}</td>
              <td className="text-xs">{c.payment_terms ?? "—"}{c.credit_period_days ? ` · ${c.credit_period_days} d` : ""}</td>
              <td className="text-right tabular-nums">{c.product_count}</td><td className="text-right tabular-nums">{c.open_orders}</td>
              <td>{c.last_order_date ? istDate(c.last_order_date) : "—"}</td>
              {money && <><td className={`text-right tabular-nums ${over ? "font-semibold text-breakdown" : ""}`}>{x ? inr(x.outstanding, 0) : "—"}</td>
                <td className={`text-right tabular-nums ${Number(x?.overdue) > 0 ? "text-breakdown" : ""}`}>{x ? inr(x.overdue, 0) : "—"}</td></>}
              <td><StatusPill meta={customerStatus} status={c.customer_status} /></td></tr>); })}
            {!list.length && <tr><td colSpan={12} className="py-10 text-center text-muted-foreground">No customers here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
