import { createClient } from "@/lib/supabase/server";
import { channels, commTypes, istDate, istDateTime } from "@/lib/sales/meta";

/** Communication history for a customer, quotation or order (server component). */
export async function CommunicationList({ customerId, quotationId, orderId, limit = 100 }: { customerId?: string; quotationId?: string; orderId?: string; limit?: number }) {
  const supabase = await createClient();
  let q = supabase.from("v_customer_communications").select("*").order("created_at", { ascending: false }).limit(limit);
  if (customerId) q = q.eq("customer_id", customerId);
  if (quotationId) q = q.eq("quotation_id", quotationId);
  if (orderId) q = q.eq("sales_order_id", orderId);
  const { data } = await q;
  if (!data?.length) return <p className="text-xs text-muted-foreground">Nothing recorded yet.</p>;
  return (
    <ul className="space-y-2 text-sm">{data.map((m) => (
      <li key={m.id} className="rounded-md border p-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span><span className="font-medium text-navy-900">{commTypes[m.comm_type] ?? m.comm_type}</span> · {channels[m.channel] ?? m.channel}
            {m.contact_name ? ` · with ${m.contact_name}` : ""}{m.quotation_label ? ` · ${m.quotation_label}` : ""}{m.order_number ? ` · ${m.order_number}` : ""}{m.is_system ? " · automatic" : ""}</span>
          <span>{istDateTime(m.created_at)}{m.created_by_name ? ` · ${m.created_by_name}` : ""}</span></div>
        {m.subject && <div className="mt-1 font-medium">{m.subject}</div>}
        {m.message && <div className="mt-0.5 whitespace-pre-wrap text-sm">{m.message}</div>}
        {m.follow_up_date && <div className="mt-1 text-xs text-pending">Follow up on {istDate(m.follow_up_date)}</div>}
      </li>))}</ul>
  );
}
