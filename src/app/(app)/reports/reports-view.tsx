"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterSelect } from "@/components/data-table/toolbar";
import { reportTabs, textFilterKeys, type ReportColumn, type ReportData, type ReportFilters, type ReportTab } from "@/lib/production/report-meta";
import { cn } from "@/lib/utils";

function fmt(v: string | number | null | undefined, c: ReportColumn) {
  if (v === null || v === undefined || v === "") return c.type === "text" ? "" : "—";
  if (c.type === "number") return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(v));
  if (c.type === "hours") return Number(v).toFixed(2);
  if (c.type === "percent") return `${Number(v).toFixed(1)}%`;
  return String(v);
}

export function ReportsView({ report, tab, filters, machines, shifts, customers }: {
  report: ReportData; tab: ReportTab; filters: ReportFilters;
  machines: { value: string; label: string }[]; shifts: { value: string; label: string }[]; customers: { value: string; label: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const qs = (patch: Partial<Record<string, string>>) => {
    const p = new URLSearchParams({ tab, from: filters.from, to: filters.to, ...(filters.machine ? { machine: filters.machine } : {}), ...(filters.shift ? { shift: filters.shift } : {}), ...(filters.customer ? { customer: filters.customer } : {}),
      ...Object.fromEntries(textFilterKeys.filter((k) => filters[k]).map((k) => [k, filters[k]!])) });
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    return p.toString();
  };
  const go = (patch: Partial<Record<string, string>>) => router.push(`${pathname}?${qs(patch)}`);
  const meta = reportTabs.find((t) => t.id === tab)!;
  const isFg = meta.group === "fg";
  const currentOnly = ["wip", "fg_stock", "fg_customer", "fg_product", "fg_job", "order_dispatch", "pending_dispatch", "partial_dispatch", "fg_ageing"].includes(tab);
  const usesPeriod = !currentOnly;
  const usesMachine = tab === "daily" || tab === "shift" || tab === "machine";
  const usesShift = tab === "daily" || tab === "shift";
  const usesCustomer = tab !== "machine";

  return (
    <div className="space-y-4">
      <div className="no-print flex gap-2 text-sm">
        <Link href={`${pathname}?${qs({ tab: "daily" })}`} className={cn("rounded-md px-3 py-1.5 font-medium", !isFg ? "bg-navy-900 text-white" : "bg-muted hover:bg-accent")}>Production</Link>
        <Link href={`${pathname}?${qs({ tab: "fg_stock" })}`} className={cn("rounded-md px-3 py-1.5 font-medium", isFg ? "bg-navy-900 text-white" : "bg-muted hover:bg-accent")}>Finished goods & dispatch</Link>
      </div>
      <div className="no-print flex gap-1 overflow-x-auto border-b">
        {reportTabs.filter((t) => (t.group === "fg") === isFg).map((t) => (
          <Link key={t.id} href={`${pathname}?${qs({ tab: t.id })}`}
            className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium", t.id === tab ? "border-primary text-navy-900" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        ))}
      </div>
      <div className="no-print flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {usesPeriod && (
            <div className="flex items-center gap-1">
              <Input type="date" value={filters.from} max={filters.to} onChange={(e) => e.target.value && go({ from: e.target.value })} className="w-40" aria-label="From" />
              <span className="text-muted-foreground">–</span>
              <Input type="date" value={filters.to} min={filters.from} onChange={(e) => e.target.value && go({ to: e.target.value })} className="w-40" aria-label="To" />
            </div>
          )}
          {usesMachine && <FilterSelect label="Machine" value={filters.machine ?? ""} onChange={(v) => go({ machine: v })} options={machines} />}
          {usesShift && <FilterSelect label="Shift" value={filters.shift ?? ""} onChange={(v) => go({ shift: v })} options={shifts} />}
          {usesCustomer && <FilterSelect label="Customer" value={filters.customer ?? ""} onChange={(v) => go({ customer: v })} options={customers} />}
          {isFg && textFilterKeys.map((k) => (
            <Input key={`${k}-${filters[k] ?? ""}`} defaultValue={filters[k] ?? ""} placeholder={k[0].toUpperCase() + k.slice(1)} className="w-32" aria-label={`Filter by ${k}`}
              onKeyDown={(e) => { if (e.key === "Enter") go({ [k]: (e.target as HTMLInputElement).value.trim() }); }}
              onBlur={(e) => { if (e.target.value.trim() !== (filters[k] ?? "")) go({ [k]: e.target.value.trim() }); }} />
          ))}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild><a href={`/reports/export?${qs({})}`}><FileSpreadsheet /> Excel</a></Button>
          <Button variant="outline" onClick={() => window.print()}><Printer /> Print / PDF</Button>
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-navy-900">{report.title}</h2>
        <p className="text-sm text-muted-foreground">{meta.description}</p>
        {report.note && <p className="mt-1 text-xs text-muted-foreground">{report.note}</p>}
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {report.columns.map((c) => <TableHead key={c.key} className={cn("whitespace-nowrap", c.type !== "text" && c.type !== "date" && "text-right")}>{c.label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.length === 0 && (
              <TableRow><TableCell colSpan={report.columns.length} className="py-10 text-center text-muted-foreground">No data for these filters.</TableCell></TableRow>
            )}
            {report.rows.map((r, i) => (
              <TableRow key={i}>
                {report.columns.map((c) => (
                  <TableCell key={c.key} className={cn(c.type !== "text" && c.type !== "date" ? "text-right tabular-nums" : "", c.key === "route" && "min-w-80 text-xs")}>{fmt(r[c.key], c)}</TableCell>
                ))}
              </TableRow>
            ))}
            {report.totals && report.rows.length > 0 && (
              <TableRow className="bg-muted/60 font-semibold hover:bg-muted/60">
                {report.columns.map((c) => <TableCell key={c.key} className={cn(c.type !== "text" && c.type !== "date" && "text-right tabular-nums")}>{fmt(report.totals![c.key], c)}</TableCell>)}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">{report.rows.length} rows · generated {new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date())} IST</p>
    </div>
  );
}
