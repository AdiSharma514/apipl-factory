import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { LinkTabs, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { channels, commTypes, istDate, istDateTime, todayIst } from "@/lib/sales/meta";

export const metadata: Metadata = { title: "Customer communication" };
const tabs = [{ id: "followups", label: "Follow-ups due" }, { id: "all", label: "All communication" }, { id: "templates", label: "Message templates" }];

export default async function CommunicationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["sales.view", "customers.view"]);
  const sp = await searchParams;
  const tab = tabs.some((t) => t.id === sp.tab) ? sp.tab! : "followups";
  const supabase = await createClient();
  const today = todayIst();
  let q = supabase.from("v_customer_communications").select("*").order("created_at", { ascending: false }).limit(500);
  if (tab === "followups") q = supabase.from("v_customer_communications").select("*").not("follow_up_date", "is", null).lte("follow_up_date", sp.all ? "9999-12-31" : today).order("follow_up_date").limit(500);
  const [{ data }, { data: templates }] = await Promise.all([tab === "templates" ? Promise.resolve({ data: [] as Record<string, unknown>[] }) : q,
    supabase.from("message_templates").select("*").order("channel").order("name")]);
  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader eyebrow="Sales" title="Customer communication" description="Quotations sent, order confirmations, delivery commitments, dispatch messages, payment follow-ups, calls and remarks. Messages are copy-ready from templates — the system never sends anything by itself." />
      <LinkTabs tabs={tabs} active={tab} hrefFor={(id) => `/sales/communication?tab=${id}`} />
      {tab !== "templates" ? <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1000px] text-sm">
        <thead><tr><th className="px-3">{tab === "followups" ? "Follow up" : "When"}</th><th>Customer</th><th>Type</th><th>Channel</th><th>About</th><th>Message</th><th>By</th></tr></thead>
        <tbody>{(data ?? []).map((m) => (<tr key={String(m.id)} className="border-b last:border-0 align-top">
          <td className={`px-3 py-1.5 ${tab === "followups" && String(m.follow_up_date) < today ? "font-medium text-breakdown" : ""}`}>{tab === "followups" ? istDate(m.follow_up_date) : istDateTime(m.created_at)}</td>
          <td><Link className="text-primary hover:underline" href={`/sales/customers/${m.customer_id}?tab=communication`}>{String(m.customer_name)}</Link></td>
          <td>{commTypes[String(m.comm_type)] ?? String(m.comm_type)}</td><td>{channels[String(m.channel)] ?? String(m.channel)}</td>
          <td className="text-xs">{m.quotation_id ? <Link className="hover:underline" href={`/sales/quotations/${m.quotation_id}`}>{String(m.quotation_label)}</Link> : null}{m.sales_order_id ? <Link className="hover:underline" href={`/sales/orders/${m.sales_order_id}`}>{String(m.order_number)}</Link> : null}</td>
          <td className="max-w-[420px] whitespace-pre-wrap text-xs">{[m.subject, m.message].filter(Boolean).join(" — ")}</td><td className="text-xs">{String(m.created_by_name ?? "")}</td></tr>))}
          {!data?.length && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">{tab === "followups" ? "No follow-ups due." : "Nothing recorded yet."}</td></tr>}</tbody></table></div>
        : <div className="grid gap-3 md:grid-cols-2">{(templates ?? []).map((t) => (
          <Panel key={t.id} title={t.name} description={`${channels[t.channel]} · ${commTypes[t.comm_type] ?? t.comm_type}${t.is_active ? "" : " · inactive"}`}
            actions={ctx.can("settings.manage") && <Link className="text-primary hover:underline" href={`/sales/settings#tpl-${t.code}`}>Edit</Link>}>
            {t.subject && <p className="mb-1 text-xs font-medium">{t.subject}</p>}<p className="whitespace-pre-wrap text-xs text-muted-foreground">{t.body}</p></Panel>))}</div>}
      {tab === "followups" && <Link className="text-xs text-primary hover:underline" href={`/sales/communication?tab=followups${sp.all ? "" : "&all=1"}`}>{sp.all ? "Only due today or earlier" : "Include future follow-ups"}</Link>}
    </div>
  );
}
