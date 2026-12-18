import ExcelJS from "exceljs";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { blockFileName, buildStockSummary } from "@/lib/materials/stock-summary";

export const dynamic = "force-dynamic";
const VIEW = ["materials.view", "materials.manage", "materials.issue", "materials.confirm", "analytics.materials"];

/** Reel stock summary as Excel, laid out like the factory's stock sheet (one block per GSM / BF / type). */
export async function GET(req: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return new Response("Not signed in", { status: 401 });
  if (!VIEW.some((p) => ctx.can(p as never))) return new Response("No access", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const supabase = await createClient();
  const { blocks } = await buildStockSummary(supabase, { kind: sp.get("kind") ?? "", bf: sp.get("bf") ?? "", gsm: sp.get("gsm") ?? "", location: sp.get("location") ?? "", empty: sp.get("empty") === "1" });

  const wb = new ExcelJS.Workbook();
  wb.creator = "APIPL Factory"; wb.created = new Date();
  const ws = wb.addWorksheet("Reel stock", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 7 }, { width: 11 }, { width: 9 }, { width: 8 }, { width: 11 }, { width: 10 }, { width: 10 }];
  const thin = { style: "thin" as const, color: { argb: "FF000000" } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const red = { color: { argb: "FFE00000" } };
  const now = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date());
  ws.addRow(["ADITI PRODUCTS REEL STOCK"]).font = { bold: true, size: 13 };
  ws.addRow([`As of ${now} IST`]).font = { italic: true, color: { argb: "FF5B6B82" } };
  for (const b of blocks) {
    ws.addRow([]);
    const t = ws.addRow([b.title]);
    ws.mergeCells(t.number, 1, t.number, 7);
    t.getCell(1).alignment = { horizontal: "center" }; t.font = { bold: true, size: 12 };
    t.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFB4C7E7" } }; t.getCell(1).border = box;
    const h = ws.addRow(["S.no.", "Size", "Gsm", "Bf", "Weight", "Full Reel", "Part reel"]);
    h.font = { bold: true }; h.getCell(5).font = { bold: true, ...red };
    b.lines.forEach((l, i) => {
      const r = ws.addRow([i + 1, l.size, l.gsm, l.bf, l.weight, l.full, l.part]);
      r.getCell(5).font = red; r.getCell(5).numFmt = "#,##0.###";
    });
    const tot = ws.addRow(["TOTAL", "", "", "", b.weight, b.full, b.part]);
    ws.mergeCells(tot.number, 1, tot.number, 4);
    tot.font = { bold: true }; [5, 6, 7].forEach((c) => { tot.getCell(c).font = { bold: true, ...red }; }); tot.getCell(5).numFmt = "#,##0.###";
    for (let r = h.number; r <= tot.number; r++) for (let c = 1; c <= 7; c++) {
      const cell = ws.getRow(r).getCell(c); cell.border = box; cell.alignment = { horizontal: "center" };
    }
  }
  if (blocks.length > 1) {
    ws.addRow([]);
    const g = ws.addRow(["GRAND TOTAL", "", "", "", blocks.reduce((s, b) => s + b.weight, 0), blocks.reduce((s, b) => s + b.full, 0), blocks.reduce((s, b) => s + b.part, 0)]);
    ws.mergeCells(g.number, 1, g.number, 4); g.font = { bold: true }; g.getCell(5).numFmt = "#,##0.###";
  }
  if (!blocks.length) ws.addRow(["No reels in stock for this selection."]);
  const buf = await wb.xlsx.writeBuffer();
  const name = `Reel stock ${blocks.length === 1 ? blockFileName(blocks[0]) : "summary"} ${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}.xlsx`;
  return new Response(buf as ArrayBuffer, { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`, "Cache-Control": "no-store" } });
}
