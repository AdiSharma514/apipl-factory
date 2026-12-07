import "server-only";
import ExcelJS from "exceljs";
import { rowsToPlan, type Col, type GridRow } from "./grid";
import type { ParsedPlan } from "./types";

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "object") {
    if ("result" in v) return cellText((v as { result: ExcelJS.CellValue }).result);
    if ("richText" in v) return (v as { richText: { text: string }[] }).richText.map((r) => r.text).join("");
    if ("text" in v) return String((v as { text: string }).text);
    if (v instanceof Date) return `${String(v.getUTCDate()).padStart(2, "0")}.${String(v.getUTCMonth() + 1).padStart(2, "0")}.${v.getUTCFullYear()}`;
    if ("error" in v) return String((v as { error: string }).error);
  }
  return String(v);
}

/** Reads the planning sheet downloaded from Google Sheets as .xlsx (first sheet with an "Item Name" header). */
export async function parsePlanXlsx(data: ArrayBuffer): Promise<ParsedPlan> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  for (const ws of wb.worksheets) {
    const grid: string[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      const arr: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, c) => (arr[c] = cellText(cell.value).trim()));
      grid[r] = arr;
    });
    const hr = grid.findIndex((r) => r?.some((c) => /Item\s*Name/i.test(c ?? "")));
    if (hr < 0) continue;
    const header = grid[hr];
    const find = (re: RegExp, after = 0) => header.findIndex((c, i) => i >= after && re.test(c ?? ""));
    const cItem = find(/Item\s*Name/), cSn = find(/S\.?\s*n/i), cSize = find(/^Size$/i, cItem + 1), cScorer = find(/NCBD|SCORER/i),
      cSheet = find(/Sheet\s*size/i), cQty = find(/^Qty$/i), cAct = find(/Actual\s*Qty/i), cCut = find(/^Cut/i), cUps = find(/^Ups/i),
      cReel = find(/Reel/i), cPly = find(/^Ply/i), cBgsm = find(/B\.?\s*Gsm/i), cBs = find(/^B\.?S\.?$/i), cBox = find(/^Box/i),
      cTrim = find(/Trim/i), cTotal = find(/Total/i), cActual = find(/Actual\s*paper/i);
    const map: [Col, number][] = ([
      ["sn", cSn], ["item", cItem], ["size", cSize], ["sc1", cScorer], ["sc2", cScorer + 1], ["sc3", cScorer + 2],
      ["deckle", cSheet], ["length", cSheet + 1], ["qty", cQty], ["aqty", cAct], ["cut", cCut], ["ups", cUps], ["reel", cReel], ["ply", cPly],
      ["p1", cPly + 1], ["p2", cPly + 2], ["p3", cPly + 3], ["p4", cPly + 4], ["p5", cPly + 5],
      ["bgsm", cBgsm], ["bs", cBs], ["box", cBox], ["trim", cTrim], ["total", cTotal], ["actual", cActual],
    ] as [Col, number][]).filter(([, i]) => i > 0);
    const headerText = grid.slice(0, hr).map((r) => (r ?? []).filter(Boolean).join(" ")).join(" ");
    const rows: GridRow[] = [];
    for (let r = hr + 1; r < grid.length; r++) {
      const src = grid[r];
      if (!src || src.every((c) => !c)) continue;
      const row: GridRow = { _text: src.filter(Boolean).join(" ") };
      for (const [k, i] of map) if (src[i]) row[k] = src[i];
      // "Sheet liner wt." / "Trim wast." labels can sit in the item or ups/reel cells
      for (const k of ["item", "cut", "ups", "reel", "ply"] as Col[]) if (row[k] && /sheet\s*liner|trim\s*wast/i.test(row[k]!)) delete row[k];
      rows.push(row);
    }
    return rowsToPlan(rows, { headerText, sourceType: "xlsx" });
  }
  return { planDate: null, docNo: null, items: [], warnings: ["No sheet with an “Item Name” header was found in this Excel file."], sourceType: "xlsx" };
}
