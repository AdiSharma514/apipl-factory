import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { grnStatus, inr, istDate, qty } from "@/lib/purchase/meta";

export const metadata: Metadata = { title: "Goods receipts" };
const tabs = [{ id: "pending", label: "Pending (draft / inspection)" }, { id: "done", label: "Stock updated" }, { id: "all", label: "All" }];

export default async function GrnListPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "pending";
  const supabase = await createClient();
  let q = supabase.from("v_goods_receipts").select("*").order("created_at", { ascending: false }).limit(500);
  if (tab === "pending") q = q.in("status", ["draft", "received"]);
  if (tab === "done") q = q.in("status", ["accepted", "partially_accepted", "rejected"]);
  const { data } = await q;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Purchase" title="Goods receipts (GRN)" description="Draft → Received (reel references given) → Quality inspection → Accepted / Partially accepted / Rejected → stock updated."
        actions={ctx.can("grn.manage") && <Button asChild><Link href="/purchase/grn/new"><Plus /> Receive goods</Link></Button>} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/purchase/grn?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1050px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">GRN</th><th className="font-medium">Date</th><th className="font-medium">Supplier</th><th className="font-medium">PO</th>
            <th className="font-medium">Invoice</th><th className="text-right font-medium">Reels</th><th className="text-right font-medium">Received</th><th className="text-right font-medium">Accepted</th>
            <th className="text-right font-medium">Rejected</th><th className="text-right font-medium">Value</th><th className="font-medium">Status</th></tr></thead>
          <tbody>{(data ?? []).map((g) => (
            <tr key={g.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/purchase/grn/${g.id}`}>{g.grn_number}</Link></td>
              <td>{istDate(g.grn_date)}</td><td>{g.supplier_name}</td><td><Link className="text-primary hover:underline" href={`/purchase/orders/${g.po_id}`}>{g.po_number}</Link></td>
              <td className="text-xs">{g.invoice_number ?? "—"}{g.invoice_date ? <div className="text-muted-foreground">{istDate(g.invoice_date)}</div> : null}</td>
              <td className="text-right tabular-nums">{g.reels || "—"}</td><td className="text-right tabular-nums">{qty(g.received_qty)}</td>
              <td className="text-right tabular-nums">{g.status === "draft" || g.status === "received" ? "—" : qty(g.accepted_qty)}</td>
              <td className="text-right tabular-nums">{Number(g.rejected_qty) ? qty(g.rejected_qty) : "—"}</td><td className="text-right tabular-nums">{inr(g.invoice_value, 0)}</td>
              <td><StatusPill meta={grnStatus} status={g.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={11} className="py-10 text-center text-muted-foreground">No goods receipts here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
