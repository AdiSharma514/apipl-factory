"use client";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function PlanningError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-lg border bg-card p-8 text-center">
      <AlertTriangle className="mx-auto size-10 text-breakdown" />
      <h1 className="mt-4 text-lg font-semibold text-navy-900">This planning screen could not load</h1>
      <p className="mt-2 text-sm text-muted-foreground">{error.message.includes("v_") || error.message.includes("does not exist") ? "The Phase 2 database update may not have been applied yet." : error.message}</p>
      <Button className="mt-6" onClick={reset}><RotateCw /> Try again</Button>
    </div>
  );
}
