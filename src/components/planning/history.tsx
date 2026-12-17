import { History } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { changeTypeLabel, jobStatusMeta, orderStatusMeta } from "@/lib/planning/meta";
import { fmtIst } from "@/lib/planning/time";
import type { ChangeLogRow, RouteSnapshot } from "@/lib/planning/types";
import { formatDateTime } from "@/lib/utils";

function statusLabel(v: unknown) {
  const s = String(v ?? "");
  return (jobStatusMeta as Record<string, { label: string }>)[s]?.label ?? (orderStatusMeta as Record<string, { label: string }>)[s]?.label ?? s;
}

type Names = Record<string, string>;
const mn = (v: unknown, names: Names) => names[String(v ?? "")] ?? String(v ?? "");

function routeText(r: unknown, names: Names) {
  if (!Array.isArray(r)) return "—";
  return (r as RouteSnapshot[]).map((o) => o.process + (o.machine ? ` (${mn(o.machine, names)})` : "")).join(" → ") || "—";
}

const FIELD_LABELS: Record<string, string> = {
  planned_quantity: "Quantity",
  priority: "Priority",
  planned_start_at: "Planned start",
  expected_completion_at: "Expected completion",
  delivery_date: "Delivery date",
  remarks: "Remarks",
};

function fmtVal(k: string, v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  if (/_at$/.test(k)) return fmtIst(String(v));
  return String(v);
}

function Detail({ row, names }: { row: ChangeLogRow; names: Names }) {
  const o = (row.old_value ?? {}) as Record<string, unknown>;
  const n = (row.new_value ?? {}) as Record<string, unknown>;
  switch (row.change_type) {
    case "status":
    case "status_auto":
      return <span>{statusLabel(o.status)} → <b>{statusLabel(n.status)}</b></span>;
    case "route_changed":
      return (
        <div className="space-y-0.5">
          {Array.isArray(row.old_value) && row.old_value.length > 0 && (
            <div className="text-muted-foreground line-through decoration-breakdown/50">{routeText(row.old_value, names)}</div>
          )}
          <div>{routeText(row.new_value, names)}</div>
        </div>
      );
    case "rescheduled":
      return <span>{fmtIst(o.start as string)} – {fmtIst(o.end as string)} → <b>{fmtIst(n.start as string)} – {fmtIst(n.end as string)}</b></span>;
    case "reassigned":
      return <span>{mn(o.machine, names)} ({fmtIst(o.start as string)}) → <b>{mn(n.machine, names)}</b> ({fmtIst(n.start as string)})</span>;
    case "assigned":
      return <span>Op {String(n.operation)} → <b>{mn(n.machine, names)}</b>, {fmtIst(n.start as string)} – {fmtIst(n.end as string)}{n.allow_overlap ? " (overlap allowed)" : ""}</span>;
    case "unassigned":
      return <span>{mn(o.machine, names)} · {fmtIst(o.start as string)} – {fmtIst(o.end as string)}</span>;
    case "edited":
    case "priority": {
      const keys = Object.keys(FIELD_LABELS).filter((k) => JSON.stringify(o[k]) !== JSON.stringify(n[k]) && (k in o || k in n));
      if (keys.length === 0) return null;
      return (
        <ul className="space-y-0.5">
          {keys.map((k) => (
            <li key={k}>{FIELD_LABELS[k]}: {fmtVal(k, o[k])} → <b>{fmtVal(k, n[k])}</b></li>
          ))}
        </ul>
      );
    }
    case "created":
      if (n.quantity_exception) return <span>Quantity exception approved: {String(n.quantity_exception)}</span>;
      if (n.source_job) return <span>Duplicated from {String(n.source_job)}</span>;
      return null;
    default:
      return null;
  }
}

export function PlanningHistory({ rows, title = "Planning history", machineNames = {} }: { rows: ChangeLogRow[]; title?: string; machineNames?: Names }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><History className="size-4" /> {title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
        ) : (
          <ol className="relative space-y-4 border-l pl-5">
            {rows.map((r) => (
              <li key={r.id} className="relative">
                <span className="absolute -left-[25px] top-1 size-2.5 rounded-full border-2 border-card bg-navy-700" />
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium text-navy-900">{changeTypeLabel[r.change_type] ?? r.change_type}</span>
                  <span className="text-xs text-muted-foreground">{r.changed_by_name ?? "system"} · {formatDateTime(r.changed_at)}</span>
                </div>
                <div className="mt-0.5 text-sm"><Detail row={r} names={machineNames} /></div>
                {r.change_reason && <div className="mt-1 rounded bg-muted px-2 py-1 text-xs"><span className="font-medium">Reason:</span> {r.change_reason}</div>}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
