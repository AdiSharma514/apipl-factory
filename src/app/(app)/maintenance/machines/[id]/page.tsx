import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { FormButton } from "@/components/purchase/form-button";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { AttachmentsPanel, type AttachmentRow } from "@/components/quality/attachments";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDate, istDateTime, todayIst } from "@/lib/purchase/meta";
import { bdStatus, criticalityMeta, frequency, hours, machineCategories, machineCategory, minutes, pctText, woStatus } from "@/lib/quality/meta";
import { saveMachine } from "../../actions";

export const metadata: Metadata = { title: "Machine" };
type R = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function MachinePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: m } = await supabase.from("v_maintenance_machines").select("*").eq("id", id).maybeSingle();
  if (!m) notFound();
  const to = todayIst();
  const from = new Date(new Date(`${to}T12:00:00+05:30`).getTime() - 89 * 864e5).toISOString().slice(0, 10);
  const [{ data: plans }, { data: hist }, { data: stats }, { data: atts }, { data: people }] = await Promise.all([
    supabase.from("v_maintenance_plans").select("*").eq("machine_id", id).order("activity"),
    supabase.from("v_machine_maintenance_history").select("*").eq("machine_id", id).order("at", { ascending: false }).limit(50),
    supabase.rpc("maintenance_machine_stats", { p_from: from, p_to: to, p: { machine_id: id } }),
    supabase.from("qm_attachments").select("*").eq("entity_type", "machine").eq("entity_id", id).order("uploaded_at"),
    supabase.rpc("qm_people", { p_kind: "technician" }),
  ]);
  const st = ((stats ?? []) as R[])[0];
  const manage = ctx.can("maintenance.manage");
  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader eyebrow={`Maintenance · ${machineCategory(m.machine_category)}`} title={m.machine_name} description={m.machine_code}
        actions={<>
          {(ctx.can("maintenance.request") || ctx.can("production.entry")) && <Button asChild size="sm" variant="destructive"><Link href={`/maintenance/report?machine=${id}`}><AlertTriangle /> Report problem</Link></Button>}
          {manage && <Button asChild size="sm" variant="outline"><Link href={`/maintenance/plans/new?machine=${id}`}><Plus /> PM plan</Link></Button>}
          {manage && <FormButton label="Edit details" title={`Edit ${m.machine_name}`} action={saveMachine} extra={{ machine_id: id }} success="Machine updated" fields={[
            { name: "machine_category", label: "Category", type: "select", options: machineCategories, defaultValue: s(m.machine_category) },
            { name: "criticality", label: "Criticality", type: "select", options: Object.entries(criticalityMeta).map(([v, x]) => ({ value: v, label: x.label })), defaultValue: s(m.criticality) },
            { name: "location", label: "Location", type: "text", defaultValue: s(m.location) }, { name: "manufacturer", label: "Manufacturer", type: "text", defaultValue: s(m.manufacturer) },
            { name: "model", label: "Model", type: "text", defaultValue: s(m.model) }, { name: "serial_number", label: "Serial number", type: "text", defaultValue: s(m.serial_number) },
            { name: "installation_date", label: "Installation date", type: "date", defaultValue: s(m.installation_date) },
            { name: "commissioning_date", label: "Commissioning date", type: "date", defaultValue: s(m.commissioning_date) },
            { name: "responsible_department", label: "Responsible department", type: "text", defaultValue: s(m.responsible_department) },
            { name: "maintenance_owner_id", label: "Maintenance owner", type: "select", options: ((people ?? []) as { id: string; full_name: string }[]).map((p) => ({ value: p.id, label: p.full_name })), defaultValue: s(m.maintenance_owner_id) },
            { name: "is_production", label: "Production machine?", type: "select", defaultValue: m.is_production ? "true" : "false", options: [{ value: "true", label: "Yes — used in production planning" }, { value: "false", label: "No — utility / support equipment" }] }]} />}
        </>} />
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex items-center gap-2"><MachineStatusBadge status={m.current_status} />{m.criticality && <StatusPill meta={criticalityMeta} status={m.criticality} />}
          <span className="text-xs text-muted-foreground">since {istDateTime(m.status_changed_at)}</span></div>
        <Facts items={[["Category", machineCategory(m.machine_category)], ["Process", m.process_name], ["Location", m.location], ["Department", m.responsible_department ?? m.department],
          ["Manufacturer", m.manufacturer], ["Model", m.model], ["Serial no.", m.serial_number], ["Installed", m.installation_date && istDate(m.installation_date)],
          ["Commissioned", m.commissioning_date && istDate(m.commissioning_date)], ["Operator", m.operator_name], ["Maintenance owner", m.maintenance_owner_name],
          ["Production machine", m.is_production ? "Yes" : "No (utility)"]]} />
      </div>
      {st && <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        {([["Availability (90 d)", pctText(st.availability_pct)], ["Breakdowns", String(st.breakdowns)], ["Breakdown time", hours(st.breakdown_hours)], ["Planned maintenance", hours(st.planned_maintenance_hours)],
          ["MTBF", st.mtbf_hours !== null ? hours(st.mtbf_hours) : "—"], ["MTTR", st.mttr_hours !== null ? hours(st.mttr_hours, 2) : "—"]] as [string, string][]).map(([k, v]) => (
          <div key={k} className="rounded-lg border bg-card p-3"><div className="text-xs text-muted-foreground">{k}</div><div className="text-xl font-semibold tabular-nums">{v}</div></div>))}
      </div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Maintenance history" className="lg:col-span-2">
          <div className="overflow-x-auto"><table className="data-table text-sm"><thead><tr><th>When</th><th>Type</th><th>Reference</th><th>Description</th><th>By</th><th className="text-right">Downtime</th><th className="text-right">Cost</th><th>Status</th></tr></thead>
            <tbody>{((hist ?? []) as R[]).map((h) => (
              <tr key={String(h.record_id)} className="border-b last:border-0 align-top"><td className="py-1.5 text-xs">{istDateTime(h.at)}</td>
                <td className="text-xs capitalize">{String(h.kind).replace("_", " ")}</td>
                <td><Link className="text-primary hover:underline" href={h.kind === "breakdown" ? `/maintenance/breakdowns/${h.record_id}` : `/maintenance/work-orders/${h.record_id}`}>{String(h.reference)}</Link></td>
                <td className="max-w-72 text-xs">{String(h.description)}</td><td className="text-xs">{s(h.person) || "—"}</td>
                <td className="text-right text-xs tabular-nums">{h.minutes !== null ? minutes(h.minutes) : "—"}</td><td className="text-right text-xs tabular-nums">{Number(h.cost) ? inr(h.cost, 0) : "—"}</td>
                <td><StatusPill meta={h.kind === "breakdown" ? bdStatus : woStatus} status={h.status} /></td></tr>))}
              {!hist?.length && <tr><td colSpan={8} className="py-6 text-center text-xs text-muted-foreground">No maintenance recorded yet.</td></tr>}</tbody></table></div>
        </Panel>
        <div className="space-y-4">
          <Panel title="Preventive maintenance plans">
            <ul className="space-y-1.5 text-sm">{(plans ?? []).map((p) => (
              <li key={p.id}>{manage ? <Link className="text-primary hover:underline" href={`/maintenance/plans/${p.id}`}>{p.activity}</Link> : p.activity}
                <div className="text-xs text-muted-foreground">{p.frequency === "running_hours" ? `Every ${p.running_hours_interval} running h · ${hours(p.running_hours_since)} run` : `${frequency(p.frequency)} · next ${istDate(p.next_due_date)}`}{p.is_active ? "" : " · paused"}</div></li>))}
              {!plans?.length && <li className="text-xs text-muted-foreground">No plans.</li>}</ul>
          </Panel>
          <Panel title="Manuals, photos and files"><AttachmentsPanel entityType="machine" entityId={id} items={(atts ?? []) as AttachmentRow[]} canUpload={ctx.can("maintenance.execute") || manage} /></Panel>
        </div>
      </div>
    </div>
  );
}
