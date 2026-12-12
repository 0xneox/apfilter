-- 0017_connector_pipeline.sql
-- Sprint 2 - Connector framework & scanning pipeline.
--
-- Adds the pieces the background scanning pipeline needs on top of the Sprint 0
-- queue and the Sprint 1 search configuration:
--   * connector_config     - per-platform enable flag + rate/quota limits (SN-2, SN-7)
--   * scan_runs            - link a run to its search and record run metrics (SN-3)
--   * discovered_videos    - denormalised client_id + last_seen for shared dedupe (SN-4)
--   * content_item_search  - one stored item linked to every search that found it (SN-4)
--
-- Additive + non-breaking: existing columns/constraints are left intact. The new
-- client_id columns are denormalised and nullable; the full rework of
-- discovered_videos is intentionally deferred (see 0014).

-- ---------------------------------------------------------------------------
-- 1. connector_config: enable/pause a platform and cap its call rate (SN-2).
-- ---------------------------------------------------------------------------
create table if not exists public.connector_config (
  platform text primary key,
  enabled boolean not null default true,
  rate_limit_per_minute integer not null default 60,
  daily_quota_units integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_connector_config_updated_at on public.connector_config;
create trigger trg_connector_config_updated_at
before update on public.connector_config
for each row execute function public.set_updated_at();

alter table public.connector_config enable row level security;

create policy "connector_config read" on public.connector_config
  for select to authenticated using (true);
create policy "connector_config insert" on public.connector_config
  for insert to authenticated with check (public.is_admin());
create policy "connector_config update" on public.connector_config
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.connector_config (platform, enabled, rate_limit_per_minute, daily_quota_units)
values
  ('youtube', true, 60, 10000),
  ('instagram', true, 30, 2000),
  ('facebook', true, 30, 2000)
on conflict (platform) do nothing;

-- ---------------------------------------------------------------------------
-- 2. scan_runs: link to the search + record run metrics (SN-3).
-- ---------------------------------------------------------------------------
alter table public.scan_runs
  add column if not exists client_id uuid references public.clients (id) on delete cascade,
  add column if not exists search_id uuid references public.search (id) on delete set null,
  add column if not exists items_fetched integer not null default 0,
  add column if not exists new_matches integer not null default 0,
  add column if not exists cost_units integer not null default 0;

update public.scan_runs sr
set client_id = t.client_id
from public.targets t
where t.id = sr.target_id
  and sr.client_id is null;

create index if not exists idx_scan_runs_client_created
  on public.scan_runs (client_id, created_at desc);
create index if not exists idx_scan_runs_search
  on public.scan_runs (search_id);

-- ---------------------------------------------------------------------------
-- 3. discovered_videos: denormalised client_id + last_seen (SN-4).
-- ---------------------------------------------------------------------------
alter table public.discovered_videos
  add column if not exists client_id uuid references public.clients (id) on delete cascade,
  add column if not exists last_seen_at timestamptz not null default now();

update public.discovered_videos dv
set client_id = t.client_id
from public.targets t
where t.id = dv.target_id
  and dv.client_id is null;

create index if not exists idx_discovered_videos_client
  on public.discovered_videos (client_id);

-- ---------------------------------------------------------------------------
-- 4. content_item_search: one stored item shared across searches (SN-4).
-- ---------------------------------------------------------------------------
create table if not exists public.content_item_search (
  id uuid primary key default gen_random_uuid(),
  content_item_id uuid not null references public.discovered_videos (id) on delete cascade,
  search_id uuid not null references public.search (id) on delete cascade,
  scan_run_id uuid references public.scan_runs (id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint uq_content_item_search unique (content_item_id, search_id)
);

create index if not exists idx_content_item_search_search on public.content_item_search (search_id);
create index if not exists idx_content_item_search_item on public.content_item_search (content_item_id);

-- Resolve the owning client of a search (SECURITY DEFINER, RLS-safe).
create or replace function public.client_of_search(p_search_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select client_id from public.search where id = p_search_id;
$$;

revoke execute on function public.client_of_search(uuid) from public, anon;
grant execute on function public.client_of_search(uuid) to authenticated, service_role;

alter table public.content_item_search enable row level security;

create policy "content_item_search read" on public.content_item_search
  for select to authenticated
  using (public.is_admin() or public.has_client_access(public.client_of_search(search_id)));

-- Writes happen only from workers (service role); no authenticated write grants.
revoke insert, update, delete on public.content_item_search from authenticated, anon;
