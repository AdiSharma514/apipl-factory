"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/data-table/toolbar";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, LinkTabs } from "@/components/analytics/ui";
import { fmtQty, layerNames, materialCategoryLabels } from "@/lib/analytics/meta";
import { moveMaterial, receiveMaterial, saveMaterial } from "../analytics/actions";

type R = Record<string, unknown> & { id: string };
type Opt = { value: string; label: string };
type Dlg = { kind: "material"; row?: R } | { kind: "receive"; material?: R } | { kind: "issue" | "return" | "usage" | "adjustment"; lot: R };
const catOptions = Object.entries(materialCategoryLabels).map(([value, label]) => ({ value, label }));
const layerOptions = Object.entries(layerNames).map(([value, label]) => ({ value, label: `${value}. ${label}` }));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export function MaterialsView({ tab, canManage, canApprove, materials, lots, ledger, units, jobs, machines }: {
  tab: string; canManage: boolean; canApprove: boolean; materials: R[]; lots: R[]; ledger: R[]; units: Opt[]; jobs: Opt[]; machines: Opt[];
}) {
  const [q, setQ] = useState("");
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [req, setReq] = useState(uid());
  const open = (d: Dlg) => { setReq(uid()); setDlg(d); };
  const match = (r: R) => !q || Object.values(r).some((v) => typeof v === "string" && v.toLowerCase().includes(q.toLowerCase()));
  const openLots = useMemo(() => lots.filter((l) => Number(l.store_balance) + Number(l.floor_balance) > 0), [lots]);
  const showRate = lots.some((l) => l.rate !== null && l.rate !== undefined);

  let fields: FormField[] = [];
  let title = "";
  if (dlg?.kind === "material") {
    const r = dlg.row;
    title = r ? `Edit ${r.material_code}` : "New material";
    fields = [
      ...(r ? [] : [{ name: "material_code", label: "Code", type: "text" as const, required: true, help: "e.g. KP-180-20 (capitals, digits, - / .)" },
        { name: "category", label: "Category", type: "select" as const, required: true, options: catOptions }]),
      { name: "material_name", label: "Name", type: "text", required: true, defaultValue: String(r?.material_name ?? "") },
      { name: "unit_id", label: "Unit", type: "select", options: units, defaultValue: String(r?.unit_id ?? units.find((u) => u.label.startsWith("KG"))?.value ?? "") },
      { name: "gsm", label: "GSM (kraft paper)", type: "number", defaultValue: r?.gsm ? String(r.gsm) : "" },
      { name: "bf", label: "BF (kraft paper)", type: "number", defaultValue: r?.bf ? String(r.bf) : "" },
      { name: "paper_grade", label: "Paper grade", type: "text", defaultValue: String(r?.paper_grade ?? "") },
      { name: "reel_size_mm", label: "Reel size (mm)", type: "number", defaultValue: r?.reel_size_mm ? String(r.reel_size_mm) : "" },
      { name: "reorder_level", label: "Reorder level", type: "number", defaultValue: r?.reorder_level ? String(r.reorder_level) : "" },
      ...(r ? [{ name: "is_active", label: "Active", type: "select" as const, options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }], defaultValue: String(r.is_active) }] : []),
    ];
  } else if (dlg?.kind === "receive") {
    title = "Receive material";
    fields = [
      { name: "material_id", label: "Material", type: "select", required: true, options: materials.filter((m) => m.is_active).map((m) => ({ value: m.id, label: `${m.material_code} — ${m.material_name}` })), defaultValue: dlg.material?.id ?? "" },
      { name: "lot_number", label: "Reel / lot number", type: "text", required: true },
      { name: "quantity", label: "Purchased quantity (weight for reels)", type: "number", required: true, min: 0.001 },
      { name: "rate", label: "Purchase rate per unit (₹, from invoice)", type: "number", required: true, min: 0 },
      { name: "supplier_name", label: "Supplier", type: "text" },
      { name: "invoice_number", label: "Invoice number", type: "text" },
      { name: "received_date", label: "Received on", type: "date", defaultValue: today() },
      { name: "gsm", label: "GSM (if different from the material)", type: "number" },
      { name: "bf", label: "BF (if different)", type: "number" },
      { name: "reel_size_mm", label: "Reel size mm (if different)", type: "number" },
    ];
  } else if (dlg) {
    const l = dlg.lot;
    const store = Number(l.store_balance), floor = Number(l.floor_balance);
    title = `${{ issue: "Issue", return: "Return to store", usage: "Record usage", adjustment: "Adjust store stock" }[dlg.kind]} — ${l.lot_number}`;
    fields = dlg.kind === "issue" ? [
      { name: "quantity", label: `Quantity (in store ${fmtQty(store)})`, type: "number", required: true, min: 0.001, max: store },
      { name: "production_job_id", label: "For job", type: "select", options: jobs },
      { name: "machine_id", label: "To machine", type: "select", options: machines },
      { name: "layer_position", label: "Layer (kraft)", type: "select", options: layerOptions },
    ] : dlg.kind === "return" ? [
      { name: "quantity", label: `Quantity (on floor ${fmtQty(floor)})`, type: "number", required: true, min: 0.001, max: floor },
      { name: "production_job_id", label: "From job", type: "select", options: jobs },
      { name: "reason", label: "Remarks", type: "text" },
    ] : dlg.kind === "usage" ? [
      { name: "production_job_id", label: "Job", type: "select", required: true, options: jobs },
      { name: "quantity", label: "Consumed", type: "number", min: 0, help: `On floor ${fmtQty(floor)} · in store ${fmtQty(store)}` },
      { name: "wastage_quantity", label: "Wasted", type: "number", min: 0 },
      { name: "layer_position", label: "Layer (kraft)", type: "select", options: layerOptions },
      { name: "machine_id", label: "Machine", type: "select", options: machines },
      { name: "from_store", label: "Take from", type: "select", options: [{ value: "false", label: "Floor (already issued)" }, { value: "true", label: "Store (issue and use now)" }], defaultValue: floor > 0 ? "false" : "true" },
      { name: "txn_date", label: "Used on", type: "datetime" },
      { name: "reason", label: "Remarks", type: "text" },
    ] : [
      { name: "quantity", label: `Adjustment (+ found / − missing; in store ${fmtQty(store)})`, type: "number", required: true },
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ];
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Materials" value={materials.length} />
        <KpiCard label="Open reels / lots" value={materials.reduce((s, m) => s + Number(m.open_lots ?? 0), 0)} />
        <KpiCard label="Below reorder level" value={materials.filter((m) => m.below_reorder).length} tone={materials.some((m) => m.below_reorder) ? "warn" : "good"} />
        <KpiCard label="Consumption analytics" value="Open →" href="/analytics/materials" />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <LinkTabs tabs={[{ id: "stock", label: "Stock" }, { id: "lots", label: "Reels & lots" }, { id: "ledger", label: "Movements" }, { id: "items", label: "Materials" }]} active={tab} hrefFor={(id) => `/materials?tab=${id}`} />
        <div className="flex gap-2">
          <SearchInput value={q} onChange={setQ} />
          {canManage && <Button onClick={() => open({ kind: "receive" })}><Plus /> Receive</Button>}
        </div>
      </div>

      {tab === "stock" && (
        <AnalyticsTable initialSort={{ key: "category", dir: "asc" }} rowTone="low"
          cols={[{ key: "code", label: "Code" }, { key: "name", label: "Material" }, { key: "category", label: "Category" }, { key: "spec", label: "GSM / BF" },
            { key: "store", label: "In store", type: "number" }, { key: "floor", label: "On floor (issued)", type: "number" }, { key: "total", label: "Total", type: "number" },
            { key: "unit", label: "Unit" }, { key: "reorder", label: "Reorder level", type: "number" }, { key: "lots", label: "Open lots", type: "number" }]}
          rows={materials.filter(match).map((m) => ({ code: String(m.material_code), name: String(m.material_name), category: materialCategoryLabels[String(m.category)],
            spec: m.gsm ? `${Number(m.gsm)}${m.bf ? ` / ${Number(m.bf)}` : ""}` : "", store: Number(m.store_stock), floor: Number(m.floor_stock), total: Number(m.total_stock),
            unit: String(m.unit_code ?? ""), reorder: m.reorder_level as number | null, lots: Number(m.open_lots), low: !!m.below_reorder }))} />
      )}

      {tab === "lots" && (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[1100px] text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">Reel / lot</th><th className="font-medium">Material</th><th className="font-medium">Supplier</th><th className="text-right font-medium">Received</th>
              {showRate && <th className="text-right font-medium">Rate</th>}<th className="text-right font-medium">Store</th><th className="text-right font-medium">Floor</th>
              <th className="text-right font-medium">Consumed</th><th className="text-right font-medium">Wasted</th><th className="px-3" /></tr></thead>
            <tbody>
              {(q ? lots.filter(match) : openLots).map((l) => (
                <tr key={l.id} className="border-b last:border-0">
                  <td className="px-3 py-2"><div className="font-medium">{String(l.lot_number)}</div><div className="text-xs text-muted-foreground">{String(l.received_date)}{l.gsm ? ` · ${Number(l.gsm)} GSM` : ""}{l.bf ? ` · ${Number(l.bf)} BF` : ""}{l.reel_size_mm ? ` · ${Number(l.reel_size_mm)} mm` : ""}</div></td>
                  <td>{String(l.material_code)}<div className="text-xs text-muted-foreground">{String(l.material_name)}</div></td>
                  <td className="text-xs">{String(l.supplier_name ?? "")}{l.invoice_number ? <div className="text-muted-foreground">Inv {String(l.invoice_number)}</div> : null}</td>
                  <td className="text-right tabular-nums">{fmtQty(l.received_quantity)} {String(l.unit_code ?? "")}</td>
                  {showRate && <td className="text-right tabular-nums">{l.rate === null ? "—" : `₹${Number(l.rate).toLocaleString("en-IN")}`}</td>}
                  <td className="text-right tabular-nums">{fmtQty(l.store_balance)}</td>
                  <td className="text-right tabular-nums">{fmtQty(l.floor_balance)}</td>
                  <td className="text-right tabular-nums">{fmtQty(l.consumed)}</td>
                  <td className="text-right tabular-nums">{fmtQty(l.wastage)}</td>
                  <td className="px-3 py-2 text-right">{canManage && <div className="flex justify-end gap-1">
                    {Number(l.store_balance) > 0 && <Button size="sm" variant="outline" onClick={() => open({ kind: "issue", lot: l })}>Issue</Button>}
                    <Button size="sm" variant="outline" onClick={() => open({ kind: "usage", lot: l })}>Usage</Button>
                    {Number(l.floor_balance) > 0 && <Button size="sm" variant="ghost" onClick={() => open({ kind: "return", lot: l })}>Return</Button>}
                    {canApprove && <Button size="sm" variant="ghost" onClick={() => open({ kind: "adjustment", lot: l })}>Adjust</Button>}
                  </div>}</td>
                </tr>
              ))}
              {(q ? lots.filter(match) : openLots).length === 0 && <tr><td colSpan={10} className="py-10 text-center text-muted-foreground">No reels or lots in stock. Use Receive to record a purchase.</td></tr>}
            </tbody>
          </table>
          {!q && lots.length > openLots.length && <p className="px-3 py-2 text-xs text-muted-foreground">{lots.length - openLots.length} fully used lot(s) hidden — search to find them.</p>}
        </div>
      )}

      {tab === "ledger" && (
        <AnalyticsTable initialSort={{ key: "at", dir: "desc" }}
          cols={[{ key: "at", label: "Date", type: "datetime" }, { key: "number", label: "Number" }, { key: "type", label: "Movement" }, { key: "bucket", label: "Where" },
            { key: "lot", label: "Reel / lot" }, { key: "material", label: "Material" }, { key: "qty", label: "Quantity", type: "number" }, { key: "job", label: "Job" },
            { key: "machine", label: "Machine" }, { key: "layer", label: "Layer" }, { key: "by", label: "By" }, { key: "reason", label: "Remarks" }]}
          rows={ledger.filter(match).map((t) => ({ at: String(t.txn_date), number: String(t.transaction_number), type: String(t.txn_type), bucket: String(t.bucket), lot: String(t.lot_number),
            material: String(t.material_code), qty: Number(t.quantity), job: (t.job_number as string) ?? "", machine: (t.machine_code as string) ?? "",
            layer: t.layer_position ? layerNames[Number(t.layer_position)] : "", by: String(t.created_by_name ?? ""), reason: (t.reason as string) ?? "" }))} />
      )}

      {tab === "items" && (
        <div className="space-y-2">
          {canManage && <Button variant="outline" onClick={() => open({ kind: "material" })}><Plus /> New material</Button>}
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Code</th><th className="font-medium">Name</th><th className="font-medium">Category</th><th className="font-medium">Spec</th><th className="font-medium">Status</th><th /></tr></thead>
              <tbody>{materials.filter(match).map((m) => (
                <tr key={m.id} className="border-b last:border-0">
                  <td className="px-3 py-2 font-medium">{String(m.material_code)}</td><td>{String(m.material_name)}</td><td>{materialCategoryLabels[String(m.category)]}</td>
                  <td className="text-xs">{[m.gsm && `${Number(m.gsm)} GSM`, m.bf && `${Number(m.bf)} BF`, m.paper_grade, m.reel_size_mm && `${Number(m.reel_size_mm)} mm`].filter(Boolean).join(" · ")}</td>
                  <td>{m.is_active ? <Badge variant="running">Active</Badge> : <Badge variant="outline">Inactive</Badge>}</td>
                  <td className="px-3 text-right">{canManage && <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => open({ kind: "receive", material: m })}>Receive</Button>
                    <Button size="sm" variant="ghost" onClick={() => open({ kind: "material", row: m })}>Edit</Button></div>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Purchase rates are visible to store and costing users only. Consumption entered here is what actual costing and paper wastage use — <Link href="/analytics/materials?tab=paper" className="underline">paper analysis</Link>.</p>

      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} title={title} fields={fields} successMessage="Saved"
        onSubmit={async (v) => {
          if (!dlg) return { ok: false };
          if (dlg.kind === "material") return saveMaterial(dlg.row?.id ?? null, { ...v, ...(v.is_active ? { is_active: v.is_active === "true" } : {}) });
          if (dlg.kind === "receive") return receiveMaterial({ ...v, client_request_id: req });
          const extra: Record<string, unknown> = { lot_id: dlg.lot.id, client_request_id: req };
          if (dlg.kind === "usage") {
            extra.from_store = v.from_store === "true";
            if (v.txn_date) extra.txn_date = `${v.txn_date}:00+05:30`;
            if (!Number(v.quantity) && !Number(v.wastage_quantity)) return { ok: false, error: "Enter the quantity consumed and / or wasted." };
          }
          const { from_store: _fs, txn_date: _td, ...rest } = v;
          return moveMaterial(dlg.kind, { ...rest, ...extra });
        }} />
    </div>
  );
}
