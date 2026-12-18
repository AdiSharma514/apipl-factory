"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Mail, MessageCircle, NotebookPen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { logCommunication } from "@/app/(app)/sales/actions";
import { fillTemplate } from "@/lib/sales/meta";

export type Template = { id: string; code: string; name: string; channel: "email" | "whatsapp"; comm_type: string; subject: string | null; body: string };

/**
 * Copy-ready customer messages from templates. Nothing is sent by the system: the user copies the text or opens
 * WhatsApp / the mail app with it, then records it in the communication history.
 */
export function MessageComposer({ templates, values, customerId, quotationId, orderId, mobile, email, only, label = "Message", canLog }: {
  templates: Template[]; values: Record<string, unknown>; customerId: string; quotationId?: string; orderId?: string;
  mobile?: string | null; email?: string | null; only?: string[]; label?: string; canLog: boolean;
}) {
  const list = useMemo(() => templates.filter((t) => !only || only.includes(t.comm_type)), [templates, only]);
  const [open, setOpen] = useState(false);
  const [tid, setTid] = useState(list[0]?.id ?? "");
  const t = list.find((x) => x.id === tid);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const load = (id: string) => {
    const x = list.find((y) => y.id === id);
    setTid(id); setSubject(x?.subject ? fillTemplate(x.subject, values) : ""); setBody(x ? fillTemplate(x.body, values) : "");
  };
  const phone = (mobile ?? "").replace(/\D/g, "");
  const wa = phone ? `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(body)}` : `https://wa.me/?text=${encodeURIComponent(body)}`;
  const mail = `mailto:${email ?? ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const missing = (body.match(/\{\w+\}/g) ?? []);
  const log = () => start(async () => {
    const r = await logCommunication({ customer_id: customerId, quotation_id: quotationId, sales_order_id: orderId, comm_type: t?.comm_type ?? "remark",
      channel: t?.channel ?? "other", subject: subject || t?.name, message: body });
    if (r.ok) { toast.success("Recorded in the communication history"); setOpen(false); router.refresh(); } else toast.error(r.error);
  });
  if (!list.length) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => { load(tid || list[0].id); setOpen(true); }}><MessageCircle /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>Customer message</DialogTitle>
            <DialogDescription>Pick a template, adjust the text, then copy it or open WhatsApp / email. The system does not send anything itself.</DialogDescription></DialogHeader>
          <DialogBody className="space-y-3">
            <div><Label className="text-xs">Template</Label>
              <NativeSelect aria-label="Template" value={tid} onChange={(e) => load(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</NativeSelect></div>
            {t?.channel === "email" && <div><Label className="text-xs">Subject</Label><Input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></div>}
            <div><Label className="text-xs">Message</Label><Textarea aria-label="Message" rows={9} value={body} onChange={(e) => setBody(e.target.value)} /></div>
            {missing.length > 0 && <p className="text-xs text-pending">Fill in before sending: {[...new Set(missing)].join(", ")}</p>}
          </DialogBody>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(t?.channel === "email" && subject ? `${subject}\n\n${body}` : body); toast.success("Copied"); }}><Copy /> Copy</Button>
            {t?.channel === "whatsapp" ? <Button asChild variant="outline"><a href={wa} target="_blank" rel="noreferrer"><MessageCircle /> Open WhatsApp</a></Button>
              : <Button asChild variant="outline"><a href={mail}><Mail /> Open email</a></Button>}
            {canLog && <Button onClick={log} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <NotebookPen />} Record as sent</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
