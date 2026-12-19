import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { KpiCard, Panel } from "@/components/analytics/ui";
import { HBars, LineChart } from "@/components/analytics/charts";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { inr, todayIst } from "@/lib/sales/meta";

export const metadata: Metadata = { title: "Sales dashboard" };
type R = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const fyStart = (d: string) => { const [y, m] = d.split("-").map(Number); return `${m >= 4 ? y : y - 1}-04-01`; };
const monthKey = (d: unknown) => String(d ?? "").slice(0, 7);
const monthLabel = (k: string) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(`${k}-15T12:00:00+05:30`));

export default async function SalesDashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["sales.view"]);
  const sp = await searchParams;
  const today = todayIst();
  const from = sp.from || fyStart(today), to = sp.to || today;
  const money = ctx.can("pricing.view") || ctx.can("receipts.manage");
  const supabase = await createClient();
  const [{ data: sales }, { data: quotes }, { data: orders }, { data: custs }, { data: prods }, { data: lines }] = await Promise.all([
    money ? allRows(supabase.from("v_sales_dispatch_lines").select("sale_date, customer_id, customer_name, product_id, product_name, quantity, taxable_value, total_value").gte("sale_date", [from, fyStart(today)].sort()[0]).lte("sale_date", to).order("transaction_id"), 50000)
      : Promise.resolve({ data: [] as R[] }),
    allRows(supabase.from("v_quotations").select("id, customer_id, quotation_date, effective_status, grand_total, is_latest, converted_order_id").eq("is_latest", true).order("id")),
    allRows(supabase.from("v_sales_order_board").select("id, customer_id, customer_name, order_date, stage, is_overdue, total_value, net_quantity, dispatched_quantity, pending_dispatch").order("id")),
    allRows(supabase.from("customers").select("id, customer_name").order("customer_name").order("id")),
    allRows(supabase.from("products").select("id, product_name").eq("is_active", true).order("product_name").order("id")),
    sp.product ? allRows(supabase.from("v_sales_order_lines").select("sales_order_id, product_id").eq("product_id", sp.product).order("order_item_id")) : Promise.resolve({ data: [] as R[] }),
  ]);
  const prodOrders = new Set((lines ?? []).map((l) => String(l.sales_order_id)));
  const S = ((sales ?? []) as R[]).filter((s) => (!sp.customer || s.customer_id === sp.customer) && (!sp.product || s.product_id === sp.product));
  const inRange = S.filter((s) => String(s.sale_date) >= from && String(s.sale_date) <= to);
  const Q = ((quotes ?? []) as R[]).filter((q) => !sp.customer || q.customer_id === sp.customer);
  const O = ((orders ?? []) as R[]).filter((o) => (!sp.customer || o.customer_id === sp.customer) && (!sp.product || prodOrders.has(String(o.id))));
  const month = today.slice(0, 7);
  const monthSales = S.filter((s) => monthKey(s.sale_date) === month).reduce((t, s) => t + n(s.total_value), 0);
  const fySales = S.filter((s) => String(s.sale_date) >= fyStart(today)).reduce((t, s) => t + n(s.total_value), 0);
  const rangeSales = inRange.reduce((t, s) => t + n(s.total_value), 0);
  const qIn = Q.filter((q) => String(q.quotation_date) >= from && String(q.quotation_date) <= to);
  const decided = qIn.filter((q) => ["accepted", "rejected", "expired"].includes(String(q.effective_status)));
  const conv = decided.length ? (decided.filter((q) => q.effective_status === "accepted").length / decided.length) * 100 : null;
  const stage = (s: string[]) => O.filter((o) => s.includes(String(o.stage)));

  // monthly trend over the range (at least the last 12 months)
  const months: string[] = [];
  { let d = new Date(`${from.slice(0, 7)}-15T12:00:00+05:30`); const end = new Date(`${to.slice(0, 7)}-15T12:00:00+05:30`);
    while (d <= end && months.length < 36) { months.push(d.toISOString().slice(0, 7)); d = new Date(d.getFullYear(), d.getMonth() + 1, 15); } }
  const byMonth = new Map<string, number>(); for (const s of inRange) byMonth.set(monthKey(s.sale_date), (byMonth.get(monthKey(s.sale_date)) ?? 0) + n(s.total_value));
  const ordersByMonth = new Map<string, number>(); for (const o of O.filter((o) => !["draft", "pending_approval", "cancelled"].includes(String(o.stage)))) ordersByMonth.set(monthKey(o.order_date), (ordersByMonth.get(monthKey(o.order_date)) ?? 0) + n(o.total_value));
  const group = (key: "customer" | "product") => {
    const m = new Map<string, { label: string; value: number; qty: number }>();
    for (const s of inRange) { const k = String(s[`${key}_id`] ?? "custom"); const x = m.get(k) ?? { label: String(s[`${key}_name`] ?? "Custom sheet"), value: 0, qty: 0 }; x.value += n(s.total_value); x.qty += n(s.quantity); m.set(k, x); }
    return [...m.entries()].sort((a, b) => b[1].value - a[1].value);
  };
  const topC = group("customer"), topP = group("product");
  const qs = new URLSearchParams(Object.entries({ from: sp.from, to: sp.to, customer: sp.customer, product: sp.product }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Sales" title="Sales dashboard" description="Sales value is dispatched quantity at the order price incl. GST. Quotation and order counts follow the filters."
        actions={<>{ctx.can("quotations.manage") && <Button asChild size="sm"><Link href="/sales/quotations/new">New quotation</Link></Button>}
          {ctx.can("orders.manage") && <Button asChild size="sm" variant="outline"><Link href="/sales/orders/new">New sales order</Link></Button>}</>} />
      <form className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3 text-sm">
        <label className="space-y-1"><span className="text-xs text-muted-foreground">From</span><Input type="date" name="from" defaultValue={from} aria-label="From" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">To</span><Input type="date" name="to" defaultValue={to} aria-label="To" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Customer</span><NativeSelect name="customer" defaultValue={sp.customer ?? ""} aria-label="Customer filter" className="w-56">
          <option value="">All customers</option>{(custs ?? []).map((c) => <option key={c.id} value={c.id}>{c.customer_name}</option>)}</NativeSelect></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Product</span><NativeSelect name="product" defaultValue={sp.product ?? ""} aria-label="Product filter" className="w-56">
          <option value="">All products</option>{(prods ?? []).map((p) => <option key={p.id} value={p.id}>{p.product_name}</option>)}</NativeSelect></label>
        <Button variant="outline">Apply</Button>{qs && <Button asChild variant="ghost"><Link href="/sales">Reset</Link></Button>}
      </form>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        {money && <KpiCard label="Sales this month" value={inr(monthSales, 0)} emphasis />}
        {money && <KpiCard label="Sales this financial year" value={inr(fySales, 0)} />}
        {money && <KpiCard label="Sales in period" value={inr(rangeSales, 0)} sub={`${from} → ${to}`} />}
        <KpiCard label="Pending quotations" value={Q.filter((q) => ["draft", "pending_approval", "approved", "sent", "under_negotiation"].includes(String(q.effective_status))).length} href="/sales/quotations" />
        <KpiCard label="Accepted quotations (period)" value={qIn.filter((q) => q.effective_status === "accepted").length} sub={`${Q.filter((q) => q.effective_status === "accepted" && !q.converted_order_id).length} not yet ordered`} href="/sales/quotations?tab=accepted" />
        <KpiCard label="Quotation conversion" value={conv === null ? "—" : `${conv.toFixed(1)}%`} hint="Accepted ÷ (accepted + rejected + expired) for quotations dated in the period, latest revisions." />
        <KpiCard label="Orders pending approval" value={stage(["pending_approval", "draft"]).length} href="/sales/orders?tab=approval" tone="warn" />
        <KpiCard label="Under production" value={stage(["approved", "production_planning", "in_production", "partially_ready"]).length} href="/sales/orders?tab=production" />
        <KpiCard label="Ready for dispatch" value={stage(["ready_for_dispatch"]).length} sub={`${stage(["partially_dispatched"]).length} partially dispatched`} href="/sales/orders?tab=ready" />
        <KpiCard label="Overdue orders" value={O.filter((o) => o.is_overdue).length} tone={O.some((o) => o.is_overdue) ? "bad" : "good"} href="/sales/orders?tab=overdue" />
      </div>
      {money && <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Monthly sales trend" description="Dispatched value vs approved order value by month (₹ incl. GST)." className="lg:col-span-2">
          <LineChart labels={months.map(monthLabel)} format="compact" series={[{ name: "Dispatched sales", values: months.map((m) => Math.round(byMonth.get(m) ?? 0)) },
            { name: "Orders booked", values: months.map((m) => Math.round(ordersByMonth.get(m) ?? 0)), dashed: true }]} />
        </Panel>
        <Panel title="Top customers" description="Sales in the period">
          <HBars format="compact" rows={topC.slice(0, 8).map(([id, x]) => ({ label: x.label, value: Math.round(x.value), href: `/sales/customers/${id}` }))} />
        </Panel>
        <Panel title="Top products" description="Sales in the period">
          <HBars format="compact" rows={topP.slice(0, 8).map(([id, x]) => ({ label: x.label, value: Math.round(x.value), href: id === "custom" ? undefined : `/sales/products/${id}` }))} />
        </Panel>
        <Panel title="Customer-wise sales" description="Period sales, quantity and share" className="lg:col-span-2">
          <div className="max-h-80 overflow-y-auto"><table className="data-table text-sm"><thead><tr><th>Customer</th><th className="text-right">Quantity</th><th className="text-right">Sales</th><th className="text-right">Share</th></tr></thead>
            <tbody>{topC.map(([id, x]) => (<tr key={id} className="border-b last:border-0"><td className="py-1"><Link className="text-primary hover:underline" href={`/sales/customers/${id}`}>{x.label}</Link></td>
              <td className="text-right tabular-nums">{new Intl.NumberFormat("en-IN").format(x.qty)}</td><td className="text-right tabular-nums">{inr(x.value, 0)}</td>
              <td className="text-right tabular-nums">{rangeSales ? `${((x.value / rangeSales) * 100).toFixed(1)}%` : "—"}</td></tr>))}
              {!topC.length && <tr><td colSpan={4} className="py-6 text-center text-xs text-muted-foreground">No dispatched sales in this period.</td></tr>}</tbody></table></div>
        </Panel>
      </div>}
      {!money && <p className="text-xs text-muted-foreground">Sales values are shown to users with pricing access.</p>}
    </div>
  );
}
