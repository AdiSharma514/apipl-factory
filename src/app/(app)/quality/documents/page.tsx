import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { QmOpenButton } from "@/components/quality/attachments";
import { DocumentUpload } from "@/components/quality/document-upload";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, istDateTime } from "@/lib/purchase/meta";
import { docStatus, docType, docTypes } from "@/lib/quality/meta";
import { newDocument, setDocumentStatus } from "../actions";

export const metadata: Metadata = { title: "Quality documents" };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const sp = await searchParams;
  const supabase = await createClient();
  let q = supabase.from("v_quality_documents").select("*").order("updated_at", { ascending: false }).limit(1000);
  if (sp.type) q = q.eq("doc_type", sp.type);
  if (sp.status) q = q.eq("status", sp.status);
  if (sp.q) q = q.ilike("title", `%${sp.q.replace(/[%,()]/g, "")}%`);
  const [{ data }, { data: versions }, { data: sups }, { data: custs }, { data: prods }] = await Promise.all([
    q, supabase.from("quality_document_versions").select("id, document_id, version_no, file_name, storage_path, uploaded_at, uploaded_by_name, notes").order("version_no", { ascending: false }),
    supabase.from("suppliers").select("id, supplier_name").order("supplier_name").limit(2000),
    supabase.from("customers").select("id, customer_name").order("customer_name").limit(3000),
    supabase.from("products").select("id, product_name").eq("is_active", true).order("product_name").limit(5000),
  ]);
  const vmap = new Map<string, NonNullable<typeof versions>>();
  for (const v of versions ?? []) { const a = vmap.get(v.document_id) ?? []; a.push(v); vmap.set(v.document_id, a); }
  const manage = ctx.can("quality.manage");
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader eyebrow="Quality" title="Quality documents" description="Reports, certificates, supplier quality reports, specifications and procedures — PDF, Excel or images, with every version kept."
        actions={manage && <FormButton label="New document" variant="default" title="New quality document" action={newDocument} success="Document created — now upload the file"
          fields={[{ name: "title", label: "Title", type: "text", required: true }, { name: "doc_type", label: "Type", type: "select", required: true, options: docTypes },
            { name: "supplier_id", label: "Supplier", type: "select", options: (sups ?? []).map((s) => ({ value: s.id, label: s.supplier_name })) },
            { name: "customer_id", label: "Customer", type: "select", options: (custs ?? []).map((c) => ({ value: c.id, label: c.customer_name })) },
            { name: "product_id", label: "Product", type: "select", options: (prods ?? []).map((p) => ({ value: p.id, label: p.product_name })) },
            { name: "valid_until", label: "Valid until", type: "date" }, { name: "description", label: "Description", type: "textarea" }]} />} />
      <form className="mb-3 flex flex-wrap items-end gap-2 text-sm">
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Title</span><Input name="q" defaultValue={sp.q ?? ""} aria-label="Search title" /></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Type</span><NativeSelect name="type" defaultValue={sp.type ?? ""} aria-label="Type filter"><option value="">All types</option>{docTypes.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</NativeSelect></label>
        <label className="space-y-1"><span className="text-xs text-muted-foreground">Status</span><NativeSelect name="status" defaultValue={sp.status ?? ""} aria-label="Status filter"><option value="">Any</option><option value="draft">Draft</option><option value="approved">Approved</option><option value="obsolete">Obsolete</option></NativeSelect></label>
        <Button variant="outline">Apply</Button>
      </form>
      <div className="space-y-2">
        {(data ?? []).map((d) => (
          <details key={d.id} className="rounded-lg border bg-card">
            <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <span className="font-medium">{d.title}</span><span className="text-xs text-muted-foreground">{d.document_number} · {docType(d.doc_type)}</span>
              <span className="text-xs text-muted-foreground">{[d.supplier_name, d.customer_name, d.product_name].filter(Boolean).join(" · ")}</span>
              <span className="ml-auto flex items-center gap-2">
                {d.current_version ? <span className="text-xs">V{d.current_version} · {d.uploaded_by_name} · {istDate(d.uploaded_at)}</span> : <span className="text-xs text-pending">No file yet</span>}
                {d.valid_until && <span className={`text-xs ${d.valid_until < new Date().toISOString().slice(0, 10) ? "text-destructive" : "text-muted-foreground"}`}>valid to {istDate(d.valid_until)}</span>}
                <StatusPill meta={docStatus} status={d.status} /></span>
            </summary>
            <div className="space-y-2 border-t px-4 py-3">
              {d.description && <p className="text-sm">{d.description}</p>}
              <div className="flex flex-wrap gap-2">
                {d.storage_path && <QmOpenButton path={d.storage_path} label="Open current version" />}
                {manage && <DocumentUpload documentId={d.id} />}
                {manage && d.status !== "approved" && d.current_version > 0 && <CommandButton label="Approve" variant="default" run={setDocumentStatus.bind(null, d.id, "approved")} success="Document approved" />}
                {manage && d.status !== "obsolete" && <CommandButton label="Mark obsolete" variant="ghost" run={setDocumentStatus.bind(null, d.id, "obsolete")} confirm="Obsolete documents stay in the history but are no longer current." success="Marked obsolete" />}
              </div>
              <table className="data-table text-xs"><thead><tr><th>Version</th><th>File</th><th>Uploaded by</th><th>When</th><th>Notes</th><th /></tr></thead>
                <tbody>{(vmap.get(d.id) ?? []).map((v) => <tr key={v.id} className="border-b last:border-0"><td className="py-1">V{v.version_no}</td><td>{v.file_name}</td><td>{v.uploaded_by_name}</td>
                  <td>{istDateTime(v.uploaded_at)}</td><td>{v.notes ?? ""}</td><td className="text-right"><QmOpenButton path={v.storage_path} variant="ghost" /></td></tr>)}
                  {!(vmap.get(d.id) ?? []).length && <tr><td colSpan={6} className="py-2 text-muted-foreground">No versions uploaded.</td></tr>}</tbody></table>
            </div>
          </details>
        ))}
        {!data?.length && <p className="rounded-lg border bg-card py-10 text-center text-sm text-muted-foreground">No documents.</p>}
      </div>
    </div>
  );
}
