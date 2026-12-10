"use client";
import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { PriorityBadge } from "@/components/planning/badges";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { dispatchStatusMeta } from "@/lib/fg/meta";
import type { DispatchOrderRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";

export function OrdersList({ rows }: { rows: DispatchOrderRow[] }) {
  const live = useRealtimeRefresh(["dispatch_orders", "fg_transactions"]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [customer, setCustomer] = useState("");
  const s = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!status || r.status === status) && (!customer || r.customer_name === customer)
    && (!s || [r.dispatch_number, r.order_number, r.customer_name, r.customer_po_number, r.vehicles, r.transporter_name].some((v) => v?.toLowerCase().includes(s))));
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <SearchInput value={q} onChange={setQ} placeholder="Dispatch, order, PO, customer, vehicle…" />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(dispatchStatusMeta).map(([value, m]) => ({ value, label: m.label }))} />
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={[...new Set(rows.map((r) => r.customer_name))].sort().map((v) => ({ value: v, label: v }))} />
        </div>
        <LiveIndicator live={live} />
      </div>
      <DataTable rows={shown} rowKey={(r) => r.id} pageSize={50} emptyTitle="No dispatch orders" emptyHint="Create one from a confirmed customer order."
        columns={[
          { id: "no", header: "Dispatch", cell: (r) => <Link href={`/dispatch/orders/${r.id}`} className="font-mono font-medium hover:underline">{r.dispatch_number}</Link>, sortValue: (r) => r.dispatch_number },
          { id: "cust", header: "Customer · order", cell: (r) => <div><div>{r.customer_name}</div><div className="font-mono text-xs text-muted-foreground">{r.order_number}{r.customer_po_number ? ` · PO ${r.customer_po_number}` : ""}</div></div>, sortValue: (r) => r.customer_name },
          { id: "date", header: "Planned", cell: (r) => r.planned_dispatch_date, sortValue: (r) => r.planned_dispatch_date },
          { id: "plan", header: "Planned qty", align: "right", cell: (r) => qty(r.planned_quantity) },
          { id: "res", header: "Reserved", align: "right", cell: (r) => qty(r.reserved_quantity), hideOnMobile: true },
          { id: "load", header: "Loaded", align: "right", cell: (r) => qty(r.loaded_quantity), hideOnMobile: true },
          { id: "disp", header: "Dispatched", align: "right", cell: (r) => <b>{qty(r.dispatched_quantity)}</b> },
          { id: "veh", header: "Vehicle", cell: (r) => <span className="font-mono text-xs">{r.vehicles ?? "—"}</span>, hideOnMobile: true },
          { id: "pri", header: "Priority", cell: (r) => <PriorityBadge priority={r.priority} />, hideOnMobile: true },
          { id: "st", header: "Status", cell: (r) => <Badge variant={dispatchStatusMeta[r.status].variant}>{dispatchStatusMeta[r.status].label}</Badge>, sortValue: (r) => r.status },
        ]} />
    </div>
  );
}
