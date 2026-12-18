import "server-only";
import ExcelJS from "exceljs";

/**
 * Reads the factory's Excel reel register ("ADITI PRODUCTS REEL STOCK"):
 * one sheet per BF and paper type ("16 BF SK", "18BF VK" …) with the columns
 * DATE | MILL NAME | SIZE | GSM | BF | REEL NO. (AP-…) | PURCHASE WT | ISSUE WT | BALANCE WT | REMARKS.
 * Summary sheets ("TOTAL BF WISE…", "Total paper") are ignored.
 */
export type ParsedReel = {
  sheet: string; row: number; reel_number: string; paper_kind: "SK" | "VK" | "LWC" | null; gsm: number | null; bf: number | null; width_in: number | null;
  received_date: string | null; mill: string | null; purchased_kg: number | null; issued_kg: number | null; balance_kg: number | null; remarks: string | null;
  /** why the row will not be imported (empty = will be imported) */
  skip: string | null; warning: string | null;
};
export type ParsedSheet = { name: string; kind: "SK" | "VK" | "LWC" | null; bf: number | null; used: boolean; reason?: string; rows: number };
export type ParsedWorkbook = { sheets: ParsedSheet[]; reels: ParsedReel[] };

const SHEET_RE = /(\d{2})\s*-?\s*BF\s*-?\s*(SK|VK)\b/i;

type Col = "date" | "mill" | "size" | "gsm" | "bf" | "reel" | "purchase" | "issue" | "balance" | "remarks";
const HEADERS: [Col, RegExp][] = [
  ["reel", /reel\s*no|reel\s*number/i], ["purchase", /purch|recei|in\s*wt/i], ["issue", /issue|consum/i], ["balance", /bal/i],
  ["date", /date/i], ["mill", /mill|supplier|party/i], ["size", /size|width|deckle/i], ["gsm", /gsm|gms/i], ["bf", /^\s*b\.?\s*f\.?\s*$/i], ["remarks", /remark|note/i],
];

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v) return cellValue((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ("richText" in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("");
    if ("text" in v) return (v as ExcelJS.CellHyperlinkValue).text;
    if ("error" in v) return null;
  }
  return v;
}
/** a remark exactly as typed in the cell (a date cell is written dd/mm/yyyy); blank → null */
function asWritten(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const t = v instanceof Date ? `${String(v.getUTCDate()).padStart(2, "0")}/${String(v.getUTCMonth() + 1).padStart(2, "0")}/${v.getUTCFullYear()}` : String(v);
  return t.trim() ? t : null;
}
const text = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v).trim());
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = String(v).replace(/[,"'″”\s]|kg|kgs|gsm|in(ch(es)?)?/gi, "");
  if (!t || t === "." || t === "-") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
const pad = (n: number) => String(n).padStart(2, "0");
function date(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === "number" && v > 20000 && v < 80000) { // Excel serial date
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const m = text(v).match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\.?$/); // dd/mm/yyyy or dd.mm.yyyy. as written in India
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3].length === 2 ? `20${m[3]}` : m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
/** 33519 → AP-33519, "ap 33519" → AP-33519; anything else is kept as written. */
export function reelNumber(v: unknown, prefix = "AP-"): string {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 ? `${prefix}${v}` : "";
  const t = text(v).toUpperCase().replace(/\s+/g, "");
  if (!t) return "";
  const letters = prefix.replace(/[^A-Z]/gi, "").toUpperCase();
  const m = t.match(new RegExp(`^(${letters})?-?(\\d+)$`));
  return m ? `${prefix}${m[2]}` : t;
}

export async function parseReelWorkbook(buf: ArrayBuffer, prefix = "AP-"): Promise<ParsedWorkbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const sheets: ParsedSheet[] = [];
  const reels: ParsedReel[] = [];

  for (const ws of wb.worksheets) {
    const sm = ws.name.match(SHEET_RE) ?? (/^\s*LWC\s*$/i.test(ws.name) ? ["LWC", "", "LWC"] : null);
    if (!sm) { sheets.push({ name: ws.name, kind: null, bf: null, used: false, reason: "summary sheet — not a BF / SK / VK / LWC sheet", rows: 0 }); continue; }
    // LWC paper has no BF worth keeping
    const kind = sm[2].toUpperCase() as "SK" | "VK" | "LWC", sheetBf = kind === "LWC" ? null : Number(sm[1]);
    // header row: the first row (in the top 20) that has a "REEL NO." heading
    let headerRow = 0;
    const cols = new Map<Col, number>();
    for (let r = 1; r <= Math.min(20, ws.rowCount) && !headerRow; r++) {
      const row = ws.getRow(r);
      const above = r > 1 ? ws.getRow(r - 1) : null;
      const found = new Map<Col, number>();
      // headings are often split over two rows ("PURCHESE REEL" above "WT."), so read each column's two cells together
      const width = Math.max(row.cellCount, above?.cellCount ?? 0);
      for (let ci = 1; ci <= width; ci++) {
        const own = text(cellValue(row.getCell(ci).value));
        if (!own) continue;
        const up = above ? text(cellValue(above.getCell(ci).value)) : "";
        // a title row merged across the sheet is not a heading
        const t = up && !/reel\s*stock|aditi/i.test(up) ? `${up} ${own}` : own;
        for (const [k, re] of HEADERS) if (!found.has(k) && re.test(t)) { found.set(k, ci); break; }
      }
      if (found.has("reel")) { headerRow = r; found.forEach((v, k) => cols.set(k, v)); }
    }
    if (!headerRow) { sheets.push({ name: ws.name, kind, bf: sheetBf, used: false, reason: "no REEL NO. heading found", rows: 0 }); continue; }

    let count = 0;
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (k: Col) => (cols.has(k) ? cellValue(row.getCell(cols.get(k)!).value) : null);
      const rawReel = get("reel");
      // filler rows of dots / dashes and blank cells count as "no reel number"
      // reel numbers always have digits: "TOTAL", "Total" and rows of dots are not reels
      const reel = /[0-9]/.test(text(rawReel)) ? reelNumber(rawReel, prefix) : "";
      const purchased = num(get("purchase")), issued = num(get("issue"));
      let balance = num(get("balance"));
      if (balance === null && purchased !== null) balance = Math.round((purchased - (issued ?? 0)) * 1000) / 1000;
      const gsm = num(get("gsm")), bf = kind === "LWC" ? null : num(get("bf")) ?? sheetBf, width = num(get("size"));
      const dateV = get("date"), mill = text(get("mill")) || null;
      // total / blank rows have no reel number
      if (!reel) {
        // a real reel row with the number forgotten (not a total row) is shown so it can be fixed in Excel
        if (purchased !== null && gsm !== null && !/total/i.test(`${mill ?? ""} ${text(get("date"))}`)) {
          reels.push({ sheet: ws.name, row: r, reel_number: "", paper_kind: kind, gsm, bf, width_in: width, received_date: date(dateV), mill, purchased_kg: purchased, issued_kg: issued,
            balance_kg: balance, remarks: asWritten(get("remarks")), skip: "no reel number", warning: null });
        }
        continue;
      }
      count++;
      let skip: string | null = null;
      const warn: string[] = [];
      if (!/^[A-Z]+-\d+$/.test(reel)) warn.push(`reel number "${text(rawReel)}" is not in the ${prefix}number format`);
      if (balance === null || balance <= 0) skip = "fully used (no balance)";
      else if (gsm === null || gsm <= 0) skip = "GSM missing";
      if (!skip) {
        if (width === null) warn.push("size missing");
        if (!date(dateV)) warn.push(dateV ? `date "${text(dateV)}" not understood — today is used` : "date missing — today is used");
        if (bf !== sheetBf) warn.push(`BF ${bf} on a ${sheetBf} BF sheet`);
      }
      reels.push({ sheet: ws.name, row: r, reel_number: reel, paper_kind: kind, gsm, bf, width_in: width, received_date: date(dateV), mill,
        purchased_kg: purchased, issued_kg: issued, balance_kg: balance, remarks: asWritten(get("remarks")), skip, warning: warn.join("; ") || null });
    }
    sheets.push({ name: ws.name, kind, bf: sheetBf, used: true, rows: count });
  }
  return { sheets, reels };
}
