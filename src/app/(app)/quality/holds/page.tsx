import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDateTime, qty } from "@/lib/purchase/meta";
import { dispositionLabels } from "@/lib/quality/meta";
import { recordDisposition } from "../actions";

export const metadata: Metadata = { title: "Quality holds" };
const holdMeta = { on_hold: { label: "On hold", variant: "pending" as const }, rejected: { label: "Rejected — blocked", variant: "breakdown" as const }, quality_hold: { label: "FG quality hold", variant: "pending" as const } };

export default async function HoldsPage() {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const supabase = await createClient();
  const [{ data: holds }, { data: recent }] = await Promise.all([
    supabase.from("v_quality_holds_secure").select("*").order("reference"),
    supabase.from("quality_dispositions").select("id, disposition_number, action, quantity, reason, created_by_name, created_at, lot_id, fg_receipt_id").order("created_at", { ascending: false }).limit(30),
  ]);
  const canDecide = ctx.can("quality.approve");
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader eyebrow="Quality" title="Quality holds" description="Reels and finished goods that cannot be issued, reserved or dispatched until the Quality Manager records a disposition." />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1000px] text-sm">
          <thead><tr><th className="px-3">Item</th><th>Kind</th><th>Description</th><th>Supplier / customer</th><th className="text-right">Quantity</th><th>Status</th><th>Reason</th><th /></tr></thead>
          <tbody>{(holds ?? []).map((h) => (
            <tr key={`${h.lot_id ?? h.fg_receipt_id}-${h.location_id ?? ""}`} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 font-medium">{h.inspection_id ? <Link className="text-primary hover:underline" href={`/quality/inspections/${h.inspection_id}`}>{h.reference}</Link> : h.reference}</td>
              <td>{h.kind === "reel" ? "Reel / batch" : `Finished goods${h.location ? ` · ${h.location}` : ""}`}</td><td>{h.item}</td><td>{h.party ?? "—"}</td>
              <td className="text-right tabular-nums">{qty(h.quantity, h.unit_code)}</td><td><StatusPill meta={holdMeta} status={h.status} /></td>
              <td className="max-w-72 text-xs">{h.reason ?? "—"}</td>
              <td className="text-right">{canDecide && (h.kind === "reel"
                ? <FormButton label="Disposition" title={`Disposition of ${h.reference}`} action={recordDisposition} extra={{ lot_id: h.lot_id, inspection_id: h.inspection_id }} success="Disposition recorded"
                    fields={[{ name: "action", label: "Decision", type: "select", required: true, options: [{ value: "use_as_is", label: "Use as is (release for production)" },
                      { value: "return_to_supplier", label: "Return to supplier" }, { value: "scrap", label: "Scrap" }, { value: "reinspect", label: "Hold for re-inspection" }] },
                      { name: "reason", label: "Reason", type: "textarea", required: true }]} />
                : <FormButton label="Disposition" title={`Held stock of ${h.reference}`} action={recordDisposition} extra={{ fg_receipt_id: h.fg_receipt_id, fg_location_id: h.location_id, inspection_id: h.inspection_id }} success="Disposition recorded"
                    fields={[{ name: "action", label: "Decision", type: "select", required: true, options: [{ value: "release", label: "Release to saleable stock" }, { value: "scrap_fg", label: "Scrap (move to damaged)" }, { value: "rework", label: "Keep on hold for rework" }] },
                      { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, max: Number(h.quantity), defaultValue: String(Number(h.quantity)) },
                      { name: "reason", label: "Reason", type: "textarea", required: true }]} />)}</td></tr>))}
            {!holds?.length && <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">Nothing is on quality hold.</td></tr>}</tbody>
        </table>
      </div>
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-2 text-sm font-semibold">Recent dispositions</div>
        <ul className="space-y-1 text-sm">{(recent ?? []).map((d) => (
          <li key={d.id}><b>{d.disposition_number}</b> · {dispositionLabels[d.action] ?? d.action}{d.quantity ? ` · ${qty(d.quantity)}` : ""} — {d.reason} <span className="text-xs text-muted-foreground">({d.created_by_name}, {istDateTime(d.created_at)})</span></li>))}
          {!recent?.length && <li className="text-xs text-muted-foreground">None yet.</li>}</ul>
      </div>
    </div>
  );
}
