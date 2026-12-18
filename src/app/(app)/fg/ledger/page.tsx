import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, istDayStart, todayIst } from "@/lib/planning/time";
import type { LedgerRow } from "@/lib/fg/types";
import { LedgerView } from "./ledger-view";
import { loadLocationNames } from "@/lib/fg/queries";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Stock Ledger" };
const ymd = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("fg.view");
  const sp = await searchParams;
  const to = ymd(sp.to) ?? todayIst();
  const from = ymd(sp.from) ?? addDays(to, -29);
  const supabase = await createClient();
  let q = supabase.from("v_fg_ledger").select("*").order("id", { ascending: false });
  if (sp.lot) q = q.eq("receipt_number", sp.lot);
  else q = q.gte("transaction_date", istDayStart(from).toISOString()).lt("transaction_date", istDayStart(addDays(to, 1)).toISOString());
  const { data } = await allRows(q, 5000);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Finished goods" title="Stock ledger"
        description="Every stock movement. A movement shows as two lines (out of one status, into another) with the same transaction number; the ledger is the only source of stock figures." />
      <LedgerView rows={(data ?? []) as LedgerRow[]} from={from} to={to} lot={sp.lot ?? null} locNames={await loadLocationNames(supabase)} />
    </div>
  );
}
