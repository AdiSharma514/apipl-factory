import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { getSessionContext } from "@/lib/auth/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/login");

  return (
    <AppShell
      user={{
        fullName: ctx.fullName,
        email: ctx.email,
        roleName: ctx.role?.name ?? null,
        plantName: ctx.plant?.name ?? null,
      }}
      permissions={[...ctx.permissions]}
      environment={ctx.environment}
    >
      {!ctx.isActive || !ctx.role ? (
        <div className="mx-auto mt-16 max-w-md rounded-lg border bg-card p-6 text-center">
          <h1 className="text-lg font-semibold text-navy-900">No access</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your account is inactive or has no role assigned. Contact your administrator.
          </p>
        </div>
      ) : (
        children
      )}
    </AppShell>
  );
}
