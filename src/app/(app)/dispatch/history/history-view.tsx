"use client";
import { useState } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import type { LoadingSessionRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { fmtIst } from "@/lib/planning/time";

export function HistoryView({ rows }: { rows: LoadingSessionRow[] }) {
  const [q, setQ] = useState("");
  const [tr, setTr] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const s = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!tr || r.transporter_name === tr) && (!from || (r.dispatched_at ?? "").slice(0, 10) >= from) && (!to || (r.dispatched_at ?? "").slice(0, 10) <= to)
    && (!s || [r.loading_number, r.vehicle_number, r.dispatch_numbers, r.customers, r.driver_name].some((v) => v?.toLowerCase().includes(s))));
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput value={q} onChange={setQ} placeholder="Vehicle, dispatch, customer…" />
        <FilterSelect label="Transporter" value={tr} onChange={setTr} options={[...new Set(rows.map((r) => r.transporter_name).filter(Boolean))].map((v) => ({ value: v!, label: v! }))} />
        <div className="flex items-center gap-1"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" aria-label="From" /><span>–</span><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" aria-label="To" /></div>
        <span className="text-sm">{shown.length} dispatches · <b>{qty(shown.reduce((t, r) => t + Number(r.dispatched_gross), 0))}</b> sent</span>
      </div>
      <DataTable rows={shown} rowKey={(r) => r.id} pageSize={50} emptyTitle="Nothing dispatched yet"
        columns={[
          { id: "d", header: "Dispatched", cell: (r) => <span className="whitespace-nowrap text-xs">{fmtIst(r.dispatched_at)}</span>, sortValue: (r) => r.dispatched_at },
          { id: "no", header: "Dispatch · loading", cell: (r) => <Link href={`/dispatch/loading/${r.id}`} className="hover:underline"><span className="font-mono font-medium">{r.dispatch_numbers}</span><br /><span className="font-mono text-xs text-muted-foreground">{r.loading_number}</span></Link> },
          { id: "c", header: "Customer", cell: (r) => r.customers },
          { id: "v", header: "Vehicle", cell: (r) => <span className="font-mono">{r.vehicle_number}</span> },
          { id: "q", header: "Quantity", align: "right", cell: (r) => <b>{qty(r.dispatched_gross)}</b>, sortValue: (r) => Number(r.dispatched_gross) },
          { id: "ret", header: "Net after returns", align: "right", cell: (r) => Number(r.dispatched_quantity) !== Number(r.dispatched_gross) ? <span className="text-pending">{qty(r.dispatched_quantity)}</span> : "—", hideOnMobile: true },
          { id: "t", header: "Transporter", cell: (r) => r.transporter_name ?? "—", hideOnMobile: true },
          { id: "by", header: "Confirmed by", cell: (r) => r.confirmed_by_name ?? "—", hideOnMobile: true },
        ]} />
    </div>
  );
}
