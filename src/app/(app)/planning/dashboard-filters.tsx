"use client";
import { usePathname, useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { FilterSelect } from "@/components/data-table/toolbar";
import { priorityMeta } from "@/lib/planning/meta";

export function DashboardFilters({
  day, customers, machines, values,
}: {
  day: string; customers: { value: string; label: string }[]; machines: { value: string; label: string }[];
  values: { customer?: string; machine?: string; priority?: string };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const set = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ date: day, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v)) as Record<string, string>, ...patch });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    router.push(`${pathname}?${p.toString()}`);
  };
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Input type="date" value={day} onChange={(e) => e.target.value && set({ date: e.target.value })} className="w-full sm:w-40" aria-label="Plan date" />
      <FilterSelect label="Customer" value={values.customer ?? ""} onChange={(v) => set({ customer: v })} options={customers} />
      <FilterSelect label="Machine" value={values.machine ?? ""} onChange={(v) => set({ machine: v })} options={machines} />
      <FilterSelect label="Priority" value={values.priority ?? ""} onChange={(v) => set({ priority: v })} options={Object.entries(priorityMeta).map(([value, m]) => ({ value, label: m.label }))} />
    </div>
  );
}
