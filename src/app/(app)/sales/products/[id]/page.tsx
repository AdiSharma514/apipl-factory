import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GitBranchPlus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { ArtworkPanel, type ArtworkRow } from "@/components/sales/artwork-panel";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, istDateTime, jointTypes, layerLabels, size, specStatus } from "@/lib/sales/meta";
import { activateSpecRevision, deleteSpecDraft } from "../../actions";

export const metadata: Metadata = { title: "Product" };
type Rev = Record<string, unknown> & { id: string; revision_no: number; status: string; layers: { position: string; gsm: number | null; bf: number | null }[] };

function SpecDetail({ r }: { r: Rev }) {
  return (
    <div className="space-y-3">
      <Facts items={[["Size", size(r)], ["Ply", `${r.ply} ply`], ["Box type", r.box_type as string], ["Flute", r.flute_combination as string], ["GSM", r.gsm_config as string], ["BF", r.bf_config as string],
        ["Burst strength", r.burst_strength ? `${r.burst_strength} kg/cm²` : null], ["Board weight", r.board_weight_gsm ? `${r.board_weight_gsm} GSM` : null],
        ["Thickness", r.board_thickness_mm ? `${r.board_thickness_mm} mm` : null], ["Deckle", r.deckle_mm ? `${r.deckle_mm} mm` : null], ["Cutting length", r.cutting_length_mm ? `${r.cutting_length_mm} mm` : null],
        ["Printing", r.printing_required ? `${r.printing_colours ?? ""} colour${r.colour_details ? ` · ${r.colour_details}` : ""}` : "Plain"], ["Design ref", r.design_reference as string],
        ["Stitching / pasting", jointTypes.find((j) => j.value === r.joint_type)?.label ?? null], ["Die-cut", r.die_cut ? "Yes" : null], ["Instructions", r.special_instructions as string]]} />
      {r.layers?.length > 0 && <table className="data-table max-w-md text-sm"><thead><tr><th>Layer</th><th className="text-right">GSM</th><th className="text-right">BF</th></tr></thead>
        <tbody>{r.layers.map((l, i) => <tr key={i} className="border-b last:border-0"><td className="py-1">{layerLabels[l.position] ?? l.position}</td><td className="text-right tabular-nums">{l.gsm ?? "—"}</td><td className="text-right tabular-nums">{l.bf ?? "—"}</td></tr>)}</tbody></table>}
    </div>
  );
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["products.view", "sales.view"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: p }, { data: revs }, { data: lines }, { data: ql }, { data: arts }] = await Promise.all([
    supabase.from("products").select("*, customer:customers(id, customer_name), unit:units(code)").eq("id", id).maybeSingle(),
    supabase.from("product_spec_revisions").select("*").eq("product_id", id).order("revision_no", { ascending: false }),
    supabase.from("order_items").select("spec_revision_id, sales_order_id").eq("product_id", id),
    supabase.from("quotation_items").select("spec_revision_id").eq("product_id", id),
    supabase.from("v_product_artworks").select("*").eq("product_id", id).order("version_no", { ascending: false }),
  ]);
  if (!p) notFound();
  const rs = (revs ?? []) as Rev[];
  const current = rs.find((r) => r.id === p.current_spec_id);
  const useCount = (rid: string) => (lines ?? []).filter((l) => l.spec_revision_id === rid).length;
  const quoteCount = (rid: string) => (ql ?? []).filter((l) => l.spec_revision_id === rid).length;
  const manage = ctx.can("products.manage");
  const draft = rs.find((r) => r.status === "draft");
  const customer = p.customer as unknown as { id: string; customer_name: string } | null;
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader eyebrow="Product" title={p.product_name} description={customer ? customer.customer_name : "Generic product"}
        actions={manage && <>
          {draft ? <Button asChild size="sm"><Link href={`/sales/products/${id}/revise?draft=${draft.id}`}>Continue draft R{draft.revision_no}</Link></Button>
            : <Button asChild size="sm"><Link href={`/sales/products/${id}/revise`}><GitBranchPlus /> New revision</Link></Button>}
          {ctx.can("quotations.manage") && customer && <Button asChild size="sm" variant="outline"><Link href={`/sales/quotations/new?customer=${customer.id}&product=${id}`}>Quote this product</Link></Button>}
        </>} />
      <Panel title="Product">
        <Facts items={[["Customer", customer ? <Link className="text-primary hover:underline" href={`/sales/customers/${customer.id}`}>{customer.customer_name}</Link> : "Generic"],
          ["Type", String(p.product_type)], ["Category", p.product_category], ["Unit", (p.unit as unknown as { code: string } | null)?.code], ["HSN", p.hsn_code], ["Description", p.description],
          ["Status", p.is_active ? "Active" : "Inactive"]]} />
      </Panel>
      <Panel title={current ? `Current specification · R${current.revision_no}` : "No current specification"} description={current?.activated_at ? `Current since ${istDateTime(current.activated_at)}` : undefined}>
        {current ? <SpecDetail r={current} /> : <p className="text-sm text-muted-foreground">Make a revision current before quoting or ordering this product.</p>}
      </Panel>
      <Panel title="Artwork" description="Artwork PDFs are kept in versions. Mark the version the customer approved; approved orders and their jobs keep the version they were approved with.">
        <ArtworkPanel productId={id} items={(arts ?? []) as ArtworkRow[]} canUpload={manage} canManage={manage || ctx.can("quotations.manage")} printingRequired={!!current?.printing_required} />
      </Panel>
      <Panel title="Revision history" description="A revision used on an approved order or in production cannot be changed or deleted. Orders keep the revision they were approved with.">
        <div className="space-y-2">{rs.map((r) => (
          <details key={r.id} className="rounded-md border p-2" open={r.status === "draft"}>
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">R{r.revision_no}</span><StatusPill meta={specStatus} status={r.status} />
              <span className="text-xs text-muted-foreground">{size(r)} · {r.ply as number} ply{r.gsm_config ? ` · GSM ${r.gsm_config as string}` : ""}</span>
              <span className="text-xs text-muted-foreground">· created {istDate(r.created_at)}{r.change_reason ? ` · ${r.change_reason as string}` : ""}</span>
              <span className="ml-auto text-xs text-muted-foreground">{useCount(r.id)} order line(s) · {quoteCount(r.id)} quotation line(s)</span>
            </summary>
            <div className="mt-2 border-t pt-2"><SpecDetail r={r} />
              {manage && r.status === "draft" && <div className="mt-3 flex gap-2">
                <Button asChild size="sm" variant="outline"><Link href={`/sales/products/${id}/revise?draft=${r.id}`}>Edit draft</Link></Button>
                <CommandButton label="Make current" variant="default" run={activateSpecRevision.bind(null, r.id)} confirm={`R${r.revision_no} becomes the current specification. Earlier orders are not changed.`} success="Revision is now current" />
                <CommandButton label="Delete draft" variant="ghost" run={deleteSpecDraft.bind(null, r.id)} confirm="Delete this unused draft revision?" success="Draft deleted" /></div>}
            </div>
          </details>))}</div>
      </Panel>
    </div>
  );
}
