import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LinkTabs } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDateTime, qty } from "@/lib/purchase/meta";

export const metadata: Metadata = { title: "Material issues" };
const tabs = [{ id: "open", label: "Open (material on the floor)" }, { id: "unconfirmed", label: "Not confirmed by production" }, { id: "returns", label: "Returns & consumption" }, { id: "all", label: "All issues" }];

export default async function IssuesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["materials.issue", "materials.confirm", "materials.view"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "open";
  const supabase = await createClient();
  const [issues, returns] = await Promise.all([
    tab === "returns" ? Promise.resolve({ data: [] }) : (() => {
      let q = supabase.from("v_material_issues").select("*").order("issue_date", { ascending: false }).limit(500);
      if (tab === "open") q = q.gt("open_qty", 0);
      if (tab === "unconfirmed") q = q.is("received_confirmed_at", null);
      return q;
    })(),
    tab === "returns" ? supabase.from("v_material_returns").select("*").order("return_date", { ascending: false }).limit(500) : Promise.resolve({ data: [] }),
  ]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Inventory" title="Material issues to production"
        description="Each issue is against a production job (and operation). Consumption, wastage and returns are recorded against the original issue line."
        actions={ctx.can("materials.issue") && <Button asChild><Link href="/materials/issues/new">New issue</Link></Button>} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/materials/issues?tab=${id}`} />
      {tab !== "returns" ? (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1100px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Issue</th><th className="font-medium">Date / time</th><th className="font-medium">Job</th><th className="font-medium">Operation</th>
            <th className="font-medium">Reels / lots</th><th className="text-right font-medium">Issued</th><th className="text-right font-medium">Open on floor</th><th className="font-medium">Issued by</th><th className="font-medium">Received by</th></tr></thead>
          <tbody>{(issues.data ?? []).map((i: Record<string, unknown>) => (
            <tr key={String(i.id)} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/materials/issues/${i.id}`}>{String(i.issue_number)}</Link></td>
              <td className="text-xs">{istDateTime(i.issue_date)}</td><td>{String(i.job_number ?? "—")}<div className="text-xs text-muted-foreground">{String(i.customer_name ?? "")}</div></td>
              <td className="text-xs">{i.process_name ? `${i.operation_sequence}. ${i.process_name}` : ""}{i.machine_name ? ` · ${i.machine_name}` : ""}</td>
              <td className="max-w-[260px] truncate text-xs" title={String(i.reels ?? "")}>{String(i.reels ?? "")}</td>
              <td className="text-right tabular-nums">{qty(i.issued_qty)}</td><td className="text-right font-medium tabular-nums">{Number(i.open_qty) ? qty(i.open_qty) : "—"}</td>
              <td className="text-xs">{String(i.issued_by_name ?? "")}</td>
              <td className="text-xs">{String(i.received_by_name ?? "")}{i.received_confirmed_at ? <Badge variant="running" className="ml-1">confirmed</Badge> : <Badge variant="pending" className="ml-1">not confirmed</Badge>}</td></tr>))}
            {!issues.data?.length && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">Nothing here.</td></tr>}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1000px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Number</th><th className="font-medium">Date / time</th><th className="font-medium">Original issue</th><th className="font-medium">Job</th>
            <th className="font-medium">Reels</th><th className="text-right font-medium">Consumed</th><th className="text-right font-medium">Wastage</th><th className="text-right font-medium">Damaged</th><th className="text-right font-medium">Returned</th><th className="font-medium">By</th></tr></thead>
          <tbody>{(returns.data ?? []).map((r: Record<string, unknown>) => (
            <tr key={String(r.id)} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{String(r.return_number)}</td><td className="text-xs">{istDateTime(r.return_date)}</td>
              <td><Link className="text-primary hover:underline" href={`/materials/issues/${r.issue_id}`}>{String(r.issue_number)}</Link></td><td>{String(r.job_number ?? "")}</td><td className="text-xs">{String(r.reels ?? "")}</td>
              <td className="text-right tabular-nums">{qty(r.consumed_qty)}</td><td className="text-right tabular-nums">{qty(r.wastage_qty)}</td><td className="text-right tabular-nums">{qty(r.damaged_qty)}</td>
              <td className="text-right tabular-nums">{qty(r.returned_qty)}</td><td className="text-xs">{String(r.recorded_by_name ?? "")}</td></tr>))}
            {!returns.data?.length && <tr><td colSpan={10} className="py-10 text-center text-muted-foreground">Nothing recorded yet.</td></tr>}</tbody></table></div>
      )}
    </div>
  );
}
