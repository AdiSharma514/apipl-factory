"use client";
import { useMemo, useState, useTransition } from "react";
import { Eye, MoreHorizontal, Pencil, Plus, Power, PowerOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ActiveBadge, MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataTable, type DataColumn } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { masterConfigs, type MasterKey } from "@/lib/masters/configs";
import { getPath, type ColumnDef, type FieldDef } from "@/lib/masters/types";
import { formatDateTime, formatNumber, formatTime } from "@/lib/utils";
import { setMasterActive } from "@/app/(app)/masters/actions";
import { MasterForm, type LookupOptions } from "./master-form";

type Row = Record<string, unknown> & { id: string; is_active: boolean };

function renderCell(col: ColumnDef, row: Row): React.ReactNode {
  const raw = getPath(row, col.path ?? col.key);
  switch (col.kind) {
    case "code":
      return raw ? <span className="font-mono text-[13px] font-medium text-navy-900">{String(raw)}</span> : <Muted />;
    case "active":
      return <ActiveBadge active={!!raw} />;
    case "machineStatus":
      return <MachineStatusBadge status={raw as MachineStatus} />;
    case "number":
      return raw == null ? <Muted /> : formatNumber(raw as number);
    case "time":
      return formatTime(raw as string);
    case "enum":
      return raw == null ? <Muted /> : (col.enumLabels?.[String(raw)] ?? String(raw));
    case "dimensions": {
      const l = row.length, w = row.width, h = row.height;
      if (l == null && w == null) return <Muted />;
      const parts = [l, w, h].filter((x) => x != null).map((x) => formatNumber(x as number));
      return (
        <span className="tabular-nums">
          {parts.join(" × ")} <span className="text-xs text-muted-foreground">{String(row.dimension_unit ?? "")}</span>
        </span>
      );
    }
    default:
      return raw == null || raw === "" ? <Muted /> : <span className="block max-w-[22rem] truncate">{String(raw)}</span>;
  }
}

function Muted() {
  return <span className="text-muted-foreground/60">—</span>;
}

function sortValue(col: ColumnDef) {
  return (row: Row) => {
    const v = getPath(row, col.path ?? col.key);
    if (typeof v === "number" || typeof v === "boolean") return typeof v === "boolean" ? (v ? 0 : 1) : v;
    if (v != null && col.kind === "number") return Number(v);
    return v == null ? null : String(v);
  };
}

export function MasterView({
  moduleKey,
  rows,
  lookups,
  canManage,
}: {
  moduleKey: MasterKey;
  rows: Row[];
  lookups: LookupOptions;
  canManage: boolean;
}) {
  const config = masterConfigs[moduleKey];
  const live = useRealtimeRefresh([config.table]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [formState, setFormState] = useState<{ open: boolean; record: Row | null; key: number }>({ open: false, record: null, key: 0 });
  const [viewing, setViewing] = useState<Row | null>(null);
  const [confirming, setConfirming] = useState<Row | null>(null);
  const [pending, startTransition] = useTransition();

  // Options for filters that derive from data (e.g. department)
  const filterOptions = useMemo(
    () =>
      Object.fromEntries(
        config.filters.map((f) => {
          if (f.options) return [f.name, f.options];
          const values = [...new Set(rows.map((r) => getPath(r, f.path ?? f.name)).filter((v) => v != null && v !== "").map(String))].sort();
          return [f.name, values.map((v) => ({ value: v, label: v }))];
        }),
      ),
    [config.filters, rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === "active" && !r.is_active) return false;
      if (status === "inactive" && r.is_active) return false;
      for (const f of config.filters) {
        const want = filters[f.name];
        if (want && String(getPath(r, f.path ?? f.name) ?? "") !== want) return false;
      }
      if (!q) return true;
      return config.searchPaths.some((p) => String(getPath(r, p) ?? "").toLowerCase().includes(q));
    });
  }, [rows, search, status, filters, config]);

  const columns: DataColumn<Row>[] = config.columns.map((c) => ({
    id: c.key,
    header: c.label,
    cell: (row) => renderCell(c, row),
    sortValue: c.sortable ? sortValue(c) : undefined,
    hideOnMobile: c.hideOnMobile,
    align: c.align,
  }));

  const openCreate = () => setFormState((s) => ({ open: true, record: null, key: s.key + 1 }));
  const openEdit = (row: Row) => setFormState((s) => ({ open: true, record: row, key: s.key + 1 }));

  function toggleActive(row: Row) {
    startTransition(async () => {
      const res = await setMasterActive(moduleKey, row.id, !row.is_active);
      if (res.ok) {
        toast.success(`${config.singular} ${row.is_active ? "deactivated" : "activated"}`);
        setConfirming(null);
        setViewing(null);
      } else toast.error(res.error);
    });
  }

  const activeCount = rows.filter((r) => r.is_active).length;

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder={`Search ${config.title.toLowerCase()}…`} />
          <FilterSelect
            label="Records"
            value={status === "all" ? "" : status}
            onChange={(v) => setStatus(v || "all")}
            options={[
              { value: "active", label: "Active only" },
              { value: "inactive", label: "Inactive only" },
            ]}
          />
          {config.filters.map((f) => (
            <FilterSelect
              key={f.name}
              label={f.label}
              value={filters[f.name] ?? ""}
              onChange={(v) => setFilters((s) => ({ ...s, [f.name]: v }))}
              options={filterOptions[f.name] ?? []}
            />
          ))}
        </div>
        <div className="flex items-center justify-between gap-4 lg:justify-end">
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {activeCount} active · {rows.length - activeCount} inactive
          </span>
          <LiveIndicator live={live} />
          {canManage && (
            <Button onClick={openCreate}>
              <Plus /> Add {config.singular.toLowerCase()}
            </Button>
          )}
        </div>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={setViewing}
        emptyTitle={rows.length === 0 ? `No ${config.title.toLowerCase()} yet` : "No matching records"}
        emptyHint={rows.length === 0 && canManage ? `Use “Add ${config.singular.toLowerCase()}” to create the first one.` : "Try a different search or filter."}
        rowActions={(row) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8" aria-label="Row actions">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setViewing(row)}>
                <Eye /> View details
              </DropdownMenuItem>
              {canManage && (
                <>
                  <DropdownMenuItem onSelect={() => openEdit(row)}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {row.is_active ? (
                    <DropdownMenuItem onSelect={() => setConfirming(row)} className="text-breakdown focus:text-breakdown">
                      <PowerOff className="!text-breakdown" /> Deactivate
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => toggleActive(row)}>
                      <Power /> Activate
                    </DropdownMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />

      {formState.open && (
        <MasterForm
          key={formState.key}
          moduleKey={moduleKey}
          record={formState.record}
          open={formState.open}
          onOpenChange={(open) => setFormState((s) => ({ ...s, open }))}
          lookups={lookups}
        />
      )}

      {/* Details */}
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent>
          {viewing && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{String(viewing[config.codeField] ?? "")}</span>
                  <ActiveBadge active={viewing.is_active} />
                </DialogTitle>
                <DialogDescription>{String(viewing[config.nameField] ?? "")}</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                  {config.fields.map((f) => (
                    <div key={f.name} className={f.type === "textarea" ? "sm:col-span-2" : ""}>
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{f.label}</dt>
                      <dd className="mt-0.5 text-sm whitespace-pre-wrap">{displayValue(f, viewing, lookups)}</dd>
                    </div>
                  ))}
                  {"status_changed_at" in viewing && (
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Status since</dt>
                      <dd className="mt-0.5 text-sm">{formatDateTime(viewing.status_changed_at as string)}</dd>
                    </div>
                  )}
                </dl>
                <div className="mt-6 grid grid-cols-1 gap-2 rounded-md bg-muted/50 px-4 py-3 text-xs text-muted-foreground sm:grid-cols-2">
                  <div>Created: {formatDateTime(viewing.created_at as string)}</div>
                  <div>Last updated: {formatDateTime(viewing.updated_at as string)}</div>
                </div>
              </DialogBody>
              {canManage && (
                <DialogFooter>
                  {viewing.is_active ? (
                    <Button variant="outline" className="text-breakdown" onClick={() => setConfirming(viewing)}>
                      <PowerOff /> Deactivate
                    </Button>
                  ) : (
                    <Button variant="outline" onClick={() => toggleActive(viewing)} disabled={pending}>
                      <Power /> Activate
                    </Button>
                  )}
                  <Button
                    variant="navy"
                    onClick={() => {
                      const r = viewing;
                      setViewing(null);
                      openEdit(r);
                    }}
                  >
                    <Pencil /> Edit
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Deactivate confirmation */}
      <Dialog open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Deactivate {config.singular.toLowerCase()}?</DialogTitle>
            <DialogDescription>
              {String(confirming?.[config.codeField] ?? "")} will be hidden from selection lists. Its history stays intact and you can reactivate it at any time.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => confirming && toggleActive(confirming)} disabled={pending}>
              <PowerOff /> Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function displayValue(f: FieldDef, row: Row, lookups: LookupOptions): React.ReactNode {
  const v = row[f.name];
  if (v === null || v === undefined || v === "") return <Muted />;
  if (f.lookup) return lookups[f.lookup]?.find((o) => o.value === v)?.label ?? <Muted />;
  if (f.name === "current_status") return <MachineStatusBadge status={v as MachineStatus} />;
  if (f.options) return f.options.find((o) => o.value === String(v))?.label ?? String(v);
  if (f.type === "time") return formatTime(v as string);
  if (f.type === "number") return formatNumber(v as number);
  return String(v);
}
