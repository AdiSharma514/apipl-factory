import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { ActiveBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { stageLabel } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Inspection templates" };

export default async function TemplatesPage() {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const supabase = await createClient();
  const [{ data }, { data: params }, { data: cats }, { data: custs }, { data: prods }] = await Promise.all([
    supabase.from("quality_templates").select("*").order("stage").order("name"),
    supabase.from("quality_template_parameters").select("template_id"),
    supabase.from("material_categories").select("id, name"),
    supabase.from("customers").select("id, customer_name"),
    supabase.from("products").select("id, product_name"),
  ]);
  const count = new Map<string, number>(); for (const p of params ?? []) count.set(p.template_id, (count.get(p.template_id) ?? 0) + 1);
  const name = (rows: Record<string, unknown>[] | null, id: unknown, key: string) => String((rows ?? []).find((r) => r.id === id)?.[key] ?? "");
  return (
    <div className="mx-auto max-w-[1300px]">
      <PageHeader eyebrow="Quality" title="Inspection templates" description="What to check at each stage, with limits taken from the reel or product specification. Customer and product templates override the general ones."
        actions={ctx.can("quality.manage") && <Button asChild><Link href="/quality/templates/new"><Plus /> New template</Link></Button>} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[900px] text-sm">
          <thead><tr><th className="px-3">Template</th><th>Stage</th><th>Applies to</th><th>Sampling</th><th className="text-right">Parameters</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((t) => (
            <tr key={t.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/quality/templates/${t.id}`}>{t.name}</Link></td>
              <td>{stageLabel(t.stage)}</td>
              <td className="text-xs">{[t.product_id && `Product: ${name(prods, t.product_id, "product_name")}`, t.customer_id && `Customer: ${name(custs, t.customer_id, "customer_name")}`,
                t.material_category_id && `${name(cats, t.material_category_id, "name")}`, t.product_category && `Category: ${t.product_category}`, t.ply && `${t.ply} ply`].filter(Boolean).join(" · ") || "General"}</td>
              <td className="text-xs">{t.sampling_frequency ?? "—"}{t.sample_pct ? ` · ${t.sample_pct}%` : ""}</td>
              <td className="text-right tabular-nums">{count.get(t.id) ?? 0}</td><td><ActiveBadge active={t.is_active} /></td></tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}
