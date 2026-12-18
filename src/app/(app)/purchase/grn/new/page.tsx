import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { GrnForm, type GrnPoLine } from "@/components/purchase/grn-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate } from "@/lib/purchase/meta";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "New GRN" };
const s = (v: unknown) => (v === null || v === undefined ? "" : String(Number(v)));

export default async function NewGrnPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["grn.manage"]);
  const sp = await searchParams;
  const supabase = await createClient();
  if (!sp.po) {
    const { data } = await allRows(supabase.from("v_purchase_orders").select("id, po_number, supplier_name, expected_delivery_date, pending_qty, is_overdue").in("status", ["approved", "partially_received"]).order("expected_delivery_date").order("id"));
    return (
      <div className="mx-auto max-w-[1000px]">
        <PageHeader eyebrow="Purchase" title="Receive goods" description="Choose the approved purchase order the delivery belongs to." />
        <div className="divide-y rounded-lg border bg-card">
          {(data ?? []).map((p) => (
            <Link key={p.id} href={`/purchase/grn/new?po=${p.id}`} className="flex items-center justify-between px-4 py-3 hover:bg-muted/50">
              <span><span className="font-medium text-primary">{p.po_number}</span> · {p.supplier_name}</span>
              <span className={`text-sm ${p.is_overdue ? "text-breakdown" : "text-muted-foreground"}`}>expected {istDate(p.expected_delivery_date)} · pending {Number(p.pending_qty).toLocaleString("en-IN")}</span>
            </Link>))}
          {!data?.length && <p className="px-4 py-10 text-center text-sm text-muted-foreground">No approved purchase orders are waiting for delivery.</p>}
        </div>
      </div>
    );
  }
  const [{ data: po }, { data: items }, { data: locs }, { data: nextReel }] = await Promise.all([
    supabase.from("v_purchase_orders").select("*").eq("id", sp.po).maybeSingle(),
    allRows(supabase.from("v_po_items").select("*").eq("po_id", sp.po).order("line_no").order("id")),
    supabase.from("rm_storage_locations").select("id, location_code, location_name").eq("is_active", true).order("location_code"),
    supabase.rpc("next_reel_number_preview"),
  ]);
  if (!po) return <p className="p-6 text-sm">Purchase order not found.</p>;
  if (!["approved", "partially_received"].includes(po.status)) return <p className="p-6 text-sm">PO {po.po_number} is {String(po.status).replace(/_/g, " ")} — goods can be received only on approved POs.</p>;
  const lines: GrnPoLine[] = (items ?? []).map((i) => ({ po_item_id: i.id, material: String(i.description ?? i.material_name), is_paper: i.is_paper, unit: i.unit_code ?? "",
    pending: Number(i.pending_qty), ordered: Number(i.quantity), gsm: s(i.gsm), bf: i.bf ? s(i.bf) : "", width: i.reel_width_mm ? s(i.reel_width_mm) : "" }));
  const loc = (code: string) => (locs ?? []).find((l) => l.location_code === code)?.id;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Purchase" title={`Goods receipt against ${po.po_number}`} description="Enter every paper reel separately with its AP number, mill reel number and weights. Consumables are entered as quantity and batch." />
      <GrnForm poId={po.id} poNumber={po.po_number} supplier={po.supplier_name} lines={lines}
        locations={(locs ?? []).map((l) => ({ value: l.id, label: l.location_name }))} defaultPaperLoc={loc("PAPER-GODOWN")} defaultConsLoc={loc("CONSUMABLES")}
        nextReel={typeof nextReel === "string" ? nextReel : undefined} reelPrefix={typeof nextReel === "string" ? nextReel.replace(/\d+$/, "") : "AP-"} />
    </div>
  );
}
