import "server-only";
import { redirect } from "next/navigation";
import { requireSession, type SessionContext } from "@/lib/auth/session";

/** Page guard: the user needs one of these permissions (the database checks again). */
export async function requireAny(perms: string[]): Promise<SessionContext> {
  const ctx = await requireSession();
  if (!perms.some((p) => ctx.can(p))) redirect(`/no-access?need=${encodeURIComponent(perms[0])}`);
  return ctx;
}

export function groupBy<T, K extends string>(rows: T[], key: (r: T) => K) {
  const m = new Map<K, T[]>();
  for (const r of rows) { const k = key(r); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); }
  return m;
}
export const sum = <T,>(rows: T[], f: (r: T) => unknown) => rows.reduce((s, r) => s + Number(f(r) ?? 0), 0);
export const pct = (a: number, b: number, d = 1) => (b > 0 ? Math.round((a / b) * 100 * 10 ** d) / 10 ** d : null);
