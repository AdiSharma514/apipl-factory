import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { KpiCard, LinkTabs } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, qty } from "@/lib/purchase/meta";
import { StockView } from "./stock-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Raw material stock" };

export default async function MaterialsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["materials.view", "materials.manage", "analytics.materials", "materials.issue", "materials.confirm"]);
  const sp = await searchParams;
  const tab = ["stock", "consumables"].includes(sp.tab ?? "") ? sp.tab! : "stock";
  const supabase = await createClient();
  const [materials, lots, dash] = await Promise.all([
    allRows(supabase.from("v_materials").select("*").order("category_name").order("material_code").order("id")),
    tab === "consumables" ? allRows(supabase.from("v_material_lots").select("*").eq("is_paper", false).gt("remaining", 0).order("received_date").order("id"), 3000) : Promise.resolve({ data: [] }),
    supabase.rpc("inventory_dashboard"),
  ]);
  const d = (dash.data ?? {}) as Record<string, number | null>;
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Inventory" title="Raw material stock"
        description="Stock comes only from accepted goods receipts and is moved only by documents: reservation, issue, consumption, return, wastage and approved adjustments."
        actions={<>
          {ctx.can("materials.manage") && <Button asChild variant="outline"><Link href="/materials/inward">Stock inward</Link></Button>}
          {ctx.can("materials.issue") && <Button asChild><Link href="/materials/issues/new">Issue to production</Link></Button>}
          {ctx.can("indent.create") && <Button asChild variant="outline"><Link href="/purchase/indents/new">Request material</Link></Button>}
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {d.stock_value !== null && d.stock_value !== undefined && <KpiCard label="Stock value" value={inr(d.stock_value, 0)} hint="Store + reserved stock × purchase rate of each reel / lot" />}
        <KpiCard label="Kraft paper in stock" value={`${qty(d.paper_kg)} kg`} href="/materials/reels" />
        <KpiCard label="Available reels" value={d.available_reels ?? 0} href="/materials/reels" />
        <KpiCard label="Below minimum" value={d.low_stock ?? 0} tone={Number(d.low_stock) > 0 ? "warn" : "good"} />
        <KpiCard label="Issued today" value={qty(d.issued_today)} href="/materials/issues" />
        <KpiCard label="Wastage this month" value={qty(d.wastage_month)} tone={Number(d.wastage_month) > 0 ? "warn" : "neutral"} />
      </div>
      <LinkTabs tabs={[{ id: "stock", label: "Stock by material" }, { id: "consumables", label: "Consumable lots" }]} active={tab} hrefFor={(id) => `/materials?tab=${id}`} />
      <StockView tab={tab} materials={materials.data ?? []} lots={lots.data ?? []} canRequest={ctx.can("indent.create")} />
    </div>
  );
}
