import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { LoadingItemRow, LoadingSessionRow, PlanItemRow, DispatchOrderRow } from "@/lib/fg/types";
import { dims, qty } from "@/lib/production/meta";
import { fmtIst } from "@/lib/planning/time";
import { PrintButton } from "./print-button";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dispatch note" };

/** Printable dispatch note / packing list generated from the loading records. */
export default async function DispatchNote({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("dispatch.view");
  const { id } = await params;
  const supabase = await createClient();
  const { data: s } = await supabase.from("v_loading_sessions").select("*").eq("id", id).maybeSingle();
  if (!s) notFound();
  const sess = s as LoadingSessionRow;
  const [plansRes, batchesRes] = await Promise.all([
    allRows(supabase.from("v_loading_plan_items").select("*").eq("loading_session_id", id).order("dispatch_number").order("line_no").order("id")),
    allRows(supabase.from("v_loading_items").select("*").eq("loading_session_id", id).order("id")),
  ]);
  const plans = (plansRes.data ?? []) as PlanItemRow[];
  const batches = (batchesRes.data ?? []) as LoadingItemRow[];
  const ordersRes = await allRows(supabase.from("v_dispatch_orders").select("*").in("id", [...new Set(plans.map((p) => p.dispatch_order_id))]).order("id"));
  const orders = (ordersRes.data ?? []) as DispatchOrderRow[];
  const sent = (p: PlanItemRow) => sess.status === "dispatched" ? Number(p.dispatched_quantity) : Number(p.loaded_quantity);
  return (
    <div className="mx-auto max-w-4xl bg-white p-6 text-[13px] text-black print:p-0">
      <div className="no-print mb-4 flex justify-end"><PrintButton /></div>
      <div className="flex items-start justify-between border-b-2 border-black pb-3">
        <div><div className="text-lg font-bold">Aditi Products (India) Pvt Ltd</div><div>Corrugated boxes &amp; packaging</div></div>
        <div className="text-right"><div className="text-lg font-bold">{sess.status === "dispatched" ? "DISPATCH NOTE" : "LOADING / PACKING LIST"}</div>
          <div>{sess.loading_number}</div><div>{sess.dispatched_at ? fmtIst(sess.dispatched_at) : sess.loading_date}</div></div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-4">
        <div><b>Vehicle:</b> {sess.vehicle_number} {sess.vehicle_type ? `(${sess.vehicle_type})` : ""}<br /><b>Transporter:</b> {sess.transporter_name ?? "—"}<br />
          <b>Driver:</b> {sess.driver_name ?? "—"} {sess.driver_mobile ?? ""}</div>
        <div><b>Loading supervisor:</b> {sess.supervisor_name ?? "—"}<br /><b>Confirmed by:</b> {sess.confirmed_by_name ?? "—"}<br /><b>Status:</b> {sess.status.replace("_", " ")}</div>
      </div>
      {orders.map((o) => (
        <div key={o.id} className="mt-5 break-inside-avoid">
          <div className="border-b border-black font-bold">{o.customer_name} — {o.dispatch_number} · Order {o.order_number}{o.customer_po_number ? ` · PO ${o.customer_po_number}` : ""}</div>
          <div className="mt-1 text-xs">{o.delivery_address}{o.contact_person ? ` · ${o.contact_person}` : ""}{o.contact_number ? ` ${o.contact_number}` : ""}</div>
          <table className="mt-2 w-full border-collapse">
            <thead><tr className="border-b border-black text-left"><th className="py-1">#</th><th>Product</th><th>Size / ply</th><th>Job(s)</th><th className="text-right">Quantity</th></tr></thead>
            <tbody>
              {plans.filter((p) => p.dispatch_order_id === o.id).map((p) => (
                <tr key={p.id} className="border-b border-gray-300"><td className="py-1">{p.line_no}</td><td>{p.product_name}</td>
                  <td>{[dims(p), p.ply ? `${p.ply} ply` : null].filter(Boolean).join(" · ")}</td>
                  <td>{[...new Set(batches.filter((b) => b.plan_item_id === p.id).map((b) => b.job_number))].join(", ") || p.jobs}</td>
                  <td className="text-right font-semibold">{qty(sent(p))}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <div className="mt-4 text-right text-base font-bold">Total: {qty(plans.reduce((t, p) => t + sent(p), 0))}</div>
      <div className="mt-16 grid grid-cols-3 gap-6 text-center text-xs">
        <div className="border-t border-black pt-1">Loading supervisor</div><div className="border-t border-black pt-1">Driver</div><div className="border-t border-black pt-1">Authorised signatory</div>
      </div>
    </div>
  );
}
