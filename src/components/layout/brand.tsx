import { cn } from "@/lib/utils";

/** APIPL mark: a box edge with a corrugated flute line. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="6" fill="var(--primary)" />
      <path d="M7 11h18M7 21h18" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M7 16c1.5-3 3-3 4.5 0s3 3 4.5 0 3-3 4.5 0 3 3 4.5 0"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark />
      {!compact && (
        <div className="leading-tight">
          <div className="text-[15px] font-bold tracking-wide text-white">APIPL</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-navy-300">Factory Management</div>
        </div>
      )}
    </div>
  );
}
