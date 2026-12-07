import Image from "next/image";
import { cn } from "@/lib/utils";
import mark from "../../../public/brand/aditi-mark.png";
import logo from "../../../public/brand/aditi-logo.png";

/** Aditi Products box mark (transparent PNG). */
export function BrandMark({ className }: { className?: string }) {
  return <Image src={mark} alt="Aditi Products" className={cn("h-8 w-auto", className)} priority />;
}

/** Full "ADITI Products" logo — for dark (navy) backgrounds. */
export function BrandLogo({ className }: { className?: string }) {
  return <Image src={logo} alt="Aditi Products" className={cn("h-auto w-40", className)} priority />;
}

export function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark className="h-9" />
      {!compact && (
        <div className="leading-tight">
          <div className="text-[15px] font-bold tracking-wide text-white">APIPL</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-navy-300">Factory Management</div>
        </div>
      )}
    </div>
  );
}
