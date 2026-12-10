import Link from "next/link";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** KPI card. `hint` explains how the number is calculated (gross vs accepted etc.). */
export function KpiCard({ label, value, sub, href, tone, hint, emphasis }: {
  label: string; value: React.ReactNode; sub?: React.ReactNode; href?: string; tone?: "good" | "warn" | "bad" | "neutral"; hint?: string; emphasis?: boolean;
}) {
  const toneCls = tone === "good" ? "text-running" : tone === "warn" ? "text-pending" : tone === "bad" ? "text-breakdown" : "text-navy-900";
  const inner = (
    <div className={cn("h-full rounded-lg border bg-card p-3.5 shadow-xs transition-shadow", href && "hover:border-navy-300 hover:shadow-md", emphasis && "border-l-4 border-l-primary")}>
      <div className="flex items-start justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span>{label}</span>
        {hint && <span title={hint} className="shrink-0 cursor-help"><Info className="size-3.5" aria-label={hint} /></span>}
      </div>
      <div className={cn("mt-1 truncate text-2xl font-semibold tabular-nums", toneCls)}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
  return href ? <Link href={href} className="block">{inner}</Link> : inner;
}

export function Panel({ title, description, actions, children, className }: {
  title: string; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={cn("rounded-lg border bg-card p-4 shadow-xs", className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-navy-900">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 text-xs">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function LinkTabs({ tabs, active, hrefFor }: { tabs: { id: string; label: string }[]; active: string; hrefFor: (id: string) => string }) {
  return (
    <div className="no-print mb-4 flex gap-1 overflow-x-auto border-b">
      {tabs.map((t) => (
        <Link key={t.id} href={hrefFor(t.id)}
          className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium", t.id === active ? "border-primary text-navy-900" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}
        </Link>
      ))}
    </div>
  );
}

export function Note({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-xs text-muted-foreground">{children}</p>;
}

export function NotAvailable({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{children}</div>;
}
