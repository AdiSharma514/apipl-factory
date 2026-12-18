import type { Metadata } from "next";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { allRows } from "@/lib/supabase/all-rows";
import { mmToInches } from "@/lib/units";
import { LabelToolbar } from "./toolbar";

export const metadata: Metadata = { title: "Reel stickers" };

type Lot = Record<string, unknown>;
const SIZES = {
  "100x75": { w: 100, h: 75, label: "100 × 75 mm (thermal)" },
  "100x50": { w: 100, h: 50, label: "100 × 50 mm (small thermal)" },
  a4: { w: 99, h: 67.7, label: "A4 sheet, 8 per page" },
} as const;
type Size = keyof typeof SIZES;
const kg = (v: unknown) => Number(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 1 });
const d = (v: unknown) => (v ? String(v).slice(0, 10).split("-").reverse().join("/") : "");

/** Printable stickers to paste on reels (and other lots): AP number, QR code, specification, width, weight. */
export default async function LabelsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["materials.view", "materials.manage", "materials.issue", "materials.confirm", "grn.manage"]);
  const sp = await searchParams;
  const size: Size = sp.size && sp.size in SIZES ? (sp.size as Size) : "100x75";
  const supabase = await createClient();
  const ids = (sp.ids ?? "").split(",").map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 300);
  let lots: Lot[] = [];
  if (sp.grn && /^[0-9a-f-]{36}$/i.test(sp.grn)) {
    lots = (await allRows(supabase.from("v_material_lots").select("*").eq("grn_id", sp.grn).order("lot_number").order("id"), 2000)).data;
  } else if (ids.length) {
    lots = (await allRows(supabase.from("v_material_lots").select("*").in("id", ids).order("id"), 300)).data;
    const order = new Map(ids.map((x, i) => [x, i]));
    lots.sort((a, b) => (order.get(String(a.id)) ?? 0) - (order.get(String(b.id)) ?? 0));
  }
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? ""}`;
  // the QR code opens the reel in the app (scan with a phone or a 2D scanner)
  const qr = await Promise.all(lots.map((l) => QRCode.toString(`${origin}/materials/reels/${l.id}`, { type: "svg", margin: 0, errorCorrectionLevel: "M" })));
  const s = SIZES[size];
  const small = size === "100x50";
  const pageCss = size === "a4"
    ? "@page { size: A4 portrait; margin: 8mm 6mm; } .labels { display: grid; grid-template-columns: repeat(2, 99mm); grid-auto-rows: 67.7mm; gap: 0; }"
    : `@page { size: ${s.w}mm ${s.h}mm; margin: 0; } .label:not(:last-child) { break-after: page; } .labels { display: block; }`;

  return (
    <div className="mx-auto max-w-[1100px]">
      <style>{`@media print { ${pageCss} body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } main > div { max-width: none !important; } }
        .label { width: ${s.w}mm; height: ${s.h}mm; }`}</style>
      <LabelToolbar count={lots.length} size={size} sizes={Object.entries(SIZES).map(([k, v]) => ({ value: k, label: v.label }))} />
      {!lots.length && <p className="rounded-lg border bg-card px-4 py-10 text-center text-sm text-muted-foreground">No reels selected.</p>}
      <div className="labels flex flex-wrap gap-3 print:gap-0">
        {lots.map((l, i) => {
          const paper = l.is_paper === true;
          const stock = Number(l.stock_balance ?? 0) + Number(l.floor_balance ?? 0);
          const orig = Number(l.original_weight ?? l.received_quantity ?? 0);
          const part = paper && stock > 0 && stock < orig - 0.5;
          const spec = paper
            ? [l.gsm != null && `${Number(l.gsm)} GSM`, l.paper_type !== "LWC" && l.bf != null && `${Number(l.bf)} BF`, l.paper_type].filter(Boolean).join(" · ")
            : String(l.material_name ?? "");
          return (
            <div key={String(l.id)} className="label overflow-hidden border border-black bg-white text-black print:border-black" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
              <div className="flex h-full flex-col" style={{ padding: small ? "2mm 3mm" : "3mm 3.5mm" }}>
                <div className="flex items-start justify-between" style={{ fontSize: small ? "6.5pt" : "7.5pt" }}>
                  <span className="font-bold tracking-wide">ADITI PRODUCTS (INDIA) PVT LTD</span>
                  <span>{paper ? "PAPER REEL" : String(l.category_name ?? "").toUpperCase()}</span>
                </div>
                <div className="flex flex-1 gap-[3mm]" style={{ marginTop: "1mm" }}>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="font-black leading-none" style={{ fontSize: small ? "22pt" : "30pt", letterSpacing: "-0.5pt" }}>{String(l.lot_number)}</div>
                    <div className="font-bold leading-tight" style={{ fontSize: small ? "11pt" : "14pt", marginTop: "1.2mm" }}>{spec}</div>
                    {paper && l.reel_size_mm != null && (
                      <div className="font-bold" style={{ fontSize: small ? "10pt" : "13pt" }}>{mmToInches(l.reel_size_mm)}&quot; <span className="font-normal" style={{ fontSize: small ? "8pt" : "10pt" }}>({Math.round(Number(l.reel_size_mm))} mm)</span></div>)}
                    <div style={{ fontSize: small ? "10pt" : "13pt", marginTop: "0.8mm" }}>
                      <b>{kg(stock > 0 ? stock : orig)} {String(l.unit_code ?? "kg").toLowerCase()}</b>
                      {part && <span style={{ fontSize: small ? "7.5pt" : "9pt" }}> · PART REEL of {kg(orig)}</span>}
                    </div>
                  </div>
                  <div className="shrink-0" style={{ width: small ? "22mm" : "27mm", height: small ? "22mm" : "27mm" }} dangerouslySetInnerHTML={{ __html: qr[i].replace("<svg", '<svg width="100%" height="100%"') }} />
                </div>
                {!small && (
                  <div className="grid grid-cols-2 gap-x-2 border-t border-black" style={{ fontSize: "7.5pt", paddingTop: "1mm", marginTop: "1mm" }}>
                    <span className="truncate">Mill: <b>{String(l.supplier_name ?? "—")}</b></span>
                    <span className="truncate text-right">Mill reel no: {String(l.supplier_reel_number ?? l.batch_number ?? "—")}</span>
                    <span>Received: {d(l.received_date)}</span>
                    <span className="truncate text-right">{String(l.location_name ?? "")}</span>
                  </div>)}
                {small && <div className="truncate" style={{ fontSize: "6.5pt" }}>{String(l.supplier_name ?? "")} · {d(l.received_date)}</div>}
              </div>
            </div>);
        })}
      </div>
    </div>
  );
}
