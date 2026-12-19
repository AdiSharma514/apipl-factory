"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { stages } from "@/lib/quality/meta";
import { cn } from "@/lib/utils";

/** Step 1 of an inspection: what is being inspected (stage) and which reel / batch / job / FG receipt. */
export function InspectionStart({ stage: initialStage, reels, batches, jobs, receipts, presetJob }: {
  stage?: string; reels: SearchOption[]; batches: SearchOption[]; jobs: SearchOption[]; receipts: SearchOption[]; presetJob?: string;
}) {
  const router = useRouter();
  const [stage, setStage] = useState(initialStage ?? "");
  const [subject, setSubject] = useState("");
  const kind = stage === "incoming_paper" ? "lot" : stage === "incoming_consumable" ? "lot" : stage === "finished_goods" ? "fg_receipt" : stage ? "job" : "";
  const options = stage === "incoming_paper" ? reels : stage === "incoming_consumable" ? batches : stage === "finished_goods" ? receipts : jobs;
  const label = stage === "incoming_paper" ? "Reel (AP number, GSM, supplier…)" : stage === "incoming_consumable" ? "Received batch (material, batch, supplier…)"
    : stage === "finished_goods" ? "FG receipt waiting for approval" : "Production job";
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 text-sm font-medium">1. What are you inspecting?</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {stages.map((s) => (
            <button key={s.value} type="button" onClick={() => { setStage(s.value); setSubject(presetJob && !s.value.startsWith("incoming") && s.value !== "finished_goods" ? presetJob : ""); }}
              className={cn("rounded-lg border px-3 py-3 text-left text-sm transition-colors hover:border-primary", stage === s.value ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-card")}>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{s.group}</div>
              <div className="font-medium">{s.short}</div>
            </button>
          ))}
        </div>
      </div>
      {presetJob && !stage && <p className="text-sm text-muted-foreground">Choose the process step for this job.</p>}
      {stage && (
        <div className="space-y-2">
          <div className="text-sm font-medium">2. {label}</div>
          <SearchSelect value={subject} onChange={setSubject} options={options} aria-label={label} placeholder="Search…" className="w-full max-w-xl"
            emptyText={stage === "finished_goods" ? "No FG receipts are waiting for approval." : "Nothing matches."} />
          {stage === "incoming_consumable" && <p className="text-xs text-muted-foreground">The template is chosen by the material category (ink, wire, starch, gum, caustic soda, borax…).</p>}
          <div><Button disabled={!subject} onClick={() => router.push(`/quality/inspections/new?stage=${stage}&${kind}=${subject}`)}>Open inspection form <ArrowRight /></Button></div>
        </div>
      )}
    </div>
  );
}
