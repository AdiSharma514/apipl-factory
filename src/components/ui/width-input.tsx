"use client";
import { Input } from "@/components/ui/input";
import { inchesToMm } from "@/lib/units";
import { cn } from "@/lib/utils";

/** Reel width typed in inches, with millimetres shown beside it. */
export function WidthInput({ value, onChange, className, ...rest }: {
  value: string; onChange: (inches: string) => void; className?: string; "aria-label"?: string; required?: boolean; id?: string; name?: string;
}) {
  const mm = inchesToMm(value);
  return (
    <div className={cn("relative", className)}>
      <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.replace(/["'″]/g, ""))} placeholder='e.g. 44' className="pr-20" {...rest} />
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 text-xs text-muted-foreground">
        <span>in</span>{mm ? <span className="tabular-nums">· {Math.round(mm)} mm</span> : null}
      </span>
    </div>
  );
}
