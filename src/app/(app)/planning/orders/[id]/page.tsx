import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Factory } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { JobStatusBadge, OrderStatusBadge, PriorityBadge } from "@/components/planning/badges";
import { Attachments, type AttachmentRow } from "@/components/planning/attachments";
import { PlanningHistory } from "@/components/planning/history";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ChangeLogRow, JobRow, OrderItemRow, SalesOrderRow } from "@/lib/planning/types";
import { formatDate, formatDateTime, formatNumber } from "@/lib/utils";
import { OrderActions } from "./order-actions";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Order Details" };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || <span className="text-muted-foreground/60">—</span>}</dd>
    </div>
  );
}

export default async function OrderDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("orders.view");
  const supabase = await createClient();
  const [{ data: order }, { data: items }, { data: jobs }, { data: files }, { data: history }] = await Promise.all([
    supabase.from("v_sales_orders").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_order_items").select("*").eq("sales_order_id", id).order("line_no").order("id")),
    allRows(supabase.from("v_production_jobs").select("*").eq("sales_order_id", id).order("job_number").order("id")),
    supabase.from("document_attachments").select("*").eq("entity_type", "sales_order").eq("entity_id", id).order("created_at", { ascending: false }),
    supabase.from("planning_change_logs").select("*").or(`sales_order_id.eq.${id},entity_id.eq.${id}`).order("changed_at", { ascending: false }).limit(200),
  ]);
  if (!order) notFound();
  const o = order as SalesOrderRow;
  const itemRows = (items ?? []) as OrderItemRow[];
  const jobRows = (jobs ?? []) as JobRow[];
  const canJobs = ctx.can("planning.manage") && ["confirmed", "in_production", "partially_completed"].includes(o.status);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        eyebrow="Customer Order"
        title={o.order_number}
        description={`${o.customer_name} · PO ${o.customer_po_number}`}
        actions={
          <OrderActions
            approveHref={ctx.can("sales.view") ? `/sales/orders/${o.id}` : undefined}
            orderId={o.id}
            status={o.status}
            hasJobs={jobRows.some((j) => j.status !== "cancelled")}
            canEdit={ctx.can("orders.manage") && !["completed", "cancelled"].includes(o.status)}
            canApprove={ctx.can("orders.approve")}
          />
        }
      />

      <Card>
        <CardContent className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Field label="Status"><span className="flex flex-wrap gap-1"><OrderStatusBadge status={o.status} />{o.is_overdue && <Badge variant="breakdown">Overdue</Badge>}</span></Field>
          <Field label="Customer">{o.customer_name}</Field>
          <Field label="Customer PO">{o.customer_po_number}</Field>
          <Field label="PO Date">{formatDate(o.po_date)}</Field>
          <Field label="Order Received">{formatDate(o.order_date)}</Field>
          <Field label="Required Delivery">{formatDate(o.delivery_date)}</Field>
          <Field label="Payment Terms">{o.payment_terms}</Field>
          <Field label="Confirmed">{o.confirmed_at ? formatDateTime(o.confirmed_at) : null}</Field>
          {o.remarks && <div className="col-span-2 sm:col-span-4"><Field label="Remarks"><span className="whitespace-pre-wrap">{o.remarks}</span></Field></div>}
          {o.cancelled_reason && <div className="col-span-2 sm:col-span-4"><Field label="Cancellation reason">{o.cancelled_reason}</Field></div>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: "Ordered", value: o.ordered_quantity },
          { label: "Job created", value: o.job_quantity },
          { label: "Remaining for jobs", value: o.remaining_quantity, accent: Number(o.remaining_quantity) > 0 && o.status !== "draft" },
        ].map((k) => (
          <Card key={k.label}>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">{k.label}</div>
              <div className={`mt-1 text-2xl font-semibold tabular-nums ${k.accent ? "text-pending" : "text-navy-900"}`}>{formatNumber(k.value, 0)}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle>Products</CardTitle></CardHeader>
        <CardContent className="p-0 pt-3">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>#</TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="hidden lg:table-cell">Specification</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">In Jobs</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead className="hidden md:table-cell">Delivery</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {itemRows.map((i) => (
                <TableRow key={i.id} className={i.status === "cancelled" ? "opacity-50" : ""}>
                  <TableCell>{i.line_no}</TableCell>
                  <TableCell>
                    <div className="font-medium">{i.description ?? i.product_name}</div>
                    <div className="text-xs text-muted-foreground">{i.product_id ? null : <Badge variant="maintenance">Custom sheet</Badge>}{i.item_type !== "sheet" && i.item_type !== "box" && <Badge variant="outline" className="ml-1 capitalize">{i.item_type}</Badge>}{i.status === "cancelled" && " · cancelled"}</div>
                  </TableCell>
                  <TableCell className="hidden whitespace-normal text-xs text-muted-foreground lg:table-cell">
                    {[i.length, i.width, i.height].filter((x) => x != null).map((x) => formatNumber(x)).join(" × ")} {i.dimension_unit} · {i.ply} ply
                    {i.gsm_config && <><br />GSM {i.gsm_config}</>}{i.bf_config && <> · BF {i.bf_config}</>}
                    {i.board_spec && <><br />{i.board_spec}</>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(i.ordered_quantity, 0)} <span className="text-xs text-muted-foreground">{i.unit_code}</span></TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(i.job_quantity, 0)}</TableCell>
                  <TableCell className={`text-right font-medium tabular-nums ${Number(i.remaining_quantity) > 0 ? "text-pending" : "text-running"}`}>{formatNumber(i.remaining_quantity, 0)}</TableCell>
                  <TableCell className="hidden md:table-cell">{formatDate(i.delivery_date ?? o.delivery_date)}</TableCell>
                  <TableCell className="text-right">
                    {canJobs && i.status === "open" && (
                      <Button asChild size="sm" variant={Number(i.remaining_quantity) > 0 ? "default" : "outline"}>
                        <Link href={`/planning/jobs/new?item=${i.id}`}><Factory /> Create jobs</Link>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {o.status === "draft" && <p className="border-t px-5 py-3 text-xs text-muted-foreground">Jobs can be created after the order is confirmed by a manager.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Production jobs ({jobRows.length})</CardTitle></CardHeader>
        <CardContent className="p-0 pt-3">
          {jobRows.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No jobs yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Job</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Quantity</TableHead>
                  <TableHead>Priority</TableHead><TableHead className="hidden md:table-cell">Route</TableHead><TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobRows.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell><Link href={`/planning/jobs/${j.id}`} className="font-mono text-[13px] font-medium text-navy-900 hover:underline">{j.job_number}</Link></TableCell>
                    <TableCell>{j.order_line_no}. {j.product_name}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(j.planned_quantity, 0)}</TableCell>
                    <TableCell><PriorityBadge priority={j.priority} /></TableCell>
                    <TableCell className="hidden max-w-xs truncate text-xs md:table-cell">{j.route_summary ?? "—"}</TableCell>
                    <TableCell><JobStatusBadge status={j.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Attachments entityType="sales_order" entityId={o.id} items={(files ?? []) as AttachmentRow[]} canUpload={ctx.can("orders.manage")} />
        <PlanningHistory rows={(history ?? []) as ChangeLogRow[]} title="Order history" />
      </div>
    </div>
  );
}
