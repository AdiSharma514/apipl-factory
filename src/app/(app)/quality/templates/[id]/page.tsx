import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { TemplateEditor } from "@/components/quality/template-editor";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { stageLabel } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Inspection template" };

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const { id } = await params;
  const isNew = id === "new";
  const supabase = await createClient();
  const [{ data: t }, { data: ps }, { data: cats }, { data: custs }, { data: prods }] = await Promise.all([
    isNew ? Promise.resolve({ data: null }) : supabase.from("quality_templates").select("*").eq("id", id).maybeSingle(),
    isNew ? Promise.resolve({ data: [] }) : supabase.from("quality_template_parameters").select("*").eq("template_id", id).order("sort_order"),
    supabase.from("material_categories").select("id, name").order("sort_order"),
    supabase.from("customers").select("id, customer_name, city").order("customer_name").limit(3000),
    supabase.from("products").select("id, product_name, customer_id").eq("is_active", true).order("product_name").limit(5000),
  ]);
  if (!isNew && !t) notFound();
  if (!ctx.can("quality.manage")) {
    return (
      <div className="mx-auto max-w-[1100px]">
        <PageHeader eyebrow={`Quality · ${stageLabel(t?.stage)}`} title={t?.name ?? "Template"} description={t?.instructions ?? undefined} />
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table text-sm"><thead><tr><th className="px-3">Parameter</th><th>Type</th><th>Limits</th><th>Mandatory</th></tr></thead>
          <tbody>{(ps ?? []).map((p) => <tr key={p.id} className="border-b last:border-0"><td className="px-3 py-1.5">{p.name}</td><td>{p.value_type.replace("_", " / ")}</td>
            <td className="text-xs">{p.limit_source === "fixed" ? [p.min_value, p.max_value].filter((x) => x !== null).join(" – ") || "—" : `${p.limit_source.replace("spec_", "spec ").replace("_", " ")} ${p.tol_type === "pct" ? "%" : "±"}${p.tol_minus ?? ""}/${p.tol_plus ?? ""}`}</td>
            <td>{p.mandatory ? "Yes" : "No"}</td></tr>)}</tbody></table></div>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-[1300px]">
      <PageHeader eyebrow="Quality · template" title={isNew ? "New inspection template" : t!.name} description={t?.template_number ? `Template ${t.template_number}` : undefined} />
      <TemplateEditor id={isNew ? null : id} initial={t ?? { stage: "", is_active: true }} params={ps ?? []} categories={cats ?? []}
        customers={(custs ?? []).map((c) => ({ value: c.id, label: c.customer_name, hint: c.city ?? undefined }))}
        products={(prods ?? []).map((p) => ({ value: p.id, label: p.product_name }))} />
    </div>
  );
}
