import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";

/** Landing after sign-in: the owner / management start on the Control Tower, everyone else on the dashboard. */
export default async function StartPage() {
  const ctx = await requireSession();
  redirect(ctx.can("analytics.control_tower") ? "/control-tower" : "/dashboard");
}
