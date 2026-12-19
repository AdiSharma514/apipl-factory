import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { KpiCard, Panel } from "@/components/analytics/ui";
import { HBars, LineChart } from "@/components/analytics/charts";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, qty, todayIst } from "@/lib/purchase/meta";
import { pctText, resultMeta, stageLabel } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Quality dashboard" };
type R = Record<string, unknown>;
const monthLabel = (k: string) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(`${k}-15T12:00:00+05:30`));

export default async function QualityDashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const sp = await searchParams;
  const to = sp.to || todayIst();
  const from = sp.from || `${to.slice(0, 7)}-01`;
  const supabase = await createClient();
  await supabase.rpc("run_quality_alerts"); // daily reminders (CAPA due / overdue, complaint closure); sent once a day
  const filt = { customer_id: sp.customer || null, product_id: sp.product || null, machine_id: sp.machine || null };
  const [{ data: d }, { data: custs }, { data: prods }, { data: machines }, { data: pendingFg }, { data: approvals }, { data: recent }] = await Promise.all([
    supabase.rpc("quality_dashboard", { p_from: from, p_to: to, p: filt }),
    supabase.from("customers").select("id, customer_name").order("customer_name").limit(2000),
    supabase.from("products").select("id, product_name").eq("is_active", true).order("product_name").limit(3000),
    supabase.from("machines").select("id, machine_name").eq("is_active", true).order("machine_name"),
    supabase.from("v_fg_receipts").select("id, receipt_number, job_number, customer_name, product_name, receivable_quantity, created_at").eq("receipt_status", "pending_approval").order("created_at").limit(20),
    supabase.from("v_quality_inspections").select("id, inspection_number, stage, lot_number, job_number, receipt_number, deviation_reason, created_by_name").eq("status", "awaiting_approval").order("created_at").limit(20),
    supabase.from("v_quality_inspections").select("id, inspection_number, inspection_date, stage, result, lot_number, job_number, receipt_number, material_name, product_name").in("result", ["rejected", "hold", "rework"]).order("created_at", { ascending: false }).limit(10),
  ]);
  const D = (d ?? {}) as R;
  const num = (k: string) => Number(D[k] ?? 0);
  const monthly = (D.monthly ?? []) as R[];
  const qs = new URLSearchParams(Object.entries({ from: sp.from, to: sp.to, customer: sp.customer, product: sp.product, machine: sp.machine }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <PageHeader eyebrow="Quality" title="Quality dashboard" description="Inspections, rejections, holds, complaints and corrective actions. Figures follow the filters."
        actions={<>{ctx.can("quality.inspect") && <Button asChild size="sm"><Link href="/quality/inspections/new"><Plus /> New inspection</Link></Button>}
          {ctx.can("quality.raise") && <Button asChild size="sm" variant="outline"><Link href="/quality/complaints">Record complaint</Link></Button>}</>} />
      <form className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3 text-sm">
        <label className="space-y-1"><span className="text-xs text-muted-foreground">From</span><Input type="date" name="from" defaultValue={from} aria-label="From" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">To</span><Input type="date" name="to" defaultValue={to} aria-label="To" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Customer</span><NativeSelect name="customer" defaultValue={sp.customer ?? ""} aria-label="Customer filter" className="w-52">
          <option value="">All customers</option>{(custs ?? []).map((c) => <option key={c.id} value={c.id}>{c.customer_name}</option>)}</NativeSelect></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Product</span><NativeSelect name="product" defaultValue={sp.product ?? ""} aria-label="Product filter" className="w-52">
          <option value="">All products</option>{(prods ?? []).map((p) => <option key={p.id} value={p.id}>{p.product_name}</option>)}</NativeSelect></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Machine</span><NativeSelect name="machine" defaultValue={sp.machine ?? ""} aria-label="Machine filter" className="w-48">
          <option value="">All machines</option>{(machines ?? []).map((m) => <option key={m.id} value={m.id}>{m.machine_name}</option>)}</NativeSelect></label>
        <Button variant="outline">Apply</Button>{qs && <Button asChild variant="ghost"><Link href="/quality">Reset</Link></Button>}
      </form>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        <KpiCard label="Inspections today" value={num("today")} href="/quality/inspections" emphasis />
        <KpiCard label="Inspections in period" value={num("total")} sub={`${num("passed")} passed · ${num("failed")} failed`} href={`/quality/inspections?from=${from}&to=${to}`} />
        <KpiCard label="Pending inspections" value={num("pending")} tone={num("pending") ? "warn" : "good"} hint="FG receipts waiting for inspection / approval plus deviations awaiting a decision." href="/quality/inspections?tab=approval" />
        <KpiCard label="FG rejection" value={pctText(D.fg_rejection_pct)} sub={`${qty(D.rejected_qty)} of ${qty(D.inspected_qty)} inspected`} tone={Number(D.fg_rejection_pct ?? 0) > 2 ? "bad" : "neutral"}
          hint="Rejected ÷ inspected quantity in finished-goods inspections." />
        <KpiCard label="Production wastage" value={pctText(D.wastage_pct)} sub={`${qty(D.production_rejected)} of ${qty(D.production_gross)} produced`} hint="Rejected ÷ gross quantity in posted production entries." />
        <KpiCard label="Rework quantity" value={qty(D.rework_qty)} />
        <KpiCard label="On quality hold" value={num("holds")} sub="reels and FG lots" href="/quality/holds" tone={num("holds") ? "warn" : "good"} />
        <KpiCard label="Supplier quality issues" value={num("supplier_issues")} sub="rejected / held / deviation" href="/quality/inspections?tab=incoming" />
        <KpiCard label="Customer complaints" value={num("complaints")} sub={`${num("complaints_open")} open`} href="/quality/complaints" tone={num("complaints_open") ? "warn" : "neutral"} />
        <KpiCard label="Open NCRs" value={num("ncr_open")} href="/quality/ncr" />
        <KpiCard label="Overdue CAPA" value={num("capa_overdue")} tone={num("capa_overdue") ? "bad" : "good"} href="/quality/capa?tab=overdue" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Monthly inspection trend" description="Last 12 months up to the end date" className="lg:col-span-2">
          <LineChart labels={monthly.map((m) => monthLabel(String(m.month)))} series={[{ name: "Passed", values: monthly.map((m) => Number(m.passed)) }, { name: "Failed", values: monthly.map((m) => Number(m.failed)) }]} empty="No inspections yet." />
        </Panel>
        <Panel title="Top defects" description="From inspections in the period">
          <HBars rows={((D.top_defects ?? []) as R[]).map((x) => ({ label: String(x.defect), value: Number(x.n), sub: Number(x.qty) ? `${qty(x.qty)} pcs` : undefined }))} empty="No defects recorded." />
        </Panel>
        <Panel title="Machine-wise quality issues" description="In-process / FG inspections not passed cleanly">
          <HBars rows={((D.by_machine ?? []) as R[]).filter((x) => Number(x.issues) > 0).map((x) => ({ label: String(x.machine), value: Number(x.issues), sub: `of ${x.inspections} inspections` }))} empty="No machine-related issues." />
        </Panel>
        <Panel title="Machine-wise production rejection" description="Rejected quantity from production entries">
          <HBars rows={((D.by_machine_rejections ?? []) as R[]).map((x) => ({ label: String(x.machine), value: Number(x.rejected), sub: Number(x.gross) ? `${((Number(x.rejected) / Number(x.gross)) * 100).toFixed(1)}% of ${qty(x.gross)}` : undefined }))} empty="No rejections recorded." />
        </Panel>
        <Panel title="Production rejection reasons">
          <HBars rows={((D.production_defects ?? []) as R[]).map((x) => ({ label: String(x.defect), value: Number(x.qty) }))} empty="No rejection reasons recorded." />
        </Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="FG receipts waiting for inspection">
          <ul className="space-y-1.5 text-sm">{(pendingFg ?? []).map((r) => (
            <li key={r.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{r.receipt_number} · {r.product_name ?? "Custom"} <span className="text-xs text-muted-foreground">({r.customer_name}, {qty(r.receivable_quantity)})</span></span>
              {ctx.can("quality.inspect") && <Button asChild size="sm" variant="outline"><Link href={`/quality/inspections/new?stage=finished_goods&fg_receipt=${r.id}`}>Inspect</Link></Button>}</li>))}
            {!pendingFg?.length && <li className="text-xs text-muted-foreground">Nothing waiting.</li>}</ul>
        </Panel>
        <Panel title="Deviations awaiting approval">
          <ul className="space-y-1.5 text-sm">{(approvals ?? []).map((r) => (
            <li key={r.id}><Link className="text-primary hover:underline" href={`/quality/inspections/${r.id}`}>{r.inspection_number}</Link> · {stageLabel(r.stage)} · {r.lot_number ?? r.receipt_number ?? r.job_number}
              <div className="text-xs text-muted-foreground">{r.deviation_reason} — {r.created_by_name}</div></li>))}
            {!approvals?.length && <li className="text-xs text-muted-foreground">Nothing waiting.</li>}</ul>
        </Panel>
        <Panel title="Recent failures">
          <ul className="space-y-1.5 text-sm">{(recent ?? []).map((r) => (
            <li key={r.id} className="flex items-center gap-2"><Link className="text-primary hover:underline" href={`/quality/inspections/${r.id}`}>{r.inspection_number}</Link>
              <span className="min-w-0 flex-1 truncate text-xs">{istDate(r.inspection_date)} · {stageLabel(r.stage)} · {r.lot_number ?? r.receipt_number ?? r.job_number}</span><StatusPill meta={resultMeta} status={r.result} /></li>))}
            {!recent?.length && <li className="text-xs text-muted-foreground">No failures.</li>}</ul>
        </Panel>
      </div>
    </div>
  );
}
