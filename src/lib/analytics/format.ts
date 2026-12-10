/** Cell formatting shared by the analytics table, Excel and PDF exports. */
export type CellType = "text" | "number" | "percent" | "hours" | "minutes" | "date" | "datetime" | "inr" | "badge";
export interface Col { key: string; label: string; type?: CellType; link?: string; help?: string; className?: string; decimals?: number }
export type Row = Record<string, string | number | boolean | null | undefined>;

export function formatCell(v: Row[string], c: Pick<Col, "type" | "decimals">) {
  if (v === null || v === undefined || v === "") return c.type === "text" || !c.type ? "" : "—";
  switch (c.type) {
    case "number": return new Intl.NumberFormat("en-IN", { maximumFractionDigits: c.decimals ?? 2 }).format(Number(v));
    case "percent": return `${Number(v).toFixed(c.decimals ?? 1)}%`;
    case "hours": return Number(v).toFixed(c.decimals ?? 1);
    case "minutes": { const m = Math.round(Number(v)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; }
    case "inr": return `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: c.decimals ?? 2, maximumFractionDigits: c.decimals ?? 2 }).format(Number(v))}`;
    case "date": if (!/^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v);
      return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${String(v).slice(0, 10)}T12:00:00+05:30`));
    case "datetime": if (Number.isNaN(new Date(String(v)).getTime())) return String(v);
      return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(String(v)));
    default: return typeof v === "boolean" ? (v ? "Yes" : "") : String(v);
  }
}
