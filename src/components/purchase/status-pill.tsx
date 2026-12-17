import { Badge } from "@/components/ui/badge";
import type { StatusMeta } from "@/lib/purchase/meta";

export function StatusPill({ meta, status }: { meta: StatusMeta; status: unknown }) {
  const m = meta[String(status)] ?? { label: String(status ?? "—").replace(/_/g, " "), variant: "outline" as const };
  return <Badge variant={m.variant}>{m.label}</Badge>;
}

/** Two-column label / value list for document headers. */
export function Facts({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
      {items.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => (
        <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium text-navy-900">{v}</dd></div>
      ))}
    </dl>
  );
}
