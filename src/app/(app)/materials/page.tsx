import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { loadFilterOptions } from "@/lib/analytics/queries";
import { MaterialsView } from "./materials-view";

export const metadata: Metadata = { title: "Raw materials" };

export default async function MaterialsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["materials.view", "materials.manage", "analytics.materials"]);
  const sp = await searchParams;
  const tab = ["stock", "lots", "ledger", "items"].includes(sp.tab ?? "") ? sp.tab! : "stock";
  const supabase = await createClient();
  const [materials, lots, ledger, units, options] = await Promise.all([
    supabase.from("v_materials").select("*").order("category").order("material_code"),
    tab === "lots" || tab === "stock" ? supabase.from("v_material_lots").select("*").order("received_date", { ascending: false }).limit(3000) : Promise.resolve({ data: [] }),
    tab === "ledger" ? supabase.from("v_material_ledger").select("*").order("created_at", { ascending: false }).limit(1000) : Promise.resolve({ data: [] }),
    supabase.from("units").select("id, code, name").eq("is_active", true).order("code"),
    loadFilterOptions(supabase, ["jobs", "machines"]),
  ]);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Inventory" title="Raw materials"
        description="Kraft paper reels and consumables. Stock is a ledger — receipts, issues to the floor, returns, consumption and wastage are separate records; nothing is edited." />
      <MaterialsView tab={tab} canManage={ctx.can("materials.manage")} canApprove={ctx.can("materials.approve")}
        materials={materials.data ?? []} lots={lots.data ?? []} ledger={ledger.data ?? []}
        units={(units.data ?? []).map((u) => ({ value: u.id, label: `${u.code} — ${u.name}` }))} jobs={options.jobs} machines={options.machines} />
    </div>
  );
}
