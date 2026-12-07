import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { P } from "@/lib/permissions";
import { CompanySettingsForm } from "./company-settings-form";
import { PermissionMatrix } from "./permission-matrix";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await requirePermission(P.settingsView);
  const supabase = await createClient();
  const [{ data: settings }, { data: roles }, { data: permissions }, { data: grants }] = await Promise.all([
    supabase.from("application_settings").select("key, value, description").is("plant_id", null).order("key"),
    supabase.from("roles").select("id, code, name, rank").order("rank"),
    supabase.from("permissions").select("id, code, module, description, sort_order").order("sort_order"),
    supabase.from("role_permissions").select("role_id, permission_id"),
  ]);

  const settingMap = Object.fromEntries((settings ?? []).map((s) => [s.key, typeof s.value === "string" ? s.value : JSON.stringify(s.value)]));

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader eyebrow="Administration" title="Settings" description="Company information and role permissions. Changes are recorded in the audit log." />
      <CompanySettingsForm initial={settingMap} canEdit={ctx.can(P.settingsManage)} />
      <PermissionMatrix
        roles={roles ?? []}
        permissions={permissions ?? []}
        grants={(grants ?? []).map((g) => `${g.role_id}:${g.permission_id}`)}
        canEdit={ctx.isSuperAdmin}
      />
    </div>
  );
}
