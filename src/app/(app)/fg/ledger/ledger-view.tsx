"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { stockStatusMeta, txnTypeLabel } from "@/lib/fg/meta";
import type { LedgerRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { fmtIst } from "@/lib/planning/time";

export function LedgerView({ rows, from, to, lot }: { rows: LedgerRow[]; from: string; to: string; lot: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const s = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!type || r.transaction_type === type) && (!status || r.stock_status === status)
    && (!s || [r.transaction_number, r.receipt_number, r.job_number, r.order_number, r.customer_name, r.product_name, r.dispatch_number, r.vehicle_number, r.location_code].some((v) => v?.toLowerCase().includes(s))));
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {lot ? <span className="rounded-md bg-muted px-3 py-2 text-sm">Lot <b className="font-mono">{lot}</b> · <Link href={pathname} className="text-primary hover:underline">show all</Link></span> : (
          <div className="flex items-center gap-1">
            <Input type="date" value={from} max={to} onChange={(e) => e.target.value && router.push(`${pathname}?from=${e.target.value}&to=${to}`)} className="w-40" aria-label="From" />
            <span className="text-muted-foreground">–</span>
            <Input type="date" value={to} min={from} onChange={(e) => e.target.value && router.push(`${pathname}?from=${from}&to=${e.target.value}`)} className="w-40" aria-label="To" />
          </div>
        )}
        <SearchInput value={q} onChange={setQ} placeholder="Transaction, lot, job, order, vehicle…" />
        <FilterSelect label="Type" value={type} onChange={setType} options={Object.entries(txnTypeLabel).map(([value, label]) => ({ value, label }))} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(stockStatusMeta).map(([value, m]) => ({ value, label: m.label }))} />
      </div>
      <DataTable rows={shown} rowKey={(r) => String(r.id)} pageSize={100} emptyTitle="No stock movements"
        columns={[
          { id: "d", header: "When", cell: (r) => <span className="whitespace-nowrap text-xs">{fmtIst(r.transaction_date)}</span>, sortValue: (r) => r.id },
          { id: "n", header: "Transaction", cell: (r) => <span className="font-mono text-xs">{r.transaction_number}</span> },
          { id: "t", header: "Type", cell: (r) => txnTypeLabel[r.transaction_type] ?? r.transaction_type },
          { id: "s", header: "Status", cell: (r) => <Badge variant={stockStatusMeta[r.stock_status].variant}>{stockStatusMeta[r.stock_status].label}</Badge> },
          { id: "q", header: "Qty", align: "right", cell: (r) => <b className={Number(r.quantity) < 0 ? "text-breakdown" : "text-running"}>{Number(r.quantity) > 0 ? "+" : ""}{qty(r.quantity)}</b> },
          { id: "lot", header: "Lot · job", cell: (r) => <span className="font-mono text-xs">{r.receipt_number}<br />{r.job_number}</span> },
          { id: "c", header: "Customer · product", cell: (r) => <div className="text-xs"><div className="text-sm">{r.customer_name}</div>{r.product_name}</div>, hideOnMobile: true },
          { id: "l", header: "Location", cell: (r) => <span className="font-mono text-xs">{r.location_code}</span>, hideOnMobile: true },
          { id: "ref", header: "Dispatch / vehicle", cell: (r) => <span className="text-xs">{[r.dispatch_number, r.vehicle_number, r.return_number].filter(Boolean).join(" · ") || "—"}</span>, hideOnMobile: true },
          { id: "by", header: "By", cell: (r) => <span className="text-xs">{r.created_by_name}{r.remarks ? <span className="block text-muted-foreground">{r.remarks}</span> : null}</span>, hideOnMobile: true },
        ]} />
    </div>
  );
}
