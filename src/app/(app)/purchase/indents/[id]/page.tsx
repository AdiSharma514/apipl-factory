import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { indentStatus, istDate, istDateTime, paperSpec, priorityMeta, qty } from "@/lib/purchase/meta";
import { indentAction } from "../../actions";

export const metadata: Metadata = { title: "Indent" };

export default async function IndentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["indent.create", "purchase.view", "purchase.manage", "purchase.approve"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: d }, { data: items }, { data: pos }] = await Promise.all([
    supabase.from("v_purchase_indents").select("*").eq("id", id).maybeSingle(),
    supabase.from("v_indent_items").select("*").eq("indent_id", id).order("line_no"),
    supabase.from("v_po_items").select("po_id, po_number, po_status, indent_item_id, quantity").not("indent_item_id", "is", null),
  ]);
  if (!d) notFound();
  const mine = d.requested_by === ctx.userId;
  const run = (a: string) => indentAction.bind(null, d.id, a);
  const lineIds = new Set((items ?? []).map((i) => i.id));
  const linkedPos = [...new Map((pos ?? []).filter((p) => lineIds.has(p.indent_item_id)).map((p) => [p.po_id, p])).values()];
  const canOrder = ctx.can("purchase.manage") && ["approved", "converted"].includes(d.status) && (items ?? []).some((i) => Number(i.pending_qty) > 0);
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader eyebrow="Purchase indent" title={d.indent_number}
        actions={<>
          {["draft", "rejected"].includes(d.status) && (mine || ctx.can("purchase.manage")) && <>
            <Button asChild variant="outline" size="sm"><Link href={`/purchase/indents/${d.id}/edit`}>Edit</Link></Button>
            <CommandButton label="Submit for approval" variant="default" run={run("submit")} success="Submitted" /></>}
          {d.status === "submitted" && ctx.can("purchase.approve") && <>
            <CommandButton label="Approve" variant="default" run={run("approve")} reason={{ label: "Remarks (optional)" }} success="Indent approved" />
            <CommandButton label="Reject" variant="destructive" run={run("reject")} reason={{ label: "Reason", required: true }} success="Indent rejected" /></>}
          {canOrder && <Button asChild size="sm"><Link href={`/purchase/orders/new?indent=${d.id}`}>Create purchase order</Link></Button>}
          {["approved", "converted"].includes(d.status) && ctx.can("purchase.manage") && <CommandButton label="Close" run={run("close")} reason={{ label: "Remarks" }} success="Indent closed" />}
          {["draft", "submitted", "approved", "rejected"].includes(d.status) && (mine || ctx.can("purchase.manage")) && !linkedPos.length &&
            <CommandButton label="Cancel indent" variant="ghost" run={run("cancel")} reason={{ label: "Reason", required: true }} success="Indent cancelled" />}
        </>} />
      <Panel title="Request" actions={<StatusPill meta={indentStatus} status={d.status} />}>
        <Facts items={[["Date", istDate(d.indent_date)], ["Required by", d.required_date ? istDate(d.required_date) : "—"], ["Priority", <StatusPill key="p" meta={priorityMeta} status={d.priority} />],
          ["Requested by", d.requested_by_name], ["Job", d.job_number], ["Reason", d.reason], ["Submitted", d.submitted_at ? istDateTime(d.submitted_at) : null],
          ["Decision", d.decided_at ? `${d.decided_by_name ?? ""} · ${istDateTime(d.decided_at)}` : null], ["Remarks", d.decision_remarks]]} />
      </Panel>
      <Panel title="Materials">
        <div className="overflow-x-auto"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[800px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">#</th><th className="font-medium">Material</th><th className="font-medium">Category</th><th className="font-medium">Spec</th>
            <th className="text-right font-medium">Requested</th><th className="text-right font-medium">Ordered</th><th className="text-right font-medium">Pending</th><th className="font-medium">Preferred supplier</th></tr></thead>
          <tbody>{(items ?? []).map((i) => (
            <tr key={i.id} className="border-b last:border-0"><td className="py-1.5 text-xs text-muted-foreground">{i.line_no}</td>
              <td>{i.description}<div className="text-xs text-muted-foreground">{i.material_id ? i.category_name : "Not in material master yet"}</div></td><td className="text-xs">{i.category_name}</td>
              <td className="text-xs">{paperSpec(i, "reel_width_mm")}</td><td className="text-right tabular-nums">{qty(i.quantity, i.unit_code)}</td>
              <td className="text-right tabular-nums">{qty(i.ordered_qty)}</td><td className="text-right font-medium tabular-nums">{qty(i.pending_qty)}</td>
              <td className="text-xs">{i.preferred_supplier_name ?? ""}</td></tr>))}</tbody></table></div>
        {(items ?? []).some((i) => !i.material_id) && ctx.can("purchase.manage") && <p className="mt-2 text-xs text-muted-foreground">Lines without a material must be added to the material master before ordering (Raw Materials → Setup).</p>}
      </Panel>
      {linkedPos.length > 0 && <Panel title="Purchase orders">
        <div className="flex flex-wrap gap-2">{linkedPos.map((p) => <Link key={p.po_id} href={`/purchase/orders/${p.po_id}`} className="rounded border px-2 py-1 text-sm text-primary hover:underline">{p.po_number} · {String(p.po_status).replace(/_/g, " ")}</Link>)}</div>
      </Panel>}
    </div>
  );
}
