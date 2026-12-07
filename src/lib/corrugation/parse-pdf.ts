import "server-only";
import { getDocumentProxy } from "unpdf";
import { rowsToPlan, type Col, type GridRow } from "./grid";
import type { ParsedPlan } from "./types";

interface Tok { s: string; x: number; y: number; w: number; page: number }

/** x position of a keyword inside a (possibly merged) header text item, by character proportion. */
function kwX(items: Tok[], kw: RegExp, occurrence = 0): number | null {
  let seen = 0;
  for (const t of items) {
    const re = new RegExp(kw.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(t.s))) {
      if (seen++ === occurrence) return t.x + (t.w * m.index) / Math.max(1, t.s.length);
    }
  }
  return null;
}

/**
 * Reads the planning-sheet PDF (exported from Google Sheets) by text position.
 * Column edges come from the header row of page 1 and are reused on later pages.
 */
export async function parsePlanPdf(data: ArrayBuffer): Promise<ParsedPlan> {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const toks: Tok[] = [];
  let yOffset = 0;
  for (let pn = 1; pn <= pdf.numPages; pn++) {
    const page = await pdf.getPage(pn);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    for (const it of tc.items as { str: string; transform: number[]; width: number }[]) {
      if (!it.str || !it.str.trim()) continue;
      toks.push({ s: it.str, x: it.transform[4], y: yOffset + (vp.height - it.transform[5]), w: it.width, page: pn });
    }
    yOffset += vp.height + 50;
  }

  // header row = the row containing "Item Name"
  const head = toks.find((t) => /Item\s*Name/i.test(t.s));
  if (!head) return { planDate: null, docNo: null, items: [], warnings: ["This PDF does not look like the planning sheet (no “Item Name” header found)."], sourceType: "pdf" };
  const headerRow = toks.filter((t) => Math.abs(t.y - head.y) < 4).sort((a, b) => a.x - b.x);
  const headerText = toks.filter((t) => t.y < head.y - 2).sort((a, b) => a.y - b.y || a.x - b.x).map((t) => t.s).join(" ");

  const X = (re: RegExp, occ = 0, fallback = 0) => kwX(headerRow, re, occ) ?? fallback;
  const xItem = X(/Item/), xSize = X(/\bSize\b/), xScorer = X(/NCBD/), xSheet = X(/Sheet/), xSheet2 = X(/size/i, 2, xSheet + 18),
    xQty = X(/\bQty\b/), xAct = X(/Actual/), xCut = X(/\bCut\b/), xUps = X(/\bUps\b/), xReel = X(/Reel/), xPly = X(/\bPly\b/),
    xBgsm = X(/B\.?\s*Gsm/), xBs = X(/B\.S\b/), xBox = X(/\bBox\b/), xTrim = X(/\bTrim\b/), xTotal = X(/Total/), xActual2 = X(/Actual/, 1, 700);
  const paperStart = xPly + 17, paperW = (xBgsm - 1 - paperStart) / 5;
  const scW = (xSheet - xScorer) / 3;
  const edges: [Col, number][] = ([
    ["sn", -1e9], ["item", xItem - 2], ["size", xSize - 3],
    ["sc1", xScorer - 3], ["sc2", xScorer + scW], ["sc3", xScorer + 2 * scW],
    ["deckle", xSheet - 4], ["length", xSheet2 - 3], ["qty", xQty - 3], ["aqty", xAct - 3], ["cut", xCut - 3],
    ["ups", xUps - 3], ["reel", xReel - 3], ["ply", xPly - 3],
    ["p1", paperStart], ["p2", paperStart + paperW], ["p3", paperStart + 2 * paperW], ["p4", paperStart + 3 * paperW], ["p5", paperStart + 4 * paperW],
    ["bgsm", xBgsm - 1], ["bs", xBs - 3], ["box", xBox - 3], ["trim", xTrim - 3], ["total", xTotal - 3], ["actual", xActual2 - 3],
  ] as [Col, number][]).sort((a, b) => a[1] - b[1]);
  const colOf = (x: number): Col => {
    let c: Col = "sn";
    for (const [k, e] of edges) if (x >= e) c = k;
    return c;
  };

  // group tokens into rows below the header
  const body = toks.filter((t) => t.y > head.y + 12).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: GridRow[] = [];
  let cur: Tok[] = [];
  const flush = () => {
    if (!cur.length) return;
    const row: GridRow = { _text: cur.map((t) => t.s).join(" ") };
    for (const t of cur) {
      let s = t.s, c = colOf(t.x);
      // "1 DEEP JYOTI- …" — serial number merged into the item cell
      const m = s.match(/^\s*(\d{1,3})\s+(\S.*)$/);
      if ((c === "sn" || (c === "item" && t.x < xItem + 1)) && m && !/^\d+\s*X\s*\d/i.test(s)) { row.sn = m[1]; s = m[2]; c = "item"; }
      else if (c === "sn" && /^\d+$/.test(s.trim())) { row.sn = s.trim(); continue; }
      if (/sheet\s*liner|trim\s*wast/i.test(s)) continue; // labels live in _text
      row[c] = row[c] ? `${row[c]} ${s}` : s;
    }
    rows.push(row);
    cur = [];
  };
  for (const t of body) {
    if (cur.length && Math.abs(t.y - cur[0].y) > 3) flush();
    cur.push(t);
  }
  flush();
  return rowsToPlan(rows, { headerText, sourceType: "pdf" });
}
