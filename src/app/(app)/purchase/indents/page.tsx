import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/analytics/ui";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { indentStatus, istDate, priorityMeta } from "@/lib/purchase/meta";

export const metadata: Metadata = { title: "Purchase indents" };
const tabs = [{ id: "open", label: "Open" }, { id: "submitted", label: "To approve" }, { id: "approved", label: "Approved (to order)" }, { id: "all", label: "All" }];

export default async function IndentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["indent.create", "purchase.view", "purchase.manage", "purchase.approve"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  let q = supabase.from("v_purchase_indents").select("*").order("created_at", { ascending: false }).limit(500);
  if (tab === "open") q = q.in("status", ["draft", "submitted", "approved", "rejected"]);
  if (tab === "submitted") q = q.eq("status", "submitted");
  if (tab === "approved") q = q.eq("status", "approved");
  const { data } = await q;
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Purchase" title="Purchase indents" description="Material requests from store and production. Approved indents are converted into purchase orders."
        actions={ctx.can("indent.create") && <Button asChild><Link href="/purchase/indents/new"><Plus /> New indent</Link></Button>} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/purchase/indents?tab=${id}`} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[900px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Indent</th><th className="font-medium">Date</th><th className="font-medium">Materials</th>
            <th className="font-medium">Required by</th><th className="font-medium">Priority</th><th className="font-medium">Requested by</th><th className="font-medium">Status</th></tr></thead>
          <tbody>{(data ?? []).map((r) => (
            <tr key={r.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/purchase/indents/${r.id}`}>{r.indent_number}</Link>{r.job_number && <div className="text-xs text-muted-foreground">Job {r.job_number}</div>}</td>
              <td>{istDate(r.indent_date)}</td><td className="max-w-[360px] truncate text-xs" title={r.materials ?? ""}>{r.materials}</td>
              <td>{r.required_date ? istDate(r.required_date) : "—"}</td><td><StatusPill meta={priorityMeta} status={r.priority} /></td>
              <td className="text-xs">{r.requested_by_name}</td><td><StatusPill meta={indentStatus} status={r.status} /></td></tr>))}
            {!data?.length && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">No indents here.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
