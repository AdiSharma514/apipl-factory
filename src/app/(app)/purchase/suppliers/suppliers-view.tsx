"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchInput } from "@/components/data-table/toolbar";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { ActiveBadge } from "@/components/ui/status-badge";
import { KpiCard } from "@/components/analytics/ui";
import { indianStates, inr, istDate, paymentModes, todayIst } from "@/lib/purchase/meta";
import { recordSupplierPayment, saveSupplier } from "../actions";

type R = Record<string, unknown> & { id: string };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const stateOpts = indianStates.map((s) => ({ value: s, label: s }));

export function supplierFields(r?: R): FormField[] {
  const s = (k: string) => (r?.[k] === null || r?.[k] === undefined ? "" : String(r[k]));
  return [
    { name: "supplier_name", label: "Supplier name", type: "text", required: true, defaultValue: s("supplier_name") },
    { name: "contact_person", label: "Contact person", type: "text", defaultValue: s("contact_person") },
    { name: "mobile", label: "Mobile", type: "text", defaultValue: s("mobile"), help: "10 digits" },
    { name: "email", label: "Email", type: "text", defaultValue: s("email") },
    { name: "address", label: "Address", type: "textarea", defaultValue: s("address") },
    { name: "state", label: "State", type: "select", options: stateOpts, defaultValue: s("state"), help: "Same state as the factory → CGST + SGST; other state → IGST" },
    { name: "city", label: "City", type: "text", defaultValue: s("city") },
    { name: "gstin", label: "GSTIN", type: "text", defaultValue: s("gstin"), help: "15 characters, e.g. 08AAACA1234A1Z5" },
    { name: "pan", label: "PAN", type: "text", defaultValue: s("pan"), help: "Taken from the GSTIN if left blank" },
    { name: "supplier_category", label: "Supplier category", type: "text", defaultValue: s("supplier_category"), help: "e.g. Kraft paper, Ink, Consumables" },
    { name: "payment_terms", label: "Payment terms", type: "text", defaultValue: s("payment_terms") },
    { name: "credit_days", label: "Credit period (days)", type: "number", min: 0, max: 365, defaultValue: s("credit_days") },
    ...(r ? [{ name: "is_active", label: "Status", type: "select" as const, options: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }], defaultValue: String(r.is_active) }] : []),
    { name: "remarks", label: "Remarks", type: "textarea", defaultValue: s("remarks") },
  ];
}

export function SuppliersView({ rows, canManage }: { rows: R[]; canManage: boolean }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [status, setStatus] = useState("active");
  const [edit, setEdit] = useState<{ row?: R } | null>(null);
  const [pay, setPay] = useState<R | null>(null);
  const [req, setReq] = useState(uid());
  const cats = useMemo(() => [...new Set(rows.map((r) => String(r.supplier_category ?? "")).filter(Boolean))].sort(), [rows]);
  const list = rows.filter((r) => (status === "" || String(r.is_active) === String(status === "active")) && (!cat || r.supplier_category === cat)
    && (!q || [r.supplier_code, r.supplier_name, r.gstin, r.city, r.contact_person, r.mobile].some((v) => String(v ?? "").toLowerCase().includes(q.toLowerCase()))));
  const total = (k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Active suppliers" value={rows.filter((r) => r.is_active).length} />
        <KpiCard label="Open PO value" value={inr(total("open_po_value"), 0)} />
        <KpiCard label="Purchases (accepted, incl. GST)" value={inr(total("purchase_value"), 0)} />
        <KpiCard label="Outstanding" value={inr(total("outstanding_amount"), 0)} tone={total("outstanding_amount") > 0 ? "warn" : "good"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} />
        <NativeSelect value={cat} onChange={(e) => setCat(e.target.value)} className="w-48"><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</NativeSelect>
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-36"><option value="active">Active</option><option value="inactive">Inactive</option><option value="">All</option></NativeSelect>
        <div className="flex-1" />
        {canManage && <Button onClick={() => setEdit({})}><Plus /> New supplier</Button>}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1050px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-3 py-2 font-medium">Code</th><th className="font-medium">Supplier</th><th className="font-medium">Contact</th><th className="font-medium">GSTIN</th>
            <th className="font-medium">Category</th><th className="text-right font-medium">Open POs</th><th className="text-right font-medium">Purchases</th>
            <th className="text-right font-medium">Outstanding</th><th className="font-medium">Last purchase</th><th className="font-medium">Status</th><th className="px-3" /></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id} className="border-b last:border-0">
                <td className="px-3 py-2 font-medium"><Link href={`/purchase/suppliers/${r.id}`} className="text-primary hover:underline">{String(r.supplier_code)}</Link></td>
                <td>{String(r.supplier_name)}<div className="text-xs text-muted-foreground">{[r.city, r.state].filter(Boolean).join(", ")}</div></td>
                <td className="text-xs">{String(r.contact_person ?? "")}<div className="text-muted-foreground">{String(r.mobile ?? "")}</div></td>
                <td className="font-mono text-xs">{String(r.gstin ?? "—")}</td>
                <td className="text-xs">{String(r.supplier_category ?? "")}</td>
                <td className="text-right tabular-nums">{inr(r.open_po_value, 0)}</td>
                <td className="text-right tabular-nums">{inr(r.purchase_value, 0)}</td>
                <td className="text-right font-medium tabular-nums">{inr(r.outstanding_amount, 0)}</td>
                <td className="text-xs">{r.last_purchase_date ? istDate(r.last_purchase_date) : "—"}</td>
                <td><ActiveBadge active={!!r.is_active} /></td>
                <td className="px-3 text-right">{canManage && <div className="flex justify-end gap-1">
                  <Button size="sm" variant="ghost" onClick={() => { setReq(uid()); setPay(r); }}>Payment</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEdit({ row: r })}>Edit</Button></div>}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={11} className="py-10 text-center text-muted-foreground">{rows.length ? "No supplier matches the filters." : "No suppliers yet. Add your paper mills and consumable suppliers."}</td></tr>}
          </tbody>
        </table>
      </div>

      <FormDialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={edit?.row ? `Edit ${edit.row.supplier_code}` : "New supplier"}
        fields={supplierFields(edit?.row)} successMessage="Supplier saved"
        onSubmit={(v) => saveSupplier(edit?.row?.id ?? null, { ...v, ...(v.is_active ? { is_active: v.is_active === "true" } : {}) })} />
      <FormDialog open={!!pay} onOpenChange={(o) => !o && setPay(null)} title={`Payment to ${String(pay?.supplier_name ?? "")}`}
        description={pay ? `Outstanding ${inr(pay.outstanding_amount)}` : undefined} successMessage="Payment recorded"
        fields={[{ name: "amount", label: "Amount (₹)", type: "number", required: true, min: 0.01 }, { name: "payment_date", label: "Date", type: "date", defaultValue: todayIst() },
          { name: "mode", label: "Mode", type: "select", options: paymentModes, defaultValue: "bank_transfer" }, { name: "reference", label: "UTR / cheque number", type: "text" },
          { name: "remarks", label: "Remarks", type: "text" }]}
        onSubmit={(v) => recordSupplierPayment({ ...v, supplier_id: pay?.id, client_request_id: req })} />
    </div>
  );
}
