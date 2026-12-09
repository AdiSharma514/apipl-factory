"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { PriorityBadge } from "@/components/planning/badges";
import { TransferDialog, type RouteStep, type TransferSource } from "@/components/production/transfer-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { qty } from "@/lib/production/meta";
import type { TransferRow, WipRow } from "@/lib/production/types";
import { fmtIst } from "@/lib/planning/time";
import { cn } from "@/lib/utils";

const ageBuckets = [
  { value: "0", label: "Under 1 day", test: (d: number) => d < 1 },
  { value: "1", label: "1–3 days", test: (d: number) => d >= 1 && d < 3 },
  { value: "3", label: "3–7 days", test: (d: number) => d >= 3 && d < 7 },
  { value: "7", label: "Over 7 days", test: (d: number) => d >= 7 },
];

export function WipView({ rows, transfers, routes, perms }: {
  rows: WipRow[]; transfers: TransferRow[]; routes: (RouteStep & { production_job_id: string })[]; perms: { manage: boolean; approve: boolean };
}) {
  const live = useRealtimeRefresh(["wip_transactions", "job_operation_transfers", "job_operations"]);
  const [search, setSearch] = useState("");
  const [process, setProcess] = useState("");
  const [customer, setCustomer] = useState("");
  const [age, setAge] = useState("");
  const [bucket, setBucket] = useState("");
  const [source, setSource] = useState<TransferSource | null>(null);
  const [sourceJob, setSourceJob] = useState<string | null>(null);

  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => (!process || r.process_name === process) && (!customer || r.customer_name === customer)
    && (!age || ageBuckets.find((b) => b.value === age)!.test(Number(r.age_days ?? 0)))
    && (!bucket || (bucket === "input" ? Number(r.input_balance) > 0 : Number(r.output_balance) > 0))
    && (!q || [r.job_number, r.customer_name, r.product_name, r.product_code].some((v) => v?.toLowerCase().includes(q))));

  const byProcess = useMemo(() => {
    const m = new Map<string, { input: number; output: number; jobs: Set<string> }>();
    for (const r of shown) {
      const v = m.get(r.process_name) ?? { input: 0, output: 0, jobs: new Set<string>() };
      v.input += Number(r.input_balance); v.output += Number(r.output_balance); v.jobs.add(r.production_job_id); m.set(r.process_name, v);
    }
    return [...m.entries()];
  }, [shown]);
  const totalIn = shown.reduce((s, r) => s + Number(r.input_balance), 0);
  const totalOut = shown.reduce((s, r) => s + Number(r.output_balance), 0);
  const opts = (f: (r: WipRow) => string) => [...new Set(rows.map(f))].sort().map((v) => ({ value: v, label: v }));

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Total WIP</div><div className="text-2xl font-semibold tabular-nums text-navy-900">{qty(totalIn + totalOut)}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Waiting at a process</div><div className="text-2xl font-semibold tabular-nums text-pending">{qty(totalIn)}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Ready to move</div><div className="text-2xl font-semibold tabular-nums text-maintenance">{qty(totalOut)}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Jobs with WIP</div><div className="text-2xl font-semibold tabular-nums text-navy-900">{new Set(shown.map((r) => r.production_job_id)).size}</div></CardContent></Card>
      </div>

      {byProcess.length > 0 && (
        <div className="flex gap-3 overflow-x-auto pb-1">
          {byProcess.map(([p, v]) => (
            <button key={p} type="button" onClick={() => setProcess(process === p ? "" : p)}
              className={cn("min-w-44 rounded-lg border bg-card p-3 text-left shadow-xs", process === p && "border-primary ring-1 ring-primary/40")}>
              <div className="text-sm font-semibold text-navy-900">{p}</div>
              <div className="mt-1 text-xs">Waiting <b className="tabular-nums text-pending">{qty(v.input)}</b></div>
              <div className="text-xs">Ready <b className="tabular-nums text-maintenance">{qty(v.output)}</b></div>
              <div className="text-[11px] text-muted-foreground">{v.jobs.size} job{v.jobs.size === 1 ? "" : "s"}</div>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <SearchInput value={search} onChange={setSearch} placeholder="Job, customer, product…" />
          <FilterSelect label="Process" value={process} onChange={setProcess} options={opts((r) => r.process_name)} />
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={opts((r) => r.customer_name)} />
          <FilterSelect label="Age" value={age} onChange={setAge} options={ageBuckets.map(({ value, label }) => ({ value, label }))} />
          <FilterSelect label="Show" value={bucket} onChange={setBucket} options={[{ value: "input", label: "Waiting" }, { value: "output", label: "Ready to move" }]} />
        </div>
        <LiveIndicator live={live} />
      </div>

      <DataTable rows={shown} rowKey={(r) => r.job_operation_id} pageSize={50} emptyTitle="No WIP" emptyHint="WIP appears when production is accepted at a process."
        columns={[
          { id: "job", header: "Job", cell: (r) => <Link href={`/production/operations/${r.job_operation_id}`} className="font-mono font-medium hover:underline">{r.job_number}</Link>, sortValue: (r) => r.job_number },
          { id: "cust", header: "Customer · product", cell: (r) => <div className="min-w-0"><div className="truncate">{r.customer_name}</div><div className="truncate text-xs text-muted-foreground">{r.product_name}</div></div>, hideOnMobile: true },
          { id: "proc", header: "At process", cell: (r) => <span>{r.operation_sequence}. {r.process_name}</span>, sortValue: (r) => r.process_name },
          { id: "in", header: "Waiting", align: "right", cell: (r) => Number(r.input_balance) ? <b className="text-pending">{qty(r.input_balance)}</b> : "—", sortValue: (r) => Number(r.input_balance) },
          { id: "out", header: "Ready to move", align: "right", cell: (r) => Number(r.output_balance) ? <b className="text-maintenance">{qty(r.output_balance)}</b> : "—", sortValue: (r) => Number(r.output_balance) },
          { id: "next", header: "Next", cell: (r) => r.next_process_name ?? <span className="text-muted-foreground">last step</span>, hideOnMobile: true },
          { id: "acc", header: "Accepted / planned", align: "right", cell: (r) => <span className="text-xs tabular-nums">{qty(r.accepted_quantity)} / {qty(r.planned_quantity)}</span>, hideOnMobile: true },
          { id: "age", header: "Age", align: "right", cell: (r) => r.age_days === null ? "—" : <Badge variant={Number(r.age_days) >= 7 ? "breakdown" : Number(r.age_days) >= 3 ? "pending" : "outline"}>{Number(r.age_days).toFixed(1)} d</Badge>, sortValue: (r) => Number(r.age_days ?? 0) },
          { id: "pri", header: "Priority", cell: (r) => <PriorityBadge priority={r.priority} />, hideOnMobile: true },
        ]}
        rowActions={(r) => perms.manage && Number(r.output_balance) > 0 && r.next_process_name && ["planned", "partially_started", "in_production"].includes(r.job_status) ? (
          <Button size="sm" variant="outline" onClick={() => { setSourceJob(r.production_job_id); setSource({ id: r.job_operation_id, job_number: r.job_number, operation_sequence: r.operation_sequence, process_name: r.process_name, output_balance: Number(r.output_balance) }); }}>
            <ArrowRightLeft /> Transfer
          </Button>
        ) : null}
      />

      <section className="space-y-2">
        <h2 className="font-semibold text-navy-900">Recent transfers</h2>
        <DataTable rows={transfers} rowKey={(r) => r.id} pageSize={10} emptyTitle="No transfers yet"
          columns={[
            { id: "no", header: "Transfer", cell: (r) => <span className="font-mono text-xs">{r.transfer_number}</span> },
            { id: "job", header: "Job", cell: (r) => <span className="font-mono">{r.job_number}</span> },
            { id: "route", header: "From → to", cell: (r) => `${r.from_sequence}. ${r.from_process_name} → ${r.to_sequence}. ${r.to_process_name}` },
            { id: "q", header: "Qty", align: "right", cell: (r) => <b>{qty(r.quantity)}</b> },
            { id: "x", header: "", cell: (r) => r.is_exception ? <Badge variant="pending" title={r.exception_reason ?? ""}>Exception ({r.approved_by_name})</Badge> : null, hideOnMobile: true },
            { id: "w", header: "When", cell: (r) => <span className="text-xs">{fmtIst(r.transferred_at)} · {r.created_by_name}</span>, hideOnMobile: true },
          ]} />
      </section>

      <TransferDialog open={!!source} onOpenChange={(o) => !o && setSource(null)} source={source} canApprove={perms.approve}
        route={routes.filter((s) => s.production_job_id === sourceJob)} />
    </div>
  );
}
