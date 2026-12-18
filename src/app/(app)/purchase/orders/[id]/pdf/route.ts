import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { fmtWidth } from "@/lib/units";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/all-rows";

export const dynamic = "force-dynamic";

/** Standard PDF fonts cover WinAnsi only. */
const clean = (s: unknown) => String(s ?? "").replace(/₹/g, "Rs ").replace(/→/g, "->").replace(/…/g, "...").replace(/[^\x20-\x7E -ÿ–—‘’“”•]/g, "?");
const money = (v: unknown) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v ?? 0));
const num = (v: unknown) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(v ?? 0));
const date = (v: unknown) => (v ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${String(v).slice(0, 10)}T12:00:00+05:30`)) : "-");

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  for (const para of String(text ?? "").split(/\n/).map(clean)) {
    let line = "";
    for (const w of para.split(" ")) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

/** Printable purchase order (A4 portrait), with the same permissions as the screen. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: po }, { data: items }, { data: sup }, { data: company }] = await Promise.all([
    supabase.from("v_purchase_orders").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_po_items").select("*").eq("po_id", id).order("line_no").order("id")),
    supabase.from("v_suppliers").select("supplier_name, address, city, state, gstin, contact_person, mobile, email").eq("id", (await supabase.from("purchase_orders").select("supplier_id").eq("id", id).maybeSingle()).data?.supplier_id ?? "").maybeSingle(),
    supabase.from("application_settings").select("key, value").is("plant_id", null).in("key", ["company.name"]),
  ]);
  if (!po) return new Response("Purchase order not found", { status: 404 });
  const companyName = String((company ?? []).find((c) => c.key === "company.name")?.value ?? "Aditi Products (India) Pvt Ltd");

  const pdf = await PDFDocument.create();
  pdf.setTitle(`Purchase order ${po.po_number}`);
  pdf.setAuthor(companyName);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 36;
  const navy = rgb(0.047, 0.114, 0.227), grey = rgb(0.36, 0.42, 0.51), line = rgb(0.8, 0.83, 0.88), band = rgb(0.95, 0.96, 0.98);
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const text = (t: unknown, x: number, yy: number, o: { size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; right?: number } = {}) => {
    const s = clean(t), size = o.size ?? 9, f = o.f ?? font;
    page.drawText(s, { x: o.right !== undefined ? o.right - f.widthOfTextAtSize(s, size) : x, y: yy, size, font: f, color: o.color ?? navy });
  };

  // title block
  text(companyName, M, y - 14, { size: 15, f: bold });
  text("PURCHASE ORDER", M, y - 14, { size: 13, f: bold, right: W - M });
  y -= 26;
  text(`${po.po_number}${po.revision_no ? `  (Revision ${po.revision_no})` : ""}`, M, y - 10, { size: 10, f: bold, right: W - M });
  text(`Date: ${date(po.po_date)}`, M, y - 24, { right: W - M });
  if (!["approved", "partially_received", "fully_received", "closed"].includes(po.status)) text(`STATUS: ${String(po.status).replace(/_/g, " ").toUpperCase()} - NOT VALID FOR SUPPLY`, M, y - 38, { right: W - M, f: bold, color: rgb(0.75, 0.1, 0.1) });
  y -= 50;

  // supplier / delivery boxes
  const boxW = (W - 2 * M - 12) / 2, boxTop = y;
  const supLines = [sup?.supplier_name ?? po.supplier_name, sup?.address, [sup?.city, sup?.state].filter(Boolean).join(", "), sup?.gstin ? `GSTIN: ${sup.gstin}` : "",
    [sup?.contact_person, sup?.mobile].filter(Boolean).join(" · "), sup?.email].filter(Boolean) as string[];
  const delLines = [`Deliver to: ${po.delivery_location}`, `Expected delivery: ${date(po.expected_delivery_date)}`, `Payment terms: ${po.payment_terms ?? "-"}`,
    `GST: ${po.gst_mode === "intra" ? "CGST + SGST (same state)" : "IGST (inter-state)"}`];
  const boxH = Math.max(supLines.length, delLines.length) * 12 + 22;
  page.drawRectangle({ x: M, y: boxTop - boxH, width: boxW, height: boxH, borderColor: line, borderWidth: 0.8 });
  page.drawRectangle({ x: M + boxW + 12, y: boxTop - boxH, width: boxW, height: boxH, borderColor: line, borderWidth: 0.8 });
  text("SUPPLIER", M + 8, boxTop - 12, { size: 7, f: bold, color: grey });
  text("DELIVERY", M + boxW + 20, boxTop - 12, { size: 7, f: bold, color: grey });
  supLines.forEach((l, i) => text(wrap(l, i === 0 ? bold : font, 9, boxW - 16)[0], M + 8, boxTop - 26 - i * 12, { f: i === 0 ? bold : font }));
  delLines.forEach((l, i) => text(l, M + boxW + 20, boxTop - 26 - i * 12));
  y = boxTop - boxH - 16;

  // items table
  const cols = [
    { k: "#", w: 20 }, { k: "Material / specification", w: 170 }, { k: "Qty", w: 58, r: true }, { k: "Unit", w: 30 }, { k: "Rate", w: 52, r: true },
    { k: "Disc%", w: 32, r: true }, { k: "GST%", w: 32, r: true }, { k: "Taxable", w: 64, r: true }, { k: "Total", w: 65, r: true },
  ];
  const head = () => {
    page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: navy });
    let x = M;
    for (const c of cols) { text(c.k, x + 3, y - 11.5, { size: 7.5, f: bold, color: rgb(1, 1, 1), right: c.r ? x + c.w - 3 : undefined }); x += c.w; }
    y -= 16;
  };
  head();
  (items ?? []).forEach((it, n) => {
    const spec = [it.gsm && `${Number(it.gsm)} GSM`, it.bf && `${Number(it.bf)} BF`, it.reel_width_mm && fmtWidth(it.reel_width_mm)].filter(Boolean).join(" · ");
    const desc = wrap(`${it.description ?? it.material_name}${spec ? `\n${spec}` : ""}`, font, 8, cols[1].w - 6);
    const h = Math.max(1, desc.length) * 10 + 6;
    if (y - h < M + 150) { page = pdf.addPage([W, H]); y = H - M; head(); }
    if (n % 2) page.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, color: band });
    const vals = [String(it.line_no), "", num(it.quantity), it.unit_code ?? "", money(it.rate), Number(it.discount_pct) ? String(Number(it.discount_pct)) : "-", String(Number(it.gst_pct)), money(it.taxable_amount), money(it.total_amount)];
    let x = M;
    cols.forEach((c, i) => {
      if (i === 1) desc.forEach((d, j) => text(d, x + 3, y - 10 - j * 10, { size: 8 }));
      else text(vals[i], x + 3, y - 10, { size: 8, right: c.r ? x + c.w - 3 : undefined });
      x += c.w;
    });
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: line });
  });

  // totals
  y -= 8;
  const gst = Number(po.gst_total);
  const rows: [string, number][] = [["Taxable value", Number(po.taxable_total)],
    ...(po.gst_mode === "intra" ? [["CGST", gst / 2], ["SGST", gst / 2]] as [string, number][] : [["IGST", gst]] as [string, number][]),
    ...(Number(po.freight_charges) ? [["Freight", Number(po.freight_charges)]] as [string, number][] : []),
    ...(Number(po.other_charges) ? [["Other charges", Number(po.other_charges)]] as [string, number][] : [])];
  for (const [k, v] of rows) { text(k, W - M - 200, y - 10); text(`Rs ${money(v)}`, 0, y - 10, { right: W - M }); y -= 13; }
  page.drawLine({ start: { x: W - M - 200, y: y - 2 }, end: { x: W - M, y: y - 2 }, thickness: 0.8, color: navy });
  text("Grand total", W - M - 200, y - 14, { f: bold, size: 10 }); text(`Rs ${money(po.grand_total)}`, 0, y - 14, { f: bold, size: 10, right: W - M });
  y -= 30;

  // terms & signatures
  const terms = [po.remarks, "Please quote this PO number on the invoice and delivery challan.", "Paper reels must carry the mill reel number, GSM, BF and width. Gross and core weight are checked on receipt.",
    "Material is accepted only after quality inspection; rejected material will be returned at the supplier's cost.", "Quantity above the PO quantity will not be accepted without written approval."]
    .filter(Boolean) as string[];
  text("Terms", M, y, { f: bold, size: 9 }); y -= 12;
  for (const t of terms) for (const l of wrap(`• ${t}`, font, 8, W - 2 * M)) { text(l, M, y, { size: 8, color: grey }); y -= 10; }
  const sy = Math.max(y - 40, M + 30);
  text("Prepared by", M, sy, { size: 8, color: grey }); text(po.created_by_name ?? "", M, sy - 12, { size: 9 });
  text("Authorised signatory", 0, sy, { size: 8, color: grey, right: W - M }); text(po.approved_by_name ? `${po.approved_by_name} (approved)` : "", 0, sy - 12, { size: 9, right: W - M });

  const pages = pdf.getPages();
  const gen = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date());
  pages.forEach((p, i) => p.drawText(clean(`${po.po_number} · page ${i + 1} of ${pages.length} · printed ${gen} IST`), { x: M, y: 18, size: 7, font, color: grey }));
  const bytes = await pdf.save();
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${po.po_number}.pdf"`, "Cache-Control": "no-store" } });
}
