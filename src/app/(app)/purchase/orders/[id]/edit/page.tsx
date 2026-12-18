import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { PoForm, type PoLine } from "@/components/purchase/po-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { purchaseOptions } from "@/lib/purchase/options";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Edit purchase order" };
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function EditPoPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["purchase.manage"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: po }, { data: items }, o, { data: st }] = await Promise.all([
    supabase.from("purchase_orders").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_po_items").select("*").eq("po_id", id).order("line_no").order("id")),
    purchaseOptions(supabase),
    supabase.rpc("purchase_settings"),
  ]);
  if (!po) notFound();
  if (["closed", "cancelled", "fully_received"].includes(po.status)) redirect(`/purchase/orders/${id}`);
  const revision = ["approved", "partially_received"].includes(po.status);
  const lines: PoLine[] = (items ?? []).map((i) => ({
    id: i.id, indent_item_id: i.indent_item_id ?? undefined, indent_label: i.indent_number ? `${i.indent_number}` : undefined, material_id: i.material_id, description: s(i.description),
    gsm: s(i.gsm), bf: s(i.bf), reel_width_mm: s(i.reel_width_mm), quantity: s(i.quantity), rate: s(Number(i.rate)), gst_pct: s(Number(i.gst_pct)), discount_pct: s(Number(i.discount_pct)),
    received: Number(i.accepted_qty) + Number(i.awaiting_qty) || undefined,
  }));
  const header = Object.fromEntries(["supplier_id", "po_date", "delivery_location", "expected_delivery_date", "payment_terms", "freight_charges", "other_charges", "remarks"]
    .map((k) => [k, s(k.endsWith("charges") ? Number(po[k]) : po[k])]));
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Purchase order" title={revision ? `Revise ${po.po_number} (revision ${po.revision_no + 1})` : `Edit ${po.po_number}`} />
      <PoForm id={id} revision={revision} header={header} lines={lines} materials={o.materials} suppliers={o.suppliers}
        companyState={String((st as { company_state?: string } | null)?.company_state ?? "Rajasthan")} canDirect={ctx.can("purchase.direct_po")} />
    </div>
  );
}
