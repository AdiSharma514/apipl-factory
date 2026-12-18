import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { IndentForm } from "@/components/purchase/indent-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { purchaseOptions } from "@/lib/purchase/options";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Edit indent" };

export default async function EditIndentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAny(["indent.create"]);
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: d }, { data: items }, o] = await Promise.all([
    supabase.from("purchase_indents").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("purchase_indent_items").select("*").eq("indent_id", id).order("line_no").order("id")),
    purchaseOptions(supabase),
  ]);
  if (!d) notFound();
  if (!["draft", "rejected"].includes(d.status)) redirect(`/purchase/indents/${id}`);
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Purchase indent" title={`Edit ${d.indent_number}`} description="Saving returns the indent to draft; submit it again for approval." />
      <IndentForm id={id} initial={{ header: d, items: items ?? [] }} materials={o.materials} categories={o.categories} units={o.units} suppliers={o.suppliers} jobs={o.jobs} />
    </div>
  );
}
