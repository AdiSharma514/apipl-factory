import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { P } from "@/lib/permissions";
import { AuditView, type AuditRow } from "./audit-view";

export const metadata: Metadata = { title: "Audit Logs" };

const PAGE_SIZE = 50;
const MODULES = [
  "customers", "products", "machines", "processes", "operators", "shifts", "units",
  "profiles", "roles", "role_permissions", "application_settings", "plants",
];

type SP = { module?: string; action?: string; user?: string; from?: string; to?: string; q?: string; page?: string };

export default async function AuditLogsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePermission(P.auditView);
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await createClient();

  let query = supabase
    .from("audit_logs")
    .select("id, occurred_at, user_id, username, action, module, record_id, old_values, new_values, changed_fields", { count: "exact" })
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  if (sp.module && MODULES.includes(sp.module)) query = query.eq("module", sp.module);
  if (sp.action && ["INSERT", "UPDATE", "DELETE", "PASSWORD_RESET"].includes(sp.action)) query = query.eq("action", sp.action);
  if (sp.user && /^[0-9a-f-]{36}$/i.test(sp.user)) query = query.eq("user_id", sp.user);
  // Dates are interpreted in IST
  if (sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from)) query = query.gte("occurred_at", `${sp.from}T00:00:00+05:30`);
  if (sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to)) query = query.lte("occurred_at", `${sp.to}T23:59:59.999+05:30`);
  if (sp.q && /^[\w-]{1,64}$/.test(sp.q)) query = query.eq("record_id", sp.q);

  const [{ data, count, error }, { data: users }] = await Promise.all([
    query,
    supabase.from("profiles").select("id, full_name, email").order("full_name"),
  ]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Administration"
        title="Audit Logs"
        description="Every change to master data, users, roles and settings. Entries are written by the database and cannot be edited or deleted."
      />
      {error ? (
        <div className="rounded-lg border border-breakdown/30 bg-breakdown-bg p-4 text-sm text-breakdown">{error.message}</div>
      ) : (
        <AuditView
          rows={(data ?? []) as AuditRow[]}
          total={count ?? 0}
          page={page}
          pageSize={PAGE_SIZE}
          filters={sp}
          modules={MODULES}
          users={(users ?? []).map((u) => ({ value: u.id, label: u.full_name || u.email }))}
        />
      )}
    </div>
  );
}
