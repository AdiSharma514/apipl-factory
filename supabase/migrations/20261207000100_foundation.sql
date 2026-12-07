-- =============================================================================
-- APIPL Factory Management System
-- Migration 1: Foundation — extensions, enums, shared helper functions, plants
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- Private schema for internal functions that must not be exposed through the API
create schema if not exists app_private;
revoke all on schema app_private from public;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.machine_status as enum ('running', 'idle', 'breakdown', 'maintenance');
create type public.product_type   as enum ('box', 'sheet', 'other');
create type public.unit_type      as enum ('count', 'weight', 'length', 'area', 'volume', 'other');
create type public.capacity_basis as enum ('per_hour', 'per_shift', 'per_day');

-- -----------------------------------------------------------------------------
-- Generic trigger: maintain created_by / updated_by / updated_at.
-- created_by and updated_by are always taken from the authenticated session,
-- never from client input.
-- -----------------------------------------------------------------------------
create or replace function app_private.set_row_metadata()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := new.created_at;
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
  elsif tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := now();
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Plants (multi-plant ready; one plant at launch)
-- -----------------------------------------------------------------------------
create table public.plants (
  id          uuid primary key default gen_random_uuid(),
  code        text not null check (code ~ '^[A-Z0-9_-]{2,20}$'),
  name        text not null check (length(trim(name)) > 0),
  address     text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid,
  updated_by  uuid
);
create unique index plants_code_key on public.plants (lower(code));

create trigger plants_set_metadata
  before insert or update on public.plants
  for each row execute function app_private.set_row_metadata();
