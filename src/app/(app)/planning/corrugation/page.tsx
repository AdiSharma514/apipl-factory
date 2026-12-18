import type { Metadata } from "next";
import Link from "next/link";
import { FileUp } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatDateTime } from "@/lib/utils";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Corrugation Plans" };

const statusVariant = { draft: "pending", applied: "running", cancelled: "breakdown" } as const;

export default async function CorrugationPlansPage() {
  const ctx = await requirePermission("planning.view");
  const supabase = await createClient();
  const { data: plans } = await supabase
    .from("corrugation_plans")
    .select("id, plan_number, plan_date, status, source_type, source_file_name, apply_summary, created_at")
    .order("plan_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  const { data: counts } = await allRows(supabase.from("corrugation_plan_items").select("plan_id").order("id"));
  const itemCount = new Map<string, number>();
  for (const c of counts ?? []) itemCount.set(c.plan_id as string, (itemCount.get(c.plan_id as string) ?? 0) + 1);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow="Production Planning"
        title="Corrugation line plans"
        description="Daily corrugator planning sheets (API-PRD-F-01). Import the sheet as PDF or Excel, review, then apply it to create orders and jobs and book the corrugator."
        actions={ctx.can("planning.manage") && <Button asChild><Link href="/planning/corrugation/import"><FileUp /> Import planning sheet</Link></Button>}
      />
      <div className="overflow-hidden rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Plan</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Items</TableHead>
              <TableHead className="hidden md:table-cell">Source</TableHead><TableHead className="hidden md:table-cell">Result</TableHead><TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(plans ?? []).length === 0 && (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={6} className="py-12 text-center text-sm text-muted-foreground">No plans yet. Import your first planning sheet.</TableCell></TableRow>
            )}
            {(plans ?? []).map((p) => {
              const s = p.apply_summary as Record<string, number> | null;
              return (
                <TableRow key={p.id}>
                  <TableCell><Link href={`/planning/corrugation/${p.id}`} className="font-mono text-[13px] font-medium text-navy-900 hover:underline">{p.plan_number}</Link></TableCell>
                  <TableCell>{formatDate(p.plan_date as string)}</TableCell>
                  <TableCell className="text-right tabular-nums">{itemCount.get(p.id as string) ?? 0}</TableCell>
                  <TableCell className="hidden max-w-xs truncate text-xs text-muted-foreground md:table-cell">{(p.source_type as string).toUpperCase()} · {p.source_file_name ?? "—"} · {formatDateTime(p.created_at as string)}</TableCell>
                  <TableCell className="hidden text-xs md:table-cell">{s ? `${s.jobs} jobs · ${s.orders} orders · ${s.scheduled} booked` : "—"}</TableCell>
                  <TableCell><Badge variant={statusVariant[p.status as keyof typeof statusVariant]} dot>{String(p.status).replace(/^./, (c) => c.toUpperCase())}</Badge></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
