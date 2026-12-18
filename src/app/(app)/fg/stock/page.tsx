import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadLocations } from "@/lib/fg/queries";
import type { FgLotRow, FgStockRow } from "@/lib/fg/types";
import { StockView } from "./stock-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "FG Stock" };

export default async function FgStockPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePermission("fg.view");
  const sp = await searchParams;
  const supabase = await createClient();
  const [lotsRes, stockRes, locations] = await Promise.all([
    allRows(supabase.from("v_fg_lots").select("*").order("received_at", { ascending: false }).order("fg_receipt_id"), 5000),
    allRows(supabase.from("v_fg_stock").select("*").order("fg_receipt_id").order("storage_location_id").order("stock_status").order("dispatch_item_id"), 20000),
    loadLocations(supabase),
  ]);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Finished goods" title="FG stock" description="Every approved lot with its quantities by status. Open a lot to see where it is and to hold, release, move or adjust it." />
      <StockView lots={(lotsRes.data ?? []) as FgLotRow[]} stock={(stockRes.data ?? []) as FgStockRow[]} locations={locations}
        initial={{ status: sp.status ?? "", customer: sp.customer ?? "", q: sp.q ?? "" }}
        perms={{ manage: ctx.can("fg.manage"), approve: ctx.can("fg.approve") }} />
    </div>
  );
}
