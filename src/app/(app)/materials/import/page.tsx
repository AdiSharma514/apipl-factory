import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: "Import reel stock" };

export default async function ImportReelsPage() {
  await requireAny(["materials.manage"]);
  const supabase = await createClient();
  const [{ data: locs }, { data: next }] = await Promise.all([
    supabase.from("rm_storage_locations").select("id, location_code, location_name").eq("is_active", true).order("location_code"),
    supabase.rpc("next_reel_number_preview"),
  ]);
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Inventory" title="Import reel stock from Excel"
        description="Bring the current reel register into the system once. Reels keep their AP numbers; only reels with a balance weight are added. Nothing is saved until you confirm the preview." />
      <ImportView locations={(locs ?? []).map((l) => ({ value: l.id, label: l.location_name, code: l.location_code }))} nextReel={typeof next === "string" ? next : null} />
    </div>
  );
}
