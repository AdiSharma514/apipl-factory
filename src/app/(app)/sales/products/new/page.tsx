import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SpecForm } from "@/components/sales/spec-form";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { specFormOptions } from "../options";

export const metadata: Metadata = { title: "New product" };

export default async function NewProductPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("products.manage");
  const sp = await searchParams;
  const supabase = await createClient();
  const opts = await specFormOptions(supabase);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Products & specifications" title="New product" description="The product is created with specification revision 1." />
      <SpecForm mode="new" {...opts} product={sp.customer ? { customer_id: sp.customer } : undefined} />
    </div>
  );
}
