import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { CustomerForm } from "@/components/sales/customer-form";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "New customer" };

export default async function NewCustomerPage() {
  await requirePermission("customers.manage");
  const supabase = await createClient();
  const { data: t } = await supabase.from("transporters").select("id, transporter_name").eq("is_active", true).order("transporter_name");
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Customers" title="New customer" />
      <CustomerForm transporters={(t ?? []).map((x) => ({ value: x.id, label: x.transporter_name }))} />
    </div>
  );
}
