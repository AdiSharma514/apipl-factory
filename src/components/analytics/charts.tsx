"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Small SVG charts drawn from real rows. One y-axis per chart, thin marks
 * (2px lines, ≤24px bars with 4px rounded data ends), hover tooltip on every
 * chart, legend for 2+ series. Colours: categorical slots in fixed order; a
 * target / plan is a neutral dashed reference line.
 */
import { REFERENCE, SERIES } from "@/lib/analytics/colors";
export { REFERENCE, SERIES };

const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useIso(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
/** Named formats (functions cannot be passed from server pages to these client charts). */
export type Fmt = "number" | "compact" | "minutes" | "pct0" | "pct1" | "pct2";
const fmtFn = (f: Fmt | undefined, fallback: (n: number) => string) => {
  switch (f) {
    case "number": return (n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n);
    case "compact": return (n: number) => new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n);
    case "minutes": return (n: number) => (n >= 60 ? `${Math.floor(n / 60)}h ${String(Math.round(n % 60)).padStart(2, "0")}m` : `${Math.round(n)} min`);
    case "pct0": return (n: number) => `${n.toFixed(0)}%`;
    case "pct1": return (n: number) => `${n.toFixed(1)}%`;
    case "pct2": return (n: number) => `${n.toFixed(2)}%`;
    default: return fallback;
  }
};
const compact = (n: number) => new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n);

export interface Series { name: string; values: (number | null)[]; color?: string; dashed?: boolean }

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {series.map((s, i) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden><line x1="0" y1="4" x2="16" y2="4" stroke={s.color ?? SERIES[i]} strokeWidth={s.dashed ? 2 : 3} strokeDasharray={s.dashed ? "4 3" : undefined} strokeLinecap="round" /></svg>
          {s.name}
        </span>
      ))}
    </div>
  );
}

function Tooltip({ x, y, width, title, rows }: { x: number; y: number; width: number; title: string; rows: { name: string; value: string; color: string }[] }) {
  const left = Math.min(Math.max(x + 12, 4), width - 190);
  return (
    <div className="pointer-events-none absolute z-10 w-[180px] rounded-md border bg-card px-2.5 py-2 text-xs shadow-lg" style={{ left, top: Math.max(0, y - 10) }}>
      <div className="mb-1 font-semibold text-navy-900">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground"><span className="size-2 rounded-full" style={{ background: r.color }} />{r.name}</span>
          <span className="font-medium tabular-nums text-foreground">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function Axis({ max, h, top, width, left, format }: { max: number; h: number; top: number; width: number; left: number; format: (n: number) => string }) {
  return (
    <g>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = top + h - t * h;
        return (
          <g key={t}>
            <line x1={left} x2={width} y1={y} y2={y} stroke="var(--border)" strokeWidth={1} />
            <text x={left - 6} y={y + 3} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">{format(max * t)}</text>
          </g>
        );
      })}
    </g>
  );
}

function xTicks(n: number, maxTicks: number) {
  if (n <= maxTicks) return Array.from({ length: n }, (_, i) => i);
  const step = Math.ceil(n / maxTicks);
  return Array.from({ length: n }, (_, i) => i).filter((i) => i % step === 0 || i === n - 1);
}

/** Line chart with a crosshair tooltip. */
export function LineChart({ labels, series, height = 220, format: fmtName, valueFormat: vfName, empty }: {
  labels: string[]; series: Series[]; height?: number; format?: Fmt; valueFormat?: Fmt; empty?: string;
}) {
  const format = fmtFn(fmtName, compact);
  const valueFormat = vfName ? fmtFn(vfName, compact) : undefined;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const vf = valueFormat ?? ((n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n));
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (!labels.length || !all.length) return <div className="grid h-40 place-items-center text-sm text-muted-foreground">{empty ?? "No data for this period."}</div>;
  const left = 44, top = 8, bottom = 22, h = height - top - bottom;
  const max = niceMax(Math.max(...all, 0));
  const xs = (i: number) => left + (labels.length === 1 ? (width - left) / 2 : (i * (width - left - 8)) / (labels.length - 1));
  const ys = (v: number) => top + h - (v / max) * h;
  return (
    <div ref={ref} className="relative w-full">
      <Legend series={series} />
      <svg width={width} height={height} role="img" aria-label={`Line chart: ${series.map((s) => s.name).join(", ")}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect();
          const x = e.clientX - r.left;
          let best = 0;
          labels.forEach((_, i) => { if (Math.abs(xs(i) - x) < Math.abs(xs(best) - x)) best = i; });
          setHover(best);
        }}>
        <Axis max={max} h={h} top={top} width={width} left={left} format={format} />
        {xTicks(labels.length, Math.max(2, Math.floor(width / 80))).map((i) => (
          <text key={i} x={xs(i)} y={height - 6} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">{labels[i]}</text>
        ))}
        {hover !== null && <line x1={xs(hover)} x2={xs(hover)} y1={top} y2={top + h} stroke="var(--navy-300)" strokeWidth={1} />}
        {series.map((s, si) => {
          const color = s.color ?? SERIES[si];
          const pts = s.values.map((v, i) => (v === null ? null : `${xs(i)},${ys(v)}`));
          const segs: string[][] = [[]];
          pts.forEach((p) => { if (p) segs[segs.length - 1].push(p); else segs.push([]); });
          return (
            <g key={s.name}>
              {segs.filter((g) => g.length > 1).map((g, k) => (
                <polyline key={k} points={g.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? "5 4" : undefined} />
              ))}
              {(labels.length <= 40 || hover !== null) && s.values.map((v, i) => v !== null && (labels.length <= 40 || i === hover) && (
                <circle key={i} cx={xs(i)} cy={ys(v)} r={i === hover ? 4.5 : 3} fill={color} stroke="var(--card)" strokeWidth={2} />
              ))}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <Tooltip x={xs(hover)} y={top} width={width} title={labels[hover]}
          rows={series.map((s, si) => ({ name: s.name, value: s.values[hover] === null ? "—" : vf(s.values[hover]!), color: s.color ?? SERIES[si] }))} />
      )}
    </div>
  );
}

/** Stacked column chart (2px surface gap between segments, rounded top end). */
export function StackedBars({ labels, series, height = 220, format: fmtName, valueFormat: vfName, empty, hrefs }: {
  labels: string[]; series: Series[]; height?: number; format?: Fmt; valueFormat?: Fmt; empty?: string; hrefs?: (string | null)[];
}) {
  const format = fmtFn(fmtName, compact);
  const valueFormat = vfName ? fmtFn(vfName, compact) : undefined;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const vf = valueFormat ?? ((n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n));
  const totals = labels.map((_, i) => series.reduce((t, s) => t + Math.max(0, s.values[i] ?? 0), 0));
  if (!labels.length || totals.every((t) => t === 0)) return <div className="grid h-40 place-items-center text-sm text-muted-foreground">{empty ?? "No data for this period."}</div>;
  const left = 44, top = 8, bottom = 22, h = height - top - bottom;
  const max = niceMax(Math.max(...totals));
  const band = (width - left - 4) / labels.length;
  const bw = Math.max(3, Math.min(24, band * 0.6));
  return (
    <div ref={ref} className="relative w-full">
      <Legend series={series} />
      <svg width={width} height={height} role="img" aria-label={`Column chart: ${series.map((s) => s.name).join(", ")}`} onMouseLeave={() => setHover(null)}>
        <Axis max={max} h={h} top={top} width={width} left={left} format={format} />
        {xTicks(labels.length, Math.max(2, Math.floor(width / 70))).map((i) => (
          <text key={i} x={left + band * i + band / 2} y={height - 6} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">{labels[i]}</text>
        ))}
        {labels.map((l, i) => {
          let y = top + h;
          const x = left + band * i + (band - bw) / 2;
          const segs = series.map((s, si) => ({ v: Math.max(0, s.values[i] ?? 0), color: s.color ?? SERIES[si] })).filter((s) => s.v > 0);
          const bar = (
            <g key={l + i} onMouseEnter={() => setHover(i)} style={{ cursor: hrefs?.[i] ? "pointer" : undefined }}>
              <rect x={left + band * i} y={top} width={band} height={h} fill="transparent" />
              {segs.map((s, k) => {
                const sh = (s.v / max) * h;
                const gap = k > 0 ? 2 : 0;
                y -= sh;
                const isTop = k === segs.length - 1;
                const r = isTop ? Math.min(4, bw / 2, sh) : 0;
                const ry = y + gap;
                const hh = Math.max(0, sh - gap);
                return isTop ? (
                  <path key={k} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.55}
                    d={`M${x},${ry + hh} V${ry + r} Q${x},${ry} ${x + r},${ry} H${x + bw - r} Q${x + bw},${ry} ${x + bw},${ry + r} V${ry + hh} Z`} />
                ) : <rect key={k} x={x} y={ry} width={bw} height={hh} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.55} />;
              })}
            </g>
          );
          return hrefs?.[i] ? <a key={l + i} href={hrefs[i]!}>{bar}</a> : bar;
        })}
      </svg>
      {hover !== null && (
        <Tooltip x={left + band * hover + band / 2} y={top} width={width} title={labels[hover]}
          rows={[...series.map((s, si) => ({ name: s.name, value: s.values[hover] === null ? "—" : vf(s.values[hover]!), color: s.color ?? SERIES[si] })),
            ...(series.length > 1 ? [{ name: "Total", value: vf(totals[hover]), color: "transparent" }] : [])]} />
      )}
    </div>
  );
}

/** Ranked horizontal bars (HTML) — machine-wise, cause-wise, process-wise. */
export function HBars({ rows, format, empty, color = SERIES[0], className }: {
  rows: { label: string; value: number; sub?: string; href?: string; color?: string; title?: string }[];
  format?: Fmt; empty?: string; color?: string; className?: string;
}) {
  const f = fmtFn(format, (n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n));
  if (!rows.length) return <div className="grid h-24 place-items-center text-sm text-muted-foreground">{empty ?? "No data for this period."}</div>;
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  return (
    <ul className={cn("space-y-2", className)}>
      {rows.map((r) => {
        const inner = (
          <div className="group" title={r.title ?? `${r.label}: ${f(r.value)}${r.sub ? ` · ${r.sub}` : ""}`}>
            <div className="mb-0.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium text-foreground group-hover:underline">{r.label}</span>
              <span className="shrink-0 tabular-nums text-foreground">{f(r.value)}{r.sub && <span className="ml-1.5 text-xs text-muted-foreground">{r.sub}</span>}</span>
            </div>
            <div className="h-2 rounded-full bg-muted">
              <div className="h-2 rounded-full" style={{ width: `${Math.max(1.5, (Math.max(0, r.value) / max) * 100)}%`, background: r.color ?? color }} />
            </div>
          </div>
        );
        return <li key={r.label}>{r.href ? <a href={r.href} className="block">{inner}</a> : inner}</li>;
      })}
    </ul>
  );
}

/** Thin meter against a target (OEE components). */
export function Meter({ value: raw, target: rawTarget, label }: { value: number | string | null; target?: number | string | null; label?: string }) {
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw))) return <span className="text-xs text-muted-foreground">Insufficient data</span>;
  const value = Number(raw);
  const target = rawTarget === null || rawTarget === undefined || rawTarget === "" ? null : Number(rawTarget);
  const ok = target === null || target === undefined || value >= target;
  return (
    <div className="min-w-24" title={`${label ?? ""} ${value.toFixed(1)}%${target ? ` · target ${target}%` : ""}`}>
      <div className="flex items-baseline justify-between text-sm tabular-nums">
        <span className="font-medium">{value.toFixed(1)}%</span>
        {target ? <span className="text-[11px] text-muted-foreground">/{target}%</span> : null}
      </div>
      <div className="relative mt-0.5 h-1.5 rounded-full bg-muted">
        <div className={cn("h-1.5 rounded-full", ok ? "bg-running" : "bg-pending")} style={{ width: `${Math.min(100, Math.max(1, value))}%` }} />
        {target ? <div className="absolute -top-0.5 h-2.5 w-0.5 bg-navy-700" style={{ left: `${Math.min(100, target)}%` }} /> : null}
      </div>
    </div>
  );
}
