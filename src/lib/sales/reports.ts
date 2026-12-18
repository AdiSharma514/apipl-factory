import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AFilters, FilterKey } from "@/lib/analytics/filters";
import type { MgmtCol, MgmtReport } from "@/lib/analytics/reports";
import { allRows } from "@/lib/supabase/all-rows";

/** Phase 7: sales reports (same views and permissions as the sales screens). */
const SALES = ["sales.view"];
const MONEY = ["pricing.view", "receipts.manage"];
const CP: FilterKey[] = ["customer", "product"];

export const salesReports: { id: string; label: string; description: string; any: string[]; filters: FilterKey[]; current?: boolean }[] = [
  { id: "sales_customer_master", label: "Customer master", description: "Every customer with contacts, GSTIN, terms, credit limit, status and open orders.", any: ["customers.view", "sales.view"], filters: ["customer"], current: true },
  { id: "sales_customer_wise", label: "Customer-wise sales", description: "Dispatched quantity and value (order price incl. GST) per customer in the period.", any: MONEY, filters: CP },
  { id: "sales_product_wise", label: "Product-wise sales", description: "Dispatched quantity, taxable value and value per product in the period.", any: MONEY, filters: CP },
  { id: "sales_quotation_register", label: "Quotation register", description: "Every quotation (all revisions) dated in the period with value and status.", any: SALES, filters: ["customer"] },
  { id: "sales_quotation_conversion", label: "Quotation conversion", description: "Quotations per customer in the period: accepted, rejected, expired, open and conversion %.", any: SALES, filters: ["customer"] },
  { id: "sales_order_register", label: "Sales order register", description: "Sales orders dated in the period with PO, value, approval and stage.", any: SALES, filters: CP },
  { id: "sales_pending_orders", label: "Pending orders", description: "Open order lines with quantity still to plan and to dispatch (current).", any: SALES, filters: CP, current: true },
  { id: "sales_overdue_orders", label: "Overdue orders", description: "Order lines past the delivery date and not fully dispatched (current), with days late.", any: SALES, filters: CP, current: true },
  { id: "sales_price_history", label: "Customer-wise price history", description: "Agreed, quoted and ordered prices per customer and product in the period.", any: MONEY, filters: CP },
  { id: "sales_outstanding", label: "Customer-wise outstanding", description: "Opening, dispatched value, receipts, credit notes, outstanding, overdue and credit limit (current).", any: MONEY, filters: ["customer"], current: true },
  { id: "sales_return_register", label: "Sales return register", description: "Customer returns in the period with reusable, damaged and rejected quantities.", any: SALES, filters: CP },
  { id: "sales_monthly", label: "Monthly sales analysis", description: "Month-wise orders booked, dispatched value, quantity, quotations and conversion.", any: MONEY, filters: CP },
  { id: "sales_fulfilment", label: "Order fulfilment (sales)", description: "Per order line: ordered, cancelled, planned, produced, FG, dispatched, pending and fulfilment %.", any: SALES, filters: CP },
];

type Row = Record<string, string | number | boolean | null>;
const n = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const sum = (rows: Row[], k: string) => r2(rows.reduce((s, r) => s + n(r[k]), 0));
const totals = (rows: Row[], label: string, labelKey: string, keys: string[]) => Object.fromEntries([[labelKey, label], ...keys.map((k) => [k, sum(rows, k)])]);
const fv = (f: AFilters, k: FilterKey) => f.values[k];
const c = (key: string, label: string, type: MgmtCol["type"] = "text", link?: string): MgmtCol => ({ key, label, type, ...(link ? { link } : {}) });
const fmtStatus = (s: unknown) => str(s).replace(/_/g, " ");

export async function buildSalesReport(supabase: SupabaseClient, id: string, f: AFilters): Promise<MgmtReport> {
  const title = salesReports.find((r) => r.id === id)!.label;
  const cust = fv(f, "customer"), prod = fv(f, "product");
  const byCP = (r: Record<string, unknown>) => (!cust || r.customer_id === cust) && (!prod || r.product_id === prod);
  switch (id) {
    case "sales_customer_master": {
      const { data } = await allRows(supabase.from("v_customer_directory").select("*").order("customer_name").order("id"));
      const rows: Row[] = (data ?? []).filter((x) => !cust || x.id === cust).map((x) => ({ name: str(x.customer_name), href: `/sales/customers/${x.id}`, company: str(x.company_name), city: str(x.city), state: str(x.state),
        contact: str(x.contact_person), mobile: str(x.mobile), email: str(x.email), gstin: str(x.gst_number), category: str(x.customer_category), terms: str(x.payment_terms),
        credit_days: x.credit_period_days === null ? null : n(x.credit_period_days), credit_limit: x.credit_limit === null ? null : n(x.credit_limit), products: n(x.product_count), open_orders: n(x.open_orders), status: fmtStatus(x.customer_status) }));
      return { id, title, rows, columns: [c("name", "Customer", "text", "href"), c("company", "Company"), c("city", "City"), c("state", "State"), c("contact", "Contact"), c("mobile", "Mobile"), c("email", "Email"),
        c("gstin", "GSTIN"), c("category", "Category"), c("terms", "Payment terms"), c("credit_days", "Credit days", "number"), c("credit_limit", "Credit limit", "inr"), c("products", "Products", "number"), c("open_orders", "Open orders", "number"), c("status", "Status")] };
    }
    case "sales_customer_wise": case "sales_product_wise": {
      const { data } = await allRows(supabase.from("v_sales_dispatch_lines").select("*").gte("sale_date", f.from).lte("sale_date", f.to).order("transaction_id"), 100000);
      const L = (data ?? []).filter(byCP);
      const key = id === "sales_customer_wise" ? "customer" : "product";
      const m = new Map<string, Row>();
      for (const l of L) {
        const k = str(l[`${key}_id`]) || "custom";
        const x = m.get(k) ?? { name: str(l[`${key}_name`]) || "Custom sheet", href: k === "custom" ? null : `/sales/${key === "customer" ? "customers" : "products"}/${k}`, orders: 0, qty: 0, taxable: 0, gst: 0, value: 0, _o: "" };
        x.qty = r2(n(x.qty) + n(l.quantity)); x.taxable = r2(n(x.taxable) + n(l.taxable_value)); x.gst = r2(n(x.gst) + n(l.gst_amount)); x.value = r2(n(x.value) + n(l.total_value));
        const os = new Set(str(x._o).split(",").filter(Boolean)); os.add(str(l.sales_order_id)); x._o = [...os].join(","); x.orders = os.size;
        m.set(k, x);
      }
      const total = [...m.values()].reduce((s, x) => s + n(x.value), 0);
      const rows = [...m.values()].map(({ _o, ...x }): Row => ({ ...x, share: total ? r2((n(x.value) / total) * 100) : null })).sort((a, b) => n(b.value) - n(a.value));
      return { id, title, rows, totals: totals(rows, "Total", "name", ["qty", "taxable", "gst", "value"]), note: "Value = dispatched quantity × order price (after discount, incl. freight share and GST). Returns reach sales only through credit notes.",
        columns: [c("name", key === "customer" ? "Customer" : "Product", "text", "href"), c("orders", "Orders", "number"), c("qty", "Quantity", "number"), c("taxable", "Taxable", "inr"), c("gst", "GST", "inr"), c("value", "Value", "inr"), c("share", "Share", "percent")] };
    }
    case "sales_quotation_register": case "sales_quotation_conversion": {
      const { data } = await allRows(supabase.from("v_quotations").select("*").gte("quotation_date", f.from).lte("quotation_date", f.to).order("quotation_date").order("quotation_number").order("revision_no").order("id"));
      const Q = (data ?? []).filter((q) => !cust || q.customer_id === cust);
      if (id === "sales_quotation_register") {
        const rows: Row[] = Q.map((q) => ({ number: `${q.quotation_number}${q.revision_no ? ` R${q.revision_no}` : ""}`, href: `/sales/quotations/${q.id}`, date: str(q.quotation_date), customer: str(q.customer_name),
          items: str(q.items_text), valid: str(q.valid_until), taxable: n(q.taxable_value), value: n(q.grand_total), status: fmtStatus(q.effective_status), latest: q.is_latest ? "Yes" : "No", order: str(q.converted_order_number), by: str(q.created_by_name) }));
        return { id, title, rows, totals: totals(rows.filter((r) => r.latest === "Yes"), "Total (latest revisions)", "number", ["taxable", "value"]),
          columns: [c("number", "Quotation", "text", "href"), c("date", "Date", "date"), c("customer", "Customer"), c("items", "Items"), c("valid", "Valid until", "date"), c("taxable", "Taxable", "inr"), c("value", "Value", "inr"),
            c("status", "Status"), c("latest", "Latest"), c("order", "Sales order"), c("by", "Created by")] };
      }
      const m = new Map<string, Row>();
      for (const q of Q.filter((x) => x.is_latest)) {
        const x = m.get(str(q.customer_id)) ?? { customer: str(q.customer_name), total: 0, value: 0, accepted: 0, accepted_value: 0, rejected: 0, expired: 0, open: 0, converted: 0 };
        x.total = n(x.total) + 1; x.value = r2(n(x.value) + n(q.grand_total));
        const s = str(q.effective_status);
        if (s === "accepted") { x.accepted = n(x.accepted) + 1; x.accepted_value = r2(n(x.accepted_value) + n(q.grand_total)); if (q.converted_order_id) x.converted = n(x.converted) + 1; }
        else if (s === "rejected") x.rejected = n(x.rejected) + 1; else if (s === "expired") x.expired = n(x.expired) + 1; else if (s !== "cancelled") x.open = n(x.open) + 1;
        m.set(str(q.customer_id), x);
      }
      const rows = [...m.values()].map((x): Row => { const d = n(x.accepted) + n(x.rejected) + n(x.expired); return { ...x, conversion: d ? r2((n(x.accepted) / d) * 100) : null }; }).sort((a, b) => n(b.value) - n(a.value));
      const t = totals(rows, "Total", "customer", ["total", "value", "accepted", "accepted_value", "rejected", "expired", "open", "converted"]);
      const d = n(t.accepted) + n(t.rejected) + n(t.expired);
      return { id, title, rows, totals: { ...t, conversion: d ? r2((n(t.accepted) / d) * 100) : null }, note: "Latest revision of each quotation dated in the period. Conversion = accepted ÷ (accepted + rejected + expired).",
        columns: [c("customer", "Customer"), c("total", "Quotations", "number"), c("value", "Quoted value", "inr"), c("accepted", "Accepted", "number"), c("accepted_value", "Accepted value", "inr"), c("converted", "Ordered", "number"),
          c("rejected", "Rejected", "number"), c("expired", "Expired", "number"), c("open", "Open", "number"), c("conversion", "Conversion", "percent")] };
    }
    case "sales_order_register": {
      const [{ data }, lines] = await Promise.all([
        allRows(supabase.from("v_sales_order_board").select("*").gte("order_date", f.from).lte("order_date", f.to).order("order_date").order("order_number").order("id")),
        prod ? allRows(supabase.from("v_sales_order_lines").select("sales_order_id").eq("product_id", prod).order("order_item_id")) : Promise.resolve({ data: null }),
      ]);
      const ok = lines.data ? new Set(lines.data.map((l) => l.sales_order_id)) : null;
      const rows: Row[] = (data ?? []).filter((o) => (!cust || o.customer_id === cust) && (!ok || ok.has(o.id))).map((o) => ({ number: str(o.order_number), href: `/sales/orders/${o.id}`, date: str(o.order_date),
        customer: str(o.customer_name), po: str(o.customer_po_number), quotation: str(o.quotation_label), delivery: str(o.delivery_date), qty: n(o.net_quantity), taxable: n(o.taxable_value), value: n(o.total_value),
        dispatched: n(o.dispatched_quantity), approval: fmtStatus(o.approval_status), stage: fmtStatus(o.stage), approved_by: str(o.approved_by_name) }));
      return { id, title, rows, totals: totals(rows.filter((r) => r.stage !== "cancelled"), "Total (excl. cancelled)", "number", ["qty", "taxable", "value", "dispatched"]),
        columns: [c("number", "Order", "text", "href"), c("date", "Date", "date"), c("customer", "Customer"), c("po", "Customer PO"), c("quotation", "Quotation"), c("delivery", "Delivery", "date"),
          c("qty", "Quantity", "number"), c("taxable", "Taxable", "inr"), c("value", "Value", "inr"), c("dispatched", "Dispatched", "number"), c("approval", "Approval"), c("stage", "Stage"), c("approved_by", "Approved by")] };
    }
    case "sales_pending_orders": case "sales_overdue_orders": case "sales_fulfilment": {
      let q = supabase.from("v_sales_order_lines").select("*").order("delivery_date").order("order_number").order("order_item_id");
      if (id === "sales_fulfilment") q = q.gte("order_date", f.from).lte("order_date", f.to);
      const { data } = await allRows(q, 50000);
      let L = (data ?? []).filter(byCP).filter((l) => l.order_status !== "cancelled" && l.item_status === "open");
      if (id !== "sales_fulfilment") L = L.filter((l) => l.order_status !== "draft" && !l.closed_at && n(l.pending_dispatch) > 0);
      if (id === "sales_overdue_orders") L = L.filter((l) => l.is_overdue);
      const rows: Row[] = L.map((l) => ({ order: str(l.order_number), href: `/sales/orders/${l.sales_order_id}`, customer: str(l.customer_name), po: str(l.customer_po_number), product: str(l.product_name),
        delivery: str(l.delivery_date), ...(id === "sales_overdue_orders" ? { late: l.delivery_date ? Math.max(0, Math.round((Date.now() - new Date(`${l.delivery_date}T12:00:00+05:30`).getTime()) / 864e5)) : null } : {}),
        ordered: n(l.ordered_quantity), cancelled: n(l.cancelled_quantity), planned: n(l.planned_quantity), produced: n(l.produced_quantity), fg: n(l.fg_received), dispatched: n(l.dispatched),
        pending_prod: n(l.pending_production), pending: n(l.pending_dispatch),
        ...(id === "sales_fulfilment" ? { fulfil: n(l.net_quantity) ? r2((n(l.dispatched) / n(l.net_quantity)) * 100) : null } : {}) }));
      const cols: MgmtCol[] = [c("order", "Order", "text", "href"), c("customer", "Customer"), c("po", "PO"), c("product", "Product"), c("delivery", "Delivery", "date"),
        ...(id === "sales_overdue_orders" ? [c("late", "Days late", "number")] : []), c("ordered", "Ordered", "number"), c("cancelled", "Cancelled", "number"), c("planned", "Planned", "number"),
        c("produced", "Produced", "number"), c("fg", "Received in FG", "number"), c("dispatched", "Dispatched", "number"), c("pending_prod", "Pending production", "number"), c("pending", "Pending dispatch", "number"),
        ...(id === "sales_fulfilment" ? [c("fulfil", "Fulfilment", "percent")] : [])];
      return { id, title, rows, columns: cols, totals: totals(rows, "Total", "order", ["ordered", "cancelled", "planned", "produced", "fg", "dispatched", "pending_prod", "pending"]),
        note: "Pending production = ordered − cancelled − planned. Pending dispatch = ordered − cancelled − dispatched (returned quantity comes back into pending)." };
    }
    case "sales_price_history": {
      const { data } = await allRows(supabase.from("v_customer_price_history").select("*").gte("price_date", f.from).lte("price_date", f.to).order("price_date").order("source_id"), 50000);
      const rows: Row[] = (data ?? []).filter(byCP).map((h) => ({ date: str(h.price_date), customer: str(h.customer_name), product: str(h.product_name), kind: str(h.kind), qty: n(h.quantity), rate: n(h.rate), net: n(h.net_rate),
        reference: str(h.reference), status: fmtStatus(h.status), until: str(h.effective_to) }));
      return { id, title, rows, columns: [c("date", "Date", "date"), c("customer", "Customer"), c("product", "Product"), c("kind", "Kind"), c("qty", "Quantity / from qty", "number"), c("rate", "Rate", "inr"),
        c("net", "Net rate", "inr"), c("reference", "Reference"), c("status", "Status"), c("until", "Valid until", "date")] };
    }
    case "sales_outstanding": {
      const { data } = await allRows(supabase.from("v_customer_outstanding").select("*").order("customer_name").order("customer_id"));
      const rows: Row[] = (data ?? []).filter((b) => !cust || b.customer_id === cust).filter((b) => n(b.outstanding) !== 0 || n(b.sales_value) !== 0 || n(b.open_order_value) !== 0).map((b) => ({
        customer: str(b.customer_name), href: `/sales/customers/${b.customer_id}?tab=account`, opening: n(b.opening_balance), sales: n(b.sales_value), receipts: n(b.receipts), credit_notes: n(b.credit_notes),
        outstanding: n(b.outstanding), overdue: n(b.overdue), limit: b.credit_limit === null ? null : n(b.credit_limit), open_orders: r2(n(b.open_order_value)), days: b.credit_period_days === null ? null : n(b.credit_period_days),
        last_receipt: str(b.last_receipt_date), over: b.credit_limit !== null && n(b.outstanding) + n(b.open_order_value) > n(b.credit_limit) ? "Over limit" : "" }));
      return { id, title, rows, totals: totals(rows, "Total", "customer", ["opening", "sales", "receipts", "credit_notes", "outstanding", "overdue", "open_orders"]),
        note: "Outstanding = opening + dispatched value − receipts − approved credit notes. Overdue = unpaid sales older than the customer's credit period.",
        columns: [c("customer", "Customer", "text", "href"), c("opening", "Opening", "inr"), c("sales", "Dispatched value", "inr"), c("receipts", "Receipts", "inr"), c("credit_notes", "Credit notes", "inr"),
          c("outstanding", "Outstanding", "inr"), c("overdue", "Overdue", "inr"), c("days", "Credit days", "number"), c("limit", "Credit limit", "inr"), c("open_orders", "Approved, not dispatched", "inr"), c("last_receipt", "Last receipt", "date"), c("over", "Alert")] };
    }
    case "sales_return_register": {
      const [{ data: items }, { data: rets }, { data: di }] = await Promise.all([
        allRows(supabase.from("v_return_items").select("*").order("id")),
        allRows(supabase.from("v_customer_returns").select("id, return_number, return_date, customer_id, customer_name, reason, status").gte("return_date", f.from).lte("return_date", f.to).order("id")),
        allRows(supabase.from("dispatch_items").select("id, order_item_id, order_items(product_id, sales_orders(order_number))").order("id")),
      ]);
      const R = new Map((rets ?? []).map((r) => [r.id, r]));
      const D = new Map((di ?? []).map((d) => [d.id, d as unknown as { order_items: { product_id: string | null; sales_orders: { order_number: string } | null } | null }]));
      const rows: Row[] = (items ?? []).filter((i) => R.has(i.return_id)).map((i) => { const r = R.get(i.return_id)!; const d = D.get(i.dispatch_item_id);
        return { _c: r.customer_id, _p: d?.order_items?.product_id ?? null, number: str(r.return_number), date: str(r.return_date), customer: str(r.customer_name), order: str(d?.order_items?.sales_orders?.order_number), dispatch: str(i.dispatch_number),
          product: str(i.product_name), qty: n(i.quantity), reusable: n(i.good_quantity), damaged: n(i.damaged_quantity), rejected: n(i.rejected_quantity), pending: n(i.pending_inspection),
          condition: fmtStatus(i.item_condition), reason: str(r.reason), remarks: str(i.inspection_remarks) }; })
        .filter((x) => (!cust || x._c === cust) && (!prod || x._p === prod)).map(({ _c, _p, ...x }) => x as Row);
      return { id, title, rows, totals: totals(rows, "Total", "number", ["qty", "reusable", "damaged", "rejected", "pending"]), note: "Only the reusable quantity returns to saleable stock. Outstanding changes only through an approved credit note.",
        columns: [c("number", "Return"), c("date", "Date", "date"), c("customer", "Customer"), c("order", "Order"), c("dispatch", "Dispatch"), c("product", "Product"), c("qty", "Returned", "number"),
          c("reusable", "Reusable", "number"), c("damaged", "Damaged", "number"), c("rejected", "Rejected", "number"), c("pending", "Pending inspection", "number"), c("condition", "Condition"), c("reason", "Reason"), c("remarks", "Inspection remarks")] };
    }
    case "sales_monthly": {
      const [{ data: s }, { data: o }, { data: q }] = await Promise.all([
        allRows(supabase.from("v_sales_dispatch_lines").select("sale_date, customer_id, product_id, quantity, taxable_value, total_value").gte("sale_date", f.from).lte("sale_date", f.to).order("transaction_id"), 100000),
        allRows(supabase.from("v_sales_order_lines").select("order_date, customer_id, product_id, sales_order_id, net_quantity, total_value, order_status").gte("order_date", f.from).lte("order_date", f.to).order("order_item_id"), 100000),
        allRows(supabase.from("v_quotations").select("quotation_date, customer_id, effective_status, is_latest").gte("quotation_date", f.from).lte("quotation_date", f.to).eq("is_latest", true).order("id")),
      ]);
      const m = new Map<string, Row>();
      const get = (d: unknown) => { const k = str(d).slice(0, 7); const x = m.get(k) ?? { month: k, orders: 0, booked_qty: 0, booked: 0, dispatched_qty: 0, taxable: 0, sales: 0, quotations: 0, accepted: 0, _o: "" }; m.set(k, x); return x; };
      for (const l of (o ?? []).filter(byCP).filter((l) => !["draft", "cancelled"].includes(str(l.order_status)))) { const x = get(l.order_date); x.booked_qty = r2(n(x.booked_qty) + n(l.net_quantity)); x.booked = r2(n(x.booked) + n(l.total_value));
        const os = new Set(str(x._o).split(",").filter(Boolean)); os.add(str(l.sales_order_id)); x._o = [...os].join(","); x.orders = os.size; }
      for (const l of (s ?? []).filter(byCP)) { const x = get(l.sale_date); x.dispatched_qty = r2(n(x.dispatched_qty) + n(l.quantity)); x.taxable = r2(n(x.taxable) + n(l.taxable_value)); x.sales = r2(n(x.sales) + n(l.total_value)); }
      for (const l of (q ?? []).filter((x) => !cust || x.customer_id === cust)) { const x = get(l.quotation_date); x.quotations = n(x.quotations) + 1; if (l.effective_status === "accepted") x.accepted = n(x.accepted) + 1; }
      const rows = [...m.values()].sort((a, b) => str(a.month).localeCompare(str(b.month))).map(({ _o, ...x }) => ({ ...x,
        label: new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${x.month}-15T12:00:00+05:30`)) }));
      return { id, title, rows, totals: totals(rows, "Total", "label", ["orders", "booked_qty", "booked", "dispatched_qty", "taxable", "sales", "quotations", "accepted"]),
        columns: [c("label", "Month"), c("orders", "Orders booked", "number"), c("booked_qty", "Quantity booked", "number"), c("booked", "Order value", "inr"), c("dispatched_qty", "Quantity dispatched", "number"),
          c("taxable", "Taxable sales", "inr"), c("sales", "Sales incl. GST", "inr"), c("quotations", "Quotations", "number"), c("accepted", "Accepted", "number")] };
    }
  }
  return { id, title, rows: [], columns: [] };
}
