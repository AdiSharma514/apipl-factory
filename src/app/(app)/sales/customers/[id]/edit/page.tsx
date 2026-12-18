import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { CustomerForm, type Address, type Contact } from "@/components/sales/customer-form";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Edit customer" };
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("customers.manage");
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: c }, { data: contacts }, { data: addresses }, { data: t }] = await Promise.all([
    supabase.from("customers").select("*").eq("id", id).maybeSingle(),
    supabase.from("customer_contacts").select("*").eq("customer_id", id).order("is_primary", { ascending: false }).order("created_at"),
    supabase.from("customer_addresses").select("*").eq("customer_id", id).eq("is_active", true).order("address_type").order("created_at"),
    supabase.from("transporters").select("id, transporter_name").eq("is_active", true).order("transporter_name"),
  ]);
  if (!c) notFound();
  const keys = ["customer_name", "company_name", "gst_number", "pan", "city", "state", "pin_code", "customer_category", "payment_terms", "credit_period_days", "credit_limit",
    "default_gst_pct", "freight_terms", "preferred_transporter_id", "special_instructions", "opening_balance", "opening_balance_date", "alt_mobile"];
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow={c.customer_name} title="Edit customer" />
      <CustomerForm id={id} transporters={(t ?? []).map((x) => ({ value: x.id, label: x.transporter_name }))}
        initial={Object.fromEntries(keys.map((k) => [k, s((c as Record<string, unknown>)[k])]))}
        contacts={(contacts ?? []).map<Contact>((x) => ({ id: x.id, contact_name: s(x.contact_name), designation: s(x.designation), mobile: s(x.mobile), email: s(x.email), is_primary: !!x.is_primary, remarks: s(x.remarks) }))}
        addresses={(addresses ?? []).map<Address>((x) => ({ id: x.id, address_type: x.address_type, label: s(x.label), address: s(x.address), city: s(x.city), state: s(x.state), pin_code: s(x.pin_code), gstin: s(x.gstin), is_default: !!x.is_default }))} />
    </div>
  );
}
