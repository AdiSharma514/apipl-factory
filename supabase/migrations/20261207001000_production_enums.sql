-- =============================================================================
-- APIPL — Phase 3, part 1: new enum values.
-- Kept in its own migration because PostgreSQL cannot use a new enum value in
-- the same transaction that adds it. Part 2 (001100) uses them.
-- =============================================================================

alter type public.machine_status add value if not exists 'planned';
alter type public.machine_status add value if not exists 'changeover';
alter type public.machine_status add value if not exists 'stopped';

alter type public.operation_status add value if not exists 'partially_completed';

create type public.downtime_category as enum
  ('mechanical', 'electrical', 'pneumatic', 'hydraulic', 'raw_material', 'operator', 'quality', 'other');
create type public.downtime_kind as enum ('breakdown', 'maintenance', 'other');
create type public.production_entry_type as enum ('production', 'adjustment', 'reversal');
create type public.production_entry_status as enum ('posted', 'pending_approval', 'rejected');
create type public.wip_bucket as enum ('input', 'output');
