"use client";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { formatCell, type CellType, type Col, type Row } from "@/lib/analytics/format";
export { formatCell };
export type { CellType, Col, Row };

const numeric = (t?: CellType) => !!t && !["text", "date", "datetime", "badge"].includes(t);

/**
 * Sortable, paginated table for analytics rows. Printing shows every row
 * (pagination hides rows on screen only). A column with `link` turns the cell
 * into a drill-down link using that row field as the URL.
 */
export function AnalyticsTable({ cols, rows, totals, pageSize = 25, initialSort, empty = "No data for these filters.", rowTone }: {
  cols: Col[]; rows: Row[]; totals?: Row; pageSize?: number; initialSort?: { key: string; dir: "asc" | "desc" }; empty?: string;
  rowTone?: string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const c = cols.find((x) => x.key === sort.key);
    const f = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = a[sort.key], vb = b[sort.key];
      if (va == null || va === "") return 1;
      if (vb == null || vb === "") return -1;
      return (numeric(c?.type) ? Number(va) - Number(vb) : String(va).localeCompare(String(vb), "en-IN", { numeric: true })) * f;
    });
  }, [rows, cols, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const cur = Math.min(page, pages - 1);
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {cols.map((c) => (
                <TableHead key={c.key} className={cn("whitespace-nowrap", numeric(c.type) && "text-right")} title={c.help}>
                  <button type="button" className={cn("inline-flex items-center gap-1 hover:text-foreground", numeric(c.type) && "flex-row-reverse")}
                    onClick={() => { setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: numeric(c.type) ? "desc" : "asc" })); setPage(0); }}>
                    {c.label}
                    {sort?.key === c.key ? (sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="no-print size-3 opacity-40" />}
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.length === 0 && <TableRow><TableCell colSpan={cols.length} className="py-10 text-center text-muted-foreground">{empty}</TableCell></TableRow>}
            {sorted.map((r, i) => (
              <TableRow key={i} className={cn(Math.floor(i / pageSize) !== cur && "hidden print:table-row", rowTone && r[rowTone] ? "bg-breakdown-bg/40" : undefined)}>
                {cols.map((c) => {
                  const text = formatCell(r[c.key], c);
                  const href = c.link ? (r[c.link] as string | undefined) : undefined;
                  return (
                    <TableCell key={c.key} className={cn(numeric(c.type) && "text-right tabular-nums", c.className)}>
                      {href ? <a href={href} className="font-medium text-navy-800 underline-offset-2 hover:underline">{text || "—"}</a> : text}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {totals && sorted.length > 0 && (
              <TableRow className="bg-muted/60 font-semibold hover:bg-muted/60">
                {cols.map((c) => <TableCell key={c.key} className={cn(numeric(c.type) && "text-right tabular-nums")}>{formatCell(totals[c.key], c)}</TableCell>)}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {pages > 1 && (
        <div className="no-print mt-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>{sorted.length.toLocaleString("en-IN")} rows · page {cur + 1} of {pages}</span>
          <div className="flex gap-1">
            <Button variant="outline" size="sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft /> Previous</Button>
            <Button variant="outline" size="sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next <ChevronRight /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
