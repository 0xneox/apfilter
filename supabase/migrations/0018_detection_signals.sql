-- 0018_detection_signals.sql
-- Sprint 4 — Detection & confidence.
--
-- Turns a discovered content item into an explainable, scored finding:
--   * match            - one scored result per (search, content item) (PRD Match)
--   * signal           - each detection check that fired, with its contribution
--                        (PRD Signal; powers "why it matched")
--   * exclusion_event  - exclusions stage 5 dropped a candidate; LOGGED, not
--                        deleted, so recall can be audited
--
-- Additive + non-breaking: no existing table is modified. The legacy `analyses`
-- table is left intact; Sprint 4 writes the new Match/Signal model alongside it.
--
-- Confidence model (PRD): confidence = 1 - prod(1 - w_i * s_i), where each
-- signal i has strength s (0..1) and a per-category weight w. The per-signal
-- contribution column lets the reviewer see each signal's share of the total.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'match_status') then
    create type public.match_status as enum ('new', 'confirmed', 'dismissed', 'escalated');
  end if;
  if not exists (select 1 from pg_type where typname = 'signal_type') then
    create type public.signal_type as enum ('keyword', 'fuzzy', 'transcript', 'ocr', 'llm');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. match: one scored result per (search, content item) (PRD Match).
-- ---------------------------------------------------------------------------
create table if not exists public."match" (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  search_id uuid not null references public.search (id) on delete cascade,
  content_item_id uuid not null references public.discovered_videos (id) on delete cascade,
  scan_run_id uuid references public.scan_runs (id) on delete set null,
  confidence numeric(4, 3) not null default 0,
  status public.match_status not null default 'new',
  -- One-line human explanation of the strongest signals ("why it matched").
  why_matched text not null default '',
  labels text[] not null default array[]::text[],
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_match_search_item unique (search_id, content_item_id)
);

create index if not exists idx_match_client_created on public."match" (client_id, created_at desc);
create index if not exists idx_match_search on public."match" (search_id);
create index if not exists idx_match_item on public."match" (content_item_id);
create index if not exists idx_match_status on public."match" (status);

drop trigger if exists trg_match_updated_at on public."match";
create trigger trg_match_updated_at
before update on public."match"
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. signal: each detection check that fired on a match (PRD Signal).
-- ---------------------------------------------------------------------------
create table if not exists public.signal (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public."match" (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  signal_type public.signal_type not null,
  strength numeric(4, 3) not null default 0,
  weight numeric(4, 3) not null default 0,
  contribution numeric(4, 3) not null default 0,
  -- matched span / timestamp / frame / reason live here.
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_signal_match on public.signal (match_id);
create index if not exists idx_signal_client on public.signal (client_id);

-- ---------------------------------------------------------------------------
-- 3. exclusion_event: stage-5 drops, logged for recall auditing.
-- ---------------------------------------------------------------------------
create table if not exists public.exclusion_event (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  search_id uuid references public.search (id) on delete set null,
  content_item_id uuid references public.discovered_videos (id) on delete set null,
  rule_type text not null,
  rule_value text not null default '',
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_exclusion_event_client_created
  on public.exclusion_event (client_id, created_at desc);
create index if not exists idx_exclusion_event_search on public.exclusion_event (search_id);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public."match" enable row level security;
alter table public.signal enable row level security;
alter table public.exclusion_event enable row level security;

-- Staff read their own client's findings (admins read all).
create policy "match read" on public."match"
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "signal read" on public.signal
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "exclusion_event read" on public.exclusion_event
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));

-- Writes happen only from detection workers (service role); no authenticated
-- write grants on any of the three tables.
revoke insert, update, delete on public."match" from authenticated, anon;
revoke insert, update, delete on public.signal from authenticated, anon;
revoke insert, update, delete on public.exclusion_event from authenticated, anon;
