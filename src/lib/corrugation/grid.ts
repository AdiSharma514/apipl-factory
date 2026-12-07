import type { Layer, ParsedPlan, PlanItem, PlanSize } from "./types";

/** Logical columns of the planning sheet, independent of the file format. */
export const COLS = ["sn", "item", "size", "sc1", "sc2", "sc3", "deckle", "length", "qty", "aqty", "cut", "ups", "reel", "ply",
  "p1", "p2", "p3", "p4", "p5", "bgsm", "bs", "box", "trim", "total", "actual"] as const;
export type Col = (typeof COLS)[number];
export type GridRow = Partial<Record<Col, string>> & { _text: string };

const num = (s: string | undefined | null): number | null => {
  if (s == null) return null;
  const t = String(s).replace(/,/g, "").trim();
  if (!t || /^#/.test(t)) return null;
  const m = t.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};

function parseDims(text: string) {
  const parts = (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  return { length: parts[0] ?? null, width: parts[1] ?? null, height: parts[2] ?? null };
}

function parseDate(text: string): string | null {
  const m = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/**
 * Turns logical rows into plan items. Layout per item (as on API-PRD-F-01):
 *   row 1: S.n, item name, size, scorer ×3, sheet size ×2, qty, actual qty, cut, ups, reel, ply, GSM ×5, totals
 *   row 2: BF ×5 · row 3: paper type ×5 · row 4: layer weights · "Sheet liner wt." row · "Trim wast." row
 * Extra sizes of the same item (e.g. Satkar sheets) appear as further rows with a size;
 * their descriptions ("72 X 88.5- 60 (PO-428 …)") are listed in the item-name column in the same order.
 */
export function rowsToPlan(rows: GridRow[], meta: { headerText: string; sourceType: "pdf" | "xlsx" }): ParsedPlan {
  const warnings: string[] = [];
  const docNo = meta.headerText.match(/Doc\s*No:?\s*([A-Z0-9 -]+?F-\d+)/i)?.[1]?.replace(/\s+/g, "") ?? null;
  // The plan date is the date that is NOT "Effective from"/"Approval Date"
  const dates = [...meta.headerText.matchAll(/(Effective from:?|Approval Date:?)?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4})/gi)];
  const planDateRaw = dates.find((d) => !d[1])?.[2] ?? null;
  const planDate = planDateRaw ? parseDate(planDateRaw) : null;
  if (!planDate) warnings.push("Plan date not found — please set it before saving.");

  const items: PlanItem[] = [];
  let cur: (PlanItem & { _descs: string[]; _paper: string[][]; _seenType: boolean; _bfSet: boolean; _wtSet: boolean }) | null = null;

  const finish = () => {
    if (!cur) return;
    cur.sizes.forEach((s, i) => (s.description = cur!._descs[i] ?? null));
    if (cur._descs.length > cur.sizes.length) cur.warnings.push(`${cur._descs.length - cur.sizes.length} description line(s) without a matching size.`);
    const { _descs, _paper, _seenType, _bfSet, _wtSet, ...item } = cur;
    void _descs; void _paper; void _seenType; void _bfSet; void _wtSet;
    if (item.ply && ![3, 5, 7].includes(item.ply)) item.warnings.push(`Unusual ply ${item.ply}.`);
    if (item.layers.every((l) => !l.gsm)) item.warnings.push("No paper GSM found.");
    items.push(item);
    cur = null;
  };

  for (const r of rows) {
    const sn = r.sn?.trim();
    const isLiner = /sheet\s*liner/i.test(r._text);
    const isTrim = /trim\s*wast/i.test(r._text);
    if (sn && /^\d+$/.test(sn)) {
      finish();
      cur = {
        serialNo: Number(sn), itemName: (r.item ?? "").trim(), ply: num(r.ply), reelInch: num(r.reel),
        layers: Array.from({ length: 5 }, (): Layer => ({ gsm: null, bf: null, type: null })),
        sizes: [], warnings: [],
        sheet: { layerWeights: [], linerWeights: [], trimWaste: [], boardGsm: num(r.bgsm), burstStrength: num(r.bs), boxWeight: num(r.box),
                 trimWastage: num(r.trim), totalPaper: num(r.total), actualPaper: num(r.actual) },
        _descs: [], _paper: [], _seenType: false, _bfSet: false, _wtSet: false,
      };
    } else if (cur && r.item && r.item.trim() && !/sheet\s*liner|trim\s*wast/i.test(r.item)) {
      cur._descs.push(r.item.trim().replace(/\s+/g, " "));
    }
    if (!cur) continue;

    // size line
    if (r.size && /\d+\s*[xX×*]\s*\d+/.test(r.size)) {
      const d = parseDims(r.size);
      const size: PlanSize = {
        sizeText: r.size.trim().replace(/\s+/g, " "),
        ...d,
        scorer: [num(r.sc1), num(r.sc2), num(r.sc3)],
        deckle: num(r.deckle), cutLength: num(r.length),
        quantity: num(r.qty), actualQuantity: num(r.aqty) ?? num(r.qty), cuts: num(r.cut), ups: num(r.ups),
        description: null,
      };
      cur.sizes.push(size);
    }

    // paper block (5 positions)
    let p = (["p1", "p2", "p3", "p4", "p5"] as const).map((k) => (r[k] ?? "").trim());
    if (isLiner && !p[0]) {
      const m = r._text.match(/wt\.?\s*(\d+(\.\d+)?)/i); // "Sheet liner wt.912.26" printed into the first paper cell
      if (m) p = [m[1], ...p.slice(1)];
    }
    if (p.every((x) => x === "")) continue;
    if (cur._paper.length === 0) {
      p.forEach((v, i) => (cur!.layers[i].gsm = num(v) || null));
    } else if (isLiner) {
      cur.sheet.linerWeights = p.map(num);
    } else if (isTrim) {
      cur.sheet.trimWaste = p.map(num);
    } else if (p.some((v) => /^[A-Za-z]{1,4}$/.test(v))) {
      p.forEach((v, i) => (cur!.layers[i].type = /^[A-Za-z]{1,4}$/.test(v) ? v.toUpperCase() : null));
      cur._seenType = true;
    } else if (!cur._seenType && !cur._bfSet) {
      p.forEach((v, i) => (cur!.layers[i].bf = num(v) || null));
      cur._bfSet = true;
    } else if (!cur._wtSet) {
      cur.sheet.layerWeights = p.map(num);
      cur._wtSet = true;
    }
    cur._paper.push(p);
  }
  finish();
  if (items.length === 0) warnings.push("No plan lines were recognised. Is this the APIPL planning sheet (API-PRD-F-01)?");
  return { planDate, docNo, items, warnings, sourceType: meta.sourceType };
}
