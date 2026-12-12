-- 0019_review_workflow.sql
-- Sprint 5 — Screens C, D (review queue · match detail).
--
-- Turns a scored Match (Sprint 4) into the analyst's workflow:
--   * match_decision      - append-only audit trail of confirm / dismiss /
--                           escalate, storing the deciding user, time and
--                           reason. Decisions can be changed; every change is
--                           kept (rows are never updated or deleted) (RV-4).
--   * match_comment       - internal comments kept with the match's audit
--                           record (RV-9).
--   * suggested_exclusion - a dismissal with an exclusion-worthy reason feeds a
--                           suggested exclusion back to the search owner
--                           (RV-8), who can apply it to the search's exclusion
--                           lists or reject it.
--
-- It also grants a column-limited UPDATE on public."match" so a reviewer can set
-- the status + labels from the review queue without weakening the Sprint-4
-- write lock (0018): only status / labels / updated_at may be touched, and only
-- for a client the reviewer can access.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'match_decision_type') then
    create type public.match_decision_type as enum ('confirmed', 'dismissed', 'escalated', 'reopened');
  end if;
  if not exists (select 1 from pg_type where typname = 'suggested_exclusion_status') then
    create type public.suggested_exclusion_status as enum ('pending', 'accepted', 'rejected');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. match_decision: append-only decision audit trail (RV-4).
-- ---------------------------------------------------------------------------
create table if not exists public.match_decision (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public."match" (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  decision public.match_decision_type not null,
  -- Short machine code for the reason (see taxonomy in the app), kept separate
  -- from the free-text note so reasons can be aggregated / fed to exclusions.
  reason_code text not null default '',
  reason text not null default '',
  labels text[] not null default array[]::text[],
  created_at timestamptz not null default now()
);

create index if not exists idx_match_decision_match on public.match_decision (match_id, created_at desc);
create index if not exists idx_match_decision_client on public.match_decision (client_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. match_comment: internal comments (RV-9).
-- ---------------------------------------------------------------------------
create table if not exists public.match_comment (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public."match" (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_match_comment_match on public.match_comment (match_id, created_at asc);

-- ---------------------------------------------------------------------------
-- 3. suggested_exclusion: dismiss reasons → suggested exclusions (RV-8).
-- ---------------------------------------------------------------------------
create table if not exists public.suggested_exclusion (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  search_id uuid not null references public.search (id) on delete cascade,
  match_id uuid references public."match" (id) on delete set null,
  -- keyword | account | domain — which exclusion list the suggestion targets.
  rule_type text not null,
  rule_value text not null,
  reason text not null default '',
  status public.suggested_exclusion_status not null default 'pending',
  created_by uuid references auth.users (id) on delete set null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  -- One suggestion per (search, rule, value); re-dismissals do not duplicate.
  constraint uq_suggested_exclusion unique (search_id, rule_type, rule_value)
);

create index if not exists idx_suggested_exclusion_search on public.suggested_exclusion (search_id, status);
create index if not exists idx_suggested_exclusion_client on public.suggested_exclusion (client_id, status);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.match_decision enable row level security;
alter table public.match_comment enable row level security;
alter table public.suggested_exclusion enable row level security;

-- Decisions: read for accessible clients; insert is allowed for staff with
-- access, and the actor must be the caller. Append-only — no update/delete.
create policy "match_decision read" on public.match_decision
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "match_decision insert" on public.match_decision
  for insert to authenticated
  with check ((public.is_admin() or public.has_client_access(client_id)) and actor_id = auth.uid());

-- Comments: read for accessible clients; author-only insert. Append-only.
create policy "match_comment read" on public.match_comment
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "match_comment insert" on public.match_comment
  for insert to authenticated
  with check ((public.is_admin() or public.has_client_access(client_id)) and author_id = auth.uid());

-- Suggested exclusions: read for accessible clients; any assigned reviewer may
-- raise or resolve a suggestion for their client.
create policy "suggested_exclusion read" on public.suggested_exclusion
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));
create policy "suggested_exclusion insert" on public.suggested_exclusion
  for insert to authenticated
  with check (public.is_admin() or public.has_client_access(client_id));
create policy "suggested_exclusion update" on public.suggested_exclusion
  for update to authenticated
  using (public.is_admin() or public.has_client_access(client_id))
  with check (public.is_admin() or public.has_client_access(client_id));

-- Append-only audit tables: nobody mutates or deletes them through the API.
revoke update, delete on public.match_decision from authenticated, anon;
revoke update, delete on public.match_comment from authenticated, anon;

-- ---------------------------------------------------------------------------
-- Column-limited match status/labels update for reviewers (RV-4/RV-5).
-- ---------------------------------------------------------------------------
grant update (status, labels, updated_at) on public."match" to authenticated;
create policy "match decide" on public."match"
  for update to authenticated
  using (public.is_admin() or public.has_client_access(client_id))
  with check (public.is_admin() or public.has_client_access(client_id));
