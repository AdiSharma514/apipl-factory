import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { KpiCard, NotAvailable, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { costGroupLabels, fmtInr, fmtQty } from "@/lib/analytics/meta";
import { fmtIst } from "@/lib/planning/time";
import { CostingActions } from "./costing-actions";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Job costing" };
type V = { id: string; cost_type: "estimated" | "actual"; version_no: number; is_current: boolean; status: string; quantity_basis: number; quantity_label: string;
  material_cost: number; conversion_cost: number; overhead_cost: number; other_cost: number; adjustment_cost: number; total_cost: number; cost_per_box: number | null;
  is_complete: boolean; missing_inputs: { head: string; message: string }[]; inputs: Record<string, unknown>; calculation_reason: string | null; calculated_at: string;
  calculated_by_name: string | null; finalised_at: string | null; finalise_remarks: string | null };
type D = { id: string; version_id: string; cost_head_id: string | null; cost_group: string; line_description: string; basis_quantity: number | null; basis_unit: string | null;
  rate: number | null; amount: number; source: string; layer_position: number | null; share_pct: number | null };
const sourceLabel: Record<string, string> = { rate_master: "Rate master", material_ledger: "Material ledger", expense_entry: "Approved expense", configured_rate: "Configured rate", adjustment: "Approved adjustment" };

export default async function JobCostingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["costing.view"]);
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: job }, { data: versions }, { data: heads }, { data: adjustments }, paper] = await Promise.all([
    supabase.from("v_job_costing").select("production_job_id, job_number, job_status, customer_name, product_code, product_name, planned_quantity").eq("production_job_id", id).maybeSingle(),
    allRows(supabase.from("job_costing_versions").select("*").eq("production_job_id", id).order("cost_type").order("version_no", { ascending: false }).order("id")),
    supabase.from("cost_heads").select("id, code, name, cost_group, sort_order").order("sort_order"),
    allRows(supabase.from("costing_adjustments").select("*, cost_head:cost_heads(name)").eq("production_job_id", id).order("requested_at", { ascending: false }).order("id")),
    supabase.rpc("paper_requirement_for_job", { p_job_id: id }),
  ]);
  if (!job) notFound();
  const p = paper.data as Record<string, unknown> | null;
  const vs = (versions ?? []) as V[];
  const est = vs.find((v) => v.cost_type === "estimated" && (sp.e ? v.id === sp.e : v.is_current));
  const act = vs.find((v) => v.cost_type === "actual" && (sp.a ? v.id === sp.a : v.is_current));
  const ids = [est?.id, act?.id].filter(Boolean) as string[];
  const { data: detailRows } = ids.length ? await allRows(supabase.from("job_costing_details").select("*").in("version_id", ids).order("created_at").order("id")) : { data: [] };
  const details = (detailRows ?? []) as D[];
  const headList = (heads ?? []) as { id: string; code: string; name: string; cost_group: string; sort_order: number }[];
  const headName = (hid: string | null) => headList.find((h) => h.id === hid)?.name ?? "Other";
  const byHead = new Map<string, { group: string; name: string; e: number; a: number }>();
  for (const d of details) {
    const k = `${d.cost_group}|${d.source === "adjustment" ? "adj" : d.cost_head_id}`;
    const cur = byHead.get(k) ?? { group: d.cost_group, name: d.source === "adjustment" ? `${headName(d.cost_head_id)} (adjustments)` : headName(d.cost_head_id), e: 0, a: 0 };
    if (d.version_id === est?.id) cur.e += Number(d.amount); else cur.a += Number(d.amount);
    byHead.set(k, cur);
  }
  const groups = ["raw_material", "conversion", "overhead", "other"];
  const per = (amt: number, v?: V) => (v && Number(v.quantity_basis) > 0 ? amt / Number(v.quantity_basis) : null);

  return (
    <div className="mx-auto max-w-[1500px]">
      <Link href="/costing" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Costing</Link>
      <PageHeader eyebrow="Job costing · confidential" title={`${job.job_number} · ${job.customer_name}`}
        description={`${job.product_name ?? job.product_code ?? "Custom sheet"}${p?.ply ? ` · ${String(p.ply)}-ply` : ""} · planned ${fmtQty(job.planned_quantity)} · job ${String(job.job_status).replace(/_/g, " ")}`}
        actions={<Link href={`/planning/jobs/${id}`} className="text-sm text-navy-800 hover:underline">Job history →</Link>} />
      <CostingActions jobId={id} canManage={ctx.can("costing.manage")} canApprove={ctx.can("costing.approve")} actualId={act?.is_current ? act.id : null}
        actualFinal={act?.status === "final"} actualComplete={act?.is_complete ?? false} heads={headList.map((h) => ({ value: h.id, label: h.name }))}
        adjustments={((adjustments ?? []) as (Record<string, unknown> & { id: string })[]).map((a) => ({ id: a.id, number: String(a.adjustment_number), head: (a.cost_head as { name: string } | null)?.name ?? "",
          amount: Number(a.amount), reason: String(a.reason), status: String(a.status), by: String(a.requested_by_name ?? ""), remarks: (a.decision_remarks as string) ?? "" }))} />

      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Estimated total" value={est ? fmtInr(est.total_cost, 0) : "Not calculated"} sub={est ? `v${est.version_no} · ${fmtQty(est.quantity_basis)} planned` : undefined} />
        <KpiCard label="Estimated / box" value={est ? fmtInr(est.cost_per_box, 3) : "—"} />
        <KpiCard label="Actual total" value={act ? fmtInr(act.total_cost, 0) : "Not calculated"} sub={act ? `v${act.version_no} · ${act.status === "final" ? "final" : "calculated"}${act.is_complete ? "" : " · incomplete"}` : undefined} tone={act && !act.is_complete ? "warn" : "neutral"} />
        <KpiCard label="Actual / accepted box" value={act ? (act.cost_per_box === null ? "No FG yet" : fmtInr(act.cost_per_box, 3)) : "—"} sub={act ? `${fmtQty(act.quantity_basis)} accepted (FG received)` : undefined} />
        <KpiCard label="Cost variance" value={est?.cost_per_box && act?.cost_per_box ? fmtInr((Number(act.cost_per_box) - Number(est.cost_per_box)) * Number(act.quantity_basis), 0) : "—"}
          tone={est?.cost_per_box && act?.cost_per_box ? (Number(act.cost_per_box) > Number(est.cost_per_box) ? "bad" : "good") : "neutral"} hint="(actual − estimate) per box × accepted quantity" />
        <KpiCard label="Variance %" value={est?.cost_per_box && act?.cost_per_box ? `${(((Number(act.cost_per_box) - Number(est.cost_per_box)) / Number(est.cost_per_box)) * 100).toFixed(2)}%` : "—"} />
      </div>

      {act && act.missing_inputs.length > 0 && (
        <div className="mb-4 rounded-lg border border-pending/40 bg-pending-bg px-4 py-3 text-sm">
          <div className="font-medium text-pending">Actual cost is incomplete — these inputs are missing (nothing was filled in from the estimate):</div>
          <ul className="mt-1 list-disc pl-5 text-foreground">{act.missing_inputs.map((m, i) => <li key={i}>{m.message}</li>)}</ul>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Cost breakup — estimated vs actual" className="xl:col-span-2" description="Per head; per-box figures use each version's own quantity (planned for estimate, accepted finished for actual)">
          {byHead.size === 0 ? <NotAvailable>No costing calculated yet.</NotAvailable> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 font-medium">Head</th><th className="text-right font-medium">Estimated</th><th className="text-right font-medium">Est. / box</th>
                  <th className="text-right font-medium">Actual</th><th className="text-right font-medium">Actual / box</th><th className="text-right font-medium">Variance / box</th></tr></thead>
                <tbody>
                  {groups.map((g) => {
                    const items = [...byHead.values()].filter((x) => x.group === g);
                    if (!items.length) return null;
                    const e = items.reduce((s, x) => s + x.e, 0), a = items.reduce((s, x) => s + x.a, 0);
                    const pe = per(e, est), pa = per(a, act);
                    return [
                      <tr key={g} className="border-b bg-muted/50 font-semibold"><td className="py-1.5">{costGroupLabels[g]}</td><td className="text-right tabular-nums">{fmtInr(e, 0)}</td><td className="text-right tabular-nums">{pe === null ? "—" : fmtInr(pe, 3)}</td>
                        <td className="text-right tabular-nums">{act ? fmtInr(a, 0) : "—"}</td><td className="text-right tabular-nums">{pa === null ? "—" : fmtInr(pa, 3)}</td>
                        <td className={`text-right tabular-nums ${pa !== null && pe !== null && pa > pe ? "text-breakdown" : ""}`}>{pa !== null && pe !== null ? fmtInr(pa - pe, 3) : "—"}</td></tr>,
                      ...items.map((x) => {
                        const xe = per(x.e, est), xa = per(x.a, act);
                        return (
                          <tr key={g + x.name} className="border-b last:border-0"><td className="py-1.5 pl-4">{x.name}</td><td className="text-right tabular-nums">{est ? fmtInr(x.e, 0) : "—"}</td><td className="text-right tabular-nums">{xe === null ? "—" : fmtInr(xe, 3)}</td>
                            <td className="text-right tabular-nums">{act ? fmtInr(x.a, 0) : "—"}</td><td className="text-right tabular-nums">{xa === null ? "—" : fmtInr(xa, 3)}</td>
                            <td className="text-right tabular-nums text-muted-foreground">{xa !== null && xe !== null ? fmtInr(xa - xe, 3) : "—"}</td></tr>
                        );
                      }),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        <div className="space-y-4">
          <Panel title="Paper requirement per box" description="From the box formula and layer GSM (used by the estimate)">
            {!p?.available ? <NotAvailable>{String(p?.reason ?? "Not available")}</NotAvailable> : (
              <div className="text-sm">
                <div className="mb-2 grid grid-cols-2 gap-1 text-xs"><span className="text-muted-foreground">Sheet</span><span>{String(p.deckle_mm)} × {String(p.cut_mm)} mm</span>
                  <span className="text-muted-foreground">Board GSM</span><span>{String(p.board_gsm)}</span><span className="text-muted-foreground">Paper / box</span><span>{Number(p.kg_per_box).toFixed(4)} kg</span>
                  <span className="text-muted-foreground">Expected wastage</span><span>{String(p.wastage_pct)}%</span></div>
                <ul className="divide-y text-xs">{(p.layers as { position: number; name: string; gsm: number; bf: number | null; take_up: number; kg_per_box: number }[]).map((l) => (
                  <li key={l.position} className="flex justify-between py-1"><span>{l.name} · {l.gsm} GSM{l.bf ? ` / ${l.bf} BF` : ""}{l.take_up !== 1 ? ` × ${l.take_up}` : ""}</span><span className="tabular-nums">{Number(l.kg_per_box).toFixed(4)} kg</span></li>))}</ul>
              </div>
            )}
          </Panel>
          <Panel title="Versions" description="Every calculation is kept. Click to view an older version.">
            <ul className="space-y-1 text-sm">
              {vs.map((v) => (
                <li key={v.id}>
                  <Link href={`/costing/jobs/${id}?${v.cost_type === "estimated" ? `e=${v.id}${act ? `&a=${act.id}` : ""}` : `a=${v.id}${est ? `&e=${est.id}` : ""}`}`}
                    className={`flex items-center justify-between rounded px-2 py-1 hover:bg-accent ${v.id === est?.id || v.id === act?.id ? "bg-accent" : ""}`}>
                    <span>{v.cost_type === "estimated" ? "Estimate" : "Actual"} v{v.version_no} {v.is_current && <Badge variant="running">current</Badge>} {v.status === "final" && <Badge variant="navy">final</Badge>}
                      <span className="block text-xs text-muted-foreground">{fmtIst(v.calculated_at)} · {v.calculated_by_name}{v.calculation_reason ? ` · ${v.calculation_reason}` : ""}</span></span>
                    <span className="tabular-nums">{fmtInr(v.total_cost, 0)}</span>
                  </Link>
                </li>
              ))}
              {vs.length === 0 && <li className="text-muted-foreground">None yet.</li>}
            </ul>
          </Panel>
        </div>
      </div>

      {[est, act].filter(Boolean).map((v) => (
        <Panel key={v!.id} className="mt-4" title={`${v!.cost_type === "estimated" ? "Estimate" : "Actual"} v${v!.version_no} — calculation lines`}
          description={`${v!.quantity_label}: ${fmtQty(v!.quantity_basis)} · rates as on ${String((v!.inputs as { rate_date?: string }).rate_date ?? "")}${v!.finalise_remarks ? ` · finalised: ${v!.finalise_remarks}` : ""}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 font-medium">Head</th><th className="font-medium">Line</th><th className="text-right font-medium">Basis</th>
                <th className="text-right font-medium">Rate</th><th className="text-right font-medium">Amount</th><th className="pl-4 font-medium">Source</th></tr></thead>
              <tbody>{details.filter((d) => d.version_id === v!.id).map((d) => (
                <tr key={d.id} className="border-b last:border-0"><td className="py-1.5">{headName(d.cost_head_id)}</td><td className="text-xs">{d.line_description}</td>
                  <td className="text-right tabular-nums">{d.basis_quantity === null ? "" : `${fmtQty(d.basis_quantity)} ${d.basis_unit ?? ""}`}</td>
                  <td className="text-right tabular-nums">{d.rate === null ? "" : fmtInr(d.rate, 3)}</td><td className="text-right tabular-nums">{fmtInr(d.amount)}</td>
                  <td className="pl-4 text-xs text-muted-foreground">{sourceLabel[d.source] ?? d.source}{d.share_pct !== null && d.source === "expense_entry" ? ` · ${Number(d.share_pct).toFixed(1)}% share` : ""}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Panel>
      ))}
    </div>
  );
}
