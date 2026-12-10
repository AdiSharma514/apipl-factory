"use client";
import { useState } from "react";
import { Menu, LogOut, UserRound, Factory } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BrandLockup } from "./brand";
import { SidebarNav } from "./sidebar-nav";
import { NotificationBell } from "./notification-bell";
import { signOut } from "@/app/auth/actions";

interface ShellUser {
  fullName: string;
  email: string;
  roleName: string | null;
  plantName: string | null;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join("");
}

function SidebarBody({ permissions, plantName, onNavigate }: { permissions: string[]; plantName: string | null; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-navy-900">
      <div className="flute-texture flex h-16 items-center border-b border-navy-800 px-5">
        <BrandLockup />
      </div>
      <div className="flex-1 overflow-y-auto">
        <SidebarNav permissions={permissions} onNavigate={onNavigate} />
      </div>
      <div className="border-t border-navy-800 px-5 py-3 text-[11px] text-navy-300">
        <div className="flex items-center gap-2">
          <Factory className="size-3.5" />
          <span className="truncate">{plantName ?? "No plant assigned"}</span>
        </div>
        <div className="mt-1 text-navy-300/60">Aditi Products (India) Pvt Ltd</div>
      </div>
    </div>
  );
}

export function AppShell({
  user,
  permissions,
  environment,
  children,
}: {
  user: ShellUser;
  permissions: string[];
  environment: string;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[272px] lg:block">
        <SidebarBody permissions={permissions} plantName={user.plantName} />
      </aside>

      {/* Mobile sidebar */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SidebarBody permissions={permissions} plantName={user.plantName} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="print-pl-0 flex min-w-0 flex-1 flex-col lg:pl-[272px]">
        {environment === "demo" && (
          <div className="no-print bg-pending px-4 py-1 text-center text-xs font-semibold text-white">
            DEMO ENVIRONMENT — sample data, not for real operations
          </div>
        )}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur sm:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu className="size-5" />
          </Button>
          <div className="lg:hidden">
            <span className="font-bold tracking-wide text-navy-900">APIPL</span>
          </div>
          <div className="flex-1" />
          {permissions.some((p) => /^(production|wip|fg|dispatch|alerts|costing|materials)\./.test(p)) && <NotificationBell />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex items-center gap-3 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40">
                <span className="hidden text-right leading-tight sm:block">
                  <span className="block text-sm font-medium text-navy-900">{user.fullName}</span>
                  <span className="block text-xs text-muted-foreground">{user.roleName ?? "No role assigned"}</span>
                </span>
                <span className="flex size-9 items-center justify-center rounded-full bg-navy-900 text-xs font-semibold text-white">
                  {initials(user.fullName) || <UserRound className="size-4" />}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel>
                <div className="font-medium">{user.fullName}</div>
                <div className="truncate text-xs font-normal text-muted-foreground">{user.email}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void signOut()}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
