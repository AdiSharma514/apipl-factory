"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DataTable, type DataColumn } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { Badge } from "@/components/ui/badge";
import { FlagBadges, JobStatusBadge, PriorityBadge } from "@/components/planning/badges";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { jobStatusMeta, priorityMeta } from "@/lib/planning/meta";
import { fmtIst } from "@/lib/planning/time";
import type { JobRow } from "@/lib/planning/types";
import { formatDate, formatNumber } from "@/lib/utils";

export function JobsView({ rows, initialStatus, initialCustomer }: { rows: JobRow[]; initialStatus?: string; initialCustomer?: string }) {
  const router = useRouter();
  const live = useRealtimeRefresh(["production_jobs", "job_operations", "machine_assignments"]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(initialStatus ?? "active");
  const [priority, setPriority] = useState("");
  const [customer, setCustomer] = useState(initialCustomer ?? "");
  const [flag, setFlag] = useState("");

  const customers = useMemo(
    () => [...new Map(rows.map((r) => [r.customer_id, r.customer_name])).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === "active" && ["completed", "cancelled"].includes(r.status)) return false;
      if (status && status !== "active" && r.status !== status) return false;
      if (priority && r.priority !== priority) return false;
      if (customer && r.customer_id !== customer) return false;
      if (flag === "delayed" && !r.is_delayed && !r.is_overdue) return false;
      if (flag === "unscheduled" && !(r.unassigned_mandatory_count > 0 || r.operation_count === 0)) return false;
      return !q || [r.job_number, r.customer_name, r.product_code, r.product_name, r.customer_po_number, r.order_number].some((s) => s?.toLowerCase().includes(q));
    });
  }, [rows, search, status, priority, customer, flag]);

  const columns: DataColumn<JobRow>[] = [
    { id: "job", header: "Job No.", sortValue: (r) => r.job_number, cell: (r) => <span className="font-mono text-[13px] font-medium text-navy-900">{r.job_number}</span> },
    {
      id: "customer", header: "Customer / PO", sortValue: (r) => r.customer_name,
      cell: (r) => (
        <div className="min-w-0">
          <div className="max-w-[14rem] truncate">{r.customer_name}</div>
          <div className="text-xs text-muted-foreground">PO {r.customer_po_number}</div>
        </div>
      ),
    },
    {
      id: "product", header: "Product", hideOnMobile: true, sortValue: (r) => r.product_name,
      cell: (r) => (
        <div className="min-w-0">
          <div className="max-w-[14rem] truncate text-xs">{r.product_name}</div>
          <div className="max-w-[14rem] truncate text-xs text-muted-foreground">{r.route_summary ?? "No route yet"}</div>
        </div>
      ),
    },
    { id: "qty", header: "Quantity", align: "right", sortValue: (r) => Number(r.planned_quantity), cell: (r) => <>{formatNumber(r.planned_quantity, 0)} <span className="text-xs text-muted-foreground">{r.unit_code}</span></> },
    { id: "priority", header: "Priority", sortValue: (r) => priorityMeta[r.priority].rank, cell: (r) => <PriorityBadge priority={r.priority} /> },
    { id: "schedule", header: "Scheduled", hideOnMobile: true, sortValue: (r) => r.schedule_start, cell: (r) => (r.schedule_start ? <span className="text-xs">{fmtIst(r.schedule_start)} → {fmtIst(r.schedule_end)}</span> : <span className="text-xs text-muted-foreground">Not scheduled</span>) },
    { id: "delivery", header: "Delivery", sortValue: (r) => r.delivery_date, cell: (r) => <span className={r.is_overdue ? "font-medium text-breakdown" : ""}>{formatDate(r.delivery_date)}</span> },
    {
      id: "status", header: "Status", sortValue: (r) => r.status,
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <JobStatusBadge status={r.status} />
          <FlagBadges delayed={r.is_delayed} overdue={r.is_overdue} />
          {r.unassigned_mandatory_count > 0 && !["completed", "cancelled", "draft"].includes(r.status) && <Badge variant="outline">{r.unassigned_mandatory_count} unassigned</Badge>}
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Job, customer, product, PO…" />
          <FilterSelect label="Status" value={status} onChange={setStatus}
            options={[{ value: "active", label: "Active (not completed/cancelled)" }, ...Object.entries(jobStatusMeta).map(([value, m]) => ({ value, label: m.label }))]} />
          <FilterSelect label="Priority" value={priority} onChange={setPriority} options={Object.entries(priorityMeta).map(([value, m]) => ({ value, label: m.label }))} />
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={customers} />
          <FilterSelect label="Show" value={flag} onChange={setFlag} options={[{ value: "delayed", label: "Delayed / overdue" }, { value: "unscheduled", label: "Needs machines" }]} />
        </div>
        <LiveIndicator live={live} />
      </div>
      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={(r) => router.push(`/planning/jobs/${r.id}`)}
        initialSort={{ id: "job", dir: "desc" }}
        emptyTitle={rows.length === 0 ? "No production jobs yet" : "No jobs match these filters"}
        emptyHint={rows.length === 0 ? "Open a confirmed customer order and use “Create jobs” on an item." : undefined}
      />
    </>
  );
}
