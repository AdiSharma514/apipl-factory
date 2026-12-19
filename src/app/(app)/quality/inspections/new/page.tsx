import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { InspectionStart } from "@/components/quality/inspection-start";
import { InspectionForm } from "@/components/quality/inspection-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, qty } from "@/lib/purchase/meta";
import { fmtWidth } from "@/lib/units";
import type { InspectionFormData } from "../../actions";

export const metadata: Metadata = { title: "New inspection" };
type R = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined || v === "" ? "" : String(v));

export default async function NewInspectionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["quality.inspect"]);
  const sp = await searchParams;
  const stage = sp.stage ?? "";
  const supabase = await createClient();
  const subject: Record<string, string> = {};
  if (sp.lot) subject.lot_id = sp.lot;
  if (sp.job) subject.production_job_id = sp.job;
  if (sp.fg_receipt) subject.fg_receipt_id = sp.fg_receipt;
  if (sp.op) subject.job_operation_id = sp.op;
  if (sp.machine) subject.machine_id = sp.machine;
  if (sp.material) subject.material_id = sp.material;
  const ready = stage && (subject.lot_id || subject.production_job_id || subject.fg_receipt_id || subject.material_id);

  if (!ready) {
    const [{ data: lots }, { data: jobs }, { data: receipts }] = await Promise.all([
      supabase.from("v_material_lots").select("id, lot_number, material_name, is_paper, gsm, bf, reel_size_mm, paper_kind, supplier_name, received_date, quality_status, remaining, unit_code, batch_number")
        .in("quality_status", ["accepted", "on_hold"]).gt("remaining", 0).order("received_date", { ascending: false }).order("lot_number", { ascending: false }).limit(1500),
      supabase.from("v_production_jobs").select("id, job_number, customer_name, product_name, planned_quantity, status").in("status", ["planned", "in_progress", "on_hold", "completed"])
        .order("created_at", { ascending: false }).limit(500),
      supabase.from("v_fg_receipts").select("id, receipt_number, job_number, customer_name, product_name, receivable_quantity").eq("receipt_status", "pending_approval").order("created_at").limit(500),
    ]);
    const L = (lots ?? []) as R[];
    const lotOpt = (l: R) => ({ value: s(l.id), label: `${l.lot_number} — ${l.material_name}`, keywords: `${s(l.supplier_name)} ${s(l.gsm)} ${s(l.bf)} ${s(l.batch_number)}`,
      hint: `${l.is_paper ? `${s(l.paper_kind)} ${s(l.gsm)} GSM${l.bf ? ` / ${l.bf} BF` : ""} · ${fmtWidth(l.reel_size_mm as number)} · ` : ""}${qty(l.remaining, l.unit_code)} · ${s(l.supplier_name) || "—"} · ${istDate(l.received_date)}${l.quality_status === "on_hold" ? " · ON HOLD" : ""}` });
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader eyebrow="Quality" title="New inspection" description="Choose what you are inspecting. Limits come from the reel or product specification and the matching template." />
        <InspectionStart stage={stage || undefined} presetJob={sp.job}
          reels={L.filter((l) => l.is_paper).map(lotOpt)} batches={L.filter((l) => !l.is_paper).map(lotOpt)}
          jobs={((jobs ?? []) as R[]).map((j) => ({ value: s(j.id), label: `${j.job_number} — ${s(j.product_name) || "Custom"}`, hint: `${s(j.customer_name)} · ${qty(j.planned_quantity)} · ${s(j.status).replace(/_/g, " ")}` }))}
          receipts={((receipts ?? []) as R[]).map((r) => ({ value: s(r.id), label: `${r.receipt_number} — ${s(r.product_name) || "Custom"}`, hint: `${s(r.customer_name)} · job ${r.job_number} · ${qty(r.receivable_quantity)} to receive` }))} />
      </div>
    );
  }

  const { data: form, error } = await supabase.rpc("quality_inspection_form", { p_stage: stage, p: subject });
  const f = form as InspectionFormData | null;
  if (error || !f?.template) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader eyebrow="Quality" title="New inspection" />
        <p className="rounded-lg border bg-card p-6 text-sm">{error?.message ?? "There is no active inspection template for this. Ask the quality manager to set one up under Quality → Templates."}</p>
        <Button asChild variant="outline" className="mt-3"><Link href="/quality/inspections/new">Back</Link></Button>
      </div>
    );
  }
  const c = f.context;
  const jobId = s(c.production_job_id);
  const inProcess = !stage.startsWith("incoming") && stage !== "finished_goods";
  const [{ data: ops }, { data: machines }, { data: locs }, { data: art }, { data: lot }] = await Promise.all([
    jobId && inProcess ? supabase.from("v_job_operations").select("id, operation_sequence, process_name, machine_id, machine_name").eq("production_job_id", jobId).order("operation_sequence") : Promise.resolve({ data: [] as R[] }),
    inProcess ? supabase.from("machines").select("id, machine_name, is_production").eq("is_active", true).order("machine_name") : Promise.resolve({ data: [] as R[] }),
    stage === "finished_goods" ? supabase.from("fg_storage_locations").select("id, location_code, location_name").eq("is_active", true).order("location_code") : Promise.resolve({ data: [] as R[] }),
    c.artwork_id ? supabase.from("product_artworks").select("storage_path").eq("id", s(c.artwork_id)).maybeSingle()
      : c.product_id && (stage === "printing" || stage === "finished_goods") ? supabase.from("product_artworks").select("storage_path").eq("product_id", s(c.product_id)).eq("status", "approved").order("version_no", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    subject.lot_id ? supabase.from("v_material_lots").select("remaining, unit_code, received_date, invoice_number, grn_number").eq("id", subject.lot_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const facts: [string, string][] = [];
  const add = (k: string, v: unknown) => { if (s(v)) facts.push([k, s(v)]); };
  add("Reel / batch", c.lot_number); add("Material", c.material_name); add("Supplier", c.supplier_name);
  if (c.gsm) add("GSM / BF", `${s(c.gsm)}${c.bf ? ` / ${s(c.bf)}` : ""}`);
  if (c.reel_width) add("Reel width", fmtWidth(Number(c.reel_width)));
  if (c.lot_weight) add("Received", qty(c.lot_weight, (lot as R | null)?.unit_code));
  add("GRN", (lot as R | null)?.grn_number); add("Invoice", (lot as R | null)?.invoice_number);
  add("FG receipt", c.receipt_number); if (c.receivable) add("To receive", qty(c.receivable));
  add("Job", c.job_number); add("Product", c.product_name); if (c.job_quantity) add("Job quantity", qty(c.job_quantity));
  if (c.spec_length) add("Size (mm)", `${s(c.spec_length)} × ${s(c.spec_width)}${c.spec_height ? ` × ${s(c.spec_height)}` : ""}`);
  if (c.ply) add("Ply", c.ply); add("GSM config", c.gsm_config); if (c.spec_burst) add("Burst strength", c.spec_burst);
  if (c.spec_revision_no) add("Spec revision", `R${s(c.spec_revision_no)}`);
  if (c.lot_quality && c.lot_quality !== "accepted") add("Current status", s(c.lot_quality).replace(/_/g, " ").toUpperCase());

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader eyebrow="Quality · new inspection" title={s(c.lot_number) || s(c.receipt_number) || s(c.job_number) || "Inspection"}
        actions={<Button asChild variant="ghost" size="sm"><Link href="/quality/inspections/new">Change</Link></Button>} />
      <InspectionForm stage={stage} subject={subject} form={f} facts={facts}
        operations={((ops ?? []) as R[]).map((o) => ({ id: s(o.id), label: `${s(o.operation_sequence)}. ${s(o.process_name)}${o.machine_name ? ` — ${s(o.machine_name)}` : ""}`, machine_id: o.machine_id ? s(o.machine_id) : null }))}
        machines={((machines ?? []) as R[]).filter((m) => m.is_production !== false).map((m) => ({ id: s(m.id), label: s(m.machine_name) }))}
        locations={((locs ?? []) as R[]).map((l) => ({ id: s(l.id), label: `${l.location_code} — ${s(l.location_name)}` }))}
        artworkPath={(art as R | null)?.storage_path ? s((art as R).storage_path) : null}
        defaultQty={stage === "finished_goods" && c.receivable ? Number(c.receivable) : null} />
    </div>
  );
}
