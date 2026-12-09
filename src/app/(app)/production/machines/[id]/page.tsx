import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadOperators } from "@/lib/planning/queries";
import { loadActiveAssignments } from "@/lib/production/queries";
import type { DowntimeRow, MachineLive, ProductionEntryRow, StatusHistoryRow } from "@/lib/production/types";
import { MachineDetail } from "./machine-detail";

export const metadata: Metadata = { title: "Machine details" };

export default async function MachineDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission("production.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [machineRes, assignments, operators, historyRes, entriesRes, downtimeRes, upcomingRes] = await Promise.all([
    supabase.from("v_machine_live").select("*").eq("id", id).maybeSingle(),
    loadActiveAssignments(supabase, id),
    loadOperators(supabase),
    supabase.from("v_machine_status_history").select("*").eq("machine_id", id).order("changed_at", { ascending: false }).limit(150),
    supabase.from("v_production_entries").select("*").eq("machine_id", id).order("created_at", { ascending: false }).limit(150),
    supabase.from("v_downtime_entries").select("*").eq("machine_id", id).order("started_at", { ascending: false }).limit(100),
    supabase.from("v_schedule").select("id, job_number, process_name, operation_sequence, customer_name, product_name, scheduled_start_at, scheduled_end_at, assignment_status, operation_quantity, planned_quantity, priority, job_operation_id")
      .eq("machine_id", id).in("assignment_status", ["scheduled", "in_progress"]).order("scheduled_start_at").limit(30),
  ]);
  if (!machineRes.data) notFound();
  return (
    <MachineDetail
      machine={machineRes.data as MachineLive}
      assignments={assignments}
      operators={operators}
      history={(historyRes.data ?? []) as StatusHistoryRow[]}
      entries={(entriesRes.data ?? []) as ProductionEntryRow[]}
      downtime={(downtimeRes.data ?? []) as DowntimeRow[]}
      upcoming={(upcomingRes.data ?? []) as UpcomingRow[]}
      canUpdate={ctx.can("production.entry")}
    />
  );
}

export interface UpcomingRow {
  id: string; job_number: string; process_name: string; operation_sequence: number; customer_name: string; product_name: string;
  scheduled_start_at: string; scheduled_end_at: string; assignment_status: string; operation_quantity: number | null; planned_quantity: number;
  priority: "low" | "normal" | "high" | "urgent"; job_operation_id: string;
}
