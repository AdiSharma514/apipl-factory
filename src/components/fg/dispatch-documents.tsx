"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, FileText, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { createClient } from "@/lib/supabase/client";
import { deleteDocument, documentUrl, registerDocument } from "@/app/(app)/dispatch/actions";
import { docTypeLabel } from "@/lib/fg/meta";
import type { DispatchDocRow, DocType } from "@/lib/fg/types";
import { todayIst } from "@/lib/planning/time";

const BUCKET = "dispatch-documents";
const OK_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/heic"];

/** Challan, invoice, e-way bill, LR… numbers with an optional PDF / photo (private storage, signed links). */
export function DispatchDocuments({ dispatchOrderId, sessionId, docs, canEdit, required }: {
  dispatchOrderId: string; sessionId?: string | null; docs: DispatchDocRow[]; canEdit: boolean; required?: DocType[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const missing = (required ?? []).filter((t) => !docs.some((d) => d.document_type === t));

  async function view(path: string) {
    const r = await documentUrl(path);
    if (r.ok && r.url) window.open(r.url, "_blank", "noopener"); else toast.error(r.error ?? "Could not open the file");
  }
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2"><FileText className="size-4" /> Dispatch documents</CardTitle>
        {canEdit && <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus /> Add document</Button>}
      </CardHeader>
      <CardContent className="space-y-2">
        {missing.length > 0 && <p className="rounded-md bg-pending-bg px-3 py-2 text-sm text-pending">Needed before dispatch: {missing.map((t) => docTypeLabel[t]).join(", ")}</p>}
        {docs.length === 0 && <p className="text-sm text-muted-foreground">No documents recorded.</p>}
        {docs.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{docTypeLabel[d.document_type]}</Badge><b className="font-mono">{d.document_number}</b>
                <span className="text-xs text-muted-foreground">{d.document_date}{d.validity_date ? ` · valid till ${d.validity_date}` : ""}</span></div>
              <div className="text-xs text-muted-foreground">{d.file_name ?? "No file attached"} · {d.uploaded_by_name}{d.remarks ? ` · ${d.remarks}` : ""}</div>
            </div>
            <div className="flex gap-1">
              {d.storage_path && <Button size="sm" variant="ghost" onClick={() => view(d.storage_path!)}><Eye /> View</Button>}
              {canEdit && <Button size="icon" variant="ghost" aria-label="Remove document" disabled={busy} onClick={() => {
                if (!confirm(`Remove ${docTypeLabel[d.document_type]} ${d.document_number}?`)) return;
                start(async () => { const r = await deleteDocument(d.id); if (r.ok) { toast.success("Document removed"); router.refresh(); } else toast.error(r.error); });
              }}><Trash2 /></Button>}
            </div>
          </div>
        ))}
      </CardContent>
      {open && <AddDocument dispatchOrderId={dispatchOrderId} sessionId={sessionId ?? null} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function AddDocument({ dispatchOrderId, sessionId, onClose }: { dispatchOrderId: string; sessionId: string | null; onClose: () => void }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ document_type: "delivery_challan", document_number: "", document_date: todayIst(), validity_date: "", remarks: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function save() {
    if (!f.document_number.trim()) { setError("Enter the document number."); return; }
    const picked = file.current?.files?.[0];
    if (picked && (!OK_TYPES.includes(picked.type) || picked.size > 25 * 1024 * 1024)) { setError("Attach a PDF or photo up to 25 MB."); return; }
    start(async () => {
      let path: string | null = null;
      if (picked) {
        path = `dispatch/${dispatchOrderId}/${crypto.randomUUID()}-${picked.name.replace(/[^\w.\- ]+/g, "_").slice(-100)}`;
        const { error: upErr } = await createClient().storage.from(BUCKET).upload(path, picked, { contentType: picked.type });
        if (upErr) { setError(upErr.message); return; }
      }
      const r = await registerDocument({ ...f, dispatch_order_id: dispatchOrderId, loading_session_id: sessionId, storage_path: path,
        file_name: picked?.name ?? null, mime_type: picked?.type ?? null, size_bytes: picked?.size ?? null });
      if (r.ok) { toast.success("Document saved"); onClose(); router.refresh(); } else setError(r.error ?? "Could not save.");
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add dispatch document</DialogTitle></DialogHeader>
        <DialogBody className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label>Type*</Label><NativeSelect value={f.document_type} onChange={(e) => setF({ ...f, document_type: e.target.value })}>
            {Object.entries(docTypeLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect></div>
          <div className="space-y-1.5"><Label>Number*</Label><Input value={f.document_number} onChange={(e) => setF({ ...f, document_number: e.target.value })} /></div>
          <div className="space-y-1.5"><Label>Date*</Label><Input type="date" value={f.document_date} onChange={(e) => setF({ ...f, document_date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label>Valid till</Label><Input type="date" value={f.validity_date} onChange={(e) => setF({ ...f, validity_date: e.target.value })} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>File (PDF or photo)</Label><Input ref={file} type="file" accept="application/pdf,image/*" capture="environment" /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Remarks</Label><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown sm:col-span-2">{error}</p>}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button><Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
