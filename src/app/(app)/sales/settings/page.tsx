import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/analytics/ui";
import { SalesSettingsForm, TemplateEditor } from "@/components/sales/sales-settings-form";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Sales settings" };

export default async function SalesSettingsPage() {
  await requirePermission("settings.manage");
  const supabase = await createClient();
  const [{ data: s }, { data: roles }, { data: rp }, { data: templates }] = await Promise.all([
    supabase.from("application_settings").select("key, value").is("plant_id", null).in("key", ["sales.gst_defaults", "sales.hsn_defaults", "sales.approval_limits", "sales.quotation_validity_days", "sales.quotation_terms"]),
    supabase.from("roles").select("id, code, name").order("rank"),
    supabase.from("role_permissions").select("role_id, permission:permissions(code)"),
    supabase.from("message_templates").select("*").order("channel").order("name"),
  ]);
  const get = (k: string) => (s ?? []).find((x) => x.key === k)?.value;
  const approvers = new Set((rp ?? []).filter((x) => (x.permission as unknown as { code: string } | null)?.code === "orders.approve").map((x) => x.role_id));
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader eyebrow="Sales" title="Sales settings" description="GST and HSN defaults, order approval limits by role, quotation validity and terms, and customer message templates." />
      <Panel title="Defaults and approval limits">
        <SalesSettingsForm gst={(get("sales.gst_defaults") ?? {}) as Record<string, number>} hsn={(get("sales.hsn_defaults") ?? {}) as Record<string, string>}
          limits={(get("sales.approval_limits") ?? {}) as Record<string, number | null>} validity={Number(get("sales.quotation_validity_days") ?? 15)} terms={String(get("sales.quotation_terms") ?? "")}
          roles={(roles ?? []).filter((r) => r.code !== "super_admin" && (approvers.has(r.id) || ["sales_executive", "sales_manager"].includes(r.code))).map((r) => ({ code: r.code, name: r.name }))} />
      </Panel>
      <Panel title="Message templates" description="Used for copy-ready email and WhatsApp messages on customers, quotations and orders.">
        <div className="space-y-3">{(templates ?? []).map((t) => <TemplateEditor key={t.id} t={t} />)}</div>
      </Panel>
    </div>
  );
}
