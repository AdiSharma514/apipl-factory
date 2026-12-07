"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Paperclip } from "lucide-react";
import { DataTable, type DataColumn } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { Input } from "@/components/ui/input";
import { OrderStatusBadge } from "@/components/planning/badges";
import { Badge } from "@/components/ui/badge";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { orderStatusMeta } from "@/lib/planning/meta";
import type { SalesOrderRow } from "@/lib/planning/types";
import { formatDate, formatNumber } from "@/lib/utils";

export function OrdersView({ rows }: { rows: SalesOrderRow[] }) {
  const router = useRouter();
  const live = useRealtimeRefresh(["sales_orders", "order_items", "production_jobs"]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("open");
  const [customer, setCustomer] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const customers = useMemo(
    () => [...new Map(rows.map((r) => [r.customer_id, r.customer_name])).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === "open" && ["completed", "cancelled"].includes(r.status)) return false;
      if (status && status !== "open" && r.status !== status) return false;
      if (customer && r.customer_id !== customer) return false;
      if (from && (!r.delivery_date || r.delivery_date < from)) return false;
      if (to && (!r.delivery_date || r.delivery_date > to)) return false;
      return !q || [r.order_number, r.customer_po_number, r.customer_name, r.customer_code].some((s) => s?.toLowerCase().includes(q));
    });
  }, [rows, search, status, customer, from, to]);

  const columns: DataColumn<SalesOrderRow>[] = [
    { id: "order", header: "Order No.", sortValue: (r) => r.order_number, cell: (r) => <span className="font-mono text-[13px] font-medium text-navy-900">{r.order_number}</span> },
    {
      id: "customer", header: "Customer", sortValue: (r) => r.customer_name,
      cell: (r) => (
        <div className="min-w-0">
          <div className="max-w-[16rem] truncate font-medium">{r.customer_name}</div>
          <div className="text-xs text-muted-foreground">PO {r.customer_po_number}{r.attachment_count > 0 && <Paperclip className="ml-1 inline size-3" />}</div>
        </div>
      ),
    },
    { id: "po_date", header: "PO Date", hideOnMobile: true, sortValue: (r) => r.po_date, cell: (r) => formatDate(r.po_date) },
    {
      id: "delivery", header: "Delivery", sortValue: (r) => r.delivery_date,
      cell: (r) => <span className={r.is_overdue ? "font-medium text-breakdown" : ""}>{formatDate(r.delivery_date)}</span>,
    },
    { id: "items", header: "Items", hideOnMobile: true, align: "right", sortValue: (r) => r.item_count, cell: (r) => r.item_count },
    { id: "ordered", header: "Ordered", hideOnMobile: true, align: "right", sortValue: (r) => Number(r.ordered_quantity), cell: (r) => formatNumber(r.ordered_quantity, 0) },
    { id: "jobbed", header: "In Jobs", hideOnMobile: true, align: "right", sortValue: (r) => Number(r.job_quantity), cell: (r) => formatNumber(r.job_quantity, 0) },
    {
      id: "remaining", header: "Remaining", align: "right", hideOnMobile: true, sortValue: (r) => Number(r.remaining_quantity),
      cell: (r) => <span className={Number(r.remaining_quantity) > 0 && r.status !== "draft" && r.status !== "cancelled" ? "font-semibold text-pending" : ""}>{formatNumber(r.remaining_quantity, 0)}</span>,
    },
    {
      id: "status", header: "Status", sortValue: (r) => r.status,
      cell: (r) => (
        <div className="flex items-center gap-1.5">
          <OrderStatusBadge status={r.status} />
          {r.is_overdue && <Badge variant="breakdown">Overdue</Badge>}
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Order no., PO no., customer…" />
          <FilterSelect
            label="Status"
            value={status}
            onChange={setStatus}
            options={[{ value: "open", label: "Open (not completed/cancelled)" }, ...Object.entries(orderStatusMeta).map(([value, m]) => ({ value, label: m.label }))]}
          />
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={customers} />
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            Delivery
            <Input type="date" className="w-full sm:w-36" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Delivery from" />
            to
            <Input type="date" className="w-full sm:w-36" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Delivery to" />
          </div>
        </div>
        <LiveIndicator live={live} />
      </div>
      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={(r) => router.push(`/planning/orders/${r.id}`)}
        initialSort={{ id: "order", dir: "desc" }}
        emptyTitle={rows.length === 0 ? "No customer orders yet" : "No orders match these filters"}
        emptyHint={rows.length === 0 ? "Create the first order from a customer PO." : undefined}
      />
    </>
  );
}
