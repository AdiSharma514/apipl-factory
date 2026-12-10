import ExcelJS from "exceljs";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadReportForExport } from "@/lib/analytics/report-load";

export const dynamic = "force-dynamic";

const NUMERIC = new Set(["number", "hours", "percent", "inr", "minutes"]);

/** Excel export of the report currently shown (same filters, same database permissions). */
export async function GET(req: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return new Response("Not signed in", { status: 401 });
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const supabase = await createClient();
  const report = await loadReportForExport(supabase, ctx, sp);
  if ("error" in report) return new Response(report.error, { status: report.status });

  const wb = new ExcelJS.Workbook();
  wb.creator = "APIPL Factory";
  wb.created = new Date();
  const ws = wb.addWorksheet(report.title.slice(0, 31).replace(/[\\/?*[\]:]/g, "-"), { views: [{ state: "frozen", ySplit: 4 }] });
  ws.addRow(["Aditi Products (India) Pvt Ltd — " + report.title]).font = { bold: true, size: 13 };
  ws.addRow([report.subtitle]).font = { color: { argb: "FF5B6B82" } };
  ws.addRow([`Generated ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date())} IST by ${ctx.fullName}`]).font = { italic: true, color: { argb: "FF5B6B82" } };
  const header = ws.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0C1D3A" } }; });
  const val = (v: unknown, type: string) => {
    if (v === null || v === undefined || v === "") return null;
    if (NUMERIC.has(type)) return Number(v);
    if (type === "datetime") return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(String(v)));
    return typeof v === "boolean" ? (v ? "Yes" : "") : String(v);
  };
  for (const r of report.rows) ws.addRow(report.columns.map((c) => val(r[c.key], c.type)));
  if (report.totals && report.rows.length) ws.addRow(report.columns.map((c) => val(report.totals![c.key], c.type))).font = { bold: true };
  report.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.min(60, Math.max(10, c.label.length + 2, ...report.rows.slice(0, 200).map((r) => String(r[c.key] ?? "").length + 2)));
    if (c.type === "number" || c.type === "minutes") col.numFmt = c.decimals === 0 ? "#,##0" : "#,##0.###";
    if (c.type === "hours" || c.type === "percent") col.numFmt = "0.00";
    if (c.type === "inr") col.numFmt = "₹#,##0.00";
  });
  if (report.note) { ws.addRow([]); ws.addRow([report.note]).font = { italic: true, color: { argb: "FF5B6B82" } }; }

  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${report.fileBase}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
