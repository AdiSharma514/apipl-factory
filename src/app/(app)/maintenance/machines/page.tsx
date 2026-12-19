import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate } from "@/lib/purchase/meta";
import { criticalityMeta, machineCategories, machineCategory } from "@/lib/quality/meta";
import { saveMachine } from "../actions";

export const metadata: Metadata = { title: "Machines — maintenance" };

export default async function MachinesPage() {
  const ctx = await requireAny(["maintenance.view"]);
  const supabase = await createClient();
  const { data } = await supabase.from("v_maintenance_machines").select("*").eq("is_active", true).order("is_production", { ascending: false }).order("machine_name");
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Maintenance" title="Machines and equipment" description="Production machines plus boilers, compressors and other utilities. Utilities are kept out of production planning and OEE."
        actions={ctx.can("maintenance.manage") && <FormButton label="Add equipment" variant="default" title="New machine / equipment" action={saveMachine} success="Added — the code is given automatically"
          fields={[{ name: "machine_name", label: "Name", type: "text", required: true }, { name: "machine_category", label: "Category", type: "select", required: true, options: machineCategories },
            { name: "criticality", label: "Criticality", type: "select", options: Object.entries(criticalityMeta).map(([v, m]) => ({ value: v, label: m.label })) },
            { name: "location", label: "Location", type: "text" }, { name: "manufacturer", label: "Manufacturer", type: "text" }, { name: "model", label: "Model", type: "text" },
            { name: "serial_number", label: "Serial number", type: "text" }, { name: "installation_date", label: "Installation date", type: "date" },
            { name: "responsible_department", label: "Department", type: "text" }]} />} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="data-table min-w-[1200px] text-sm">
          <thead><tr><th className="px-3">Machine</th><th>Category</th><th>Location</th><th>Make / model</th><th>Criticality</th><th>Maintenance owner</th>
            <th className="text-right">PM plans</th><th>Next PM</th><th className="text-right">Breakdowns (90 d)</th><th>Status</th></tr></thead>
          <tbody>{(data ?? []).map((m) => (
            <tr key={m.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/maintenance/machines/${m.id}`}>{m.machine_name}</Link>
                {!m.is_production && <div className="text-[11px] text-muted-foreground">Utility</div>}</td>
              <td>{machineCategory(m.machine_category)}</td><td>{m.location ?? "—"}</td><td className="text-xs">{[m.manufacturer, m.model].filter(Boolean).join(" ") || "—"}</td>
              <td>{m.criticality ? <StatusPill meta={criticalityMeta} status={m.criticality} /> : "—"}</td><td>{m.maintenance_owner_name ?? "—"}</td>
              <td className="text-right tabular-nums">{m.active_plans}</td><td>{m.next_pm_due ? istDate(m.next_pm_due) : "—"}</td>
              <td className="text-right tabular-nums">{m.breakdowns_90d}</td><td><MachineStatusBadge status={m.current_status} /></td></tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}
