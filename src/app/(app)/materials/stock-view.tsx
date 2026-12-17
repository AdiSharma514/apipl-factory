"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchInput } from "@/components/data-table/toolbar";
import { Badge } from "@/components/ui/badge";
import { istDate, qty } from "@/lib/purchase/meta";

type R = Record<string, unknown> & { id: string };

export function StockView({ tab, materials, lots, canRequest }: { tab: string; materials: R[]; lots: R[]; canRequest: boolean }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [low, setLow] = useState(false);
  const cats = useMemo(() => [...new Set(materials.map((m) => String(m.category_name)))].sort(), [materials]);
  const hit = (r: R, keys: string[]) => !q || keys.some((k) => String(r[k] ?? "").toLowerCase().includes(q.toLowerCase()));

  if (tab === "consumables") {
    const list = lots.filter((l) => (!cat || l.category_name === cat) && hit(l, ["lot_number", "material_code", "material_name", "batch_number", "supplier_name"]));
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2"><SearchInput value={q} onChange={setQ} />
          <NativeSelect value={cat} onChange={(e) => setCat(e.target.value)} className="w-52"><option value="">All categories</option>{cats.filter((c) => c !== "Kraft paper").map((c) => <option key={c}>{c}</option>)}</NativeSelect></div>
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 [&_td]:pr-3 [&_th]:pr-3 min-w-[1000px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Lot</th><th className="font-medium">Material</th><th className="font-medium">Details</th><th className="font-medium">Batch</th>
            <th className="font-medium">Supplier</th><th className="font-medium">Received</th><th className="font-medium">Location</th><th className="text-right font-medium">Available</th><th className="text-right font-medium">Reserved</th><th className="text-right font-medium">On floor</th></tr></thead>
          <tbody>{list.map((l) => {
            const attrs = Object.entries((l.attributes ?? {}) as Record<string, unknown>).filter(([, v]) => v !== "" && v !== null).map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v)}`).join(" · ");
            return (
              <tr key={l.id} className="border-b last:border-0"><td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/materials/reels/${l.id}`}>{String(l.lot_number)}</Link>
                {l.quality_status !== "accepted" && <Badge className="ml-1" variant="pending">{String(l.quality_status).replace("_", " ")}</Badge>}</td>
                <td>{String(l.material_code)}<div className="text-xs text-muted-foreground">{String(l.material_name)}</div></td><td className="text-xs">{attrs}</td>
                <td className="text-xs">{String(l.batch_number ?? "")}</td><td className="text-xs">{String(l.supplier_name ?? "")}</td><td className="text-xs">{istDate(l.received_date)}</td>
                <td className="text-xs">{String(l.location_code ?? "")}</td><td className="text-right font-medium tabular-nums">{qty(l.available, l.unit_code)}</td>
                <td className="text-right tabular-nums">{Number(l.reserved_balance) ? qty(l.reserved_balance) : "—"}</td><td className="text-right tabular-nums">{Number(l.floor_balance) ? qty(l.floor_balance) : "—"}</td></tr>);
          })}
            {!list.length && <tr><td colSpan={10} className="py-10 text-center text-muted-foreground">No consumables in stock.</td></tr>}</tbody></table></div>
      </div>
    );
  }

  const list = materials.filter((m) => (!cat || m.category_name === cat) && (!low || m.below_reorder) && hit(m, ["material_code", "material_name", "category_name"]));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><SearchInput value={q} onChange={setQ} />
        <NativeSelect value={cat} onChange={(e) => setCat(e.target.value)} className="w-52"><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</NativeSelect>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> Below minimum only</label></div>
      <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 [&_td]:pr-3 [&_th]:pr-3 min-w-[1100px] text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Code</th><th className="font-medium">Material</th><th className="font-medium">Category</th><th className="font-medium">Spec</th>
          <th className="text-right font-medium">Available</th><th className="text-right font-medium">Reserved</th><th className="text-right font-medium">On hold / QC</th><th className="text-right font-medium">Issued (floor)</th>
          <th className="text-right font-medium">Minimum</th><th className="text-right font-medium">Reels / lots</th><th className="px-3" /></tr></thead>
        <tbody>{list.map((m) => {
          const held = Number(m.store_stock) - Number(m.available_stock);
          const spec = [m.gsm && `${Number(m.gsm)} GSM`, m.bf && `${Number(m.bf)} BF`, ...Object.entries((m.attributes ?? {}) as Record<string, unknown>).filter(([, v]) => v).map(([, v]) => String(v))].filter(Boolean).join(" · ");
          return (
            <tr key={m.id} className={`border-b last:border-0 ${m.below_reorder ? "bg-pending-bg/40" : ""}`}>
              <td className="px-3 py-2 font-medium">{m.is_paper ? <Link className="text-primary hover:underline" href={`/materials/reels?material=${m.id}`}>{String(m.material_code)}</Link> : String(m.material_code)}</td>
              <td>{String(m.material_name)}{!m.is_active && <Badge variant="outline" className="ml-1">inactive</Badge>}</td><td className="text-xs">{String(m.category_name)}</td><td className="text-xs">{spec}</td>
              <td className="text-right font-medium tabular-nums">{qty(m.available_stock, m.unit_code)}</td><td className="text-right tabular-nums">{Number(m.reserved_stock) ? qty(m.reserved_stock) : "—"}</td>
              <td className="text-right tabular-nums">{held > 0 ? qty(held) : "—"}</td><td className="text-right tabular-nums">{Number(m.floor_stock) ? qty(m.floor_stock) : "—"}</td>
              <td className="text-right tabular-nums">{m.reorder_level !== null ? qty(m.reorder_level) : "—"}{!!m.below_reorder && <div className="text-xs font-medium text-pending">low stock</div>}</td>
              <td className="text-right tabular-nums">{String(m.open_lots ?? 0)}</td>
              <td className="px-3 text-right">{!!m.below_reorder && canRequest && <Link className="text-xs text-primary hover:underline" href={`/purchase/indents/new?material=${m.id}&qty=${Math.max(0, Number(m.reorder_level) * 2 - Number(m.available_stock))}&reason=${encodeURIComponent("Below minimum stock")}`}>Request</Link>}</td>
            </tr>);
        })}
          {!list.length && <tr><td colSpan={11} className="py-10 text-center text-muted-foreground">{materials.length ? "Nothing matches." : "No materials yet — add them under Material Setup."}</td></tr>}</tbody></table></div>
      <p className="text-xs text-muted-foreground">Available = accepted stock in the store not reserved. Reserved stock is still in the store but kept for a job. Issued material is on the floor until consumed or returned.</p>
    </div>
  );
}
