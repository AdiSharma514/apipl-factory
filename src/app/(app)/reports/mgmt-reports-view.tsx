"use client";
import Link from "next/link";
import { FileDown, FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnalyticsFilterBar, type FilterDef } from "@/components/analytics/filter-bar";
import { AnalyticsTable, type Col } from "@/components/analytics/table";
import { cn } from "@/lib/utils";

export function MgmtReportsView({ reports, active, title, description, columns, rows, totals, note, filters, from, to, preset, qs, current, legacy, generatedAt }: {
  reports: { id: string; label: string }[]; active: string; title: string; description: string; columns: Col[]; rows: Record<string, string | number | boolean | null>[];
  totals?: Record<string, string | number | null>; note?: string; filters: FilterDef[]; from: string; to: string; preset: string; qs: string; current?: boolean; legacy: boolean; generatedAt: string;
}) {
  return (
    <div className="space-y-4">
      <div className="no-print flex gap-2 text-sm">
        {legacy && <Link href="/reports?tab=daily" className="rounded-md bg-muted px-3 py-1.5 font-medium hover:bg-accent">Production</Link>}
        {legacy && <Link href="/reports?tab=fg_stock" className="rounded-md bg-muted px-3 py-1.5 font-medium hover:bg-accent">Finished goods & dispatch</Link>}
        <span className="rounded-md bg-navy-900 px-3 py-1.5 font-medium text-white">Management</span>
      </div>
      <div className="no-print flex gap-1 overflow-x-auto border-b">
        {reports.map((r) => (
          <Link key={r.id} href={`/reports?report=${r.id}`}
            className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium", r.id === active ? "border-primary text-navy-900" : "border-transparent text-muted-foreground hover:text-foreground")}>{r.label}</Link>
        ))}
      </div>
      <AnalyticsFilterBar filters={filters} from={from} to={to} preset={preset} generatedAt={generatedAt} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-navy-900">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}{current ? " The period does not apply — this is the current position." : ""}</p>
          {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
        </div>
        <div className="no-print flex shrink-0 gap-2">
          <Button variant="outline" asChild><a href={`/reports/export?${qs}`}><FileSpreadsheet /> Excel</a></Button>
          <Button variant="outline" asChild><a href={`/reports/pdf?${qs}`}><FileDown /> PDF</a></Button>
          <Button variant="ghost" onClick={() => window.print()}><Printer /> Print</Button>
        </div>
      </div>
      <AnalyticsTable cols={columns} rows={rows} totals={totals} />
      <p className="text-xs text-muted-foreground">{rows.length} rows · exports use the same filters · generated {new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(generatedAt))} IST</p>
    </div>
  );
}
