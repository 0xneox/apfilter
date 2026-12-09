-- 0015_protected_entity.sql
-- Sprint 0 - Protected entity (the person/brand a client is being scanned for).
--
-- Completes the tenant model started in 0012: a client owns one or more
-- protected entities (name, aliases, official handles) that searches and
-- detection match against. The prototype's single hardcoded target is
-- backfilled as the primary protected entity for Client #1 so nothing breaks.
--
-- Additive + non-breaking: no existing table is modified.

create table if not exists public.protected_entity (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  entity_type text not null default 'person',
  aliases text[] not null default array[]::text[],
  handles jsonb not null default '{}'::jsonb,
  official_accounts jsonb not null default '{}'::jsonb,
  is_primary boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_protected_entity_client on public.protected_entity (client_id);

drop trigger if exists trg_protected_entity_updated_at on public.protected_entity;
create trigger trg_protected_entity_updated_at
before update on public.protected_entity
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: read for assigned staff/admins, manage for admins only.
-- ---------------------------------------------------------------------------
alter table public.protected_entity enable row level security;

create policy "protected_entity read" on public.protected_entity
  for select to authenticated using (public.has_client_access(client_id) or public.is_admin());
create policy "protected_entity insert" on public.protected_entity
  for insert to authenticated with check (public.is_admin());
create policy "protected_entity update" on public.protected_entity
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "protected_entity delete" on public.protected_entity
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Backfill: one primary protected entity per existing target's client.
-- ---------------------------------------------------------------------------
insert into public.protected_entity (client_id, name, is_primary)
select t.client_id, t.primary_name, true
from public.targets t
where t.client_id is not null
  and not exists (
    select 1 from public.protected_entity pe
    where pe.client_id = t.client_id and pe.name = t.primary_name
  );
