import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { masterConfigs, type MasterKey } from "@/lib/masters/configs";
import { loadLookups } from "@/lib/masters/lookups";
import { MasterView } from "./master-view";

/** Server component shared by every master route. Data is read through RLS. */
export async function MasterPage({ moduleKey }: { moduleKey: MasterKey }) {
  const config = masterConfigs[moduleKey];
  const ctx = await requirePermission(config.viewPermission);
  const supabase = await createClient();

  const [{ data, error }, lookups] = await Promise.all([
    supabase.from(config.table).select(config.select).order(config.orderBy.column, { ascending: config.orderBy.ascending ?? true }),
    loadLookups(supabase, config),
  ]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Masters" title={config.title} description={config.description} />
      {error ? (
        <div className="rounded-lg border border-breakdown/30 bg-breakdown-bg p-4 text-sm text-breakdown">Could not load {config.title.toLowerCase()}: {error.message}</div>
      ) : (
        <MasterView
          moduleKey={moduleKey}
          rows={(data ?? []) as unknown as (Record<string, unknown> & { id: string; is_active: boolean })[]}
          lookups={lookups}
          canManage={ctx.can(config.managePermission)}
        />
      )}
    </div>
  );
}
