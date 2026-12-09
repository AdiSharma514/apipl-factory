/** Report definitions shared by the server builder and the client view. */
export type ReportTab = "daily" | "machine" | "job" | "shift" | "wip";
export const reportTabs: { id: ReportTab; label: string; description: string }[] = [
  { id: "daily", label: "Daily production", description: "Gross, rejected and accepted quantity per day and machine (posted entries, by shift date)." },
  { id: "machine", label: "Machine-wise", description: "Running, idle and downtime hours from the machine status history, utilisation % (running ÷ time covered) and output." },
  { id: "job", label: "Job-wise", description: "Planned vs accepted at every operation for jobs with production in the period or still open." },
  { id: "shift", label: "Shift-wise", description: "Output per shift and machine, with rejection %." },
  { id: "wip", label: "WIP & ageing", description: "Current WIP at every operation with age of the oldest quantity still waiting (FIFO)." },
];

export interface ReportFilters { from: string; to: string; machine?: string; shift?: string; customer?: string }
export type ColType = "text" | "number" | "percent" | "hours" | "date";
export interface ReportColumn { key: string; label: string; type: ColType }
export interface ReportData {
  tab: ReportTab; title: string; columns: ReportColumn[]; rows: Record<string, string | number | null>[];
  totals?: Record<string, string | number | null>; note?: string;
}

