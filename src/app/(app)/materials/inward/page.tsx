import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { InwardView } from "./inward-view";

export const metadata: Metadata = { title: "Stock inward" };

export default async function InwardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["materials.manage"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const [mats, cats, units, sups, locs, next] = await Promise.all([
    allRows(supabase.from("v_materials").select("id, material_name, category_id, category_code, is_paper, unit_code, attributes, gsm, bf, paper_kind").eq("is_active", true).order("material_name").order("id")),
    supabase.from("material_categories").select("id, code, name, is_paper, default_unit_id, attribute_keys").eq("is_active", true).order("sort_order"),
    supabase.from("units").select("id, code, name").eq("is_active", true).order("code"),
    allRows(supabase.from("suppliers").select("id, supplier_name").eq("is_active", true).order("supplier_name").order("id")),
    supabase.from("rm_storage_locations").select("id, location_code, location_name").eq("is_active", true).order("location_name"),
    supabase.rpc("next_reel_number_preview"),
  ]);
  const materials = (mats.data ?? []) as Record<string, unknown>[];
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Inventory" title="Stock inward"
        description="Enter new stock as it arrives, one entry at a time — paper reels with their AP number, or any other item: starch, borax, caustic soda, gum, stitching wire, strap, firewood, ink, spares and hardware. Print the reel sticker straight after saving." />
      <InwardView
        tab={sp.tab === "item" ? "item" : "reel"}
        nextReel={typeof next.data === "string" ? next.data : null}
        items={materials.filter((m) => !m.is_paper).map((m) => ({ id: String(m.id), name: String(m.material_name), categoryId: String(m.category_id ?? ""), unit: String(m.unit_code ?? ""), attributes: (m.attributes ?? {}) as Record<string, string> }))}
        paperGsm={[...new Set(materials.filter((m) => m.is_paper && m.gsm != null).map((m) => Number(m.gsm)))].sort((a, b) => a - b)}
        categories={(cats.data ?? []).filter((c) => !c.is_paper).map((c) => ({ id: String(c.id), name: String(c.name), unitId: c.default_unit_id ? String(c.default_unit_id) : "", keys: (c.attribute_keys ?? []) as string[] }))}
        units={(units.data ?? []).map((u) => ({ id: String(u.id), code: String(u.code), name: String(u.name) }))}
        suppliers={(sups.data ?? []).map((s) => String(s.supplier_name))}
        locations={(locs.data ?? []).map((l) => ({ id: String(l.id), code: String(l.location_code), name: String(l.location_name) }))} />
    </div>
  );
}
