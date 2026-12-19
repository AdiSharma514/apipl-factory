-- =============================================================================
-- PHASE 7 (part 4): Sales views and security
-- =============================================================================

create or replace function app_private.can_view_sales()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('sales.view') or public.has_permission('quotations.manage') or public.has_permission('orders.view')
$$;

-- ---------------------------------------------------------------------------
-- Quotations
-- ---------------------------------------------------------------------------
create or replace view public.v_quotations as
select q.*,
       q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end as quotation_label,
       case when q.status in ('approved', 'sent', 'under_negotiation', 'pending_approval') and q.valid_until < app_private.ist_today() then 'expired' else q.status end as effective_status,
       c.customer_code, c.customer_name, c.state as customer_state,
       (select count(*) from public.quotation_items i where i.quotation_id = q.id) as item_count,
       (select string_agg(i.description, ', ' order by i.line_no) from public.quotation_items i where i.quotation_id = q.id) as items_text,
       not exists (select 1 from public.quotations x where x.quotation_number = q.quotation_number and x.revision_no > q.revision_no) as is_latest,
       cb.full_name as created_by_name, ab.full_name as approved_by_name, so.order_number as converted_order_number
  from public.quotations q
  join public.customers c on c.id = q.customer_id
  left join public.profiles cb on cb.id = q.created_by
  left join public.profiles ab on ab.id = q.approved_by
  left join public.sales_orders so on so.id = q.converted_order_id
 where app_private.can_view_sales() and public.can_access_plant(q.plant_id);

create or replace view public.v_quotation_items as
select i.*, p.product_name, p.product_code, u.code as unit_code, r.revision_no as spec_revision_no
  from public.quotation_items i
  join public.quotations q on q.id = i.quotation_id
  left join public.products p on p.id = i.product_id
  left join public.units u on u.id = i.unit_id
  left join public.product_spec_revisions r on r.id = i.spec_revision_id
 where app_private.can_view_sales() and public.can_access_plant(q.plant_id);

-- ---------------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------------
create or replace view public.v_price_agreements as
select a.*, c.customer_name, p.product_name, u.code as unit_code, pl.name as plant_name,
       q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end as quotation_label,
       (a.status = 'active' and a.effective_from <= app_private.ist_today() and (a.effective_to is null or a.effective_to >= app_private.ist_today())) as is_current,
       cb.full_name as created_by_name
  from public.price_agreements a
  join public.customers c on c.id = a.customer_id
  join public.products p on p.id = a.product_id
  left join public.units u on u.id = p.unit_id
  left join public.plants pl on pl.id = a.plant_id
  left join public.quotations q on q.id = a.quotation_id
  left join public.profiles cb on cb.id = a.created_by
 where public.has_permission('pricing.view') or public.has_permission('pricing.manage');

create or replace view public.v_price_history as
select 'agreed'::text as kind, a.customer_id, c.customer_name, a.product_id, p.product_name, a.effective_from as price_date, a.rate, a.rate as net_rate,
       a.min_quantity as quantity, case when a.source = 'quotation' then 'Accepted quotation ' || coalesce(q.quotation_number, '') else 'Agreement' end as reference,
       a.status, a.effective_to, a.id as source_id
  from public.price_agreements a join public.customers c on c.id = a.customer_id join public.products p on p.id = a.product_id
  left join public.quotations q on q.id = a.quotation_id
union all
select 'quoted', q.customer_id, c.customer_name, i.product_id, p.product_name, q.quotation_date, i.basic_rate, round(i.basic_rate * (1 - i.discount_pct / 100), 4), i.quantity,
       q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end, q.status, q.valid_until, q.id
  from public.quotation_items i join public.quotations q on q.id = i.quotation_id join public.customers c on c.id = q.customer_id join public.products p on p.id = i.product_id
 where q.status <> 'draft'
union all
select 'ordered', o.customer_id, c.customer_name, i.product_id, p.product_name, o.order_date, i.rate, round(i.rate * (1 - i.discount_pct / 100), 4), i.ordered_quantity,
       o.order_number, o.status::text, null::date, o.id
  from public.order_items i join public.sales_orders o on o.id = i.sales_order_id join public.customers c on c.id = o.customer_id join public.products p on p.id = i.product_id
 where i.rate is not null and o.status <> 'cancelled';
-- (filtered below through a wrapper so the union keeps one permission rule)
create or replace view public.v_customer_price_history as
select * from public.v_price_history where public.has_permission('pricing.view') or public.has_permission('pricing.manage');
revoke all on public.v_price_history from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Sales orders: lines with money and progress, and the order board with its stage
-- ---------------------------------------------------------------------------
create or replace view public.v_sales_order_lines as
select i.id as order_item_id, i.sales_order_id, i.line_no, o.order_number, o.order_date, o.customer_id, c.customer_name, o.customer_po_number, o.plant_id,
       o.status as order_status, o.closed_at, i.status as item_status, i.product_id, coalesce(p.product_name, i.description) as product_name, i.description,
       i.item_type, i.length, i.width, i.height, i.dimension_unit, i.ply, i.gsm_config, i.bf_config, i.spec_revision_id, r.revision_no as spec_revision_no,
       i.unit_id, u.code as unit_code, i.hsn_code, i.remarks,
       coalesce(i.delivery_date, o.delivery_date) as delivery_date,
       i.ordered_quantity, i.cancelled_quantity, i.ordered_quantity - i.cancelled_quantity as net_quantity,
       i.rate, i.discount_pct, i.gst_pct, i.freight_amount, i.agreed_rate, i.quotation_item_id,
       m.taxable as taxable_value, round(m.taxable * coalesce(i.gst_pct, 0) / 100, 2) as gst_amount, m.taxable + round(m.taxable * coalesce(i.gst_pct, 0) / 100, 2) as total_value,
       coalesce(j.planned, 0) as planned_quantity, coalesce(j.jobs, 0) as job_count, coalesce(j.started, 0) as jobs_started,
       coalesce(pr.produced, 0) as produced_quantity,
       coalesce(fr.received, 0) as fg_received, coalesce(fr.quality_approved, 0) as quality_approved,
       coalesce(f.available, 0) as fg_available, coalesce(f.quality_hold, 0) as fg_quality_hold,
       coalesce(d.reserved, 0) as reserved, coalesce(d.loading, 0) as loaded, coalesce(d.dispatched, 0) as dispatched,
       greatest(i.ordered_quantity - i.cancelled_quantity - coalesce(j.planned, 0), 0) as pending_production,
       greatest(i.ordered_quantity - i.cancelled_quantity - coalesce(d.dispatched, 0), 0) as pending_dispatch,
       (coalesce(i.delivery_date, o.delivery_date) < app_private.ist_today() and i.ordered_quantity - i.cancelled_quantity > coalesce(d.dispatched, 0)
        and o.status not in ('draft', 'cancelled') and o.closed_at is null and i.status = 'open') as is_overdue
  from public.order_items i
  join public.sales_orders o on o.id = i.sales_order_id
  join public.customers c on c.id = o.customer_id
  left join public.products p on p.id = i.product_id
  left join public.units u on u.id = i.unit_id
  left join public.product_spec_revisions r on r.id = i.spec_revision_id
  cross join lateral (select app_private.line_taxable(i.ordered_quantity - i.cancelled_quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity) as taxable) m
  left join lateral (select sum(x.planned_quantity) planned, count(*) jobs, count(*) filter (where x.status in ('partially_started', 'in_production', 'completed', 'on_hold')) started
                       from public.production_jobs x where x.order_item_id = i.id and x.status <> 'cancelled') j on true
  left join lateral (select sum(fo.accepted_quantity) produced from public.production_jobs j2 join public.job_operations fo on fo.id = app_private.final_operation(j2.id)
                      where j2.order_item_id = i.id and j2.status <> 'cancelled') pr on true
  left join lateral (select sum(x.received_quantity) filter (where x.receipt_status = 'received') received,
                            sum(coalesce(x.quality_approved_quantity, 0)) filter (where x.receipt_status = 'received') quality_approved
                       from public.fg_receipts x where x.order_item_id = i.id) fr on true
  left join lateral (select sum(t.quantity) filter (where t.stock_status = 'available') available, sum(t.quantity) filter (where t.stock_status = 'quality_hold') quality_hold
                       from public.fg_transactions t where t.order_item_id = i.id) f on true
  left join lateral (select sum(t.quantity) filter (where t.stock_status = 'reserved') reserved, sum(t.quantity) filter (where t.stock_status = 'loading') loading,
                            sum(t.quantity) filter (where t.stock_status = 'dispatched') dispatched
                       from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id where di.order_item_id = i.id) d on true
 where (app_private.can_view_sales() or app_private.can_view_planning()) and public.can_access_plant(o.plant_id);

create or replace view public.v_sales_order_board as
select o.id, o.plant_id, o.order_number, o.customer_id, c.customer_name, c.customer_code, o.customer_po_number, o.po_date, o.order_date, o.delivery_date,
       o.payment_terms, o.freight_terms, o.billing_address, o.delivery_address, o.transport_instructions, o.remarks, o.status, o.approval_status, o.approval_remarks,
       o.approval_check, o.price_override_reason, o.credit_override_reason, o.submitted_at, o.confirmed_at, o.closed_at, o.close_reason, o.cancelled_reason,
       o.quotation_id, q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end as quotation_label,
       o.created_at, cb.full_name as created_by_name, ab.full_name as approved_by_name,
       coalesce(t.items, 0) as item_count, coalesce(t.net, 0) as net_quantity, coalesce(t.taxable, 0) as taxable_value, coalesce(t.gst, 0) as gst_amount,
       coalesce(t.total, 0) as total_value, coalesce(t.planned, 0) as planned_quantity, coalesce(t.produced, 0) as produced_quantity,
       coalesce(t.quality_approved, 0) as quality_approved, coalesce(t.fg_received, 0) as fg_received, coalesce(t.ready, 0) as ready_quantity,
       coalesce(t.dispatched, 0) as dispatched_quantity, greatest(coalesce(t.net, 0) - coalesce(t.dispatched, 0), 0) as pending_dispatch,
       coalesce(t.overdue, false) as is_overdue,
       case
         when o.status = 'cancelled' then 'cancelled'
         when o.closed_at is not null then 'closed'
         when o.status = 'draft' and o.approval_status = 'pending' then 'pending_approval'
         when o.status = 'draft' then 'draft'
         when coalesce(t.net, 0) > 0 and coalesce(t.dispatched, 0) >= t.net then 'fully_dispatched'
         when coalesce(t.dispatched, 0) > 0 then 'partially_dispatched'
         when coalesce(t.net, 0) > 0 and coalesce(t.ready, 0) + coalesce(t.dispatched, 0) >= t.net then 'ready_for_dispatch'
         when coalesce(t.fg_received, 0) > 0 then 'partially_ready'
         when coalesce(t.produced, 0) > 0 or coalesce(t.started, 0) > 0 then 'in_production'
         when coalesce(t.planned, 0) > 0 then 'production_planning'
         else 'approved' end as stage
  from public.sales_orders o
  join public.customers c on c.id = o.customer_id
  left join public.quotations q on q.id = o.quotation_id
  left join public.profiles cb on cb.id = o.created_by
  left join public.profiles ab on ab.id = o.confirmed_by
  left join lateral (select count(*) items, sum(l.net_quantity) net, sum(l.taxable_value) taxable, sum(l.gst_amount) gst, sum(l.total_value) total,
                            sum(l.planned_quantity) planned, sum(l.jobs_started) started, sum(l.produced_quantity) produced, sum(l.quality_approved) quality_approved,
                            sum(l.fg_received) fg_received, sum(l.fg_available + l.reserved + l.loaded) ready, sum(l.dispatched) dispatched, bool_or(l.is_overdue) overdue
                       from public.v_sales_order_lines l where l.sales_order_id = o.id and l.item_status = 'open') t on true
 where (app_private.can_view_sales() or app_private.can_view_planning()) and public.can_access_plant(o.plant_id);

-- ---------------------------------------------------------------------------
-- Customers, receipts, credit notes, communication
-- ---------------------------------------------------------------------------
create or replace view public.v_customer_directory as
select c.id, c.customer_code, c.customer_name, c.company_name, c.contact_person, c.mobile, c.alt_mobile, c.email, c.city, c.state, c.pin_code, c.gst_number, c.pan,
       c.customer_category, c.customer_status, c.status_reason, c.is_active, c.payment_terms, c.credit_period_days, c.credit_limit, c.default_gst_pct, c.freight_terms,
       c.preferred_transporter_id, t.transporter_name as preferred_transporter, c.special_instructions, c.billing_address, c.shipping_address, c.opening_balance,
       c.opening_balance_date, c.created_at,
       (select count(*) from public.products p where p.customer_id = c.id and p.is_active) as product_count,
       (select max(o.order_date) from public.sales_orders o where o.customer_id = c.id and o.status <> 'cancelled') as last_order_date,
       (select count(*) from public.sales_orders o where o.customer_id = c.id and o.status not in ('draft', 'cancelled') and o.closed_at is null) as open_orders
  from public.customers c
  left join public.transporters t on t.id = c.preferred_transporter_id
 where public.has_permission('customers.view') or app_private.can_view_sales();

create or replace view public.v_customer_receipts as
select r.*, c.customer_name, so.order_number, cb.full_name as created_by_name
  from public.customer_receipts r join public.customers c on c.id = r.customer_id
  left join public.sales_orders so on so.id = r.sales_order_id left join public.profiles cb on cb.id = r.created_by
 where (public.has_permission('receipts.manage') or public.has_permission('pricing.view') or public.has_permission('credit_notes.approve')) and public.can_access_plant(r.plant_id);

create or replace view public.v_credit_notes as
select n.*, c.customer_name, ret.return_number, so.order_number, cb.full_name as created_by_name, ab.full_name as approved_by_name
  from public.credit_notes n join public.customers c on c.id = n.customer_id
  left join public.customer_returns ret on ret.id = n.return_id left join public.sales_orders so on so.id = n.sales_order_id
  left join public.profiles cb on cb.id = n.created_by left join public.profiles ab on ab.id = n.approved_by
 where (public.has_permission('receipts.manage') or public.has_permission('credit_notes.approve') or public.has_permission('pricing.view')) and public.can_access_plant(n.plant_id);

create or replace view public.v_customer_communications as
select m.*, c.customer_name, q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end as quotation_label, so.order_number
  from public.customer_communications m join public.customers c on c.id = m.customer_id
  left join public.quotations q on q.id = m.quotation_id left join public.sales_orders so on so.id = m.sales_order_id
 where public.has_permission('customers.view') or app_private.can_view_sales();

-- returns: reusable / damaged / rejected
do $$
declare src text; n0 text;
begin
  select 'create or replace view public.v_return_items as ' || pg_get_viewdef('public.v_return_items'::regclass, true) into src;
  n0 := src;
  src := replace(src, 'ri.quantity - ri.good_quantity - ri.damaged_quantity AS pending_inspection', 'ri.quantity - ri.good_quantity - ri.damaged_quantity - ri.rejected_quantity AS pending_inspection');
  if src = n0 then raise exception 'v_return_items not updated'; end if;
  src := regexp_replace(src, ';\s*$', '');
  src := replace(src, ' FROM return_items ri', ', ri.rejected_quantity, ri.item_condition' || chr(10) || ' FROM return_items ri');
  execute src;
end $$;

-- ---------------------------------------------------------------------------
-- Security: tables are read through their views or policies; all writes go through the commands above
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['price_agreements', 'quotations', 'quotation_items', 'customer_receipts', 'credit_notes', 'customer_communications', 'message_templates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['price_agreements', 'quotations', 'quotation_items', 'customer_receipts', 'credit_notes', 'message_templates'] loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;
create policy price_agreements_select on public.price_agreements for select to authenticated using ((select public.has_permission('pricing.view') or public.has_permission('pricing.manage')));
create policy quotations_select on public.quotations for select to authenticated using ((select app_private.can_view_sales()) and public.can_access_plant(plant_id));
create policy quotation_items_select on public.quotation_items for select to authenticated using (exists (select 1 from public.quotations q where q.id = quotation_id));
create policy customer_receipts_select on public.customer_receipts for select to authenticated
  using ((select public.has_permission('receipts.manage') or public.has_permission('pricing.view') or public.has_permission('credit_notes.approve')) and public.can_access_plant(plant_id));
create policy credit_notes_select on public.credit_notes for select to authenticated
  using ((select public.has_permission('receipts.manage') or public.has_permission('credit_notes.approve') or public.has_permission('pricing.view')) and public.can_access_plant(plant_id));
create policy customer_communications_select on public.customer_communications for select to authenticated
  using ((select public.has_permission('customers.view') or app_private.can_view_sales()));
create policy message_templates_select on public.message_templates for select to authenticated using (true);

do $$
declare v text;
begin
  foreach v in array array['v_quotations', 'v_quotation_items', 'v_price_agreements', 'v_customer_price_history', 'v_sales_order_lines', 'v_sales_order_board',
                           'v_customer_directory', 'v_customer_receipts', 'v_credit_notes', 'v_customer_communications', 'v_customer_outstanding', 'v_sales_dispatch_lines',
                           'v_order_items', 'v_order_item_dispatch', 'v_return_items'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

-- functions
do $$
declare f text;
begin
  foreach f in array array[
    'public.save_customer(uuid, jsonb)', 'public.set_customer_status(uuid, text, text)', 'public.save_product_spec(jsonb)', 'public.activate_spec_revision(uuid)',
    'public.delete_spec_draft(uuid)', 'public.price_context(uuid, uuid)', 'public.save_price_agreement(jsonb)', 'public.cancel_price_agreement(uuid, text)',
    'public.save_quotation(uuid, jsonb, jsonb)', 'public.quotation_action(uuid, text, jsonb)', 'public.expire_quotations()', 'public.revise_quotation(uuid, text)',
    'public.save_sales_order(uuid, jsonb, jsonb, text)', 'public.check_sales_order(uuid)', 'public.submit_sales_order(uuid)', 'public.approve_sales_order(uuid, jsonb)',
    'public.reject_sales_order(uuid, text)', 'public.set_order_status(uuid, public.order_status, text)', 'public.cancel_order_item_quantity(uuid, numeric, text)',
    'public.close_sales_order(uuid, text)', 'public.convert_quotation_to_order(uuid, jsonb)', 'public.record_customer_receipt(jsonb)',
    'public.cancel_customer_receipt(uuid, text)', 'public.create_credit_note(jsonb)', 'public.credit_note_action(uuid, text, text)', 'public.inspect_return(uuid, jsonb)',
    'public.log_communication(jsonb)', 'public.save_message_template(uuid, jsonb)', 'public.save_sales_settings(jsonb)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'app_private.setting_json(text, jsonb)', 'app_private.default_gst(text, uuid)', 'app_private.customers_status_sync()', 'app_private.layer_positions(integer)',
    'app_private.spec_configs(jsonb)', 'app_private.spec_revisions_before()', 'app_private.spec_revisions_no_delete()', 'app_private.products_spec_guard()',
    'app_private.activate_spec_revision(uuid)', 'app_private.order_items_spec()', 'app_private.jobs_spec_revision()', 'app_private.quotation_items_calc()',
    'app_private.quotation_totals(uuid)', 'app_private.quotations_before()', 'app_private.agreed_rate(uuid, uuid, numeric, date, uuid)',
    'app_private.supersede_agreement(uuid, uuid, uuid, numeric, date)', 'app_private.spec_summary(uuid)', 'app_private.log_comm(uuid, text, text, text, text, uuid, uuid)',
    'app_private.net_ordered(uuid)', 'app_private.order_checks(uuid)', 'app_private.my_approval_limit()', 'app_private.approve_order(uuid, jsonb)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  -- used inside views (checked as the person reading the view)
  foreach f in array array['app_private.line_taxable(numeric, numeric, numeric, numeric, numeric)', 'app_private.order_value(uuid)', 'app_private.customer_balance(uuid)',
                           'app_private.can_view_sales()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- sales users read the sales defaults (GST, HSN, validity, terms, approval limits) and the company details printed on quotations
drop policy if exists settings_select_sales on public.application_settings;
create policy settings_select_sales on public.application_settings for select to authenticated
  using (plant_id is null and (key like 'sales.%' or key in ('company.name', 'company.gstin', 'company.address', 'company.state', 'company.phone', 'company.email', 'company.pan'))
         and (select public.has_permission('sales.view') or public.has_permission('quotations.manage') or public.has_permission('orders.manage')));
