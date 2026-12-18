import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { SpecForm } from "@/components/sales/spec-form";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { specFormOptions } from "../../options";

export const metadata: Metadata = { title: "Specification revision" };
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function RevisePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("products.manage");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: p } = await supabase.from("products").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();
  const revId = sp.draft ?? p.current_spec_id;
  const [{ data: r }, opts] = await Promise.all([
    revId ? supabase.from("product_spec_revisions").select("*").eq("id", revId).maybeSingle() : Promise.resolve({ data: null }),
    specFormOptions(supabase),
  ]);
  const draft = !!sp.draft && r?.status === "draft";
  const specKeys = ["box_type", "length", "width", "height", "dimension_unit", "ply", "flute_combination", "burst_strength", "board_weight_gsm", "board_thickness_mm", "deckle_mm",
    "cutting_length_mm", "printing_colours", "colour_details", "design_reference", "joint_type", "special_instructions"];
  const src = (r ?? p) as Record<string, unknown>;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow={p.product_name} title={draft ? `Edit draft revision R${r!.revision_no}` : "New specification revision"}
        description={draft ? "This revision is not used yet, so it can be changed." : "Starts from the current specification. Save as draft to finish later, or make it current now."} />
      <SpecForm mode={draft ? "draft" : "revise"} productId={id} revisionId={draft ? r!.id : undefined} revisionNo={draft ? r!.revision_no : undefined} {...opts}
        product={{ product_name: s(p.product_name), customer_id: s(p.customer_id), product_type: s(p.product_type), product_category: s(p.product_category), unit_id: s(p.unit_id), hsn_code: s(p.hsn_code), description: s(p.description), remarks: s(p.remarks) }}
        spec={{ ...Object.fromEntries(specKeys.map((k) => [k, s(src[k])])), dimension_unit: s(src.dimension_unit) || "mm", ply: s(src.ply) || "5",
          printing_required: !!r?.printing_required, die_cut: !!r?.die_cut }}
        layers={(r?.layers as { position?: string; gsm?: unknown; bf?: unknown }[] | null) ?? undefined} />
    </div>
  );
}
