import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadReportForExport } from "@/lib/analytics/report-load";
import { formatCell, type CellType } from "@/lib/analytics/format";

export const dynamic = "force-dynamic";

const NUMERIC = new Set(["number", "hours", "percent", "inr", "minutes"]);
/** Standard PDF fonts cover WinAnsi only: replace the few symbols used in the app. */
const clean = (s: string) => s.replace(/₹/g, "Rs ").replace(/→/g, "->").replace(/✓/g, "ok").replace(/…/g, "...").replace(/[^\x20-\x7E -ÿ–—‘’“”•]/g, "?");

function fit(text: string, font: PDFFont, size: number, width: number) {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t + "...", size) > width) t = t.slice(0, -1);
  return t + "...";
}

/** PDF export of a report: A4 landscape, repeated header row, page numbers, same filters and permissions as the screen. */
export async function GET(req: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return new Response("Not signed in", { status: 401 });
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const supabase = await createClient();
  const report = await loadReportForExport(supabase, ctx, sp);
  if ("error" in report) return new Response(report.error, { status: report.status });

  const pdf = await PDFDocument.create();
  pdf.setTitle(report.title);
  pdf.setAuthor("APIPL Factory");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 842, H = 595, M = 28;
  const cols = report.columns;
  const size = cols.length > 12 ? 6.5 : cols.length > 8 ? 7.5 : 8.5;
  const cell = (r: Record<string, unknown>, c: (typeof cols)[number]) => clean(formatCell(r[c.key] as never, { type: c.type as CellType, decimals: c.decimals }));
  // column widths from content (sampled), scaled to the page width
  const want = cols.map((c) => Math.min(170, Math.max(bold.widthOfTextAtSize(clean(c.label), size), ...report.rows.slice(0, 300).map((r) => font.widthOfTextAtSize(cell(r, c), size))) + 8));
  const scale = Math.min(1, (W - 2 * M) / want.reduce((a, b) => a + b, 0));
  const widths = want.map((w) => w * scale);
  const rowH = size + 6;
  const generated = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date());
  const navy = rgb(0.047, 0.114, 0.227), grey = rgb(0.36, 0.42, 0.51), line = rgb(0.87, 0.89, 0.93), band = rgb(0.96, 0.97, 0.98);

  let page: PDFPage = pdf.addPage([W, H]);
  let y = 0;
  const header = (first: boolean) => {
    y = H - M;
    page.drawText(clean("Aditi Products (India) Pvt Ltd — " + report.title), { x: M, y: y - 12, size: first ? 13 : 10, font: bold, color: navy });
    y -= first ? 20 : 16;
    if (first) {
      page.drawText(fit(clean(report.subtitle), font, 9, W - 2 * M), { x: M, y: y - 10, size: 9, font, color: grey });
      y -= 16;
    }
    page.drawRectangle({ x: M, y: y - rowH, width: W - 2 * M, height: rowH, color: navy });
    let x = M;
    cols.forEach((c, i) => {
      const t = fit(clean(c.label), bold, size, widths[i] - 6);
      const tx = NUMERIC.has(c.type) ? x + widths[i] - 3 - bold.widthOfTextAtSize(t, size) : x + 3;
      page.drawText(t, { x: tx, y: y - rowH + 4, size, font: bold, color: rgb(1, 1, 1) });
      x += widths[i];
    });
    y -= rowH;
  };
  const drawRow = (r: Record<string, unknown>, isTotal: boolean, shade: boolean) => {
    if (y - rowH < M + 18) { page = pdf.addPage([W, H]); header(false); }
    if (shade || isTotal) page.drawRectangle({ x: M, y: y - rowH, width: W - 2 * M, height: rowH, color: isTotal ? rgb(0.91, 0.93, 0.96) : band });
    let x = M;
    cols.forEach((c, i) => {
      const f = isTotal ? bold : font;
      const t = fit(cell(r, c), f, size, widths[i] - 6);
      const tx = NUMERIC.has(c.type) ? x + widths[i] - 3 - f.widthOfTextAtSize(t, size) : x + 3;
      page.drawText(t, { x: tx, y: y - rowH + 4, size, font: f, color: rgb(0.06, 0.1, 0.18) });
      x += widths[i];
    });
    page.drawLine({ start: { x: M, y: y - rowH }, end: { x: W - M, y: y - rowH }, thickness: 0.4, color: line });
    y -= rowH;
  };

  header(true);
  if (!report.rows.length) page.drawText("No data for these filters.", { x: M, y: y - 16, size: 9, font, color: grey });
  report.rows.forEach((r, i) => drawRow(r, false, i % 2 === 1));
  if (report.totals && report.rows.length) drawRow(report.totals, true, false);
  if (report.note) {
    if (y - 30 < M) { page = pdf.addPage([W, H]); header(false); }
    page.drawText(fit(clean(report.note), font, 8, W - 2 * M), { x: M, y: y - 14, size: 8, font, color: grey });
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(clean(`Generated ${generated} IST by ${ctx.fullName} · page ${i + 1} of ${pages.length}`), { x: M, y: 14, size: 7, font, color: grey }));

  const bytes = await pdf.save();
  return new Response(bytes as unknown as BodyInit, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${report.fileBase}.pdf"`, "Cache-Control": "no-store" },
  });
}
