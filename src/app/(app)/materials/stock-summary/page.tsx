import type { Metadata } from "next";
import Link from "next/link";
import { FileSpreadsheet } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { buildStockSummary, blockFileName } from "@/lib/materials/stock-summary";
import { qty } from "@/lib/purchase/meta";
import { SummaryFilters, PrintButton } from "./filters";

export const metadata: Metadata = { title: "Reel stock summary" };

export default async function StockSummaryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["materials.view", "materials.manage", "materials.issue", "materials.confirm", "analytics.materials"]);
  const sp = await searchParams;
  const f = { kind: sp.kind ?? "", bf: sp.bf ?? "", gsm: sp.gsm ?? "", location: sp.location ?? "", empty: sp.empty === "1" };
  const supabase = await createClient();
  const [{ blocks, options }, { data: locs }] = await Promise.all([
    buildStockSummary(supabase, f),
    supabase.from("rm_storage_locations").select("id, location_name").eq("is_active", true).order("location_name"),
  ]);
  const qs = (extra: Record<string, string>) => new URLSearchParams(Object.fromEntries(Object.entries({ ...f, empty: f.empty ? "1" : "", ...extra }).filter(([, v]) => v))).toString();
  const total = { w: blocks.reduce((s, b) => s + b.weight, 0), full: blocks.reduce((s, b) => s + b.full, 0), part: blocks.reduce((s, b) => s + b.part, 0) };
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader eyebrow="Inventory" title="Reel stock summary"
        description="Paper in the store by GSM, BF and type (S.K. = Semi Kraft, V.K. = Virgin Kraft), size by size — like the reel stock sheet. Full reel = never cut; part reel = partly used."
        actions={<div className="flex gap-2 print:hidden">
          <Button asChild variant="outline"><a href={`/materials/stock-summary/export?${qs({})}`}><FileSpreadsheet /> Excel</a></Button><PrintButton /></div>} />
      <SummaryFilters f={f} bf={options.bf} gsm={options.gsm} locations={(locs ?? []).map((l) => ({ value: String(l.id), label: String(l.location_name) }))} />
      <p className="text-sm">{blocks.length} group(s) · <b>{qty(total.w)} kg</b> · {total.full} full reels · {total.part} part reels</p>
      {!blocks.length && <p className="rounded-lg border bg-card px-4 py-10 text-center text-sm text-muted-foreground">No reels in stock for this selection.</p>}
      <div className="grid gap-5 lg:grid-cols-2 print:block">
        {blocks.map((b) => (
          <section key={b.key} className="overflow-hidden rounded-lg border bg-card print:mb-6 print:break-inside-avoid" aria-label={b.title}>
            <div className="flex items-center justify-between gap-2 border-b bg-[#b4c7e7]/60 px-3 py-2">
              <h2 className="font-semibold">{b.title}</h2>
              <span className="flex items-center gap-1 print:hidden">
                <Link className="text-xs text-primary hover:underline" href={`/materials/reels?${new URLSearchParams({ kind: b.kind, gsm: String(b.gsm), bf: b.bf === null ? "" : String(b.bf) })}`}>Reels</Link>
                <Button asChild size="sm" variant="ghost"><a href={`/materials/stock-summary/export?${qs({ kind: b.kind, bf: b.bf === null ? "" : String(b.bf), gsm: String(b.gsm) })}`} aria-label={`Export ${blockFileName(b)}`}><FileSpreadsheet /> Excel</a></Button>
              </span>
            </div>
            <table className="w-full text-sm [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_td]:text-center [&_th]:border [&_th]:px-2 [&_th]:py-1.5">
              <thead><tr className="bg-muted/40"><th className="w-12">S.no.</th><th>Size</th><th>Gsm</th><th>Bf</th><th className="text-breakdown">Weight</th><th>Full Reel</th><th>Part reel</th></tr></thead>
              <tbody>
                {b.lines.map((l, i) => (
                  <tr key={l.size + i}><td>{i + 1}</td><td title={l.width_mm ? `${Math.round(l.width_mm)} mm` : undefined}>{l.size}</td><td>{l.gsm}</td><td>{l.bf ?? "—"}</td>
                    <td className="tabular-nums text-breakdown">{qty(l.weight)}</td><td className="tabular-nums">{l.full}</td><td className="tabular-nums">{l.part}</td></tr>))}
                <tr className="font-semibold"><td colSpan={4}>TOTAL</td><td className="tabular-nums text-breakdown">{qty(b.weight)}</td><td className="tabular-nums text-breakdown">{b.full}</td><td className="tabular-nums text-breakdown">{b.part}</td></tr>
              </tbody>
            </table>
          </section>))}
      </div>
    </div>
  );
}
