import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { calcItem, differs } from "@/lib/corrugation/calc";
import { LAYER_NAMES, type CalcSettings, type Layer, type PlanSize, type SheetValues } from "@/lib/corrugation/types";
import { cn, formatNumber } from "@/lib/utils";

/** Common shape for preview (parsed file) and saved plans (database). */
export interface SheetItem {
  key: string;
  serial_no: number;
  item_name: string;
  ply: number | null;
  reel_inch: number | null;
  layers: Layer[];
  sheet_values: Partial<SheetValues>;
  sizes: (Omit<PlanSize, "scorer"> & { key: string; scorer: (number | null)[] })[];
  warnings?: string[];
  extra?: React.ReactNode; // review controls / links rendered under the item
}

/** format without "-0" for tiny negatives */
const fmt = (v: number, d: number) => formatNumber(Math.abs(v) < 0.5 * 10 ** -d ? 0 : v, d);
const f0 = (v: number | null | undefined) => (v == null ? "—" : fmt(v, 0));
const f2 = (v: number | null | undefined, d = 2) => (v == null ? "—" : fmt(v, d));

function Cmp({ calc, sheet, digits = 0, unit }: { calc: number | null | undefined; sheet: number | null | undefined; digits?: number; unit?: string }) {
  const bad = differs(sheet, calc);
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span className="font-medium tabular-nums">{calc == null ? "—" : fmt(calc, digits)}{unit && calc != null ? <span className="text-[10px] font-normal text-muted-foreground"> {unit}</span> : null}</span>
      {sheet != null && (
        <span className={cn("text-[10px] tabular-nums", bad ? "rounded bg-breakdown-bg px-1 font-semibold text-breakdown" : "text-muted-foreground")} title={bad ? "Sheet value differs from APIPL calculation" : "Value on the sheet"}>
          sheet {fmt(sheet, digits)}
        </span>
      )}
    </span>
  );
}

export function itemDiscrepancies(item: SheetItem, settings: CalcSettings) {
  const c = calcItem(item.layers, item.reel_inch, item.sizes as unknown as PlanSize[], settings);
  const s = item.sheet_values;
  return [
    differs(s.boardGsm, c.boardGsm), differs(s.burstStrength, c.burstStrength, 0.02, 0.05), differs(s.boxWeight, c.boxWeight, 0.02, 0.005),
    differs(s.totalPaper, c.totalPaper), differs(s.actualPaper, c.actualPaper), differs(s.trimWastage, c.trimWastage, 0.1, 3),
  ].filter(Boolean).length;
}

export function PlanSheetItem({ item, settings }: { item: SheetItem; settings: CalcSettings }) {
  const sizes = item.sizes as unknown as PlanSize[];
  const c = calcItem(item.layers, item.reel_inch, sizes, settings);
  const s = item.sheet_values;
  const used = item.layers.map((l) => !!l.gsm);
  const cols = LAYER_NAMES.map((n, i) => ({ n, i })).filter((x) => used[x.i] || item.ply === 5);
  const issues = itemDiscrepancies(item, settings);

  return (
    <section className="break-inside-avoid rounded-lg border bg-card shadow-xs print:shadow-none">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-muted/40 px-4 py-2.5">
        <span className="flex size-7 items-center justify-center rounded-md bg-navy-900 text-xs font-bold text-white">{item.serial_no}</span>
        <h3 className="font-semibold text-navy-900">{item.item_name}</h3>
        <span className="text-sm text-muted-foreground">{item.ply ?? "?"}-ply · Reel {f2(item.reel_inch, 1)}″{c.reelMm ? ` (${f0(c.reelMm)} mm)` : ""}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {issues > 0 && <Badge variant="breakdown"><AlertTriangle className="size-3" /> {issues} sheet value{issues > 1 ? "s" : ""} differ</Badge>}
          {(item.warnings ?? []).map((w) => <Badge key={w} variant="pending">{w}</Badge>)}
        </span>
      </header>

      <div className="grid gap-4 p-4 xl:grid-cols-[1.25fr_1fr]">
        {/* sizes */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="pb-1 pr-2">Size (mm)</th><th className="pb-1 pr-2">NCBD scorer</th><th className="pb-1 pr-2">Sheet</th>
                <th className="pb-1 pr-2 text-right">Qty</th><th className="pb-1 pr-2 text-right">Actual</th><th className="pb-1 pr-2 text-right">Ups</th>
                <th className="pb-1 pr-2 text-right">Cuts</th><th className="pb-1 text-right">Trim</th>
              </tr>
            </thead>
            <tbody>
              {sizes.map((z, i) => {
                const sc = c.sizes[i];
                const deckleBad = sc.deckleCheck != null && z.deckle != null && Math.abs(sc.deckleCheck - z.deckle) > 1;
                const cutBad = sc.cutLengthCheck != null && z.cutLength != null && Math.abs(sc.cutLengthCheck - z.cutLength) > 2;
                return (
                  <tr key={item.sizes[i].key} className="border-t align-top">
                    <td className="py-1.5 pr-2">
                      <div className="font-medium tabular-nums">{z.sizeText}</div>
                      {z.description && <div className="text-xs text-muted-foreground">{z.description}</div>}
                    </td>
                    <td className="py-1.5 pr-2 tabular-nums">{z.scorer.map((v) => f0(v)).join(" / ")}</td>
                    <td className="py-1.5 pr-2 tabular-nums">
                      <span className={cn(deckleBad && "text-pending")} title={deckleBad ? `Scorer total is ${sc.deckleCheck}` : undefined}>{f0(z.deckle)}</span> ×{" "}
                      <span className={cn(cutBad && "text-pending")} title={cutBad ? `2 × (L + W) + flap = ${sc.cutLengthCheck}` : undefined}>{f0(z.cutLength)}</span>
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{f0(z.quantity)}</td>
                    <td className="py-1.5 pr-2 text-right font-semibold tabular-nums text-primary">{f0(z.actualQuantity)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{f0(z.ups)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{f0(sc.cuts)}</td>
                    <td className={cn("py-1.5 text-right tabular-nums", sc.trimMm != null && (sc.trimMm < 10 || sc.trimMm > 60) && "text-pending")}>{sc.trimMm == null ? "—" : `${f0(sc.trimMm)} mm`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs sm:grid-cols-6">
            {([
              ["Board GSM", <Cmp key="a" calc={c.boardGsm} sheet={s.boardGsm} />],
              ["Burst (kg/cm²)", <Cmp key="b" calc={c.burstStrength} sheet={s.burstStrength} digits={2} />],
              ["Box wt.", <Cmp key="c" calc={c.boxWeight} sheet={s.boxWeight} digits={3} unit="kg" />],
              ["Total paper", <Cmp key="d" calc={c.totalPaper} sheet={s.totalPaper} unit="kg" />],
              ["Net (sheet liner)", <Cmp key="e" calc={c.actualPaper} sheet={s.actualPaper} unit="kg" />],
              ["Trim wastage", <Cmp key="f" calc={c.trimWastage} sheet={s.trimWastage} unit="kg" />],
            ] as [string, React.ReactNode][]).map(([l, v]) => (
              <div key={l} className="rounded-md bg-muted/50 px-2 py-1.5">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{l}</div>
                <div className="text-right text-sm">{v}</div>
              </div>
            ))}
          </div>
        </div>

        {/* paper build-up */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="pb-1 text-left" />
                {cols.map(({ n, i }) => <th key={i} className={cn("pb-1 text-right", (i === 1 || i === 3) && "text-maintenance")}>{n}</th>)}
              </tr>
            </thead>
            <tbody className="[&_td]:py-1">
              <tr className="border-t"><td className="text-xs text-muted-foreground">GSM</td>{cols.map(({ i }) => <td key={i} className="text-right font-semibold tabular-nums">{f0(item.layers[i]?.gsm)}</td>)}</tr>
              <tr><td className="text-xs text-muted-foreground">BF</td>{cols.map(({ i }) => <td key={i} className="text-right tabular-nums">{f0(item.layers[i]?.bf)}</td>)}</tr>
              <tr><td className="text-xs text-muted-foreground">Paper</td>{cols.map(({ i }) => <td key={i} className="text-right">{item.layers[i]?.type ?? "—"}</td>)}</tr>
              <tr className="border-t"><td className="text-xs text-muted-foreground">Reel wt.</td>{cols.map(({ i }) => <td key={i} className="text-right"><Cmp calc={used[i] ? c.layerWeights[i] : null} sheet={s.layerWeights?.[i] || null} /></td>)}</tr>
              <tr><td className="text-xs text-muted-foreground">Sheet liner</td>{cols.map(({ i }) => <td key={i} className="text-right"><Cmp calc={used[i] ? c.linerWeights[i] : null} sheet={s.linerWeights?.[i] || null} /></td>)}</tr>
              <tr><td className="text-xs text-muted-foreground">Trim waste</td>{cols.map(({ i }) => <td key={i} className="text-right"><Cmp calc={used[i] ? c.trimWaste[i] : null} sheet={s.trimWaste?.[i] || null} /></td>)}</tr>
            </tbody>
          </table>
          <p className="mt-2 text-[10px] text-muted-foreground">Weights in kg. Flute take-up {settings.fluteFactor1} / {settings.fluteFactor2}. Small grey figures are the values printed on the sheet; red = differs from APIPL&apos;s calculation.</p>
        </div>
      </div>
      {item.extra && <div className="border-t bg-muted/20 px-4 py-3 print:hidden">{item.extra}</div>}
    </section>
  );
}

export function PlanTotals({ items, settings }: { items: SheetItem[]; settings: CalcSettings }) {
  const calcs = items.map((it) => calcItem(it.layers, it.reel_inch, it.sizes as unknown as PlanSize[], settings));
  const totalPaper = calcs.reduce((t, c) => t + c.totalPaper, 0);
  const net = calcs.reduce((t, c) => t + c.actualPaper, 0);
  const cuts = calcs.reduce((t, c) => t + c.sizes.reduce((a, z) => a + (z.cuts ?? 0), 0), 0);
  const qty = items.reduce((t, it) => t + it.sizes.reduce((a, z) => a + (z.actualQuantity ?? z.quantity ?? 0), 0), 0);
  const sheetTotal = items.reduce((t, it) => t + (it.sheet_values.totalPaper ?? 0), 0);
  const issues = items.reduce((t, it) => t + itemDiscrepancies(it, settings), 0);

  // paper requirement grouped by reel × GSM × BF × type
  const req = new Map<string, { reel: number | null; gsm: number; bf: number | null; type: string | null; kg: number }>();
  items.forEach((it, k) => it.layers.forEach((l, i) => {
    if (!l.gsm) return;
    const key = `${it.reel_inch}|${l.gsm}|${l.bf}|${l.type}`;
    const cur = req.get(key) ?? { reel: it.reel_inch, gsm: l.gsm, bf: l.bf, type: l.type, kg: 0 };
    cur.kg += calcs[k].layerWeights[i];
    req.set(key, cur);
  }));
  const reqRows = [...req.values()].sort((a, b) => (a.reel ?? 0) - (b.reel ?? 0) || a.gsm - b.gsm);

  const kpis = [
    ["Items", items.length], ["Sizes", items.reduce((t, i) => t + i.sizes.length, 0)], ["Boxes / sheets", f0(qty)], ["Corrugator cuts", f0(cuts)],
    ["Paper required", `${f0(totalPaper)} kg`], ["Trim wastage", `${f0(totalPaper - net)} kg (${totalPaper ? ((1 - net / totalPaper) * 100).toFixed(1) : 0}%)`],
  ] as const;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {kpis.map(([l, v]) => (
          <div key={l} className="rounded-lg border bg-card p-3">
            <div className="text-xs text-muted-foreground">{l}</div>
            <div className="mt-0.5 text-lg font-semibold tabular-nums text-navy-900">{v}</div>
          </div>
        ))}
        {issues > 0 && (
          <div className="col-span-full flex items-start gap-2 rounded-lg border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span><b>{issues}</b> value{issues > 1 ? "s" : ""} on the sheet differ from APIPL&apos;s calculation (sheet total {f0(sheetTotal)} kg vs {f0(totalPaper)} kg). Check the highlighted items.</span>
          </div>
        )}
      </div>
      <div className="rounded-lg border bg-card">
        <div className="border-b px-3 py-2 text-sm font-semibold text-navy-900">Paper requirement</div>
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/80 text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr><th className="px-3 py-1 text-left">Reel</th><th className="px-3 py-1 text-right">GSM</th><th className="px-3 py-1 text-right">BF</th><th className="px-3 py-1 text-left">Paper</th><th className="px-3 py-1 text-right">kg</th></tr>
            </thead>
            <tbody>
              {reqRows.map((r) => (
                <tr key={`${r.reel}-${r.gsm}-${r.bf}-${r.type}`} className="border-t">
                  <td className="px-3 py-1 tabular-nums">{f2(r.reel, 1)}″</td><td className="px-3 py-1 text-right tabular-nums">{r.gsm}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{r.bf ?? "—"}</td><td className="px-3 py-1">{r.type ?? "—"}</td>
                  <td className="px-3 py-1 text-right font-medium tabular-nums">{f0(r.kg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** Convert API payload / DB rows into SheetItem. */
export function toSheetItem(it: {
  id?: string; serial_no: number; item_name: string; ply: number | null; reel_inch: number | string | null; layers: Layer[]; sheet_values: Partial<SheetValues>;
  sizes: { id?: string; size_text: string; length: number | string | null; width: number | string | null; height: number | string | null;
           scorer_1: number | string | null; scorer_2: number | string | null; scorer_3: number | string | null; deckle: number | string | null;
           cut_length: number | string | null; quantity: number | string | null; actual_quantity: number | string | null; cuts: number | string | null;
           ups: number | string | null; description: string | null }[];
}, idx = 0): SheetItem {
  const N = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    key: it.id ?? `i${idx}`,
    serial_no: it.serial_no,
    item_name: it.item_name,
    ply: it.ply,
    reel_inch: N(it.reel_inch),
    layers: it.layers,
    sheet_values: it.sheet_values ?? {},
    sizes: it.sizes.map((z, k) => ({
      key: z.id ?? `${idx}-${k}`, sizeText: z.size_text, length: N(z.length), width: N(z.width), height: N(z.height),
      scorer: [N(z.scorer_1), N(z.scorer_2), N(z.scorer_3)], deckle: N(z.deckle), cutLength: N(z.cut_length),
      quantity: N(z.quantity), actualQuantity: N(z.actual_quantity), cuts: N(z.cuts), ups: N(z.ups), description: z.description,
    })),
  };
}
