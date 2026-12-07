"use client";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, FilterX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FilterSelect } from "@/components/data-table/toolbar";
import { formatDateTime } from "@/lib/utils";

export interface AuditRow {
  id: number;
  occurred_at: string;
  user_id: string | null;
  username: string | null;
  action: "INSERT" | "UPDATE" | "DELETE" | "PASSWORD_RESET";
  module: string;
  record_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  changed_fields: string[] | null;
}

const actionMeta = {
  INSERT: { label: "Created", variant: "running" },
  UPDATE: { label: "Updated", variant: "pending" },
  DELETE: { label: "Deleted", variant: "breakdown" },
  PASSWORD_RESET: { label: "Password reset", variant: "maintenance" },
} as const;

const HIDDEN = new Set(["created_at", "updated_at", "created_by", "updated_by"]);

function moduleLabel(m: string) {
  return m.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function recordLabel(r: AuditRow) {
  const v = r.new_values ?? r.old_values ?? {};
  const code = v.customer_code ?? v.product_code ?? v.machine_code ?? v.process_code ?? v.employee_id ?? v.shift_code ?? v.code ?? v.key ?? v.email ?? v.target_email;
  const name = v.customer_name ?? v.product_name ?? v.machine_name ?? v.process_name ?? v.employee_name ?? v.shift_name ?? v.name ?? v.full_name;
  return [code, name].filter(Boolean).map(String).join(" · ") || r.record_id || "—";
}

function fmt(v: unknown) {
  if (v === null || v === undefined || v === "") return <span className="text-muted-foreground/60">empty</span>;
  if (typeof v === "object") return <code className="font-mono text-xs">{JSON.stringify(v)}</code>;
  return String(v);
}

export function AuditView({
  rows,
  total,
  page,
  pageSize,
  filters,
  modules,
  users,
}: {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
  filters: Record<string, string | undefined>;
  modules: string[];
  users: { value: string; label: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  function update(next: Record<string, string | undefined>) {
    const params = new URLSearchParams();
    const merged = { ...filters, page: undefined, ...next };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    router.push(`${pathname}?${params.toString()}`);
  }

  const hasFilters = Object.entries(filters).some(([k, v]) => k !== "page" && v);

  return (
    <>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <FilterSelect label="Module" value={filters.module ?? ""} onChange={(v) => update({ module: v })} options={modules.map((m) => ({ value: m, label: moduleLabel(m) }))} />
        <FilterSelect
          label="Action"
          value={filters.action ?? ""}
          onChange={(v) => update({ action: v })}
          options={Object.entries(actionMeta).map(([value, m]) => ({ value, label: m.label }))}
        />
        <FilterSelect label="User" value={filters.user ?? ""} onChange={(v) => update({ user: v })} options={users} />
        <div className="flex items-center gap-2">
          <Input type="date" aria-label="From date" className="w-full sm:w-40" value={filters.from ?? ""} onChange={(e) => update({ from: e.target.value })} />
          <span className="text-xs text-muted-foreground">to</span>
          <Input type="date" aria-label="To date" className="w-full sm:w-40" value={filters.to ?? ""} onChange={(e) => update({ to: e.target.value })} />
        </div>
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={() => router.push(pathname)}>
            <FilterX /> Clear
          </Button>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>When (IST)</TableHead>
              <TableHead>User</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Module</TableHead>
              <TableHead className="hidden md:table-cell">Record</TableHead>
              <TableHead className="hidden lg:table-cell">Changed fields</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={6} className="py-14 text-center text-sm text-muted-foreground">
                  No audit entries match these filters.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelected(r)}>
                  <TableCell className="tabular-nums text-xs">{formatDateTime(r.occurred_at)}</TableCell>
                  <TableCell>{r.username ?? "system"}</TableCell>
                  <TableCell>
                    <Badge variant={actionMeta[r.action]?.variant ?? "default"}>{actionMeta[r.action]?.label ?? r.action}</Badge>
                  </TableCell>
                  <TableCell>{moduleLabel(r.module)}</TableCell>
                  <TableCell className="hidden max-w-xs truncate md:table-cell">{recordLabel(r)}</TableCell>
                  <TableCell className="hidden max-w-xs truncate text-xs text-muted-foreground lg:table-cell">
                    {r.changed_fields?.filter((f) => !HIDDEN.has(f)).join(", ") || "—"}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <span>
            {total.toLocaleString("en-IN")} entr{total === 1 ? "y" : "ies"}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="size-7" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })} aria-label="Previous page">
              <ChevronLeft />
            </Button>
            <span className="tabular-nums">
              {page} / {pages}
            </span>
            <Button variant="ghost" size="icon" className="size-7" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })} aria-label="Next page">
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent>
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Badge variant={actionMeta[selected.action]?.variant ?? "default"}>{actionMeta[selected.action]?.label}</Badge>
                  {moduleLabel(selected.module)}
                </DialogTitle>
                <DialogDescription>
                  {recordLabel(selected)} · by {selected.username ?? "system"} · {formatDateTime(selected.occurred_at)}
                </DialogDescription>
              </DialogHeader>
              <DialogBody>
                <AuditDiff row={selected} />
                <div className="mt-4 text-[11px] text-muted-foreground">
                  Log #{selected.id} · Record ID <span className="font-mono">{selected.record_id}</span>
                </div>
              </DialogBody>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AuditDiff({ row }: { row: AuditRow }) {
  const keys =
    row.action === "UPDATE"
      ? (row.changed_fields ?? []).filter((k) => !HIDDEN.has(k))
      : Object.keys(row.new_values ?? row.old_values ?? {}).filter((k) => !HIDDEN.has(k) && k !== "id");

  if (keys.length === 0) return <p className="text-sm text-muted-foreground">No field-level details.</p>;

  return (
    <div className="overflow-hidden rounded-md border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Field</TableHead>
            {row.action !== "INSERT" && <TableHead>Previous value</TableHead>}
            {row.action !== "DELETE" && <TableHead>New value</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {keys.map((k) => (
            <TableRow key={k}>
              <TableCell className="font-mono text-xs">{k}</TableCell>
              {row.action !== "INSERT" && <TableCell className="whitespace-normal break-all text-breakdown/90">{fmt(row.old_values?.[k])}</TableCell>}
              {row.action !== "DELETE" && <TableCell className="whitespace-normal break-all text-running">{fmt(row.new_values?.[k])}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
