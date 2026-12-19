import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { KpiCard, LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { inr, istDate, orderStage, qty } from "@/lib/sales/meta";

export const metadata: Metadata = { title: "Sales orders" };
const tabs = [{ id: "open", label: "Open" }, { id: "approval", label: "Pending approval" }, { id: "production", label: "In planning / production" },
  { id: "ready", label: "Ready / dispatching" }, { id: "overdue", label: "Overdue" }, { id: "closed", label: "Closed / cancelled" }, { id: "all", label: "All" }];
const PROD = ["approved", "production_planning", "in_production", "partially_ready"];
const READY = ["ready_for_dispatch", "partially_dispatched"];

export default async function SalesOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["sales.view", "orders.view"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const money = ctx.can("pricing.view") || ctx.can("orders.approve");
  const supabase = await createClient();
  const { data } = await allRows(supabase.from("v_sales_order_board").select("*").order("order_date", { ascending: false }).order("order_number", { ascending: false }).order("id"), 5000);
  const all = (data ?? []).filter((o) => !sp.customer || o.customer_id === sp.customer);
  const list = all.filter((o) => tab === "all" ? true : tab === "open" ? !["closed", "cancelled", "fully_dispatched"].includes(o.stage)
    : tab === "approval" ? ["draft", "pending_approval"].includes(o.stage) && o.approval_status === "pending" || o.stage === "pending_approval"
      : tab === "production" ? PROD.includes(o.stage) : tab === "ready" ? READY.includes(o.stage) : tab === "overdue" ? o.is_overdue : ["closed", "cancelled", "fully_dispatched"].includes(o.stage));
  const count = (f: (o: Record<string, unknown>) => boolean) => all.filter(f).length;
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Sales" title="Sales orders" description="Draft → approval → production planning → production → ready → dispatch → closed. The stage follows the quantities planned, produced and dispatched."
        actions={ctx.can("orders.manage") && <Button asChild><Link href="/sales/orders/new"><Plus /> New sales order</Link></Button>} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-6">
        <KpiCard label="Pending approval" value={count((o) => o.stage === "pending_approval")} href="/sales/orders?tab=approval" tone="warn" />
        <KpiCard label="Drafts" value={count((o) => o.stage === "draft")} />
        <KpiCard label="Planning / production" value={count((o) => PROD.includes(String(o.stage)))} href="/sales/orders?tab=production" />
        <KpiCard label="Ready / dispatching" value={count((o) => READY.includes(String(o.stage)))} href="/sales/orders?tab=ready" />
        <KpiCard label="Overdue" value={count((o) => !!o.is_overdue)} tone={count((o) => !!o.is_overdue) ? "bad" : "good"} href="/sales/orders?tab=overdue" />
        {money && <KpiCard label="Pending dispatch value" value={inr(all.filter((o) => !["closed", "cancelled", "draft", "pending_approval"].includes(o.stage))
          .reduce((s, o) => s + (Number(o.net_quantity) > 0 ? Number(o.total_value) * Number(o.pending_dispatch) / Number(o.net_quantity) : 0), 0), 0)} />}
      </div>
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/sales/orders?tab=${id}${sp.customer ? `&customer=${sp.customer}` : ""}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1300px] text-sm">
          <thead><tr><th className="px-3">Order</th><th>Date</th><th>Customer</th><th>PO</th><th>Delivery</th><th className="text-right">Ordered</th><th className="text-right">Planned</th>
            <th className="text-right">Produced</th><th className="text-right">Ready</th><th className="text-right">Dispatched</th><th className="text-right">Pending</th>{money && <th className="text-right">Value</th>}<th>Stage</th></tr></thead>
          <tbody>{list.map((o) => (
            <tr key={o.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/sales/orders/${o.id}`}>{o.order_number}</Link>{o.quotation_label && <div className="text-[11px] text-muted-foreground">from {o.quotation_label}</div>}</td>
              <td>{istDate(o.order_date)}</td><td>{o.customer_name}</td><td className="text-xs">{o.customer_po_number}</td>
              <td className={o.is_overdue ? "font-medium text-breakdown" : ""}>{istDate(o.delivery_date)}</td>
              <td className="text-right tabular-nums">{qty(o.net_quantity)}</td><td className="text-right tabular-nums">{qty(o.planned_quantity)}</td>
              <td className="text-right tabular-nums">{qty(o.produced_quantity)}</td><td className="text-right tabular-nums">{qty(o.ready_quantity)}</td>
              <td className="text-right tabular-nums">{qty(o.dispatched_quantity)}</td><td className="text-right font-medium tabular-nums">{qty(o.pending_dispatch)}</td>
              {money && <td className="text-right tabular-nums">{inr(o.total_value, 0)}</td>}
              <td><StatusPill meta={orderStage} status={o.stage} /></td></tr>))}
            {!list.length && <tr><td colSpan={13} className="py-10 text-center text-muted-foreground">No orders here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
