import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardPlus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, todayIst } from "@/lib/planning/time";
import type { ProductionEntryRow } from "@/lib/production/types";
import { EntriesView } from "./entries-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Production entries" };

const ymd = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export default async function EntriesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; status?: string }> }) {
  const ctx = await requirePermission("production.view");
  const sp = await searchParams;
  const to = ymd(sp.to) ?? todayIst();
  const from = ymd(sp.from) ?? addDays(to, -6);
  const supabase = await createClient();
  const [rangeRes, pendingRes, reasonsRes] = await Promise.all([
    allRows(supabase.from("v_production_entries").select("*").gte("entry_date", from).lte("entry_date", to).order("created_at", { ascending: false }).order("id"), 2000),
    allRows(supabase.from("v_production_entries").select("*").eq("entry_status", "pending_approval").order("created_at").order("id")),
    allRows(supabase.from("v_production_entry_rejections").select("production_entry_id, reason, quantity").gte("entry_date", from).lte("entry_date", to).order("id"), 5000),
  ]);
  const reasons: Record<string, { reason: string; quantity: number }[]> = {};
  for (const r of (reasonsRes.data ?? []) as { production_entry_id: string; reason: string; quantity: number }[]) (reasons[r.production_entry_id] ??= []).push({ reason: r.reason, quantity: Number(r.quantity) });
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader
        eyebrow="Production"
        title="Production entries"
        description="Every quantity recorded on the shop floor. Entries are permanent — corrections are added as adjustments or reversals and kept in the history."
        actions={ctx.can("production.entry") ? <Button asChild><Link href="/production/entry"><ClipboardPlus /> Record production</Link></Button> : undefined}
      />
      <EntriesView
        rows={(rangeRes.data ?? []) as ProductionEntryRow[]}
        pending={(pendingRes.data ?? []) as ProductionEntryRow[]}
        from={from} to={to} initialStatus={sp.status ?? ""}
        userId={ctx.userId} reasons={reasons}
        perms={{ entry: ctx.can("production.entry"), approve: ctx.can("production.approve") }}
      />
    </div>
  );
}
