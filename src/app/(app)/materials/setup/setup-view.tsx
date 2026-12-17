"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchInput } from "@/components/data-table/toolbar";
import { ActiveBadge } from "@/components/ui/status-badge";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { materialCategoryLabels } from "@/lib/analytics/meta";
import { qty, todayIst } from "@/lib/purchase/meta";
import { receiveMaterial, saveMaterial } from "../../analytics/actions";
import { saveMaterialCategory, saveRmLocation } from "../../purchase/actions";

type R = Record<string, unknown> & { id: string };
type Opt = { value: string; label: string };
type Dlg = { kind: "material"; row?: R; category: R } | { kind: "category"; row?: R } | { kind: "location"; row?: R } | { kind: "opening"; material: R };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const yesNo = [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }];

export function SetupView({ tab, materials, categories, locations, units, suppliers }: { tab: string; materials: R[]; categories: R[]; locations: R[]; units: Opt[]; suppliers: Opt[] }) {
  const [q, setQ] = useState("");
  const [newCat, setNewCat] = useState(String(categories[0]?.id ?? ""));
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [req, setReq] = useState(uid());
  const locOpts = locations.filter((l) => l.is_active).map((l) => ({ value: l.id, label: `${l.location_code} — ${l.location_name}` }));

  let title = "", fields: FormField[] = [];
  if (dlg?.kind === "material") {
    const r = dlg.row, c = dlg.category, paper = !!c.is_paper, attrs = (c.attribute_keys as string[]) ?? [];
    const av = (r?.attributes ?? {}) as Record<string, unknown>;
    title = r ? `Edit ${r.material_code}` : `New ${String(c.name).toLowerCase()} material`;
    fields = [
      ...(r ? [] : [{ name: "material_code", label: "Code", type: "text" as const, required: true, help: paper ? "e.g. KP-180-20 (capitals, digits, - / .)" : "e.g. INK-BLUE, WIRE-18" }]),
      { name: "material_name", label: "Name", type: "text", required: true, defaultValue: s(r?.material_name) },
      { name: "unit_id", label: "Unit", type: "select", options: units, defaultValue: s(r?.unit_id ?? c.default_unit_id) },
      ...(paper ? [{ name: "gsm", label: "GSM", type: "number" as const, required: true, defaultValue: s(r?.gsm) }, { name: "bf", label: "BF", type: "number" as const, defaultValue: s(r?.bf) },
        { name: "paper_grade", label: "Paper grade", type: "text" as const, defaultValue: s(r?.paper_grade) }] : []),
      ...attrs.map((k) => ({ name: `attr_${k}`, label: k.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase()), type: "text" as const, defaultValue: s(av[k]) })),
      { name: "reorder_level", label: "Minimum stock (low-stock alert below this)", type: "number", min: 0, defaultValue: s(r?.reorder_level) },
      { name: "description", label: "Description", type: "text", defaultValue: s(r?.description) },
      ...(r ? [{ name: "is_active", label: "Status", type: "select" as const, options: yesNo, defaultValue: String(r.is_active) }] : []),
    ];
  } else if (dlg?.kind === "category") {
    const r = dlg.row;
    title = r ? `Edit category ${r.name}` : "New material category";
    fields = [
      { name: "name", label: "Name", type: "text", required: true, defaultValue: s(r?.name), help: "e.g. Packing tape, Pallets, Lamination film" },
      { name: "attribute_keys", label: "Extra fields (comma separated)", type: "text", defaultValue: ((r?.attribute_keys as string[]) ?? []).join(", "), help: "e.g. shade, brand — shown on materials of this category" },
      { name: "default_unit_id", label: "Default unit", type: "select", options: units, defaultValue: s(r?.default_unit_id) },
      ...(r ? [{ name: "is_active", label: "Status", type: "select" as const, options: yesNo, defaultValue: String(r.is_active) }] : []),
    ];
  } else if (dlg?.kind === "location") {
    const r = dlg.row;
    title = r ? `Edit ${r.location_code}` : "New store location";
    fields = [
      ...(r ? [] : [{ name: "location_code", label: "Code", type: "text" as const, required: true, help: "e.g. GODOWN-2, RACK-A" }]),
      { name: "location_name", label: "Name", type: "text", required: true, defaultValue: s(r?.location_name) },
      ...(r ? [{ name: "is_active", label: "Status", type: "select" as const, options: yesNo, defaultValue: String(r.is_active) }] : []),
    ];
  } else if (dlg?.kind === "opening") {
    const m = dlg.material, paper = !!m.is_paper;
    title = `Opening stock — ${m.material_code}`;
    fields = [
      { name: "lot_number", label: paper ? "Reel ID (blank = next RL number)" : "Lot number (blank = automatic)", type: "text" },
      { name: "quantity", label: paper ? "Net weight kg" : "Quantity", type: "number", required: true, min: 0.001 },
      { name: "rate", label: "Rate per unit (₹)", type: "number", required: true, min: 0 },
      { name: "storage_location_id", label: "Location", type: "select", options: locOpts },
      { name: "supplier_id", label: "Supplier", type: "select", options: suppliers },
      ...(paper ? [{ name: "supplier_reel_number", label: "Mill reel number", type: "text" as const }, { name: "reel_size_mm", label: "Width mm", type: "number" as const, required: true, defaultValue: s(m.reel_size_mm) },
        { name: "gsm", label: "GSM", type: "number" as const, defaultValue: s(m.gsm) }, { name: "bf", label: "BF", type: "number" as const, defaultValue: s(m.bf) }]
        : [{ name: "batch_number", label: "Batch", type: "text" as const }]),
      { name: "received_date", label: "Received on", type: "date", defaultValue: todayIst() },
    ];
  }

  async function submit(v: Record<string, string>) {
    if (!dlg) return { ok: false };
    const active = v.is_active ? { is_active: v.is_active === "true" } : {};
    if (dlg.kind === "material") {
      const attributes = Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("attr_")).map(([k, x]) => [k.slice(5), x]));
      const rest = Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("attr_")));
      return saveMaterial(dlg.row?.id ?? null, { ...rest, ...active, category_id: dlg.category.id, attributes });
    }
    if (dlg.kind === "category") return saveMaterialCategory(dlg.row?.id ?? null, { ...v, ...active, attribute_keys: v.attribute_keys.split(",").map((x) => x.trim()).filter(Boolean) });
    if (dlg.kind === "location") return saveRmLocation(dlg.row?.id ?? null, { ...v, ...active });
    const sup = suppliers.find((x) => x.value === v.supplier_id);
    return receiveMaterial({ ...v, material_id: dlg.material.id, supplier_name: sup?.label ?? "", remarks: "Opening stock", client_request_id: req });
  }

  const catOf = (m: R) => categories.find((c) => c.id === m.category_id) ?? categories[0];
  return (
    <div className="space-y-3">
      {tab === "materials" && <>
        <div className="flex flex-wrap items-center gap-2"><SearchInput value={q} onChange={setQ} /><span className="flex-1" />
          <NativeSelect value={newCat} onChange={(e) => setNewCat(e.target.value)} className="w-52" aria-label="Category for new material">{categories.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{String(c.name)}</option>)}</NativeSelect>
          <Button onClick={() => setDlg({ kind: "material", category: categories.find((c) => c.id === newCat)! })}><Plus /> New material</Button></div>
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1000px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Code</th><th className="font-medium">Name</th><th className="font-medium">Category</th><th className="font-medium">Spec / details</th>
            <th className="text-right font-medium">Minimum</th><th className="text-right font-medium">Stock</th><th className="font-medium">Status</th><th className="px-3" /></tr></thead>
          <tbody>{materials.filter((m) => !q || [m.material_code, m.material_name, m.category_name].some((x) => String(x).toLowerCase().includes(q.toLowerCase()))).map((m) => (
            <tr key={m.id} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{String(m.material_code)}</td><td>{String(m.material_name)}</td>
              <td className="text-xs">{String(m.category_name ?? materialCategoryLabels[String(m.category)])}</td>
              <td className="text-xs">{[m.gsm && `${Number(m.gsm)} GSM`, m.bf && `${Number(m.bf)} BF`, m.paper_grade, ...Object.entries((m.attributes ?? {}) as Record<string, unknown>).filter(([, x]) => x).map(([k, x]) => `${k.replace(/_/g, " ")}: ${String(x)}`)].filter(Boolean).join(" · ")}</td>
              <td className="text-right tabular-nums">{m.reorder_level !== null ? qty(m.reorder_level, m.unit_code) : "—"}</td><td className="text-right tabular-nums">{qty(m.stock_qty, m.unit_code)}</td>
              <td><ActiveBadge active={!!m.is_active} /></td>
              <td className="px-3 text-right whitespace-nowrap"><Button size="sm" variant="ghost" onClick={() => { setReq(uid()); setDlg({ kind: "opening", material: m }); }}>Opening stock</Button>
                <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "material", row: m, category: catOf(m) })}>Edit</Button></td></tr>))}
            {!materials.length && <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">No materials yet.</td></tr>}</tbody></table></div>
      </>}
      {tab === "categories" && <>
        <Button onClick={() => setDlg({ kind: "category" })}><Plus /> New category</Button>
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Category</th><th className="font-medium">Type</th><th className="font-medium">Extra fields</th><th className="font-medium">Status</th><th className="px-3" /></tr></thead>
          <tbody>{categories.map((c) => (
            <tr key={c.id} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{String(c.name)}</td><td className="text-xs">{c.is_paper ? "Paper — tracked reel by reel" : "Consumable — tracked by lot / batch"}</td>
              <td className="text-xs">{((c.attribute_keys as string[]) ?? []).join(", ") || "—"}</td><td><ActiveBadge active={!!c.is_active} /></td>
              <td className="px-3 text-right"><Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "category", row: c })}>Edit</Button></td></tr>))}</tbody></table></div>
      </>}
      {tab === "locations" && <>
        <Button onClick={() => setDlg({ kind: "location" })}><Plus /> New location</Button>
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Code</th><th className="font-medium">Name</th><th className="font-medium">Status</th><th className="px-3" /></tr></thead>
          <tbody>{locations.map((l) => (
            <tr key={l.id} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{String(l.location_code)}</td><td>{String(l.location_name)}</td><td><ActiveBadge active={!!l.is_active} /></td>
              <td className="px-3 text-right"><Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "location", row: l })}>Edit</Button></td></tr>))}</tbody></table></div>
      </>}
      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} title={title} fields={fields} successMessage="Saved" onSubmit={submit} />
    </div>
  );
}
