import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { KpiCard, LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDate, poStatus, qty } from "@/lib/purchase/meta";

export const metadata: Metadata = { title: "Purchase orders" };
const tabs = [{ id: "open", label: "Open" }, { id: "approval", label: "Pending approval" }, { id: "receiving", label: "To receive" }, { id: "all", label: "All" }];

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  let q = supabase.from("v_purchase_orders").select("*").order("created_at", { ascending: false }).limit(500);
  if (tab === "open") q = q.in("status", ["draft", "pending_approval", "approved", "partially_received"]);
  if (tab === "approval") q = q.eq("status", "pending_approval");
  if (tab === "receiving") q = q.in("status", ["approved", "partially_received"]);
  if (sp.supplier) q = q.eq("supplier_id", sp.supplier);
  const [{ data }, { data: open }, { data: indents }] = await Promise.all([
    q,
    supabase.from("v_purchase_orders").select("status, grand_total, is_overdue").in("status", ["pending_approval", "approved", "partially_received"]),
    supabase.from("purchase_indents").select("id").eq("status", "approved"),
  ]);
  const o = open ?? [];
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Purchase" title="Purchase orders" description="Raised from approved indents (or directly by authorised users), approved, then received through GRNs. Approved POs are revised, never overwritten."
        actions={ctx.can("purchase.manage") && <>
          {(indents?.length ?? 0) > 0 && <Button asChild variant="outline"><Link href="/purchase/indents?tab=approved">{indents!.length} approved indent{indents!.length > 1 ? "s" : ""} to order</Link></Button>}
          {ctx.can("purchase.direct_po") && <Button asChild><Link href="/purchase/orders/new"><Plus /> Direct PO</Link></Button>}</>} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Pending approval" value={o.filter((p) => p.status === "pending_approval").length} href="/purchase/orders?tab=approval" />
        <KpiCard label="To receive" value={o.filter((p) => p.status !== "pending_approval").length} href="/purchase/orders?tab=receiving" />
        <KpiCard label="Overdue deliveries" value={o.filter((p) => p.is_overdue).length} tone={o.some((p) => p.is_overdue) ? "bad" : "good"} />
        <KpiCard label="Open PO value" value={inr(o.reduce((s, p) => s + Number(p.grand_total), 0), 0)} />
      </div>
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/purchase/orders?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1000px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">PO</th><th className="font-medium">Date</th><th className="font-medium">Supplier</th>
            <th className="font-medium">Expected</th><th className="text-right font-medium">Ordered</th><th className="text-right font-medium">Received</th><th className="text-right font-medium">Pending</th>
            <th className="text-right font-medium">Value</th><th className="font-medium">Status</th></tr></thead>
          <tbody>{(data ?? []).map((p) => (
            <tr key={p.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/purchase/orders/${p.id}`}>{p.po_number}</Link>{p.revision_no > 0 && <span className="ml-1 text-xs text-muted-foreground">rev {p.revision_no}</span>}</td>
              <td>{istDate(p.po_date)}</td><td>{p.supplier_name}</td>
              <td className={p.is_overdue ? "font-medium text-breakdown" : ""}>{p.expected_delivery_date ? istDate(p.expected_delivery_date) : "—"}</td>
              <td className="text-right tabular-nums">{qty(p.ordered_qty)}</td><td className="text-right tabular-nums">{qty(p.accepted_qty)}</td>
              <td className="text-right font-medium tabular-nums">{qty(p.pending_qty)}</td><td className="text-right tabular-nums">{inr(p.grand_total, 0)}</td>
              <td><StatusPill meta={poStatus} status={p.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">No purchase orders here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
