import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { PoForm, type PoLine } from "@/components/purchase/po-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { purchaseOptions } from "@/lib/purchase/options";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "New purchase order" };

export default async function NewPoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["purchase.manage"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const [o, items, { data: st }] = await Promise.all([
    purchaseOptions(supabase),
    sp.indent ? allRows(supabase.from("v_indent_items").select("*").eq("indent_id", sp.indent).in("indent_status", ["approved", "converted"]).gt("pending_qty", 0).order("line_no").order("id"))
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    supabase.rpc("purchase_settings"),
  ]);
  const rows = (items.data ?? []) as Record<string, unknown>[];
  const lines: PoLine[] = rows.filter((i) => i.material_id).map((i) => ({
    indent_item_id: String(i.id), indent_label: `${i.indent_number} line ${i.line_no}`, material_id: String(i.material_id), description: String(i.description ?? ""),
    gsm: i.gsm ? String(i.gsm) : "", bf: i.bf ? String(i.bf) : "", reel_width_mm: i.reel_width_mm ? String(i.reel_width_mm) : "",
    quantity: String(i.pending_qty), rate: "", gst_pct: o.materials.find((m) => m.id === i.material_id)?.is_paper ? "12" : "18", discount_pct: "0",
  }));
  const skipped = rows.filter((i) => !i.material_id).length;
  const pref = rows.find((i) => i.preferred_supplier_id)?.preferred_supplier_id as string | undefined;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Purchase" title={sp.indent ? `Purchase order from ${String(rows[0]?.indent_number ?? "indent")}` : "Direct purchase order"}
        description={skipped ? `${skipped} indent line(s) are not in the material master yet and were left out.` : "Saved as a draft; submit it for approval from the next screen."} />
      <PoForm lines={lines} header={pref ? { supplier_id: pref, payment_terms: o.suppliers.find((s) => s.value === pref)?.payment_terms ?? "" } : undefined}
        materials={o.materials} suppliers={o.suppliers} companyState={String((st as { company_state?: string } | null)?.company_state ?? "Rajasthan")} canDirect={ctx.can("purchase.direct_po")} />
    </div>
  );
}
