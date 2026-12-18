import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Kpi } from "@/components/fg/form-dialog";
import { DashboardLive } from "../dashboard/live";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadDispatchKpis } from "@/lib/fg/queries";
import { qty } from "@/lib/production/meta";
import type { FgLotRow } from "@/lib/fg/types";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Finished Goods" };

function group(rows: FgLotRow[], key: (r: FgLotRow) => string) {
  const m = new Map<string, { available: number; reserved: number; loading: number; hold: number; total: number; lots: number }>();
  for (const r of rows) {
    const k = key(r);
    const v = m.get(k) ?? { available: 0, reserved: 0, loading: 0, hold: 0, total: 0, lots: 0 };
    v.available += Number(r.available); v.reserved += Number(r.reserved); v.loading += Number(r.loading);
    v.hold += Number(r.quality_hold) + Number(r.damaged) + Number(r.returned_pending); v.total += Number(r.on_hand); v.lots++;
    m.set(k, v);
  }
  return [...m.entries()].filter(([, v]) => v.total !== 0).sort((a, b) => b[1].total - a[1].total);
}

export default async function FgDashboard() {
  await requirePermission("fg.view");
  const supabase = await createClient();
  const [kpis, lotsRes] = await Promise.all([
    loadDispatchKpis(supabase),
    allRows(supabase.from("v_fg_lots").select("*").neq("on_hand", 0).order("received_at").order("fg_receipt_id"), 5000),
  ]);
  const lots = (lotsRes.data ?? []) as FgLotRow[];
  const k = kpis!;
  const total = Number(k.fg_available) + Number(k.fg_reserved) + Number(k.fg_loading) + Number(k.fg_quality_hold) + Number(k.fg_damaged) + Number(k.fg_returned_pending);
  const buckets = [
    { label: "Under 7 days", test: (d: number) => d < 7 }, { label: "7–15 days", test: (d: number) => d >= 7 && d < 15 },
    { label: "15–30 days", test: (d: number) => d >= 15 && d < 30 }, { label: "Over 30 days", test: (d: number) => d >= 30 },
  ].map((b) => ({ ...b, qty: lots.filter((l) => b.test(Number(l.age_days))).reduce((s, l) => s + Number(l.on_hand), 0) }));
  const maxB = Math.max(1, ...buckets.map((b) => b.qty));
  const byCustomer = group(lots, (r) => r.customer_name);
  const byProduct = group(lots, (r) => r.product_name);

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      <PageHeader eyebrow="Finished goods" title="Finished goods dashboard" description="Stock from the FG ledger: approved receipts minus reservations, loading and dispatches."
        actions={<DashboardLive tables={["fg_transactions", "fg_receipts"]} />} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Kpi label="Total finished goods" value={qty(total)} href="/fg/stock" />
        <Kpi label="Available" value={qty(k.fg_available)} tone="text-running" href="/fg/stock?status=available" />
        <Kpi label="Reserved" value={qty(k.fg_reserved)} tone="text-maintenance" href="/fg/stock?status=reserved" />
        <Kpi label="Being loaded" value={qty(k.fg_loading)} tone="text-changeover" href="/dispatch/loading" />
        <Kpi label="Quality hold" value={qty(k.fg_quality_hold)} tone={Number(k.fg_quality_hold) ? "text-pending" : undefined} href="/fg/stock?status=quality_hold" />
        <Kpi label="Dispatched (all time)" value={qty(k.fg_dispatched_total)} href="/dispatch/history" />
        <Kpi label="Awaiting FG approval" value={k.pending_fg_approvals} tone={k.pending_fg_approvals ? "text-pending" : undefined} href="/fg/receipts" sub={`${qty(k.fg_received_today)} received today`} />
      </div>
      {(Number(k.fg_damaged) > 0 || Number(k.fg_returned_pending) > 0) && (
        <p className="text-sm text-muted-foreground">Also in store: <b>{qty(k.fg_returned_pending)}</b> returned pending inspection · <b>{qty(k.fg_damaged)}</b> damaged (not usable).</p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <GroupCard title="Customer-wise stock" rows={byCustomer} link={(name) => `/fg/stock?customer=${encodeURIComponent(name)}`} />
        <GroupCard title="Product-wise stock" rows={byProduct} link={(name) => `/fg/stock?q=${encodeURIComponent(name.split(" · ")[0])}`} />
        <Card>
          <CardHeader><CardTitle>Ageing</CardTitle><CardDescription>Days since receipt, stock still in the store</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            {buckets.map((b) => (
              <div key={b.label}>
                <div className="flex justify-between text-sm"><span>{b.label}</span><b className="tabular-nums">{qty(b.qty)}</b></div>
                <div className="mt-1 h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-navy-700" style={{ width: `${(b.qty / maxB) * 100}%` }} /></div>
              </div>
            ))}
            <Link href="/reports?tab=fg_ageing" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Ageing report <ArrowRight className="size-3" /></Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function GroupCard({ title, rows, link }: { title: string; rows: [string, { available: number; reserved: number; loading: number; hold: number; total: number; lots: number }][]; link: (k: string) => string }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle><CardDescription>Available · reserved · loading</CardDescription></CardHeader>
      <CardContent className="space-y-2">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No finished goods in stock.</p>}
        {rows.slice(0, 10).map(([k, v]) => (
          <Link key={k} href={link(k)} className="block rounded-md border px-3 py-2 hover:bg-muted">
            <div className="flex justify-between gap-2 text-sm"><span className="truncate font-medium">{k}</span><b className="tabular-nums">{qty(v.total)}</b></div>
            <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-muted">
              <div className="bg-running" style={{ width: `${(v.available / Math.max(v.total, 1)) * 100}%` }} />
              <div className="bg-maintenance" style={{ width: `${(v.reserved / Math.max(v.total, 1)) * 100}%` }} />
              <div className="bg-changeover" style={{ width: `${(v.loading / Math.max(v.total, 1)) * 100}%` }} />
              <div className="bg-pending" style={{ width: `${(v.hold / Math.max(v.total, 1)) * 100}%` }} />
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{qty(v.available)} available · {qty(v.reserved)} reserved · {qty(v.loading)} loading · {v.lots} lot{v.lots === 1 ? "" : "s"}</div>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
