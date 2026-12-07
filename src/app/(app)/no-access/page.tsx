import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export default async function NoAccessPage({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const { need } = await searchParams;
  return (
    <div className="mx-auto mt-16 max-w-md rounded-lg border bg-card p-8 text-center">
      <ShieldAlert className="mx-auto size-10 text-breakdown" />
      <h1 className="mt-4 text-lg font-semibold text-navy-900">You don&apos;t have access to this page</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Your role does not include the required permission{need ? <> (<code className="font-mono text-xs">{need}</code>)</> : null}. Ask a
        Super Admin if you need it.
      </p>
      <Button asChild variant="navy" className="mt-6">
        <Link href="/dashboard">Back to dashboard</Link>
      </Button>
    </div>
  );
}
