import type { ProductionResult } from "./types";

/** A fresh idempotency key for one user action (kept across retries of that same action). */
export function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
}

/**
 * Calls a server action and turns a dropped connection into a normal result,
 * so the screen can offer "Try again" with the SAME request id (the database
 * then returns the already-saved record instead of creating a second one).
 */
export async function safeCall<T>(fn: () => Promise<ProductionResult<T>>): Promise<ProductionResult<T>> {
  try {
    return await fn();
  } catch {
    return { ok: false, network: true, error: "No connection — we could not confirm the save. Check the network and press Try again (it will not be recorded twice)." };
  }
}
