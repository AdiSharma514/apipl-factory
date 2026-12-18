import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AFilters, FilterKey } from "@/lib/analytics/filters";
import { layerNames } from "@/lib/analytics/meta";
import { fmtWidth, kindOrder } from "@/lib/units";
import type { MgmtCol, MgmtReport } from "@/lib/analytics/reports";
import { allRows } from "@/lib/supabase/all-rows";

/** Phase 6: purchase and raw material inventory reports (same views and permissions as the screens). */
const STOCK = ["materials.view", "materials.manage", "analytics.materials"];
const PUR = ["purchase.view", "purchase.manage", "grn.manage", "purchase.approve"];
const MOVE = ["materials.view", "materials.issue", "analytics.materials"];
const F: FilterKey[] = ["material", "supplier", "category"];

export const purchaseReports: { id: string; label: string; description: string; any: string[]; filters: FilterKey[]; current?: boolean; group: string }[] = [
  { id: "rm_current_stock", label: "Current raw material stock", description: "Available, reserved, on hold and issued stock per material, with minimum level and value.", any: STOCK, filters: ["material", "category"], current: true, group: "Inventory" },
  { id: "reel_register", label: "Paper reel stock register", description: "Every kraft reel in stock: specification, supplier, age, location, original and current weight.", any: STOCK, filters: ["material", "supplier"], current: true, group: "Inventory" },
  { id: "gsm_wise", label: "GSM-wise stock", description: "Kraft paper in stock grouped by GSM.", any: STOCK, filters: ["material", "supplier"], current: true, group: "Inventory" },
  { id: "kind_wise", label: "Paper type stock (SK / VK / LWC)", description: "Kraft paper in stock: Semi Kraft, Virgin Kraft and LWC.", any: STOCK, filters: ["material", "supplier"], current: true, group: "Inventory" },
  { id: "bf_wise", label: "BF-wise stock", description: "Kraft paper in stock grouped by bursting factor and paper type (16 BF SK, 18 BF VK …).", any: STOCK, filters: ["material", "supplier"], current: true, group: "Inventory" },
  { id: "width_wise", label: "Width-wise stock", description: "Kraft paper in stock grouped by reel width.", any: STOCK, filters: ["material", "supplier"], current: true, group: "Inventory" },
  { id: "supplier_purchase", label: "Supplier-wise purchase", description: "Goods accepted per supplier in the period (by GRN date) with value, rejections, payments and outstanding.", any: PUR, filters: ["supplier", "material"], group: "Purchase" },
  { id: "po_pending", label: "Purchase orders pending", description: "Open PO lines with quantity still to be received, expected date and pending value.", any: PUR, filters: ["supplier", "material"], current: true, group: "Purchase" },
  { id: "grn_register", label: "GRN register", description: "Goods receipts in the period, line by line, with accepted and rejected quantity.", any: PUR, filters: ["supplier", "material"], group: "Purchase" },
  { id: "issue_register", label: "Material issue register", description: "Every issue line in the period: job, operation, reel, layer, issued and received by.", any: MOVE, filters: ["material", "supplier", "category"], group: "Inventory" },
  { id: "return_register", label: "Material return register", description: "Returns, consumption, wastage and damaged material recorded against issues in the period.", any: MOVE, filters: ["material", "supplier", "category"], group: "Inventory" },
  { id: "rm_consumption", label: "Material consumption", description: "Consumed quantity and value per material and job in the period.", any: MOVE, filters: F, group: "Inventory" },
  { id: "rm_wastage", label: "Wastage", description: "Every wastage / damaged entry in the period with job, machine and reason.", any: MOVE, filters: F, group: "Inventory" },
  { id: "inventory_valuation", label: "Inventory valuation", description: "Stock value per material at the purchase rate of each reel / lot (store + reserved).", any: ["costing.view", "materials.manage", "purchase.view"], filters: ["material", "category", "supplier"], current: true, group: "Inventory" },
  { id: "slow_moving", label: "Slow-moving / ageing stock", description: "Reels and lots in stock with no movement for the slow-moving period, oldest first.", any: STOCK, filters: F, current: true, group: "Inventory" },
  { id: "consumables_stock", label: "Consumables stock", description: "Ink, wire, starch, chemicals, gum and other consumables in stock by lot and batch.", any: STOCK, filters: ["material", "category", "supplier"], current: true, group: "Inventory" },
];

type Row = Record<string, string | number | boolean | null>;
const n = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const fromTs = (d: string) => `${d}T00:00:00+05:30`;
const toTs = (d: string) => `${d}T23:59:59.999+05:30`;
const sum = (rows: Row[], k: string) => r2(rows.reduce((s, r) => s + n(r[k]), 0));
const totals = (rows: Row[], label: string, labelKey: string, keys: string[]) => Object.fromEntries([[labelKey, label], ...keys.map((k) => [k, sum(rows, k)])]);
const v = (f: AFilters, k: FilterKey) => f.values[k];

function lotFilter(f: AFilters) {
  return (l: Record<string, unknown>) => (!v(f, "material") || l.material_id === v(f, "material")) && (!v(f, "supplier") || l.supplier_id === v(f, "supplier"))
    && (!v(f, "category") || l.category === v(f, "category") || l.category_id === v(f, "category"));
}
async function lots(supabase: SupabaseClient, f: AFilters, paper?: boolean) {
  let q = supabase.from("v_material_lots").select("*").gt("remaining", 0).order("received_date").order("id");
  if (paper !== undefined) q = q.eq("is_paper", paper);
  const { data } = await allRows(q, 10000);
  return (data ?? []).filter(lotFilter(f)) as Record<string, unknown>[];
}
type GroupKey = { k: string; label: string; sort: number[] };
const kindOf = (l: Record<string, unknown>) => String(l.paper_type ?? l.paper_kind ?? "");
const byGsm = (l: Record<string, unknown>): GroupKey => l.gsm == null ? { k: "—", label: "—", sort: [1e9] } : { k: String(n(l.gsm)), label: `${n(l.gsm)} GSM`, sort: [n(l.gsm)] };
// one group per BF and paper type, the way the Excel register has a tab for "16 BF SK", "18BF VK" …
const byBfKind = (l: Record<string, unknown>): GroupKey => {
  const bf = l.bf == null ? null : n(l.bf), kind = kindOf(l);
  if (kind === "LWC") return { k: "—|LWC", label: "LWC", sort: [1e9, 2] };
  return { k: `${bf ?? "—"}|${kind}`, label: [bf === null ? "No BF" : `${bf} BF`, kind].filter(Boolean).join(" "), sort: [bf ?? 1e9, kindOrder(kind)] };
};
const byWidth = (l: Record<string, unknown>): GroupKey => l.reel_size_mm == null ? { k: "—", label: "—", sort: [1e9] } : { k: String(n(l.reel_size_mm)), label: fmtWidth(l.reel_size_mm), sort: [n(l.reel_size_mm)] };

function groupPaper(rows: Record<string, unknown>[], keyOf: (l: Record<string, unknown>) => GroupKey, label: string): { columns: MgmtCol[]; rows: Row[]; totals: Record<string, string | number | null> } {
  const m = new Map<string, { row: Row; sort: number[] }>();
  for (const l of rows) {
    const g = keyOf(l);
    const e = m.get(g.k) ?? { row: { group: g.label, reels: 0, stock: 0, available: 0, reserved: 0, hold: 0, value: l.rate === null ? null : 0 }, sort: g.sort };
    const r = e.row;
    r.reels = n(r.reels) + 1; r.stock = r2(n(r.stock) + n(l.stock_balance)); r.available = r2(n(r.available) + n(l.available)); r.reserved = r2(n(r.reserved) + n(l.reserved_balance));
    r.hold = r2(n(r.hold) + (l.quality_status === "accepted" ? 0 : n(l.store_balance)));
    if (r.value !== null) r.value = r2(n(r.value) + n(l.stock_value));
    m.set(g.k, e);
  }
  const out = [...m.values()].sort((a, b) => { for (let i = 0; i < Math.max(a.sort.length, b.sort.length); i++) { const d = (a.sort[i] ?? 0) - (b.sort[i] ?? 0); if (d) return d; } return 0; }).map((e) => e.row);
  const hasVal = out.some((r) => r.value !== null);
  return {
    columns: [{ key: "group", label, type: "text" }, { key: "reels", label: "Reels", type: "number" }, { key: "stock", label: "Stock kg", type: "number" }, { key: "available", label: "Available kg", type: "number" },
      { key: "reserved", label: "Reserved kg", type: "number" }, { key: "hold", label: "On hold kg", type: "number" }, ...(hasVal ? [{ key: "value", label: "Value", type: "inr" as const }] : [])],
    rows: out, totals: totals(out, "Total", "group", ["reels", "stock", "available", "reserved", "hold", ...(hasVal ? ["value"] : [])]),
  };
}

export async function buildPurchaseReport(supabase: SupabaseClient, id: string, f: AFilters): Promise<MgmtReport> {
  const meta = purchaseReports.find((r) => r.id === id)!;
  const title = meta.label;
  switch (id) {
    case "rm_current_stock": case "inventory_valuation": {
      const { data } = await allRows(supabase.from("v_materials").select("*").order("category_name").order("material_name").order("id"));
      let mats = (data ?? []) as Record<string, unknown>[];
      if (v(f, "material")) mats = mats.filter((m) => m.id === v(f, "material"));
      if (v(f, "category")) mats = mats.filter((m) => m.category === v(f, "category") || m.category_id === v(f, "category"));
      if (id === "inventory_valuation") {
        const ls = await lots(supabase, f);
        const by = new Map<string, { qty: number; value: number; lots: number }>();
        for (const l of ls) { const x = by.get(String(l.material_id)) ?? { qty: 0, value: 0, lots: 0 }; x.qty += n(l.stock_balance); x.value += n(l.stock_value); x.lots += n(l.stock_balance) > 0 ? 1 : 0; by.set(String(l.material_id), x); }
        const rows: Row[] = mats.filter((m) => by.has(String(m.id))).map((m) => { const x = by.get(String(m.id))!; return {
          name: String(m.material_name), category: String(m.category_name), unit: String(m.unit_code ?? ""), lots: x.lots, qty: r2(x.qty),
          rate: x.qty > 0 ? r2(x.value / x.qty) : null, value: r2(x.value) }; }).filter((r) => n(r.qty) > 0);
        return { id, title, rows, totals: totals(rows, "Total", "name", ["lots", "qty", "value"]), note: "Value = store + reserved stock of each reel / lot × its own purchase rate (excluding GST). Material on the floor is not included.",
          columns: [{ key: "name", label: "Material", type: "text" }, { key: "category", label: "Category", type: "text" }, { key: "unit", label: "Unit", type: "text" },
            { key: "lots", label: "Reels / lots", type: "number" }, { key: "qty", label: "Stock", type: "number" }, { key: "rate", label: "Avg rate", type: "inr" }, { key: "value", label: "Value", type: "inr" }] };
      }
      const hasVal = mats.some((m) => m.stock_value !== null && m.stock_value !== undefined);
      const rows: Row[] = mats.map((m) => ({ name: String(m.material_name), category: String(m.category_name), unit: String(m.unit_code ?? ""),
        available: n(m.available_stock), reserved: n(m.reserved_stock), hold: r2(n(m.store_stock) - n(m.available_stock)), floor: n(m.floor_stock), stock: n(m.stock_qty),
        minimum: m.reorder_level === null ? null : n(m.reorder_level), status: m.below_reorder ? "Below minimum" : "", ...(hasVal ? { value: n(m.stock_value) } : {}) }));
      return { id, title, rows, totals: totals(rows, "Total", "name", ["available", "reserved", "hold", "floor", "stock", ...(hasVal ? ["value"] : [])]),
        columns: [{ key: "name", label: "Material", type: "text" }, { key: "category", label: "Category", type: "text" }, { key: "unit", label: "Unit", type: "text" },
          { key: "available", label: "Available", type: "number" }, { key: "reserved", label: "Reserved", type: "number" }, { key: "hold", label: "On hold", type: "number" },
          { key: "floor", label: "Issued (floor)", type: "number" }, { key: "stock", label: "Stock (store)", type: "number" }, { key: "minimum", label: "Minimum", type: "number" },
          { key: "status", label: "Alert", type: "text" }, ...(hasVal ? [{ key: "value", label: "Value", type: "inr" as const }] : [])] };
    }
    case "reel_register": {
      const ls = await lots(supabase, f, true);
      const hasVal = ls.some((l) => l.rate !== null);
      const rows: Row[] = ls.map((l) => ({ reel: String(l.lot_number), href: `/materials/reels/${l.id}`, mill: (l.supplier_reel_number as string) ?? "", material: String(l.material_name), kind: kindOf(l),
        gsm: l.gsm === null ? null : n(l.gsm), bf: l.bf === null ? null : n(l.bf), width: l.reel_size_mm === null ? "" : fmtWidth(l.reel_size_mm), supplier: (l.supplier_name as string) ?? "",
        received: String(l.received_date), age: n(l.age_days), location: (l.location_name as string) ?? "", original: n(l.received_quantity), current: n(l.remaining),
        available: n(l.available), status: String(l.status).replace(/_/g, " "), ...(hasVal ? { rate: n(l.rate), value: n(l.stock_value) } : {}) }));
      return { id, title, rows, totals: totals(rows, "Total", "reel", ["original", "current", "available", ...(hasVal ? ["value"] : [])]),
        columns: [{ key: "reel", label: "AP no.", type: "text", link: "href" }, { key: "mill", label: "Mill reel", type: "text" }, { key: "material", label: "Material", type: "text" }, { key: "kind", label: "Type", type: "text" },
          { key: "gsm", label: "GSM", type: "number" }, { key: "bf", label: "BF", type: "number" }, { key: "width", label: "Width", type: "text" }, { key: "supplier", label: "Supplier", type: "text" },
          { key: "received", label: "Received", type: "date" }, { key: "age", label: "Age (days)", type: "number" }, { key: "location", label: "Location", type: "text" },
          { key: "original", label: "Original kg", type: "number" }, { key: "current", label: "Current kg", type: "number" }, { key: "available", label: "Available kg", type: "number" },
          { key: "status", label: "Status", type: "text" }, ...(hasVal ? [{ key: "rate", label: "Rate", type: "inr" as const }, { key: "value", label: "Value", type: "inr" as const }] : [])] };
    }
    case "gsm_wise": return { id, title, ...groupPaper(await lots(supabase, f, true), byGsm, "GSM") };
    case "bf_wise": return { id, title, ...groupPaper(await lots(supabase, f, true), byBfKind, "BF / paper type"), note: "SK = Semi Kraft, VK = Virgin Kraft." };
    case "kind_wise": return { id, title, ...groupPaper(await lots(supabase, f, true), (l) => { const k = kindOf(l); return { k, label: k === "SK" ? "Semi Kraft (SK)" : k === "VK" ? "Virgin Kraft (VK)" : k === "LWC" ? "LWC" : "Type not set", sort: [kindOrder(k)] }; }, "Paper type") };
    case "width_wise": return { id, title, ...groupPaper(await lots(supabase, f, true), byWidth, "Width") };
    case "consumables_stock": {
      const ls = await lots(supabase, f, false);
      const hasVal = ls.some((l) => l.rate !== null);
      const rows: Row[] = ls.map((l) => ({ lot: String(l.lot_number), href: `/materials/reels/${l.id}`, material: String(l.material_name), category: String(l.category_name),
        details: Object.entries((l.attributes ?? {}) as Record<string, unknown>).filter(([, x]) => x).map(([k, x]) => `${k.replace(/_/g, " ")}: ${String(x)}`).join(", "),
        batch: (l.batch_number as string) ?? "", supplier: (l.supplier_name as string) ?? "", received: String(l.received_date), location: (l.location_name as string) ?? "",
        unit: String(l.unit_code ?? ""), available: n(l.available), reserved: n(l.reserved_balance), floor: n(l.floor_balance), ...(hasVal ? { value: n(l.stock_value) } : {}) }));
      return { id, title, rows, totals: totals(rows, "Total", "lot", hasVal ? ["value"] : []),
        columns: [{ key: "lot", label: "Lot reference", type: "text", link: "href" }, { key: "material", label: "Material", type: "text" }, { key: "category", label: "Category", type: "text" },
          { key: "details", label: "Shade / brand / gauge", type: "text" }, { key: "batch", label: "Batch", type: "text" }, { key: "supplier", label: "Supplier", type: "text" },
          { key: "received", label: "Received", type: "date" }, { key: "location", label: "Location", type: "text" }, { key: "unit", label: "Unit", type: "text" },
          { key: "available", label: "Available", type: "number" }, { key: "reserved", label: "Reserved", type: "number" }, { key: "floor", label: "Issued (floor)", type: "number" },
          ...(hasVal ? [{ key: "value", label: "Value", type: "inr" as const }] : [])] };
    }
    case "slow_moving": {
      const { data: st } = await supabase.rpc("purchase_settings");
      const days = n((st as { slow_moving_days?: number } | null)?.slow_moving_days ?? 90);
      const now = Date.now();
      const ls = (await lots(supabase, f)).filter((l) => n(l.stock_balance) > 0).map((l) => ({ l, idle: Math.floor((now - new Date(String(l.last_movement_at ?? l.created_at)).getTime()) / 86400000) }))
        .filter((x) => x.idle >= days).sort((a, b) => b.idle - a.idle);
      const hasVal = ls.some((x) => x.l.rate !== null);
      const rows: Row[] = ls.map(({ l, idle }) => ({ lot: String(l.lot_number), href: `/materials/reels/${l.id}`, material: String(l.material_name), spec: [kindOf(l), l.gsm && `${n(l.gsm)} GSM`, l.bf && `${n(l.bf)} BF`, l.reel_size_mm && fmtWidth(l.reel_size_mm)].filter(Boolean).join(" · "),
        supplier: (l.supplier_name as string) ?? "", received: String(l.received_date), age: n(l.age_days), last: String(l.last_movement_at ?? ""), idle, stock: n(l.stock_balance),
        bucket: idle >= 365 ? "Over 1 year" : idle >= 180 ? "180–365 days" : `${days}–180 days`, ...(hasVal ? { value: n(l.stock_value) } : {}) }));
      return { id, title, rows, totals: totals(rows, "Total", "lot", ["stock", ...(hasVal ? ["value"] : [])]), note: `No movement for ${days} days or more (setting “inventory.slow_moving_days”).`,
        columns: [{ key: "lot", label: "Reel / lot", type: "text", link: "href" }, { key: "material", label: "Material", type: "text" }, { key: "spec", label: "Spec", type: "text" },
          { key: "supplier", label: "Supplier", type: "text" }, { key: "received", label: "Received", type: "date" }, { key: "age", label: "Age (days)", type: "number" },
          { key: "last", label: "Last movement", type: "datetime" }, { key: "idle", label: "Idle (days)", type: "number" }, { key: "bucket", label: "Ageing", type: "text" },
          { key: "stock", label: "Stock", type: "number" }, ...(hasVal ? [{ key: "value", label: "Value", type: "inr" as const }] : [])] };
    }
    case "supplier_purchase": {
      let q = supabase.from("v_grn_items").select("*").gte("grn_date", f.from).lte("grn_date", f.to).in("grn_status", ["accepted", "partially_accepted", "rejected"]).order("id");
      if (v(f, "material")) q = q.eq("material_id", v(f, "material")!);
      if (v(f, "supplier")) q = q.eq("supplier_id", v(f, "supplier")!);
      const [{ data: items }, { data: sups }, { data: pis }] = await Promise.all([allRows(q, 20000), allRows(supabase.from("v_suppliers").select("*").order("id")), allRows(supabase.from("purchase_order_items").select("id, gst_pct").order("id"))]);
      const gst = new Map((pis ?? []).map((p) => [p.id as string, n(p.gst_pct)]));
      const m = new Map<string, { supplier_id: string; grnSet: Set<string>; accepted: number; rejected: number; taxable: number; gst: number; total: number }>();
      for (const it of (items ?? []) as Record<string, unknown>[]) {
        const sid = String(it.supplier_id);
        const r = m.get(sid) ?? { supplier_id: sid, grnSet: new Set<string>(), accepted: 0, rejected: 0, taxable: 0, gst: 0, total: 0 };
        r.grnSet.add(String(it.grn_id));
        const tax = n(it.accepted_qty) * n(it.rate), g2 = tax * (gst.get(String(it.po_item_id)) ?? 0) / 100;
        r.accepted = r2(n(r.accepted) + n(it.accepted_qty)); r.rejected = r2(n(r.rejected) + n(it.rejected_qty)); r.taxable = r2(n(r.taxable) + tax); r.gst = r2(n(r.gst) + g2); r.total = r2(n(r.total) + tax + g2);
        m.set(sid, r);
      }
      const sm = new Map((sups ?? []).map((s) => [s.id as string, s]));
      const rows: Row[] = [...m.values()].map((r) => { const s = sm.get(String(r.supplier_id)); return { supplier: s ? String(s.supplier_name) : "", href: `/purchase/suppliers/${r.supplier_id}`,
        grns: r.grnSet.size, accepted: r.accepted, rejected: r.rejected, taxable: r.taxable, gst: r.gst, total: r.total,
        outstanding: s ? n(s.outstanding_amount) : null }; }).sort((a, b) => n(b.total) - n(a.total));
      return { id, title, rows, totals: totals(rows, "Total", "supplier", ["grns", "accepted", "rejected", "taxable", "gst", "total", "outstanding"]), note: "Accepted value at the PO rate after discount. Outstanding is the current balance (all periods).",
        columns: [{ key: "supplier", label: "Supplier", type: "text", link: "href" }, { key: "grns", label: "GRNs", type: "number" }, { key: "accepted", label: "Accepted qty", type: "number" },
          { key: "rejected", label: "Rejected qty", type: "number" }, { key: "taxable", label: "Taxable value", type: "inr" }, { key: "gst", label: "GST", type: "inr" }, { key: "total", label: "Total", type: "inr" },
          { key: "outstanding", label: "Outstanding now", type: "inr" }] };
    }
    case "po_pending": {
      let q = supabase.from("v_po_items").select("*").in("po_status", ["approved", "partially_received", "pending_approval"]).gt("pending_qty", 0);
      if (v(f, "supplier")) q = q.eq("supplier_id", v(f, "supplier")!);
      if (v(f, "material")) q = q.eq("material_id", v(f, "material")!);
      const [{ data }, { data: pos }] = await Promise.all([allRows(q.order("id")), allRows(supabase.from("v_purchase_orders").select("id, po_date, supplier_name").order("id"))]);
      const pm = new Map((pos ?? []).map((p) => [p.id as string, p]));
      const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())).getTime();
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).map((i) => { const p = pm.get(String(i.po_id)); const exp = i.expected_delivery_date ? new Date(String(i.expected_delivery_date)).getTime() : null;
        return { po: String(i.po_number), href: `/purchase/orders/${i.po_id}`, date: p?.po_date ?? null, supplier: p?.supplier_name ?? "", material: String(i.description ?? i.material_name),
          status: String(i.po_status).replace(/_/g, " "), ordered: n(i.quantity), received: n(i.accepted_qty), awaiting: n(i.awaiting_qty), pending: n(i.pending_qty), unit: String(i.unit_code ?? ""),
          expected: (i.expected_delivery_date as string) ?? null, overdue: exp !== null && exp < today ? Math.round((today - exp) / 86400000) : null,
          value: r2(n(i.pending_qty) * n(i.rate) * (1 - n(i.discount_pct) / 100) * (1 + n(i.gst_pct) / 100)) }; })
        .sort((a, b) => String(a.expected ?? "9").localeCompare(String(b.expected ?? "9")));
      return { id, title, rows, totals: totals(rows, "Total", "po", ["value"]),
        columns: [{ key: "po", label: "PO", type: "text", link: "href" }, { key: "date", label: "PO date", type: "date" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "material", label: "Material", type: "text" },
          { key: "status", label: "Status", type: "text" }, { key: "ordered", label: "Ordered", type: "number" }, { key: "received", label: "Received", type: "number" }, { key: "awaiting", label: "Awaiting QC", type: "number" },
          { key: "pending", label: "Pending", type: "number" }, { key: "unit", label: "Unit", type: "text" }, { key: "expected", label: "Expected", type: "date" }, { key: "overdue", label: "Overdue (days)", type: "number" },
          { key: "value", label: "Pending value incl. GST", type: "inr" }] };
    }
    case "grn_register": {
      const [{ data: grns }, { data: items }] = await Promise.all([
        allRows(supabase.from("v_goods_receipts").select("*").gte("grn_date", f.from).lte("grn_date", f.to).neq("status", "cancelled").order("id")),
        allRows(supabase.from("v_grn_items").select("*").gte("grn_date", f.from).lte("grn_date", f.to).neq("grn_status", "cancelled").order("id"), 20000),
      ]);
      const gm = new Map(((grns ?? []) as Record<string, unknown>[]).filter((g) => !v(f, "supplier") || g.supplier_id === v(f, "supplier")).map((g) => [String(g.id), g]));
      const rows: Row[] = ((items ?? []) as Record<string, unknown>[]).filter((i) => gm.has(String(i.grn_id)) && (!v(f, "material") || i.material_id === v(f, "material"))).map((i) => {
        const g = gm.get(String(i.grn_id))!;
        return { grn: String(g.grn_number), href: `/purchase/grn/${g.id}`, date: String(g.grn_date), supplier: String(g.supplier_name), po: String(g.po_number), invoice: (g.invoice_number as string) ?? "",
          vehicle: (g.vehicle_number as string) ?? "", material: String(i.material_name), batch: (i.batch_number as string) ?? "", received: n(i.received_qty),
          accepted: i.accepted_qty === null ? null : n(i.accepted_qty), rejected: i.rejected_qty === null ? null : n(i.rejected_qty), unit: String(i.unit_code ?? ""), rate: n(i.rate),
          value: r2(n(i.accepted_qty ?? i.received_qty) * n(i.rate)), status: String(g.status).replace(/_/g, " ") }; })
        .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.grn).localeCompare(String(b.grn)));
      return { id, title, rows, totals: totals(rows, "Total", "grn", ["received", "accepted", "rejected", "value"]), note: "Value = accepted (or received, before inspection) × rate, before GST.",
        columns: [{ key: "grn", label: "GRN", type: "text", link: "href" }, { key: "date", label: "Date", type: "date" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "po", label: "PO", type: "text" },
          { key: "invoice", label: "Invoice", type: "text" }, { key: "vehicle", label: "Vehicle", type: "text" }, { key: "material", label: "Material", type: "text" }, { key: "batch", label: "Batch", type: "text" },
          { key: "received", label: "Received", type: "number" }, { key: "accepted", label: "Accepted", type: "number" }, { key: "rejected", label: "Rejected", type: "number" }, { key: "unit", label: "Unit", type: "text" },
          { key: "rate", label: "Rate", type: "inr" }, { key: "value", label: "Value", type: "inr" }, { key: "status", label: "Status", type: "text" }] };
    }
    case "issue_register": {
      const [{ data: lines }, { data: issues }, ls] = await Promise.all([
        allRows(supabase.from("v_material_issue_items").select("*").gte("issue_date", fromTs(f.from)).lte("issue_date", toTs(f.to)).order("issue_date").order("id"), 20000),
        allRows(supabase.from("v_material_issues").select("id, job_number, customer_name, process_name, operation_sequence, machine_name, issued_by_name, received_by_name, received_confirmed_at").gte("issue_date", fromTs(f.from)).lte("issue_date", toTs(f.to)).order("id")),
        allRows(supabase.from("v_material_lots").select("id, supplier_id, category, category_id, material_id, category_name").order("id"), 20000),
      ]);
      const im = new Map(((issues ?? []) as Record<string, unknown>[]).map((i) => [String(i.id), i]));
      const lm = new Map(((ls.data ?? []) as Record<string, unknown>[]).map((l) => [String(l.id), l]));
      const ok = lotFilter(f);
      const rows: Row[] = ((lines ?? []) as Record<string, unknown>[]).filter((l) => lm.has(String(l.lot_id)) && ok(lm.get(String(l.lot_id))!)).map((l) => { const i = im.get(String(l.issue_id)) ?? {};
        return { issue: String(l.issue_number), href: `/materials/issues/${l.issue_id}`, at: String(l.issue_date), job: (i.job_number as string) ?? "", customer: (i.customer_name as string) ?? "",
          operation: i.process_name ? `${i.operation_sequence}. ${i.process_name}` : "", machine: (i.machine_name as string) ?? "", reel: String(l.lot_number), material: String(l.material_name),
          layer: l.layer_position ? layerNames[n(l.layer_position)] : "", qty: n(l.quantity), unit: String(l.unit_code ?? ""), by: (i.issued_by_name as string) ?? "",
          received_by: (i.received_by_name as string) ?? "", confirmed: i.received_confirmed_at ? "Yes" : "No" }; });
      return { id, title, rows, totals: totals(rows, "Total", "issue", ["qty"]),
        columns: [{ key: "issue", label: "Issue", type: "text", link: "href" }, { key: "at", label: "Date / time", type: "datetime" }, { key: "job", label: "Job", type: "text" }, { key: "customer", label: "Customer", type: "text" },
          { key: "operation", label: "Operation", type: "text" }, { key: "machine", label: "Machine", type: "text" }, { key: "reel", label: "Reel / lot", type: "text" }, { key: "material", label: "Material", type: "text" },
          { key: "layer", label: "Layer", type: "text" }, { key: "qty", label: "Quantity", type: "number" }, { key: "unit", label: "Unit", type: "text" }, { key: "by", label: "Issued by", type: "text" },
          { key: "received_by", label: "Received by", type: "text" }, { key: "confirmed", label: "Confirmed", type: "text" }] };
    }
    case "return_register": case "rm_consumption": case "rm_wastage": {
      const types = id === "return_register" ? ["return", "consumption", "wastage"] : id === "rm_consumption" ? ["consumption"] : ["wastage"];
      const [{ data: led }, ls, mres] = await Promise.all([
        allRows(supabase.from("v_material_ledger").select("*").in("txn_type", types).eq("bucket", "floor").gte("txn_date", fromTs(f.from)).lte("txn_date", toTs(f.to)).order("txn_date").order("id"), 20000),
        allRows(supabase.from("v_material_lots").select("id, supplier_id, category, category_id, material_id, category_name").order("id"), 20000),
        supabase.from("machines").select("machine_code, machine_name"),
      ]);
      const names = new Map(((mres.data ?? []) as { machine_code: string; machine_name: string }[]).map((m) => [m.machine_code, m.machine_name]));
      const lm = new Map(((ls.data ?? []) as Record<string, unknown>[]).map((l) => [String(l.id), l]));
      const ok = lotFilter(f);
      const t = ((led ?? []) as Record<string, unknown>[]).filter((x) => lm.has(String(x.lot_id)) && ok(lm.get(String(x.lot_id))!));
      const hasVal = t.some((x) => x.rate !== null && x.rate !== undefined);
      if (id === "rm_consumption") {
        type Agg = { material: string; job: string; customer: string; unit: string; qty: number; reels: Set<string>; value: number };
        const m = new Map<string, Agg>();
        for (const x of t) {
          const k = `${x.material_id}|${x.production_job_id}`;
          const r = m.get(k) ?? { material: String(x.material_name), job: (x.job_number as string) ?? "", customer: (x.customer_name as string) ?? "", unit: String(x.unit_code ?? ""), qty: 0, reels: new Set<string>(), value: 0 };
          r.qty = r2(r.qty - n(x.quantity)); r.reels.add(String(x.lot_number));
          if (hasVal) r.value = r2(r.value - n(x.quantity) * n(x.rate));
          m.set(k, r);
        }
        const rows: Row[] = [...m.values()].map(({ reels, value, ...r }) => ({ ...r, reels: [...reels].join(", "), ...(hasVal ? { value } : {}) }))
          .sort((a, b) => String(a.material).localeCompare(String(b.material)) || String(a.job).localeCompare(String(b.job)));
        return { id, title, rows, totals: totals(rows, "Total", "material", ["qty", ...(hasVal ? ["value"] : [])]),
          columns: [{ key: "material", label: "Material", type: "text" }, { key: "job", label: "Job", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "reels", label: "Reels / lots", type: "text" },
            { key: "qty", label: "Consumed", type: "number" }, { key: "unit", label: "Unit", type: "text" }, ...(hasVal ? [{ key: "value", label: "Value", type: "inr" as const }] : [])] };
      }
      if (id === "rm_wastage") {
        const rows: Row[] = t.map((x) => ({ at: String(x.txn_date), number: String(x.transaction_number), reel: String(x.lot_number), material: String(x.material_name), job: (x.job_number as string) ?? "",
          machine: names.get(String(x.machine_code ?? "")) ?? "", layer: x.layer_position ? layerNames[n(x.layer_position)] : "", kind: String(x.reason ?? "").startsWith("Damaged") ? "Damaged / rejected" : "Process wastage",
          qty: -n(x.quantity), unit: String(x.unit_code ?? ""), reason: (x.reason as string) ?? "", ...(hasVal ? { value: r2(-n(x.quantity) * n(x.rate)) } : {}) }));
        return { id, title, rows, totals: totals(rows, "Total", "at", ["qty", ...(hasVal ? ["value"] : [])]),
          columns: [{ key: "at", label: "Date / time", type: "datetime" }, { key: "number", label: "Document", type: "text" }, { key: "reel", label: "Reel / lot", type: "text" }, { key: "material", label: "Material", type: "text" },
            { key: "job", label: "Job", type: "text" }, { key: "machine", label: "Machine", type: "text" }, { key: "layer", label: "Layer", type: "text" }, { key: "kind", label: "Kind", type: "text" },
            { key: "qty", label: "Quantity", type: "number" }, { key: "unit", label: "Unit", type: "text" }, { key: "reason", label: "Reason", type: "text" }, ...(hasVal ? [{ key: "value", label: "Value", type: "inr" as const }] : [])] };
      }
      // return register: one row per document and reel
      const m = new Map<string, Row>();
      for (const x of t) {
        const k = `${x.transaction_number}|${x.lot_id}`;
        const r = m.get(k) ?? { number: String(x.transaction_number), at: String(x.txn_date), issue: "", href: x.issue_id ? `/materials/issues/${x.issue_id}` : null, job: (x.job_number as string) ?? "",
          reel: String(x.lot_number), material: String(x.material_name), consumed: 0, wastage: 0, damaged: 0, returned: 0, unit: String(x.unit_code ?? ""), by: (x.created_by_name as string) ?? "", reason: "" };
        const q = -n(x.quantity);
        if (x.txn_type === "consumption") r.consumed = r2(n(r.consumed) + q);
        else if (x.txn_type === "return") r.returned = r2(n(r.returned) + q);
        else if (String(x.reason ?? "").startsWith("Damaged")) r.damaged = r2(n(r.damaged) + q);
        else r.wastage = r2(n(r.wastage) + q);
        if (x.reason && x.txn_type !== "return") r.reason = String(x.reason);
        m.set(k, r);
      }
      const issueNos = new Map<string, string>();
      const ids = [...new Set(t.map((x) => String(x.issue_id ?? "")).filter(Boolean))];
      if (ids.length) { const { data } = await allRows(supabase.from("material_issues").select("id, issue_number").in("id", ids.slice(0, 1000)).order("id")); for (const i of data ?? []) issueNos.set(String(i.id), String(i.issue_number)); }
      const rows = [...m.values()].map((r) => ({ ...r, issue: r.href ? issueNos.get(String(r.href).split("/").pop()!) ?? "" : "" }));
      return { id, title, rows, totals: totals(rows, "Total", "number", ["consumed", "wastage", "damaged", "returned"]),
        columns: [{ key: "number", label: "Document", type: "text" }, { key: "at", label: "Date / time", type: "datetime" }, { key: "issue", label: "Original issue", type: "text", link: "href" },
          { key: "job", label: "Job", type: "text" }, { key: "reel", label: "Reel / lot", type: "text" }, { key: "material", label: "Material", type: "text" }, { key: "consumed", label: "Consumed", type: "number" },
          { key: "wastage", label: "Wastage", type: "number" }, { key: "damaged", label: "Damaged", type: "number" }, { key: "returned", label: "Returned to store", type: "number" },
          { key: "unit", label: "Unit", type: "text" }, { key: "by", label: "Recorded by", type: "text" }, { key: "reason", label: "Reason", type: "text" }] };
    }
  }
  return { id, title, columns: [], rows: [] };
}
