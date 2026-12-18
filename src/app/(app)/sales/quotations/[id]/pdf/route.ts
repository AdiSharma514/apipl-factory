import type { PDFPage } from "pdf-lib";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { band, clean, date, grey, lineCol, money, navy, newDoc, num, red, white, wrap, writer } from "@/lib/sales/pdf";

export const dynamic = "force-dynamic";
const label = (q: { quotation_number: string; revision_no: number }) => `${q.quotation_number}${q.revision_no > 0 ? ` R${q.revision_no}` : ""}`;

/** Branded quotation (A4 portrait), with the same permissions as the screen. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: q }, { data: items }, { data: settings }] = await Promise.all([
    supabase.from("v_quotations").select("*").eq("id", id).maybeSingle(),
    supabase.from("v_quotation_items").select("*").eq("quotation_id", id).order("line_no"),
    supabase.from("application_settings").select("key, value").is("plant_id", null).in("key", ["company.name", "company.gstin", "company.address", "company.state", "company.phone", "company.email", "company.pan"]),
  ]);
  if (!q) return new Response("Quotation not found", { status: 404 });
  const { data: cust } = await supabase.from("customers").select("gst_number, state, mobile, email").eq("id", q.customer_id).maybeSingle();
  const set = (k: string) => { const v = (settings ?? []).find((s) => s.key === k)?.value; return typeof v === "string" ? v : ""; };
  const company = set("company.name") || "Aditi Products (India) Private Limited";
  const companyState = set("company.state") || "Rajasthan";
  const intra = !cust?.state || cust.state.toLowerCase() === companyState.toLowerCase();

  const { pdf, font, bold, logo } = await newDoc(`Quotation ${label(q)}`, company, req.url);
  const W = 595, H = 842, M = 36;
  let page: PDFPage = pdf.addPage([W, H]);
  let text = writer(page, font);
  let y = H - M;

  // letterhead
  let lx = M;
  if (logo) { const s = 34 / logo.height; page.drawImage(logo, { x: M, y: y - 34, width: logo.width * s, height: 34 }); lx = M + logo.width * s + 10; }
  text(company, lx, y - 14, { size: 14, f: bold });
  const sub = [set("company.address"), set("company.gstin") && `GSTIN ${set("company.gstin")}`, [set("company.phone"), set("company.email")].filter(Boolean).join(" · ")].filter(Boolean).join("  |  ");
  if (sub) wrap(sub, font, 7.5, W - lx - M - 130).slice(0, 2).forEach((l, i) => text(l, lx, y - 26 - i * 9, { size: 7.5, color: grey }));
  text("QUOTATION", 0, y - 14, { size: 13, f: bold, right: W - M });
  text(label(q), 0, y - 28, { size: 10, f: bold, right: W - M });
  y -= 48;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.2, color: navy });
  y -= 6;
  if (!["approved", "sent", "under_negotiation", "accepted"].includes(q.effective_status)) {
    text(`${String(q.effective_status).replace(/_/g, " ").toUpperCase()} — NOT AN OFFER`, 0, y - 10, { right: W - M, f: bold, color: red, size: 9 });
    y -= 14;
  }

  // customer / quotation boxes
  const boxW = (W - 2 * M - 12) / 2, top = y - 4;
  const left = [q.customer_name, ...wrap(q.billing_address ?? "", font, 9, boxW - 16).slice(0, 3), cust?.gst_number ? `GSTIN: ${cust.gst_number}` : "", q.contact_name ? `Kind attn: ${q.contact_name}` : ""].filter(Boolean) as string[];
  const right = [`Date: ${date(q.quotation_date)}`, `Valid until: ${date(q.valid_until)}`, `Payment terms: ${q.payment_terms ?? "-"}`, `Delivery: ${q.delivery_terms ?? "-"}`,
    q.shipping_address && q.shipping_address !== q.billing_address ? `Ship to: ${q.shipping_address}` : ""].filter(Boolean) as string[];
  const rightLines = right.flatMap((r) => wrap(r, font, 9, boxW - 16));
  const boxH = Math.max(left.length, rightLines.length) * 12 + 22;
  page.drawRectangle({ x: M, y: top - boxH, width: boxW, height: boxH, borderColor: lineCol, borderWidth: 0.8 });
  page.drawRectangle({ x: M + boxW + 12, y: top - boxH, width: boxW, height: boxH, borderColor: lineCol, borderWidth: 0.8 });
  text("TO", M + 8, top - 12, { size: 7, f: bold, color: grey });
  text("QUOTATION DETAILS", M + boxW + 20, top - 12, { size: 7, f: bold, color: grey });
  left.forEach((l, i) => text(l, M + 8, top - 26 - i * 12, { f: i === 0 ? bold : font }));
  rightLines.forEach((l, i) => text(l, M + boxW + 20, top - 26 - i * 12));
  y = top - boxH - 12;
  if (q.subject) { text(`Subject: ${q.subject}`, M, y, { f: bold }); y -= 14; }
  text("We are pleased to quote as under:", M, y, { size: 8.5, color: grey }); y -= 10;

  // items
  const cols = [{ k: "#", w: 18 }, { k: "Item and specification", w: 205 }, { k: "HSN", w: 36 }, { k: "Qty", w: 52, r: true }, { k: "Rate", w: 52, r: true },
    { k: "Disc", w: 28, r: true }, { k: "GST", w: 28, r: true }, { k: "Amount", w: 104, r: true }];
  const head = () => {
    page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: navy });
    let x = M;
    for (const c of cols) { text(c.k, x + 3, y - 11.5, { size: 7.5, f: bold, color: white, right: c.r ? x + c.w - 3 : undefined }); x += c.w; }
    y -= 16;
  };
  head();
  (items ?? []).forEach((it, n) => {
    const desc = [...wrap(it.description, bold, 8, cols[1].w - 6), ...(it.spec_summary ? wrap(it.spec_summary, font, 7.5, cols[1].w - 6) : []),
      ...(Number(it.freight_per_unit) ? [`incl. freight Rs ${money(it.freight_per_unit)}/unit`] : []), ...(it.remarks ? wrap(it.remarks, font, 7.5, cols[1].w - 6) : [])];
    const h = desc.length * 10 + 6;
    if (y - h < M + 170) { page = pdf.addPage([W, H]); text = writer(page, font); y = H - M; head(); }
    if (n % 2) page.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, color: band });
    const vals = [String(it.line_no), "", it.hsn_code ?? "", `${num(it.quantity)} ${it.unit_code ?? ""}`, money(it.basic_rate), Number(it.discount_pct) ? `${Number(it.discount_pct)}%` : "-", `${Number(it.gst_pct)}%`, money(it.taxable_value)];
    let x = M;
    cols.forEach((c, i) => {
      if (i === 1) desc.forEach((d, j) => text(d, x + 3, y - 10 - j * 10, { size: j === 0 ? 8 : 7.5, f: j === 0 ? bold : font, color: j === 0 ? navy : grey }));
      else text(vals[i], x + 3, y - 10, { size: 8, right: c.r ? x + c.w - 3 : undefined });
      x += c.w;
    });
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: lineCol });
  });

  // totals
  y -= 8;
  const gst = Number(q.gst_amount);
  const rows: [string, number][] = [
    ["Items (taxable)", (items ?? []).reduce((s, i) => s + Number(i.taxable_value), 0)],
    ...(Number(q.freight_charges) ? [["Freight", Number(q.freight_charges)]] as [string, number][] : []),
    ...(Number(q.other_charges) ? [[q.other_charges_label ?? "Other charges", Number(q.other_charges)]] as [string, number][] : []),
    ...(Number(q.discount_amount) ? [["Discount", -Number(q.discount_amount)]] as [string, number][] : []),
    ["Taxable value", Number(q.taxable_value)],
    ...(intra ? [["CGST", gst / 2], ["SGST", gst / 2]] as [string, number][] : [["IGST", gst]] as [string, number][]),
  ];
  for (const [k, v] of rows) { text(k, W - M - 210, y - 10); text(`Rs ${money(v)}`, 0, y - 10, { right: W - M }); y -= 13; }
  page.drawLine({ start: { x: W - M - 210, y: y - 2 }, end: { x: W - M, y: y - 2 }, thickness: 0.8, color: navy });
  text("Grand total", W - M - 210, y - 14, { f: bold, size: 10 }); text(`Rs ${money(q.grand_total)}`, 0, y - 14, { f: bold, size: 10, right: W - M });
  y -= 32;

  // terms and signature
  const terms = [q.remarks, ...String(q.terms ?? "").split(/\n/)].map((t) => (t ?? "").trim()).filter(Boolean);
  if (terms.length) { text("Terms and conditions", M, y, { f: bold, size: 9 }); y -= 12; }
  for (const t of terms) for (const l of wrap(t, font, 8, W - 2 * M - 220)) {
    if (y < M + 50) { page = pdf.addPage([W, H]); text = writer(page, font); y = H - M; }
    text(l, M, y, { size: 8, color: grey }); y -= 10;
  }
  const sy = Math.max(y - 36, M + 36);
  text(`For ${company}`, 0, sy + 24, { size: 8.5, f: bold, right: W - M });
  text("Authorised signatory", 0, sy - 10, { size: 8, color: grey, right: W - M });
  text(q.approved_by_name ? `${q.approved_by_name}` : q.created_by_name ?? "", 0, sy + 2, { size: 9, right: W - M });

  const pages = pdf.getPages();
  const gen = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date());
  pages.forEach((p, i) => p.drawText(clean(`${label(q)} · page ${i + 1} of ${pages.length} · printed ${gen} IST`), { x: M, y: 18, size: 7, font, color: grey }));
  const bytes = await pdf.save();
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${label(q).replace(/\s+/g, "-")}.pdf"`, "Cache-Control": "no-store" } });
}
