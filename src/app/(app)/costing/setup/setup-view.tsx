"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { LinkTabs, Note } from "@/components/analytics/ui";
import { costGroupLabels, costMethodLabels, materialCategoryLabels } from "@/lib/analytics/meta";
import { saveCostHead, saveCostRate, saveCostingFormula } from "../../analytics/actions";

type R = Record<string, unknown> & { id: string };
type Opt = { value: string; label: string };
const fmtD = (d: unknown) => (d ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(`${String(d)}T12:00:00+05:30`)) : "");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const ptypes = ["box", "sheet", "tray", "top", "bottom"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const term = (l: unknown, w: unknown, h: unknown, k: unknown) =>
  [[l, "L"], [w, "W"], [h, "H"]].filter(([c]) => Number(c)).map(([c, x]) => `${Number(c) === 1 ? "" : Number(c)}${x}`).join(" + ") + (Number(k) ? ` + ${Number(k)}` : "") || "0";

export function SetupView({ tab, canManage, heads, rates, formulas, processes, machines }: {
  tab: string; canManage: boolean; heads: R[]; rates: R[]; formulas: R[]; processes: Opt[]; machines: Opt[];
}) {
  const [dlg, setDlg] = useState<null | { kind: "head"; row?: R } | { kind: "rate"; head?: R } | { kind: "formula"; ptype?: string }>(null);
  const [showOld, setShowOld] = useState(false);
  const headName = (id: unknown) => heads.find((h) => h.id === id)?.name as string;
  const procName = (id: unknown) => processes.find((p) => p.value === id)?.label;

  let fields: FormField[] = [];
  if (dlg?.kind === "head") {
    const r = dlg.row;
    fields = [
      ...(r ? [] : [{ name: "code", label: "Code", type: "text" as const, required: true, help: "Capitals, digits, underscore (e.g. CARTAGE)" }]),
      { name: "name", label: "Name", type: "text", required: true, defaultValue: String(r?.name ?? "") },
      { name: "cost_group", label: "Group", type: "select", required: true, options: Object.entries(costGroupLabels).map(([value, label]) => ({ value, label })), defaultValue: String(r?.cost_group ?? "") },
      { name: "method", label: "Calculation method", type: "select", required: true, options: Object.entries(costMethodLabels).map(([value, label]) => ({ value, label })), defaultValue: String(r?.method ?? "") },
      { name: "process_id", label: "Applies only to jobs through process", type: "select", options: processes, defaultValue: String(r?.process_id ?? "") },
      { name: "material_category", label: "Material category (for 'material consumed')", type: "select", options: Object.entries(materialCategoryLabels).map(([value, label]) => ({ value, label })),
        defaultValue: Array.isArray(r?.material_categories) ? String((r!.material_categories as string[])[0] ?? "") : "" },
      { name: "rate_unit", label: "Rate unit (shown on rates)", type: "text", defaultValue: String(r?.rate_unit ?? "") },
      { name: "is_required", label: "Report as missing when no rate / input", type: "select", options: [{ value: "true", label: "Yes" }, { value: "false", label: "No (optional head)" }], defaultValue: r ? String(r.is_required) : "true" },
      { name: "sort_order", label: "Order", type: "number", defaultValue: String(r?.sort_order ?? "500") },
      ...(r ? [{ name: "is_active", label: "Active", type: "select" as const, options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }], defaultValue: String(r.is_active) }] : []),
    ];
  } else if (dlg?.kind === "rate") {
    fields = [
      { name: "cost_head_id", label: "Cost head", type: "select", required: true, options: heads.filter((h) => h.is_active).map((h) => ({ value: h.id, label: `${h.name} (${h.rate_unit ?? ""})` })), defaultValue: dlg.head?.id ?? "" },
      { name: "rate", label: "Rate (₹ per unit of the head, or % for percent heads)", type: "number", required: true, min: 0 },
      { name: "effective_from", label: "Effective from", type: "date", required: true, defaultValue: today() },
      { name: "gsm", label: "Only for GSM (kraft rates)", type: "number" },
      { name: "bf", label: "Only for BF (kraft rates)", type: "number" },
      { name: "process_id", label: "Only for process", type: "select", options: processes },
      { name: "machine_id", label: "Only for machine", type: "select", options: machines },
      { name: "ply", label: "Only for ply", type: "select", options: [{ value: "3", label: "3-ply" }, { value: "5", label: "5-ply" }, { value: "7", label: "7-ply" }] },
      { name: "product_type", label: "Only for product type", type: "select", options: ptypes },
      { name: "remarks", label: "Remarks (e.g. quotation / invoice)", type: "text" },
    ];
  } else if (dlg?.kind === "formula") {
    const cur = formulas.find((f) => f.product_type === dlg.ptype);
    const d = (k: string) => String(cur?.[k] ?? "0");
    fields = [
      { name: "product_type", label: "Product type", type: "select", required: true, options: ptypes, defaultValue: dlg.ptype ?? "" },
      { name: "effective_from", label: "Effective from", type: "date", required: true, defaultValue: today() },
      { name: "deckle_l", label: "Deckle = ×L", type: "number", defaultValue: d("deckle_l") }, { name: "deckle_w", label: "+ ×W", type: "number", defaultValue: d("deckle_w") },
      { name: "deckle_h", label: "+ ×H", type: "number", defaultValue: d("deckle_h") }, { name: "deckle_k", label: "+ mm", type: "number", defaultValue: d("deckle_k") },
      { name: "cut_l", label: "Cut length = ×L", type: "number", defaultValue: d("cut_l") }, { name: "cut_w", label: "+ ×W", type: "number", defaultValue: d("cut_w") },
      { name: "cut_h", label: "+ ×H", type: "number", defaultValue: d("cut_h") }, { name: "cut_k", label: "+ mm", type: "number", defaultValue: d("cut_k") },
      { name: "wastage_pct", label: "Expected wastage %", type: "number", min: 0, max: 100, defaultValue: d("wastage_pct") },
      { name: "description", label: "Description", type: "text", defaultValue: String(cur?.description ?? "") },
    ];
  }
  const shownRates = showOld ? rates : rates.filter((r) => r.is_current || String(r.effective_from) > today());

  return (
    <div className="space-y-4">
      <LinkTabs tabs={[{ id: "rates", label: "Rates" }, { id: "heads", label: "Cost heads" }, { id: "formulas", label: "Paper formulas" }]} active={tab} hrefFor={(id) => `/costing/setup?tab=${id}`} />

      {tab === "rates" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {canManage && <Button onClick={() => setDlg({ kind: "rate" })}><Plus /> New rate</Button>}
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show rate history</label>
          </div>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[880px] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Head</th><th className="font-medium">Applies to</th><th className="text-right font-medium">Rate</th>
                <th className="font-medium">From</th><th className="font-medium">To</th><th className="font-medium">Entered by</th><th className="font-medium">Remarks</th></tr></thead>
              <tbody>
                {shownRates.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="px-3 py-2 font-medium">{String(r.head_name)} {r.is_current ? <Badge variant="running">current</Badge> : String(r.effective_from) > today() ? <Badge variant="maintenance">future</Badge> : <Badge variant="outline">history</Badge>}</td>
                    <td className="text-xs">{[r.gsm && `${Number(r.gsm)} GSM`, r.bf && `${Number(r.bf)} BF`, r.process_name, r.machine_code, r.ply && `${r.ply}-ply`, r.product_type].filter(Boolean).join(" · ") || "All jobs"}</td>
                    <td className="text-right tabular-nums">{String(r.rate_unit ?? "").startsWith("%") ? `${Number(r.rate)}%` : `₹${Number(r.rate).toLocaleString("en-IN", { maximumFractionDigits: 4 })}`} <span className="text-xs text-muted-foreground">{String(r.rate_unit ?? "").replace("₹", "")}</span></td>
                    <td>{fmtD(r.effective_from)}</td><td>{fmtD(r.effective_to) || "—"}</td><td className="text-xs">{String(r.created_by_name ?? "")}</td><td className="text-xs text-muted-foreground">{String(r.remarks ?? "")}</td>
                  </tr>
                ))}
                {shownRates.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">No rates yet. Estimated costing needs rates; actual costing uses reel purchase rates, configured conversion rates and approved expenses.</td></tr>}
              </tbody>
            </table>
          </div>
          <Note>The most specific matching rate is used (machine › process › GSM › BF › ply › product type). A new rate closes the previous one for the same scope the day before it starts.</Note>
        </div>
      )}

      {tab === "heads" && (
        <div className="space-y-2">
          {canManage && <Button onClick={() => setDlg({ kind: "head" })}><Plus /> New cost head</Button>}
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[880px] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Head</th><th className="font-medium">Group</th><th className="font-medium">Method</th><th className="font-medium">Applies to</th><th className="font-medium">Required</th><th /></tr></thead>
              <tbody>{heads.map((h) => (
                <tr key={h.id} className="border-b align-top last:border-0">
                  <td className="px-3 py-2"><div className="font-medium">{String(h.name)} {!h.is_active && <Badge variant="outline">inactive</Badge>}</div><div className="text-xs text-muted-foreground">{String(h.code)}{h.description ? ` · ${h.description}` : ""}</div></td>
                  <td>{costGroupLabels[String(h.cost_group)]}</td><td className="text-xs">{costMethodLabels[String(h.method)]}</td>
                  <td className="text-xs">{procName(h.process_id) ?? "All jobs"}{Array.isArray(h.material_categories) && h.material_categories.length ? ` · ${(h.material_categories as string[]).map((c) => materialCategoryLabels[c]).join(", ")}` : ""}</td>
                  <td>{h.is_required ? "Yes" : "Optional"}</td>
                  <td className="px-3 text-right">{canManage && <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "rate", head: h })}>Rate</Button><Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "head", row: h })}>Edit</Button></div>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "formulas" && (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Product type</th><th className="font-medium">Deckle (mm)</th><th className="font-medium">Cut length (mm)</th><th className="text-right font-medium">Wastage</th><th className="font-medium">From</th><th /></tr></thead>
              <tbody>{formulas.map((f, i) => {
                const current = formulas.findIndex((x) => x.product_type === f.product_type && String(x.effective_from) <= today()) === i;
                return (
                  <tr key={f.id} className="border-b last:border-0">
                    <td className="px-3 py-2 font-medium capitalize">{String(f.product_type)} {current ? <Badge variant="running">current</Badge> : <Badge variant="outline">{String(f.effective_from) > today() ? "future" : "history"}</Badge>}<div className="text-xs font-normal text-muted-foreground">{String(f.description ?? "")}</div></td>
                    <td className="font-mono text-xs">{term(f.deckle_l, f.deckle_w, f.deckle_h, f.deckle_k)}</td><td className="font-mono text-xs">{term(f.cut_l, f.cut_w, f.cut_h, f.cut_k)}</td>
                    <td className="text-right">{Number(f.wastage_pct)}%</td><td>{fmtD(f.effective_from)}</td>
                    <td className="px-3 text-right">{canManage && current && <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "formula", ptype: String(f.product_type) })}>New version</Button>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <Note>Paper per box per layer = deckle × cut length × GSM × take-up (flute factors from Settings) ÷ 1,000,000 kg. Used for estimates and the theoretical paper in wastage analysis.</Note>
        </div>
      )}

      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} fields={fields} successMessage="Saved"
        title={dlg?.kind === "head" ? (dlg.row ? `Edit ${dlg.row.name}` : "New cost head") : dlg?.kind === "rate" ? `New rate${dlg.head ? ` — ${headName(dlg.head.id)}` : ""}` : "New paper formula version"}
        description={dlg?.kind === "rate" ? "Adds a rate from the chosen date. Older rates and calculated costs are not changed." : dlg?.kind === "formula" ? "Adds a formula version from the chosen date." : undefined}
        onSubmit={async (v) => {
          if (dlg?.kind === "head") {
            const { material_category, ...rest } = v;
            const existing = Array.isArray(dlg.row?.material_categories) ? (dlg.row!.material_categories as string[]) : [];
            const cats = material_category ? (existing[0] === material_category ? existing : [material_category]) : [];
            return saveCostHead(dlg.row?.id ?? null, { ...rest, material_categories: cats, is_required: v.is_required !== "false",
              ...(v.is_active ? { is_active: v.is_active === "true" } : {}), process_id: v.process_id || null, sort_order: v.sort_order ? Number(v.sort_order) : null });
          }
          if (dlg?.kind === "rate") return saveCostRate(v);
          return saveCostingFormula(v);
        }} />
    </div>
  );
}
