import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { PlanEditor } from "@/components/maintenance/plan-editor";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { machineCategory } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Maintenance plan" };

export default async function PlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("maintenance.manage");
  const { id } = await params;
  const sp = await searchParams;
  const isNew = id === "new";
  const supabase = await createClient();
  const [{ data: p }, { data: machines }, { data: people }] = await Promise.all([
    isNew ? Promise.resolve({ data: null }) : supabase.from("maintenance_plans").select("*").eq("id", id).maybeSingle(),
    supabase.from("machines").select("id, machine_name, machine_category, location").eq("is_active", true).order("machine_name"),
    supabase.rpc("qm_people", { p_kind: "technician" }),
  ]);
  if (!isNew && !p) notFound();
  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader eyebrow="Maintenance · plan" title={isNew ? "New preventive maintenance plan" : `${p!.plan_number} · ${p!.activity}`} />
      <PlanEditor id={isNew ? null : id} initial={p ?? { machine_id: sp.machine ?? "", stop_machine: true, is_active: true }}
        machines={(machines ?? []).map((m) => ({ value: m.id, label: m.machine_name, hint: [machineCategory(m.machine_category), m.location].filter(Boolean).join(" · ") }))}
        people={(people ?? []) as { id: string; full_name: string }[]} />
    </div>
  );
}
