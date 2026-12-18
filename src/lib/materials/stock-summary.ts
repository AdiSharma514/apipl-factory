import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { kindOrder, mmToInches } from "@/lib/units";
import { allRows } from "@/lib/supabase/all-rows";

/**
 * Reel stock summary in the factory's sheet layout: one block per GSM / BF / type
 * ("100/16 BF S.K."), one line per reel size with weight, full reels and part reels.
 * Full reel = never cut (still its purchase weight); part reel = partly used.
 */
export type SizeLine = { width_mm: number | null; size: string; gsm: number; bf: number | null; weight: number; full: number; part: number };
export type StockBlock = { key: string; title: string; kind: string; gsm: number; bf: number | null; lines: SizeLine[]; weight: number; full: number; part: number };
export type SummaryFilters = { kind?: string; bf?: string; gsm?: string; location?: string; empty?: boolean };

const kindDots = (k: string) => (k === "SK" ? "S.K." : k === "VK" ? "V.K." : "");
/** "100/16 BF S.K." like the stock sheet; LWC has no BF: "180 GSM LWC" */
export const blockTitle = (gsm: number, bf: number | null, kind: string) => (kind === "LWC" ? `${gsm} GSM LWC` : `${gsm}/${bf ?? "—"} BF ${kindDots(kind)}`.trim());
/** "180 GSM 22 BF VK" — for file names */
export const blockFileName = (b: { gsm: number; bf: number | null; kind: string }) => `${b.gsm} GSM${b.bf !== null && b.kind !== "LWC" ? ` ${b.bf} BF` : ""}${b.kind ? ` ${b.kind}` : ""}`;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export async function buildStockSummary(supabase: SupabaseClient, f: SummaryFilters) {
  let q = supabase.from("v_material_lots").select("id, gsm, bf, reel_size_mm, paper_type, stock_balance, original_weight, quality_status, storage_location_id, location_name")
    .eq("is_paper", true).neq("quality_status", "rejected").order("id");
  if (f.location) q = q.eq("storage_location_id", f.location);
  const { data } = await allRows(q, 50000);
  const rows = ((data ?? []) as Record<string, unknown>[]).filter((l) => l.gsm !== null)
    .filter((l) => !f.kind || String(l.paper_type ?? "") === f.kind)
    .filter((l) => !f.bf || Number(l.bf) === Number(f.bf))
    .filter((l) => !f.gsm || Number(l.gsm) === Number(f.gsm));
  const blocks = new Map<string, StockBlock & { byWidth: Map<string, SizeLine> }>();
  for (const l of rows) {
    const gsm = Number(l.gsm), bf = l.bf === null ? null : Number(l.bf), kind = String(l.paper_type ?? "");
    const stock = Number(l.stock_balance ?? 0);
    if (stock <= 0 && !f.empty) continue;
    const key = `${kind}|${bf ?? ""}|${gsm}`;
    const b = blocks.get(key) ?? { key, title: blockTitle(gsm, bf, kind), kind, gsm, bf, lines: [], weight: 0, full: 0, part: 0, byWidth: new Map() };
    const w = l.reel_size_mm === null ? null : Number(l.reel_size_mm);
    const wk = w === null ? "—" : String(w);
    const line = b.byWidth.get(wk) ?? { width_mm: w, size: w === null ? "—" : `${mmToInches(w)}"`, gsm, bf, weight: 0, full: 0, part: 0 };
    if (stock > 0) {
      const full = stock >= Number(l.original_weight ?? stock) - 0.5;
      line.weight = r3(line.weight + stock);
      if (full) line.full++; else line.part++;
    }
    b.byWidth.set(wk, line); blocks.set(key, b);
  }
  const out: StockBlock[] = [...blocks.values()].map(({ byWidth, ...b }) => {
    const lines = [...byWidth.values()].sort((a, c) => (a.width_mm ?? 1e9) - (c.width_mm ?? 1e9));
    return { ...b, lines, weight: r3(lines.reduce((s, x) => s + x.weight, 0)), full: lines.reduce((s, x) => s + x.full, 0), part: lines.reduce((s, x) => s + x.part, 0) };
  }).sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || (a.bf ?? 1e9) - (b.bf ?? 1e9) || a.gsm - b.gsm);
  // choices for the filters (from all paper, not only the filtered set)
  const all = (data ?? []) as Record<string, unknown>[];
  const uniq = (k: string) => [...new Set(all.map((x) => x[k]).filter((x) => x !== null && x !== undefined).map((x) => Number(x)))].sort((a, b) => a - b);
  return { blocks: out, options: { bf: uniq("bf"), gsm: uniq("gsm") } };
}
