import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { inr, qty } from "@/lib/purchase/meta";
import { cn } from "@/lib/utils";

type D = { stock_value: number | null; paper_kg: number; available_reels: number; low_stock: number; pending_pos: number; pending_grns: number;
  issued_today: number; consumed_today: number; wastage_today: number; wastage_month: number; top_suppliers: { supplier_id: string; name: string; value: number }[] | null };

/** Raw material and purchase figures (inventory_dashboard checks permissions and hides values from users without rate access). */
export async function InventorySection() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inventory_dashboard");
  if (error || !data) return null;
  const d = data as D;
  const tiles: { label: string; value: string | number; href: string; tone?: string }[] = [
    ...(d.stock_value !== null ? [{ label: "Raw material stock value", value: inr(d.stock_value, 0), href: "/materials" }] : []),
    { label: "Kraft paper in stock", value: `${qty(d.paper_kg)} kg`, href: "/materials/reels" },
    { label: "Available reels", value: d.available_reels, href: "/materials/reels" },
    { label: "Below minimum stock", value: d.low_stock, href: "/materials", tone: d.low_stock > 0 ? "text-pending" : undefined },
    { label: "Pending purchase orders", value: d.pending_pos, href: "/purchase/orders?tab=open" },
    { label: "Pending GRNs (draft / QC)", value: d.pending_grns, href: "/purchase/grn", tone: d.pending_grns > 0 ? "text-pending" : undefined },
    { label: "Material issued today", value: qty(d.issued_today), href: "/materials/issues?tab=all" },
    { label: "Consumed today", value: qty(d.consumed_today), href: "/materials/issues?tab=returns" },
    { label: "Wastage today / month", value: `${qty(d.wastage_today)} / ${qty(d.wastage_month)}`, href: "/materials/issues?tab=returns", tone: d.wastage_today > 0 ? "text-pending" : undefined },
  ];
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Raw materials & purchase</CardTitle>
        <Link href="/materials" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Inventory <ArrowRight className="size-3" /></Link>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {tiles.map((t) => (
            <Link key={t.label} href={t.href} className="rounded-md border p-3 hover:shadow-sm">
              <div className="text-xs text-muted-foreground">{t.label}</div>
              <div className={cn("mt-0.5 truncate text-lg font-semibold tabular-nums text-navy-900", t.tone)}>{t.value}</div>
            </Link>))}
        </div>
        {d.top_suppliers && d.top_suppliers.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Top suppliers this financial year (accepted value incl. GST)</div>
            <ul className="space-y-1.5">{d.top_suppliers.map((s) => {
              const max = Math.max(...d.top_suppliers!.map((x) => Number(x.value)), 1);
              return (
                <li key={s.supplier_id} className="flex items-center gap-3 text-sm">
                  <Link href={`/purchase/suppliers/${s.supplier_id}`} className="w-48 truncate hover:underline">{s.name}</Link>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(Number(s.value) / max) * 100}%` }} /></div>
                  <span className="w-28 text-right tabular-nums">{inr(s.value, 0)}</span>
                </li>);
            })}</ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
