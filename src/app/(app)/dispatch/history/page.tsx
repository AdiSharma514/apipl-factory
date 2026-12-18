import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { LoadingSessionRow } from "@/lib/fg/types";
import { HistoryView } from "./history-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dispatch History" };

export default async function HistoryPage() {
  await requirePermission("dispatch.view");
  const supabase = await createClient();
  const { data } = await allRows(supabase.from("v_loading_sessions").select("*").eq("status", "dispatched").order("dispatched_at", { ascending: false }).order("id"), 3000);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Dispatch" title="Dispatch history" description="Every confirmed dispatch (vehicle). Open one for the dispatch note, documents, returns or reversal." />
      <HistoryView rows={(data ?? []) as LoadingSessionRow[]} />
    </div>
  );
}
