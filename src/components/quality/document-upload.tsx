"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { uploadQmFile } from "@/components/quality/attachments";
import { saveDocument } from "@/app/(app)/quality/actions";

/** Uploads a new version of a quality document (PDF, Excel or image). The new version starts as a draft until approved. */
export function DocumentUpload({ documentId, label = "Upload version" }: { documentId: string; label?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input ref={input} type="file" className="hidden" aria-label="Document file" accept=".pdf,.png,.jpg,.jpeg,.xls,.xlsx,.csv"
        onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          setBusy(true);
          try {
            const up = await uploadQmFile("document", documentId, file);
            if (up.error || !up.path) { toast.error(up.error ?? "Upload failed"); return; }
            const r = await saveDocument(documentId, { storage_path: up.path, file_name: file.name, mime_type: file.type, size_bytes: file.size });
            if (!r.ok) toast.error(r.error); else { toast.success(`${file.name} uploaded`); router.refresh(); }
          } finally { setBusy(false); if (input.current) input.current.value = ""; }
        }} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 className="animate-spin" /> : <Upload />}{label}</Button>
    </>
  );
}
