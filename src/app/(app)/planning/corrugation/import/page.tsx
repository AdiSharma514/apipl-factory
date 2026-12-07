import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadCalcSettings } from "@/lib/corrugation/settings";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: "Import Planning Sheet" };

export default async function ImportPage() {
  await requirePermission("planning.manage");
  const settings = await loadCalcSettings(await createClient());
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Corrugation Plans" title="Import planning sheet"
        description="Upload the day’s planning sheet. APIPL reads every line, recalculates paper weights and shows the result for checking before anything is saved." />
      <ImportView settings={settings} />
    </div>
  );
}
