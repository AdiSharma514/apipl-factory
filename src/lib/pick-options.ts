import type { SearchOption } from "@/components/ui/search-select";

/** How records are described in searchable pickers: by what people know, never by internal codes. */
type R = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const fmt = (v: unknown) => { const x = n(v); return x === null ? "" : new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(x); };

export function productSize(p: R) {
  const dims = [p.length, p.width, p.height].map(n).filter((x) => x !== null && x !== 0) as number[];
  return dims.length ? `${dims.map(fmt).join(" × ")} ${s(p.dimension_unit) || "mm"}` : "";
}
export function productOption(p: R, extra?: { star?: boolean }): SearchOption {
  const size = productSize(p);
  return {
    value: s(p.id), label: `${s(p.product_name)}${extra?.star ? " ★" : ""}`,
    hint: [size, p.ply && `${p.ply} ply`, p.gsm_config && `GSM ${s(p.gsm_config)}`].filter(Boolean).join(" · "),
    keywords: [p.product_code, p.bf_config, p.board_spec, s(p.customer_name), size.replace(/ × /g, "x")].filter(Boolean).join(" "),
    disabled: p.is_active === false,
  };
}
export function customerOption(c: R): SearchOption {
  return { value: s(c.id), label: s(c.customer_name), hint: [c.contact_person, c.mobile].filter(Boolean).join(" · ") || undefined,
    keywords: [c.customer_code, c.gst_number, c.mobile, c.city].filter(Boolean).join(" "), disabled: c.is_active === false };
}
export function supplierOption(c: R): SearchOption {
  return { value: s(c.id), label: s(c.supplier_name), hint: [c.city, c.payment_terms].filter(Boolean).join(" · ") || undefined,
    keywords: [c.supplier_code, c.gstin, c.mobile, c.supplier_category].filter(Boolean).join(" ") };
}
export function machineOption(m: R): SearchOption {
  return { value: s(m.id), label: s(m.machine_name), hint: s(m.department) || undefined, keywords: [m.machine_code, m.machine_type].filter(Boolean).join(" ") };
}
export function materialOption(m: R): SearchOption {
  const spec = [m.gsm && `${fmt(m.gsm)} GSM`, m.bf && `${fmt(m.bf)} BF`, m.reel_size_mm && `${fmt(m.reel_size_mm)} mm`].filter(Boolean).join(" · ");
  return { value: s(m.id), label: s(m.material_name ?? m.name), hint: spec || s(m.category_name) || undefined,
    keywords: [m.material_code ?? m.code, m.category_name, m.gsm && `${fmt(m.gsm)}gsm`, m.bf && `${fmt(m.bf)}bf`].filter(Boolean).join(" ") };
}
export function jobOption(j: R): SearchOption {
  return { value: s(j.id), label: `${s(j.job_number)} · ${s(j.customer_name)}`, hint: s(j.product_name) || undefined,
    keywords: [j.customer_po_number, j.order_number, j.product_code].filter(Boolean).join(" ") };
}
