import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars } from "@/components/analytics/charts";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, LinkTabs, Note, NotAvailable, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions } from "@/lib/analytics/queries";
import { fmtPct, fmtQty, type CustomerRow, type FulfilmentRow } from "@/lib/analytics/meta";
import { pct, requireAny, sum } from "@/lib/analytics/page";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Customer & order performance" };
const ranks = [
  { id: "orders", label: "Order volume", value: (c: CustomerRow) => Number(c.ordered_quantity) },
  { id: "production", label: "Production volume", value: (c: CustomerRow) => Number(c.production_quantity) },
  { id: "dispatch", label: "Dispatch volume", value: (c: CustomerRow) => Number(c.dispatched_quantity) },
  { id: "delivery", label: "Delivery performance", value: (c: CustomerRow) => (c.on_time_pct === null ? -1 : Number(c.on_time_pct)) },
];
const stageLabel: Record<string, string> = { completed: "Completed", pending_production: "Pending production", pending_dispatch: "Pending dispatch" };
const stateLabel: Record<string, string> = { completed: "Fulfilled", partially_fulfilled: "Partially fulfilled", not_started: "Nothing dispatched" };

export default async function CustomersAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["analytics.orders", "analytics.dispatch", "analytics.control_tower"]);
  const sp = await searchParams;
  const f = parseAnalytics(sp, "this_month");
  const tab = f.tab === "fulfilment" ? "fulfilment" : "customers";
  const rank = ranks.find((r) => r.id === sp.rank) ?? ranks[0];
  const supabase = await createClient();
  const [customers, items, options] = await Promise.all([
    tab === "customers" ? analytics<CustomerRow>(supabase, "analytics_customers", f, { only: ["customer", "product"] }) : [],
    tab === "fulfilment" ? analytics<FulfilmentRow>(supabase, "analytics_order_fulfilment", f, { only: ["customer", "product"] }) : [],
    loadFilterOptions(supabase, ["customers", "products"]),
  ]);
  const qs = (patch: Record<string, string | null> = {}) => analyticsQs(f, patch);
  const ranked = [...customers].sort((a, b) => rank.value(b) - rank.value(a)).filter((c) => rank.value(c) > 0);

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Customers & order fulfilment" description={`${periodLabel(f)} · fulfilment % = dispatched ÷ ordered`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "customer", label: "Customer", options: options.customers }, { key: "product", label: "Product", options: options.products }]} />
      <LinkTabs tabs={[{ id: "customers", label: "Customer performance" }, { id: "fulfilment", label: "Order fulfilment" }]} active={tab}
        hrefFor={(id) => `/analytics/customers?${qs({ tab: id === "customers" ? null : id })}`} />

      {tab === "customers" && (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-3">
            <Panel title="Customer ranking" description="Choose what to rank by"
              actions={<div className="flex flex-wrap gap-1">{ranks.map((r) => (
                <Link key={r.id} href={`/analytics/customers?${qs()}&rank=${r.id}`} className={cn("rounded px-2 py-0.5", r.id === rank.id ? "bg-navy-900 text-white" : "bg-muted hover:bg-accent")}>{r.label}</Link>
              ))}</div>}>
              <HBars format={rank.id === "delivery" ? "pct0" : undefined} rows={ranked.slice(0, 12).map((c) => ({ label: c.customer_name, value: rank.value(c),
                href: `/analytics/customers?${qs({ customer: c.customer_id })}` }))} empty="No activity for these filters." />
            </Panel>
            <div className="grid grid-cols-2 gap-2 self-start xl:col-span-2 xl:grid-cols-3">
              <KpiCard label="Customers with activity" value={customers.length} />
              <KpiCard label="Ordered in period" value={fmtQty(sum(customers, (c) => c.ordered_quantity))} />
              <KpiCard label="Dispatched in period" value={fmtQty(sum(customers, (c) => c.dispatched_quantity))} />
              <KpiCard label="Pending order quantity (now)" value={fmtQty(sum(customers, (c) => c.pending_order_quantity))} href={`/analytics/customers?${qs({ tab: "fulfilment" })}`} />
              <KpiCard label="Overdue orders (now)" value={sum(customers, (c) => c.overdue_orders)} tone={sum(customers, (c) => c.overdue_orders) ? "bad" : "good"} href={`/analytics/customers?${qs({ tab: "fulfilment" })}`} />
              <KpiCard label="On-time delivery" value={fmtPct(pct(sum(customers, (c) => c.items_on_time), sum(customers, (c) => c.items_due)))}
                hint="Order lines due in the period that were fully dispatched by their delivery date" />
            </div>
          </div>
          <Panel title="Customer performance">
            <AnalyticsTable initialSort={{ key: "ordered", dir: "desc" }}
              cols={[{ key: "customer", label: "Customer", link: "href" }, { key: "orders", label: "Orders (period)", type: "number" }, { key: "ordered", label: "Ordered qty", type: "number" },
                { key: "production", label: "Production (finished)", type: "number" }, { key: "dispatched", label: "Dispatched", type: "number" },
                { key: "pending", label: "Pending order qty", type: "number" }, { key: "lead", label: "Avg production lead time (days)", type: "number", decimals: 1, help: "Order confirmation → job completion, jobs completed in the period" },
                { key: "otd", label: "On-time %", type: "percent" }, { key: "rej", label: "Rejection %", type: "percent", decimals: 2 },
                { key: "open", label: "Open orders", type: "number" }, { key: "overdue", label: "Overdue orders", type: "number" }]}
              rows={customers.map((c) => ({ customer: c.customer_name, href: `/analytics/customers?${qs({ customer: c.customer_id, tab: "fulfilment" })}`, orders: c.orders_in_period, ordered: c.ordered_quantity,
                production: c.production_quantity, dispatched: c.dispatched_quantity, pending: c.pending_order_quantity, lead: c.avg_lead_time_days, otd: c.on_time_pct, rej: c.rejection_pct,
                open: c.open_orders, overdue: c.overdue_orders }))} />
            <NotAvailable>Revenue and profitability are not shown: customer orders do not record selling prices, so profit cannot be calculated reliably. Manufacturing cost per box is in Costing.</NotAvailable>
          </Panel>
        </div>
      )}

      {tab === "fulfilment" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard label="Order fulfilment" value={fmtPct(pct(sum(items, (i) => i.dispatched), sum(items, (i) => i.ordered_quantity)))} hint="Dispatched ÷ ordered for the lines listed" />
            <KpiCard label="Lines completed" value={items.filter((i) => i.fulfilment_state === "completed").length} tone="good" />
            <KpiCard label="Partially fulfilled" value={items.filter((i) => i.fulfilment_state === "partially_fulfilled").length} />
            <KpiCard label="Pending production" value={items.filter((i) => i.stage === "pending_production").length} />
            <KpiCard label="Pending dispatch" value={items.filter((i) => i.stage === "pending_dispatch").length} />
            <KpiCard label="Overdue lines" value={items.filter((i) => i.is_overdue).length} tone={items.some((i) => i.is_overdue) ? "bad" : "good"} />
          </div>
          <Panel title="Order lines" description="Orders placed in the period plus every order still pending">
            <AnalyticsTable initialSort={{ key: "overdue", dir: "desc" }} rowTone="late"
              cols={[{ key: "order", label: "Order", link: "href" }, { key: "customer", label: "Customer" }, { key: "product", label: "Product" }, { key: "delivery", label: "Delivery", type: "date" },
                { key: "ordered", label: "Ordered", type: "number" }, { key: "produced", label: "Produced", type: "number" }, { key: "fg", label: "FG available", type: "number" },
                { key: "reserved", label: "Reserved", type: "number" }, { key: "loaded", label: "Loading", type: "number" }, { key: "dispatched", label: "Dispatched", type: "number" },
                { key: "pending", label: "Pending", type: "number" }, { key: "pct", label: "Fulfilment %", type: "percent" }, { key: "state", label: "State" }, { key: "stage", label: "Stage" },
                { key: "overdue", label: "Days overdue", type: "number" }]}
              rows={items.map((i) => ({ order: `${i.order_number} (${i.customer_po_number})`, href: `/planning/orders/${i.sales_order_id}`, customer: i.customer_name, product: `${i.product_code} ${i.product_name ?? ""}`.trim(),
                delivery: i.delivery_date, ordered: i.ordered_quantity, produced: i.produced_quantity, fg: i.fg_available, reserved: i.reserved, loaded: i.loaded, dispatched: i.dispatched,
                pending: i.pending_dispatch, pct: i.fulfilment_pct, state: stateLabel[i.fulfilment_state] ?? i.fulfilment_state, stage: stageLabel[i.stage] ?? i.stage,
                overdue: i.days_overdue || null, late: i.is_overdue }))} />
            <Note>Loaded goods count as dispatched only after dispatch confirmation. Reserved stock is not available stock.</Note>
          </Panel>
        </div>
      )}
    </div>
  );
}
