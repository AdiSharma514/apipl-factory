"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { reportBreakdown, requestWork } from "@/app/(app)/maintenance/actions";
import { uploadQmFile } from "@/components/quality/attachments";
import { addAttachment } from "@/app/(app)/quality/actions";
import { downtimeCategories, priorities, severities } from "@/lib/quality/meta";
import { cn } from "@/lib/utils";

/** Mobile form for the shop floor: report a breakdown (machine stops) or request maintenance (machine keeps running). */
export function ReportForm({ machines, initialKind, initialMachine }: { machines: SearchOption[]; initialKind: "breakdown" | "request"; initialMachine?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [req] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState(initialKind);
  const [machine, setMachine] = useState(initialMachine ?? "");
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState("high");
  const [priority, setPriority] = useState("medium");
  const [problem, setProblem] = useState("");
  const [impact, setImpact] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  function submit() {
    setError(null);
    if (!machine) return setError("Choose the machine.");
    if (kind === "breakdown" && !category) return setError("Choose what kind of problem it is.");
    if (problem.trim().length < 3) return setError("Describe the problem.");
    start(async () => {
      const r = kind === "breakdown"
        ? await reportBreakdown({ machine_id: machine, category, severity, problem_description: problem.trim(), production_impact: impact.trim(), client_request_id: req })
        : await requestWork({ machine_id: machine, description: problem.trim(), priority, source: "operator_request", client_request_id: req });
      if (!r.ok) { setError(r.error); return; }
      const id = r.data as string;
      if (photo) {
        const folder = kind === "breakdown" ? "breakdown" : "work_order";
        const up = await uploadQmFile(folder, id, photo);
        if (up.path) await addAttachment({ entity_type: folder, entity_id: id, storage_path: up.path, file_name: photo.name, mime_type: photo.type, size_bytes: photo.size });
        else if (up.error) toast.error(up.error);
      }
      toast.success(kind === "breakdown" ? "Breakdown reported — maintenance has been alerted" : "Maintenance request sent");
      router.push(kind === "breakdown" ? `/maintenance/breakdowns/${id}` : `/maintenance/work-orders/${id}`);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setKind("breakdown")} className={cn("flex min-h-16 items-center justify-center gap-2 rounded-lg border text-sm font-semibold", kind === "breakdown" ? "border-destructive bg-destructive text-white" : "bg-card")}>
          <AlertTriangle className="size-5" /> Machine has stopped</button>
        <button type="button" onClick={() => setKind("request")} className={cn("flex min-h-16 items-center justify-center gap-2 rounded-lg border text-sm font-semibold", kind === "request" ? "border-primary bg-primary text-primary-foreground" : "bg-card")}>
          <Wrench className="size-5" /> Needs attention (still running)</button>
      </div>
      <div className="space-y-1"><div className="text-sm font-medium">Machine *</div>
        <SearchSelect value={machine} onChange={setMachine} options={machines} aria-label="Machine" placeholder="Choose machine…" className="h-12 w-full" /></div>
      {kind === "breakdown" ? <>
        <div><div className="mb-1 text-sm font-medium">What kind of problem? *</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{downtimeCategories.filter((c) => !["raw_material", "operator", "quality"].includes(c.value)).map((c) => (
            <button key={c.value} type="button" onClick={() => setCategory(c.value)} className={cn("min-h-12 rounded-lg border text-sm", category === c.value ? "border-primary bg-primary/10 font-semibold ring-1 ring-primary" : "bg-card")}>{c.label}</button>))}</div></div>
        <div><div className="mb-1 text-sm font-medium">How serious?</div>
          <div className="grid grid-cols-4 gap-2">{severities.map((x) => (
            <button key={x.value} type="button" onClick={() => setSeverity(x.value)} className={cn("min-h-11 rounded-lg border text-sm", severity === x.value ? "border-primary bg-primary/10 font-semibold ring-1 ring-primary" : "bg-card")}>{x.label}</button>))}</div></div>
      </> : <div><div className="mb-1 text-sm font-medium">Priority</div>
        <div className="grid grid-cols-4 gap-2">{priorities.map((x) => (
          <button key={x.value} type="button" onClick={() => setPriority(x.value)} className={cn("min-h-11 rounded-lg border text-sm", priority === x.value ? "border-primary bg-primary/10 font-semibold ring-1 ring-primary" : "bg-card")}>{x.label}</button>))}</div></div>}
      <label className="block space-y-1"><span className="text-sm font-medium">What is wrong? *</span><Textarea rows={3} value={problem} onChange={(e) => setProblem(e.target.value)} aria-label="Problem" className="text-base" /></label>
      {kind === "breakdown" && <label className="block space-y-1"><span className="text-sm font-medium">Effect on production</span><Textarea rows={2} value={impact} onChange={(e) => setImpact(e.target.value)} aria-label="Production impact" placeholder="e.g. Job stopped, 2 jobs waiting" /></label>}
      <label className="block space-y-1 text-sm"><span className="font-medium">Photo (optional)</span>
        <input type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} aria-label="Photo" className="block w-full text-sm" /></label>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button className="h-12 w-full" variant={kind === "breakdown" ? "destructive" : "default"} onClick={submit} disabled={pending}>
        {pending && <Loader2 className="animate-spin" />}{kind === "breakdown" ? "Report breakdown" : "Send request"}</Button>
      {kind === "breakdown" && <p className="text-center text-xs text-muted-foreground">The machine is marked as broken down and downtime starts now.</p>}
    </div>
  );
}
