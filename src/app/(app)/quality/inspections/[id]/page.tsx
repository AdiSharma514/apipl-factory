import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { AttachmentsPanel, type AttachmentRow } from "@/components/quality/attachments";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, istDateTime, qty } from "@/lib/purchase/meta";
import { dispositionLabels, inspectionStatusMeta, resultMeta, stageLabel } from "@/lib/quality/meta";
import { createNcr, decideDeviation, recordDisposition } from "../../actions";

export const metadata: Metadata = { title: "Inspection" };
type R = Record<string, unknown>;
const n3 = (v: unknown) => (v === null || v === undefined ? "" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 }));

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: qi } = await supabase.from("v_quality_inspections").select("*").eq("id", id).maybeSingle();
  if (!qi) notFound();
  const [{ data: values }, { data: defects }, { data: atts }, { data: disp }, { data: history }, { data: locs }] = await Promise.all([
    supabase.from("quality_inspection_values").select("*").eq("inspection_id", id).order("sort_order"),
    supabase.from("quality_inspection_defects").select("*").eq("inspection_id", id).order("created_at"),
    supabase.from("qm_attachments").select("*").eq("entity_type", "inspection").eq("entity_id", id).order("uploaded_at"),
    qi.lot_id ? supabase.from("quality_dispositions").select("*").eq("lot_id", qi.lot_id).order("created_at")
      : qi.fg_receipt_id ? supabase.from("quality_dispositions").select("*").eq("fg_receipt_id", qi.fg_receipt_id).order("created_at") : Promise.resolve({ data: [] as R[] }),
    qi.lot_id ? supabase.from("v_quality_inspections").select("id, inspection_number, inspection_date, result, created_by_name").eq("lot_id", qi.lot_id).neq("id", id).order("created_at")
      : qi.fg_receipt_id ? supabase.from("v_quality_inspections").select("id, inspection_number, inspection_date, result, created_by_name").eq("fg_receipt_id", qi.fg_receipt_id).neq("id", id).order("created_at")
      : Promise.resolve({ data: [] as R[] }),
    qi.fg_receipt_id ? supabase.from("fg_storage_locations").select("id, location_code").eq("is_active", true).order("location_code") : Promise.resolve({ data: [] as R[] }),
  ]);
  const [{ data: lot }, { data: held }] = await Promise.all([
    qi.lot_id ? supabase.from("v_material_lots").select("quality_status, hold_reason, remaining, unit_code").eq("id", qi.lot_id).maybeSingle() : Promise.resolve({ data: null }),
    qi.fg_receipt_id ? supabase.from("v_quality_holds_secure").select("quantity, location_id, location").eq("fg_receipt_id", qi.fg_receipt_id) : Promise.resolve({ data: [] as R[] }),
  ]);
  const heldQty = ((held ?? []) as R[]).reduce((t, h) => t + Number(h.quantity ?? 0), 0);
  const lotBlocked = lot && (lot as R).quality_status !== "accepted";
  const canApprove = ctx.can("quality.approve");
  const failed = ["rejected", "hold", "rework"].includes(String(qi.result)) || qi.out_of_spec;

  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader eyebrow={`Quality · ${stageLabel(qi.stage)} inspection`} title={qi.inspection_number}
        description={`${qi.template_name} · ${istDate(qi.inspection_date)} · by ${qi.created_by_name ?? "—"}`}
        actions={<>
          {qi.status === "awaiting_approval" && canApprove && <>
            <CommandButton label="Approve deviation" variant="default" run={decideDeviation.bind(null, qi.id, "approved")} reason={{ label: "Approval remarks (optional)" }} success="Deviation approved" />
            <CommandButton label="Reject deviation" variant="destructive" run={decideDeviation.bind(null, qi.id, "rejected")} reason={{ label: "Why is the deviation not acceptable?", required: true }} success="Deviation rejected" />
          </>}
          {failed && !qi.ncr_id && (ctx.can("quality.inspect") || ctx.can("quality.manage")) &&
            <CommandButton label="Raise NCR" run={createNcr.bind(null, { inspection_id: qi.id })} success="NCR raised" />}
          {qi.ncr_id && <Button asChild size="sm" variant="outline"><Link href={`/quality/ncr/${qi.ncr_id}`}>{qi.ncr_number}</Link></Button>}
          {ctx.can("quality.inspect") && (qi.lot_id || qi.production_job_id) && qi.stage !== "finished_goods" &&
            <Button asChild size="sm" variant="outline"><Link href={`/quality/inspections/new?stage=${qi.stage}&${qi.lot_id ? `lot=${qi.lot_id}` : `job=${qi.production_job_id}`}`}>Re-inspect</Link></Button>}
        </>} />

      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <StatusPill meta={resultMeta} status={qi.result} /><span className="text-sm font-medium">{qi.result_label}</span>
          {qi.status === "awaiting_approval" && <StatusPill meta={inspectionStatusMeta} status={qi.status} />}
          {qi.out_of_spec && <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-destructive">Out of specification</span>}
        </div>
        <Facts items={[
          ["Reel / batch", qi.lot_number && <Link className="text-primary hover:underline" href={`/materials/reels/${qi.lot_id}`}>{qi.lot_number}</Link>],
          ["Material", qi.material_name], ["Supplier", qi.supplier_name], ["GRN", qi.grn_number && <Link className="text-primary hover:underline" href={`/purchase/grn/${qi.grn_id}`}>{qi.grn_number}</Link>],
          ["Job", qi.job_number && <Link className="text-primary hover:underline" href={`/planning/jobs/${qi.production_job_id}`}>{qi.job_number}</Link>],
          ["Process", qi.process_step], ["Machine", qi.machine_name], ["Product", qi.product_name], ["Customer", qi.customer_name],
          ["Sales order", qi.order_number], ["FG receipt", qi.receipt_number],
          ["Inspected", qi.inspected_quantity !== null && qty(qi.inspected_quantity)], ["Sample", qi.sample_quantity !== null && qty(qi.sample_quantity)],
          ["Passed", qi.passed_quantity !== null && qty(qi.passed_quantity)], ["Rejected", Number(qi.rejected_quantity) ? qty(qi.rejected_quantity) : null],
          ["Rework", Number(qi.rework_quantity) ? qty(qi.rework_quantity) : null],
          ["Spec revision", (qi.context as R)?.spec_revision_no ? `R${(qi.context as R).spec_revision_no}` : null],
        ]} />
        {qi.deviation_reason && <p className="mt-3 text-sm"><span className="text-muted-foreground">Deviation: </span>{qi.deviation_reason}
          {qi.approval_decision && <span className="text-muted-foreground"> — {qi.approval_decision} by {qi.approved_by_name} on {istDateTime(qi.approved_at)}{qi.approval_remarks ? ` (${qi.approval_remarks})` : ""}</span>}</p>}
        {qi.remarks && <p className="mt-2 text-sm"><span className="text-muted-foreground">Remarks: </span>{qi.remarks}</p>}
        {qi.effect && <p className="mt-2 rounded bg-muted/60 px-3 py-2 text-sm"><b>Stock effect:</b> {qi.effect}</p>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Measured values" description="Limits as they applied at inspection time" className="lg:col-span-2">
          <div className="overflow-x-auto"><table className="data-table text-sm">
            <thead><tr><th>Check</th><th className="text-right">Value</th><th className="text-right">Limit</th><th>Result</th><th>Remarks</th></tr></thead>
            <tbody>{((values ?? []) as R[]).map((v) => (
              <tr key={String(v.id)} className={`border-b last:border-0 ${v.within_limits === false ? "bg-red-50" : ""}`}>
                <td className="py-1.5">{String(v.name)}{v.mandatory ? "" : <span className="text-[11px] text-muted-foreground"> (optional)</span>}</td>
                <td className="text-right tabular-nums">{v.value_type === "pass_fail" ? (v.ok === null ? "—" : v.ok ? "OK" : "Not OK") : v.value_num !== null ? `${n3(v.value_num)} ${v.unit ?? ""}` : String(v.value_text ?? "—")}</td>
                <td className="text-right text-xs tabular-nums text-muted-foreground">{v.min_value !== null || v.max_value !== null ? `${v.min_value !== null ? n3(v.min_value) : "…"} – ${v.max_value !== null ? n3(v.max_value) : "…"}` : "—"}</td>
                <td className="text-xs">{v.within_limits === true ? <span className="text-emerald-700">Within</span> : v.within_limits === false ? <span className="font-medium text-destructive">Outside</span> : "—"}</td>
                <td className="text-xs">{String(v.remarks ?? "")}</td></tr>))}</tbody></table></div>
        </Panel>
        <div className="space-y-4">
          <Panel title="Defects">
            {(defects ?? []).length ? <ul className="space-y-1 text-sm">{((defects ?? []) as R[]).map((d) => <li key={String(d.id)}><b>{String(d.defect_category)}</b>{d.quantity ? ` · ${qty(d.quantity)}` : ""}{d.remarks ? <span className="text-muted-foreground"> — {String(d.remarks)}</span> : null}</li>)}</ul>
              : <p className="text-xs text-muted-foreground">No defects recorded.</p>}
          </Panel>
          {(lot || qi.fg_receipt_id) && (
            <Panel title={qi.lot_id ? "Reel status" : "Quality hold"} actions={canApprove && <>
              {lotBlocked && <FormButton label="Disposition" title={`Disposition of ${qi.lot_number}`} action={recordDisposition} extra={{ lot_id: qi.lot_id, inspection_id: qi.id }} success="Disposition recorded"
                fields={[{ name: "action", label: "Decision", type: "select", required: true, options: [
                  { value: "use_as_is", label: "Use as is (release for production)" }, { value: "return_to_supplier", label: "Return to supplier" },
                  { value: "scrap", label: "Scrap" }, { value: "reinspect", label: "Hold for re-inspection" }] },
                  { name: "reason", label: "Reason", type: "textarea", required: true }]} />}
              {heldQty > 0 && <FormButton label="Disposition" title={`Held stock of ${qi.receipt_number}`} action={recordDisposition} extra={{ fg_receipt_id: qi.fg_receipt_id, inspection_id: qi.id }} success="Disposition recorded"
                fields={[{ name: "action", label: "Decision", type: "select", required: true, options: [
                  { value: "release", label: "Release to saleable stock (passed after rework / re-check)" }, { value: "scrap_fg", label: "Scrap (move to damaged)" }, { value: "rework", label: "Keep on hold for rework" }] },
                  { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, max: heldQty, defaultValue: String(heldQty) },
                  { name: "fg_location_id", label: "Location", type: "select", options: ((held ?? []) as R[]).map((h) => ({ value: String(h.location_id), label: `${h.location} (${qty(h.quantity)} held)` })) },
                  { name: "reason", label: "Reason", type: "textarea", required: true }]} />}
            </>}>
              {lot ? <p className="text-sm"><StatusPill meta={{ accepted: { label: "Accepted", variant: "running" }, on_hold: { label: "On hold", variant: "pending" }, rejected: { label: "Rejected — blocked", variant: "breakdown" } }} status={(lot as R).quality_status} />
                <span className="ml-2 text-muted-foreground">{qty((lot as R).remaining, (lot as R).unit_code)} left</span>
                {(lot as R).hold_reason ? <span className="mt-1 block text-xs text-muted-foreground">{String((lot as R).hold_reason)}</span> : null}</p>
                : <p className="text-sm">{heldQty > 0 ? `${qty(heldQty)} on quality hold` : "Nothing on quality hold."}</p>}
              {(disp ?? []).length > 0 && <ul className="mt-2 space-y-1 border-t pt-2 text-xs">{((disp ?? []) as R[]).map((d) => (
                <li key={String(d.id)}><b>{String(d.disposition_number)}</b> {dispositionLabels[String(d.action)] ?? String(d.action)}{d.quantity ? ` · ${qty(d.quantity)}` : ""} — {String(d.reason)} <span className="text-muted-foreground">({String(d.created_by_name ?? "")}, {istDateTime(d.created_at)})</span></li>))}</ul>}
            </Panel>
          )}
          {(history ?? []).length > 0 && <Panel title="Other inspections of this item">
            <ul className="space-y-1 text-sm">{((history ?? []) as R[]).map((h) => <li key={String(h.id)}><Link className="text-primary hover:underline" href={`/quality/inspections/${h.id}`}>{String(h.inspection_number)}</Link> · {istDate(h.inspection_date)} · <StatusPill meta={resultMeta} status={h.result} /></li>)}</ul>
          </Panel>}
          <Panel title="Photos and files">
            <AttachmentsPanel entityType="inspection" entityId={qi.id} items={(atts ?? []) as AttachmentRow[]} canUpload={ctx.can("quality.inspect") || ctx.can("quality.manage")} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
