import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { QuotationForm, type QLine } from "@/components/sales/quotation-form";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/sales/meta";
import { salesFormOptions } from "../../form-data";

export const metadata: Metadata = { title: "Edit quotation" };
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function EditQuotationPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("quotations.manage");
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: q }, { data: items }, opts] = await Promise.all([
    supabase.from("quotations").select("*").eq("id", id).maybeSingle(),
    supabase.from("quotation_items").select("*").eq("quotation_id", id).order("line_no"),
    salesFormOptions(supabase),
  ]);
  if (!q) notFound();
  if (q.status !== "draft") redirect(`/sales/quotations/${id}`);
  const keys = ["customer_id", "contact_id", "quotation_date", "valid_until", "subject", "billing_address", "shipping_address", "payment_terms", "delivery_terms", "freight_charges", "other_charges",
    "other_charges_label", "discount_amount", "remarks", "terms"];
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow={label(q)} title="Edit quotation" description="Draft — changes are saved directly." />
      <QuotationForm id={id} revisionLabel={label(q)} {...opts} initial={Object.fromEntries(keys.map((k) => [k, s((q as Record<string, unknown>)[k])]))}
        lines={(items ?? []).map<QLine>((i) => ({ key: i.id, item_category: i.item_category, product_id: s(i.product_id), description: s(i.description), quantity: s(Number(i.quantity)), unit_id: s(i.unit_id),
          basic_rate: s(Number(i.basic_rate)), discount_pct: s(Number(i.discount_pct)), freight_per_unit: s(Number(i.freight_per_unit)), gst_pct: s(Number(i.gst_pct)), hsn_code: s(i.hsn_code), remarks: s(i.remarks) }))} />
    </div>
  );
}
