import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-secondary text-secondary-foreground",
        running: "bg-running-bg text-running",
        pending: "bg-pending-bg text-pending",
        breakdown: "bg-breakdown-bg text-breakdown",
        idle: "bg-idle-bg text-idle",
        maintenance: "bg-maintenance-bg text-maintenance",
        navy: "bg-navy-900 text-white",
        purple: "bg-[#f1eafe] text-[#7c3aed]",
        changeover: "bg-changeover-bg text-changeover",
        service: "bg-service-bg text-service",
        stopped: "bg-stopped-bg text-stopped",
        outline: "border border-border text-muted-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({
  className,
  variant,
  dot,
  children,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { dot?: boolean }) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
