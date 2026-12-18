import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { QuotationForm } from "@/components/sales/quotation-form";
import { blankQuoteLine as blankLine } from "@/lib/sales/meta";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { salesFormOptions } from "../form-data";

export const metadata: Metadata = { title: "New quotation" };

export default async function NewQuotationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("quotations.manage");
  const sp = await searchParams;
  const supabase = await createClient();
  const opts = await salesFormOptions(supabase);
  const c = opts.customers.find((x) => x.id === sp.customer);
  const p = opts.products.find((x) => x.id === sp.product);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Quotations" title="New quotation" description="Saved as a draft. Submit it for approval before sending it to the customer." />
      <QuotationForm {...opts}
        initial={c ? { customer_id: c.id, contact_id: c.contacts.find((k) => k.is_primary)?.id ?? "", billing_address: c.billing_address ?? "", shipping_address: c.shipping_address ?? c.billing_address ?? "", payment_terms: c.payment_terms ?? "" } : undefined}
        lines={p ? [{ ...blankLine(), product_id: p.id, description: p.product_name, unit_id: p.unit_id ?? "", hsn_code: p.hsn_code ?? "", item_category: p.product_type === "sheet" ? "corrugated_sheet" : "corrugated_box" }] : undefined} />
    </div>
  );
}
