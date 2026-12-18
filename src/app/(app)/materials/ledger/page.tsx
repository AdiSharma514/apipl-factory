import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { AnalyticsTable } from "@/components/analytics/table";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { ledgerTypeLabels, todayIst } from "@/lib/purchase/meta";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Inventory ledger" };

export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["materials.view", "materials.manage", "materials.issue"]);
  const sp = await searchParams;
  const to = sp.to || todayIst();
  const from = sp.from || new Date(new Date(`${to}T12:00:00+05:30`).getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const supabase = await createClient();
  let q = supabase.from("v_inventory_ledger").select("*").gte("txn_date", `${from}T00:00:00+05:30`).lte("txn_date", `${to}T23:59:59.999+05:30`).order("transaction_id", { ascending: false });
  if (sp.material) q = q.eq("material_id", sp.material);
  if (sp.type) q = q.eq("txn_type", sp.type);
  if (sp.reel) q = q.ilike("lot_number", `%${sp.reel}%`);
  const [{ data }, { data: mats }] = await Promise.all([allRows(q, 5000), allRows(supabase.from("materials").select("id, material_code, material_name").order("material_code").order("id"))]);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Inventory" title="Inventory ledger"
        description="Every stock movement with its document, quantity in / out of the store and the reel's balance after it. Rows are permanent — corrections are new movements." />
      <form className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3" method="get">
        <label className="text-xs">From<Input type="date" name="from" defaultValue={from} /></label>
        <label className="text-xs">To<Input type="date" name="to" defaultValue={to} /></label>
        <label className="text-xs">Material<NativeSelect name="material" defaultValue={sp.material ?? ""} className="w-60"><option value="">All</option>{(mats ?? []).map((m) => <option key={m.id} value={m.id}>{m.material_name}</option>)}</NativeSelect></label>
        <label className="text-xs">Type<NativeSelect name="type" defaultValue={sp.type ?? ""} className="w-48"><option value="">All</option>{Object.entries(ledgerTypeLabels).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect></label>
        <label className="text-xs">Reel / lot<Input name="reel" defaultValue={sp.reel ?? ""} placeholder="RL-…" /></label>
        <Button type="submit">Show</Button>
      </form>
      <AnalyticsTable pageSize={50} initialSort={{ key: "at", dir: "desc" }}
        cols={[{ key: "at", label: "Date / time", type: "datetime" }, { key: "type", label: "Type" }, { key: "ref", label: "Reference" },
          { key: "reel", label: "Reel / lot reference" }, { key: "material", label: "Material" }, { key: "job", label: "Job" }, { key: "in", label: "Qty in", type: "number", decimals: 3 },
          { key: "out", label: "Qty out", type: "number", decimals: 3 }, { key: "floor", label: "Floor ±", type: "number", decimals: 3, help: "Change in material issued to the floor" },
          { key: "bal", label: "Balance after", type: "number", decimals: 3 }, { key: "user", label: "User" }, { key: "remarks", label: "Remarks" }]}
        rows={(data ?? []).map((t) => ({ id: Number(t.transaction_id), at: t.txn_date, type: t.transaction_type, ref: t.reference_document, reel: t.lot_number, material: t.material_name,
          job: t.job_number ?? "", in: Number(t.qty_in) || null, out: Number(t.qty_out) || null, floor: Number(t.floor_change) || null, bal: Number(t.balance_after), user: t.user_name, remarks: t.remarks ?? "" }))}
        empty="No movements in this period." />
      {(data?.length ?? 0) >= 5000 && <p className="mt-2 text-xs text-muted-foreground">Showing the latest 5,000 movements — narrow the dates or filters.</p>}
    </div>
  );
}
