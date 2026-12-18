import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { LinkTabs } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { SetupView } from "./setup-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Material setup" };

export default async function SetupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["materials.manage"]);
  const sp = await searchParams;
  const tab = ["materials", "categories", "locations"].includes(sp.tab ?? "") ? sp.tab! : "materials";
  const supabase = await createClient();
  const [mats, cats, locs, units, sups, next] = await Promise.all([
    allRows(supabase.from("v_materials").select("*").order("category_name").order("material_code").order("id")),
    supabase.from("material_categories").select("*").order("sort_order"),
    supabase.from("rm_storage_locations").select("*").order("location_code"),
    supabase.from("units").select("id, code, name").eq("is_active", true).order("code"),
    allRows(supabase.from("suppliers").select("id, supplier_name").eq("is_active", true).order("supplier_name").order("id")),
    supabase.rpc("next_reel_number_preview"),
  ]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Inventory" title="Material setup"
        description="Materials with their minimum stock, material categories (add new consumable types without any code change) and store locations. Opening stock is entered here once (or imported from the Excel reel register); purchases come in through GRNs." />
      <LinkTabs tabs={[{ id: "materials", label: "Materials" }, { id: "categories", label: "Categories" }, { id: "locations", label: "Store locations" }]} active={tab} hrefFor={(id) => `/materials/setup?tab=${id}`} />
      <SetupView tab={tab} materials={mats.data ?? []} categories={cats.data ?? []} locations={locs.data ?? []}
        units={(units.data ?? []).map((u) => ({ value: u.id, label: `${u.code} — ${u.name}` }))} suppliers={(sups.data ?? []).map((s) => ({ value: s.id, label: s.supplier_name }))}
        nextReel={typeof next.data === "string" ? next.data : undefined} />
    </div>
  );
}
