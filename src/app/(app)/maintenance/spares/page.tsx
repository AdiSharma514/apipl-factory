import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDateTime, qty } from "@/lib/purchase/meta";

export const metadata: Metadata = { title: "Spare parts" };
const tabs = [{ id: "stock", label: "Stock" }, { id: "low", label: "Below minimum" }, { id: "usage", label: "Usage" }];

export default async function SparesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["maintenance.view", "materials.view"]);
  const sp = await searchParams;
  const tab = sp.low ? "low" : tabs.some((t) => t.id === sp.tab) ? sp.tab! : "stock";
  const supabase = await createClient();
  const [{ data: spares }, { data: usage }] = await Promise.all([
    tab === "usage" ? Promise.resolve({ data: [] }) : supabase.from("v_spare_parts").select("*").order("category_name").order("material_name"),
    tab === "usage" ? supabase.from("v_maintenance_spare_usage").select("*").order("created_at", { ascending: false }).limit(500) : Promise.resolve({ data: [] }),
  ]);
  const rows = (spares ?? []).filter((s) => tab !== "low" || s.below_minimum);
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Maintenance" title="Spare parts" description="Spares are ordinary store items (bearings, belts, motors, sensors, chains, gearboxes, lubricants, pneumatic, hydraulic, electrical, mechanical). Receive them through stock inward or a GRN; issue them on a work order."
        actions={ctx.can("materials.manage") || ctx.can("grn.manage") ? <Button asChild variant="outline"><Link href="/materials/inward">Stock inward</Link></Button> : undefined} />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/maintenance/spares?tab=${id}`} />
      {tab !== "usage" ? (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[900px] text-sm">
          <thead><tr><th className="px-3">Spare part</th><th>Category</th><th className="text-right">In stock</th><th className="text-right">Minimum</th><th className="text-right">Last rate</th><th>Last supplier</th><th>Location</th></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id} className={`border-b last:border-0 ${s.below_minimum ? "bg-amber-50" : ""}`}>
              <td className="px-3 py-2 font-medium">{s.material_name}{s.description ? <div className="text-[11px] font-normal text-muted-foreground">{s.description}</div> : null}</td>
              <td>{s.category_name}</td><td className={`text-right tabular-nums ${s.below_minimum ? "font-semibold text-destructive" : ""}`}>{qty(s.available_quantity, s.unit_code)}</td>
              <td className="text-right tabular-nums">{s.minimum_stock !== null ? qty(s.minimum_stock, s.unit_code) : "—"}</td>
              <td className="text-right tabular-nums">{s.last_rate !== null ? inr(s.last_rate) : "—"}</td><td>{s.supplier_name ?? "—"}</td><td>{s.location ?? "—"}</td></tr>))}
            {!rows.length && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">{tab === "low" ? "No spares below minimum stock." : "No spare parts in the item list yet."}</td></tr>}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1000px] text-sm">
          <thead><tr><th className="px-3">When</th><th>Spare part</th><th>Batch</th><th className="text-right">Qty</th><th className="text-right">Cost</th><th>Machine</th><th>Work order</th><th>By</th></tr></thead>
          <tbody>{(usage ?? []).map((u) => (
            <tr key={u.id} className="border-b last:border-0"><td className="px-3 py-1.5 text-xs">{istDateTime(u.created_at)}</td><td>{u.material_name}</td><td className="text-xs">{u.lot_number}</td>
              <td className="text-right tabular-nums">{qty(u.quantity, u.unit_code)}</td><td className="text-right tabular-nums">{inr(u.cost)}</td><td>{u.machine_name}</td>
              <td><Link className="text-primary hover:underline" href={`/maintenance/work-orders/${u.work_order_id}`}>{u.work_order_number}</Link></td><td className="text-xs">{u.created_by_name}</td></tr>))}
            {!usage?.length && <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">No spares used yet.</td></tr>}</tbody></table></div>
      )}
    </div>
  );
}
