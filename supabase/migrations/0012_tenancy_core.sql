-- 0012_tenancy_core.sql
-- Sprint 0 - Multi-tenant foundation (additive, non-breaking).
--
-- Introduces the tenant boundary and staff identity model:
--   * clients                 - one row per agency/brand we scan for
--   * app_users               - staff profile mirroring auth.users + role
--   * user_client_assignments - which staff may access which client
--   * audit_events            - append-only audit trail
--
-- Access helpers (SECURITY DEFINER, so they can read app_users/assignments
-- without triggering recursive RLS) back the client-scoped policies that are
-- applied to the data tables in a later migration.
--
-- This migration does NOT modify any existing table. It safely backfills the
-- current Acharya Prashant target as Client #1 and provisions staff profiles
-- for existing auth users so the running prototype keeps working.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum ('admin', 'reviewer');
  end if;

  if not exists (select 1 from pg_type where typname = 'client_status') then
    create type public.client_status as enum ('active', 'paused', 'archived');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. clients
-- ---------------------------------------------------------------------------
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  status public.client_status not null default 'active',
  categories text[] not null default array['defamation']::text[],
  platforms text[] not null default array['youtube', 'instagram', 'facebook']::text[],
  languages text[] not null default array['en', 'hi']::text[],
  retention_days integer,
  max_searches integer,
  max_scans_per_day integer,
  monthly_spend_cap_cents integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_clients_status on public.clients (status);

drop trigger if exists trg_clients_updated_at on public.clients;
create trigger trg_clients_updated_at
before update on public.clients
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. app_users (staff profile)
-- ---------------------------------------------------------------------------
create table if not exists public.app_users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  role public.app_role not null default 'reviewer',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_app_users_role on public.app_users (role);

drop trigger if exists trg_app_users_updated_at on public.app_users;
create trigger trg_app_users_updated_at
before update on public.app_users
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. user_client_assignments
-- ---------------------------------------------------------------------------
create table if not exists public.user_client_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint uq_user_client_assignment unique (user_id, client_id)
);

create index if not exists idx_uca_user on public.user_client_assignments (user_id);
create index if not exists idx_uca_client on public.user_client_assignments (client_id);

-- ---------------------------------------------------------------------------
-- 4. audit_events (append-only)
-- ---------------------------------------------------------------------------
create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  client_id uuid references public.clients (id) on delete set null,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity_type text,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_events_client_created
  on public.audit_events (client_id, created_at desc);
create index if not exists idx_audit_events_actor
  on public.audit_events (actor_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Access helper functions
-- ---------------------------------------------------------------------------
create or replace function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.app_users where id = auth.uid() and is_active;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.app_users
    where id = auth.uid() and is_active and role = 'admin'
  );
$$;

create or replace function public.current_client_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select client_id from public.user_client_assignments where user_id = auth.uid();
$$;

create or replace function public.has_client_access(target_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_client_assignments
    where user_id = auth.uid() and client_id = target_client_id
  );
$$;

-- Auto-provision a staff profile (default reviewer) for every new auth user.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.app_users (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.clients enable row level security;
alter table public.app_users enable row level security;
alter table public.user_client_assignments enable row level security;
alter table public.audit_events enable row level security;

-- clients: staff read assigned clients; admins read all; only admins manage.
create policy "clients read" on public.clients
  for select to authenticated using (public.has_client_access(id) or public.is_admin());
create policy "clients insert" on public.clients
  for insert to authenticated with check (public.is_admin());
create policy "clients update" on public.clients
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "clients delete" on public.clients
  for delete to authenticated using (public.is_admin());

-- app_users: read self or admin; update self or admin; insert admin only.
create policy "app_users read" on public.app_users
  for select to authenticated using (id = auth.uid() or public.is_admin());
create policy "app_users update" on public.app_users
  for update to authenticated using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());
create policy "app_users insert" on public.app_users
  for insert to authenticated with check (public.is_admin());

-- assignments: read own or admin; manage admin only.
create policy "assignments read" on public.user_client_assignments
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "assignments insert" on public.user_client_assignments
  for insert to authenticated with check (public.is_admin());
create policy "assignments delete" on public.user_client_assignments
  for delete to authenticated using (public.is_admin());

-- audit_events: read for accessible clients (or admin); insert allowed; immutable.
create policy "audit read" on public.audit_events
  for select to authenticated
  using (public.is_admin() or (client_id is not null and public.has_client_access(client_id)));
create policy "audit insert" on public.audit_events
  for insert to authenticated with check (true);

-- Append-only: nobody may mutate or delete audit rows through the API.
revoke update, delete on public.audit_events from authenticated, anon;

-- ---------------------------------------------------------------------------
-- Backfill: Acharya Prashant as Client #1 + staff profiles + assignments
-- ---------------------------------------------------------------------------
insert into public.clients (slug, name, categories, platforms, languages)
values (
  'acharya-prashant',
  'Acharya Prashant',
  array['defamation']::text[],
  array['youtube', 'instagram', 'facebook']::text[],
  array['en', 'hi']::text[]
)
on conflict (slug) do nothing;

-- Provision a staff profile for every existing auth user (default reviewer),
-- then grant existing staff access to Client #1 so the console keeps working.
insert into public.app_users (id, email)
select id, email from auth.users
on conflict (id) do nothing;

insert into public.user_client_assignments (user_id, client_id)
select u.id, c.id
from public.app_users u
cross join public.clients c
where c.slug = 'acharya-prashant'
on conflict (user_id, client_id) do nothing;
