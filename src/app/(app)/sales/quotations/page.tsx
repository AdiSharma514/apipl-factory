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
import { inr, istDate, label, quotationStatus } from "@/lib/sales/meta";

export const metadata: Metadata = { title: "Quotations" };
const tabs = [{ id: "open", label: "Open" }, { id: "approval", label: "Pending approval" }, { id: "negotiation", label: "Sent / negotiating" }, { id: "accepted", label: "Accepted — to order" },
  { id: "closed", label: "Closed" }, { id: "all", label: "All" }];
const OPEN = ["draft", "pending_approval", "approved", "sent", "under_negotiation"];

export default async function QuotationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["sales.view", "quotations.manage"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  await supabase.rpc("expire_quotations"); // quotations past their date are marked expired
  const { data } = await allRows(supabase.from("v_quotations").select("*").order("quotation_date", { ascending: false }).order("quotation_number", { ascending: false }).order("revision_no", { ascending: false }).order("id"), 3000);
  const all = (data ?? []).filter((q) => q.is_latest || sp.revisions);
  const list = all.filter((q) => tab === "all" ? true : tab === "open" ? OPEN.includes(q.effective_status) : tab === "approval" ? q.effective_status === "pending_approval"
    : tab === "negotiation" ? ["sent", "under_negotiation"].includes(q.effective_status) : tab === "accepted" ? q.effective_status === "accepted" && !q.converted_order_id
      : ["accepted", "rejected", "expired", "cancelled"].includes(q.effective_status) && !(q.effective_status === "accepted" && !q.converted_order_id))
    .filter((q) => !sp.customer || q.customer_id === sp.customer);
  const latest = (data ?? []).filter((q) => q.is_latest);
  const decided = latest.filter((q) => ["accepted", "rejected", "expired"].includes(q.effective_status));
  const conv = decided.length ? Math.round((decided.filter((q) => q.effective_status === "accepted").length / decided.length) * 1000) / 10 : null;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Sales" title="Quotations" description="Draft → approval → sent → negotiation → accepted / rejected / expired. Each change after approval is a new revision; the earlier version stays as history."
        actions={ctx.can("quotations.manage") && <Button asChild><Link href="/sales/quotations/new"><Plus /> New quotation</Link></Button>} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">
        <KpiCard label="Pending approval" value={latest.filter((q) => q.effective_status === "pending_approval").length} href="/sales/quotations?tab=approval" />
        <KpiCard label="Sent / negotiating" value={latest.filter((q) => ["sent", "under_negotiation"].includes(q.effective_status)).length} href="/sales/quotations?tab=negotiation" />
        <KpiCard label="Accepted, not ordered" value={latest.filter((q) => q.effective_status === "accepted" && !q.converted_order_id).length} href="/sales/quotations?tab=accepted" tone="warn" />
        <KpiCard label="Open quotation value" value={inr(latest.filter((q) => OPEN.includes(q.effective_status)).reduce((s, q) => s + Number(q.grand_total), 0), 0)} />
        <KpiCard label="Conversion rate" value={conv === null ? "—" : `${conv}%`} hint="Accepted ÷ (accepted + rejected + expired), latest revisions only." />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/sales/quotations?tab=${id}${sp.revisions ? "&revisions=1" : ""}`} />
        <Link className="mb-4 text-xs text-primary hover:underline" href={`/sales/quotations?tab=${tab}${sp.revisions ? "" : "&revisions=1"}`}>{sp.revisions ? "Latest revisions only" : "Show earlier revisions"}</Link>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1100px] text-sm">
          <thead><tr><th className="px-3">Quotation</th><th>Date</th><th>Customer</th><th>Items</th><th>Valid until</th><th className="text-right">Value</th><th>Status</th><th>Order</th><th>By</th></tr></thead>
          <tbody>{list.map((q) => (
            <tr key={q.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/sales/quotations/${q.id}`}>{label(q)}</Link></td>
              <td>{istDate(q.quotation_date)}</td><td>{q.customer_name}</td><td className="max-w-[300px] truncate text-xs">{q.items_text}</td>
              <td className={q.effective_status === "expired" ? "text-breakdown" : ""}>{istDate(q.valid_until)}</td>
              <td className="text-right tabular-nums">{inr(q.grand_total, 0)}</td><td><StatusPill meta={quotationStatus} status={q.effective_status} /></td>
              <td>{q.converted_order_id ? <Link className="text-primary hover:underline" href={`/sales/orders/${q.converted_order_id}`}>{q.converted_order_number}</Link> : "—"}</td>
              <td className="text-xs text-muted-foreground">{q.created_by_name}</td></tr>))}
            {!list.length && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">No quotations here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
