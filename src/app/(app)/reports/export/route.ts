import ExcelJS from "exceljs";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { buildReport, parseFilters } from "@/lib/production/reports";

export const dynamic = "force-dynamic";

/** Excel export of the report currently shown (same filters, same database permissions). */
export async function GET(req: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return new Response("Not signed in", { status: 401 });
  if (!ctx.can("reports.view")) return new Response("You do not have permission to export reports.", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const { tab, f } = parseFilters(sp);
  const supabase = await createClient();
  const report = await buildReport(supabase, tab, f);

  const wb = new ExcelJS.Workbook();
  wb.creator = "APIPL Factory";
  wb.created = new Date();
  const ws = wb.addWorksheet(report.title.slice(0, 31).replace(/[\\/?*[\]:]/g, "-"), { views: [{ state: "frozen", ySplit: 3 }] });
  ws.addRow(["Aditi Products (India) Pvt Ltd — " + report.title]).font = { bold: true, size: 13 };
  ws.addRow([`Generated ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date())} IST by ${ctx.fullName}`]).font = { italic: true, color: { argb: "FF5B6B82" } };
  const header = ws.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0C1D3A" } }; });
  for (const r of report.rows) {
    ws.addRow(report.columns.map((c) => {
      const v = r[c.key];
      if (v === null || v === undefined || v === "") return null;
      if (c.type === "number" || c.type === "hours" || c.type === "percent") return Number(v);
      return v;
    }));
  }
  if (report.totals && report.rows.length) {
    const t = ws.addRow(report.columns.map((c) => {
      const v = report.totals![c.key];
      return v === undefined || v === null || v === "" ? null : (c.type === "text" || c.type === "date" ? v : Number(v));
    }));
    t.font = { bold: true };
  }
  report.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.min(60, Math.max(10, c.label.length + 2, ...report.rows.slice(0, 200).map((r) => String(r[c.key] ?? "").length + 2)));
    if (c.type === "number") col.numFmt = "#,##0.###";
    if (c.type === "hours" || c.type === "percent") col.numFmt = "0.00";
  });
  if (report.note) { ws.addRow([]); ws.addRow([report.note]).font = { italic: true, color: { argb: "FF5B6B82" } }; }

  const buf = await wb.xlsx.writeBuffer();
  const name = `APIPL-${tab}-report-${tab === "wip" ? "current" : `${f.from}_to_${f.to}`}.xlsx`;
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
