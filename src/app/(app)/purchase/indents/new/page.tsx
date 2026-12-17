import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { IndentForm } from "@/components/purchase/indent-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { purchaseOptions } from "@/lib/purchase/options";

export const metadata: Metadata = { title: "New indent" };

export default async function NewIndentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["indent.create"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const o = await purchaseOptions(supabase);
  const pre = sp.material ? { header: { production_job_id: sp.job ?? null, reason: sp.reason ?? null }, items: [{ material_id: sp.material, quantity: sp.qty ?? "", ...(() => {
    const m = o.materials.find((x) => x.id === sp.material); return m ? { category_id: m.category_id, unit_id: m.unit_id, description: m.name, gsm: m.gsm, bf: m.bf } : {};
  })() }] } : sp.job ? { header: { production_job_id: sp.job }, items: [] } : undefined;
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Purchase" title="New purchase indent" description="Saved as a draft. Submit it from the next screen for approval." />
      <IndentForm initial={pre} materials={o.materials} categories={o.categories} units={o.units} suppliers={o.suppliers} jobs={o.jobs} />
    </div>
  );
}
