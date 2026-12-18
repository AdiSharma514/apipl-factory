import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { ReelsView } from "./reels-view";

export const metadata: Metadata = { title: "Paper reels" };

export default async function ReelsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["materials.view", "materials.manage", "materials.issue", "materials.confirm"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("v_material_lots").select("*").eq("is_paper", true).order("received_date", { ascending: true }).limit(5000);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Inventory" title="Paper reel stock register"
        description="Every kraft reel is tracked on its own: original weight, current weight, where it is and what happened to it." />
      <ReelsView rows={data ?? []} initialMaterial={sp.material ?? ""} initial={{ kind: sp.kind, gsm: sp.gsm, bf: sp.bf }} canHold={ctx.can("materials.manage") || ctx.can("grn.manage")} canApprove={ctx.can("materials.approve")} />
    </div>
  );
}
