import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

/** Shared drawing helpers for sales documents (A4 portrait, standard fonts, company logo). */
export const clean = (s: unknown) => String(s ?? "").replace(/₹/g, "Rs ").replace(/→/g, "->").replace(/…/g, "...").replace(/×/g, "x").replace(/[^\x20-\x7E -ÿ–—‘’“”•]/g, "?");
export const money = (v: unknown) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v ?? 0));
export const num = (v: unknown) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(v ?? 0));
export const date = (v: unknown) => (v ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${String(v).slice(0, 10)}T12:00:00+05:30`)) : "-");

export function wrap(text: unknown, font: PDFFont, size: number, width: number) {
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

export const navy = rgb(0.047, 0.114, 0.227), grey = rgb(0.36, 0.42, 0.51), lineCol = rgb(0.8, 0.83, 0.88), band = rgb(0.95, 0.96, 0.98), red = rgb(0.75, 0.1, 0.1), white = rgb(1, 1, 1);

export async function newDoc(title: string, author: string, origin: string) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(clean(title));
  pdf.setAuthor(clean(author));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  try {
    const r = await fetch(new URL("/brand/aditi-logo.png", origin), { cache: "force-cache" });
    if (r.ok) logo = await pdf.embedPng(new Uint8Array(await r.arrayBuffer()));
  } catch { logo = null; }
  return { pdf, font, bold, logo };
}

export type Writer = ReturnType<typeof writer>;
export function writer(page: PDFPage, font: PDFFont) {
  return (t: unknown, x: number, y: number, o: { size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; right?: number } = {}) => {
    const s = clean(t), size = o.size ?? 9, f = o.f ?? font;
    page.drawText(s, { x: o.right !== undefined ? o.right - f.widthOfTextAtSize(s, size) : x, y, size, font: f, color: o.color ?? navy });
  };
}
