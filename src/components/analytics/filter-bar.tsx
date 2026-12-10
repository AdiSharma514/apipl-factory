"use client";
import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { presets, type FilterKey } from "@/lib/analytics/filters";

export interface FilterDef { key: FilterKey; label: string; options: { value: string; label: string }[] }

/** One row of filters above the charts. Every change goes to the URL, so links and exports keep them. */
export function AnalyticsFilterBar({ filters, from, to, preset, showGrain, grain, generatedAt }: {
  filters: FilterDef[]; from: string; to: string; preset: string; showGrain?: boolean; grain?: string; generatedAt?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const go = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    start(() => router.push(`${pathname}?${p.toString()}`));
  };
  const active = filters.some((f) => sp.get(f.key));
  return (
    <div className="no-print mb-5 rounded-lg border bg-card p-3 shadow-xs">
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <div className="w-full sm:w-52">
          <NativeSelect aria-label="Period" value={preset} onChange={(e) => go(e.target.value === "custom" ? { period: null, from, to } : { period: e.target.value, from: null, to: null })}>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </NativeSelect>
        </div>
        {preset === "custom" && (
          <div className="flex items-center gap-1">
            <Input type="date" aria-label="From" value={from} max={to} onChange={(e) => e.target.value && go({ period: null, from: e.target.value, to })} className="w-40" />
            <span className="text-muted-foreground">–</span>
            <Input type="date" aria-label="To" value={to} min={from} onChange={(e) => e.target.value && go({ period: null, from, to: e.target.value })} className="w-40" />
          </div>
        )}
        {showGrain && (
          <div className="w-full sm:w-32">
            <NativeSelect aria-label="Group by" value={grain} onChange={(e) => go({ grain: e.target.value })}>
              <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option>
            </NativeSelect>
          </div>
        )}
        {filters.map((f) => (
          <div key={f.key} className="w-full sm:w-48">
            <NativeSelect aria-label={f.label} value={sp.get(f.key) ?? ""} onChange={(e) => go({ [f.key]: e.target.value || null })}>
              <option value="">{f.label}: All</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </NativeSelect>
          </div>
        ))}
        {active && (
          <Button variant="ghost" size="sm" onClick={() => go(Object.fromEntries(filters.map((f) => [f.key, null])))}><RotateCcw /> Clear filters</Button>
        )}
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {pending && <Loader2 className="size-3.5 animate-spin" />}
          {generatedAt && <span>Live data · as of {new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(generatedAt))} IST</span>}
        </div>
      </div>
    </div>
  );
}
