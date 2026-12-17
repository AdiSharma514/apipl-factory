/**
 * Analytics period presets and filters, shared by server pages and the client
 * filter bar. Every analytics page keeps its filters in the URL, so a KPI link
 * or an export carries exactly the same filters.
 */
import { addDays, monthStart, todayIst, weekStart } from "@/lib/planning/time";

export type Preset = "today" | "yesterday" | "this_week" | "this_month" | "previous_month" | "this_fy" | "custom";
export const presets: { id: Preset; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "this_week", label: "This week" },
  { id: "this_month", label: "This month" },
  { id: "previous_month", label: "Previous month" },
  { id: "this_fy", label: "Current financial year" },
  { id: "custom", label: "Custom range" },
];

/** Filter keys carried in the URL → database filter names */
export const filterKeys = {
  machine: "machine_id", process: "process_id", shift: "shift_id", customer: "customer_id", product: "product_id", job: "job_id",
  vehicle: "vehicle_id", transporter: "transporter_id", category: "category", material: "material_id", supplier: "supplier_id",
} as const;
export type FilterKey = keyof typeof filterKeys;

export interface AFilters {
  preset: Preset;
  from: string;
  to: string;
  grain: "day" | "week" | "month";
  tab?: string;
  values: Partial<Record<FilterKey, string>>;
}

export function presetRange(p: Exclude<Preset, "custom">, today = todayIst()): { from: string; to: string } {
  switch (p) {
    case "today": return { from: today, to: today };
    case "yesterday": return { from: addDays(today, -1), to: addDays(today, -1) };
    case "this_week": return { from: weekStart(today), to: today };
    case "this_month": return { from: monthStart(today), to: today };
    case "previous_month": {
      const first = monthStart(today);
      const lastPrev = addDays(first, -1);
      return { from: monthStart(lastPrev), to: lastPrev };
    }
    case "this_fy": {
      const y = Number(today.slice(0, 4));
      const startYear = Number(today.slice(5, 7)) >= 4 ? y : y - 1;
      return { from: `${startYear}-04-01`, to: today };
    }
  }
}

const ymd = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const safe = (v?: string) => (v && /^[0-9a-zA-Z_-]{1,40}$/.test(v) ? v : undefined);

export function parseAnalytics(sp: Record<string, string | string[] | undefined>, defaultPreset: Exclude<Preset, "custom"> = "today"): AFilters {
  const get = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };
  const from = ymd(get("from"));
  const to = ymd(get("to"));
  let preset = (presets.some((p) => p.id === get("period")) ? get("period") : undefined) as Preset | undefined;
  let range: { from: string; to: string };
  if (preset && preset !== "custom") range = presetRange(preset);
  else if (from || to) { preset = "custom"; range = { from: from ?? to!, to: to ?? from! }; }
  else { preset = defaultPreset; range = presetRange(defaultPreset); }
  if (range.from > range.to) range = { from: range.to, to: range.from };
  // keep queries bounded: at most ~2 financial years
  if (range.from < addDays(range.to, -800)) range.from = addDays(range.to, -800);
  const grainRaw = get("grain");
  const days = (new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400000 + 1;
  const grain = grainRaw === "week" || grainRaw === "month" || grainRaw === "day" ? grainRaw : days > 92 ? "month" : days > 31 ? "week" : "day";
  const values: AFilters["values"] = {};
  for (const k of Object.keys(filterKeys) as FilterKey[]) { const v = safe(get(k)); if (v) values[k] = v; }
  return { preset: preset!, from: range.from, to: range.to, grain, tab: safe(get("tab")), values };
}

/** Filters for the database functions ({machine_id: …}) */
export function rpcFilters(f: AFilters, only?: FilterKey[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.values) as [FilterKey, string][]) {
    if (!v || (only && !only.includes(k))) continue;
    out[filterKeys[k]] = v;
  }
  return out;
}

/** Query string for links that keep the period and filters */
export function analyticsQs(f: AFilters, patch: Record<string, string | undefined | null> = {}): string {
  const p = new URLSearchParams();
  if (f.preset === "custom") { p.set("from", f.from); p.set("to", f.to); } else p.set("period", f.preset);
  for (const [k, v] of Object.entries(f.values)) if (v) p.set(k, v);
  if (f.tab) p.set("tab", f.tab);
  for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
  return p.toString();
}

export function periodLabel(f: AFilters) {
  const fmt = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${d}T12:00:00+05:30`));
  const name = presets.find((p) => p.id === f.preset)?.label;
  const range = f.from === f.to ? fmt(f.from) : `${fmt(f.from)} – ${fmt(f.to)}`;
  return f.preset === "custom" ? range : `${name} · ${range}`;
}
