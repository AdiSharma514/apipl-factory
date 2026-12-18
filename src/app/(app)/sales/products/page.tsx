import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { specLine } from "@/lib/sales/meta";

export const metadata: Metadata = { title: "Products & specifications" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["products.view", "sales.view"]);
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();
  const supabase = await createClient();
  const [{ data: prods }, { data: revs }] = await Promise.all([
    allRows(supabase.from("products").select("id, product_code, product_name, product_type, product_category, is_active, length, width, height, dimension_unit, ply, gsm_config, bf_config, hsn_code, current_spec_id, customer:customers(customer_name)")
      .order("product_name").order("id")),
    allRows(supabase.from("product_spec_revisions").select("id, product_id, revision_no, status, flute_combination").order("id")),
  ]);
  const byId = new Map((revs ?? []).map((r) => [r.id, r]));
  const drafts = new Set((revs ?? []).filter((r) => r.status === "draft").map((r) => r.product_id));
  const list = (prods ?? []).filter((p) => (sp.inactive || p.is_active) && (!q || [p.product_name, (p.customer as unknown as { customer_name: string } | null)?.customer_name, p.gsm_config, p.product_category,
    `${p.length}x${p.width}x${p.height}`].some((x) => String(x ?? "").toLowerCase().includes(q))));
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Sales" title="Products & specifications" description="Customer-wise products with box/sheet size, ply, per-layer GSM / BF, flute, printing and finishing. Changes are made as new revisions."
        actions={ctx.can("products.manage") && <Button asChild><Link href="/sales/products/new"><Plus /> New product</Link></Button>} />
      <form className="mb-3 flex flex-wrap items-center gap-2">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="Search name, customer, size, GSM…" aria-label="Search products" className="w-80" />
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="inactive" value="1" defaultChecked={!!sp.inactive} /> Show inactive</label>
        <Button variant="outline" size="icon" aria-label="Search"><Search /></Button>
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1000px] text-sm">
          <thead><tr><th className="px-3">Product</th><th>Customer</th><th>Type</th><th>Specification</th><th>Revision</th><th>HSN</th><th>Status</th></tr></thead>
          <tbody>{list.map((p) => { const r = byId.get(p.current_spec_id); return (
            <tr key={p.id} className="border-b last:border-0">
              <td className="px-3 py-2"><Link className="font-medium text-primary hover:underline" href={`/sales/products/${p.id}`}>{p.product_name}</Link>{p.product_category && <div className="text-xs text-muted-foreground">{p.product_category}</div>}</td>
              <td>{(p.customer as unknown as { customer_name: string } | null)?.customer_name ?? <span className="text-muted-foreground">Generic</span>}</td>
              <td className="capitalize">{p.product_type}</td><td className="text-xs">{specLine({ ...p, flute_combination: r?.flute_combination })}</td>
              <td>{r ? `R${r.revision_no}` : "—"}{drafts.has(p.id) && <span className="ml-1 rounded bg-pending-bg px-1 text-[11px] text-pending">draft</span>}</td>
              <td>{p.hsn_code ?? "—"}</td><td>{p.is_active ? "Active" : "Inactive"}</td></tr>); })}
            {!list.length && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">No products match.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
