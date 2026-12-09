-- 0014_client_scope.sql
-- Sprint 0 - Tenant scoping of the intelligence tables.
--
-- Adds client_id to the root `targets` table and rewrites every RLS policy on
-- the intelligence tables from "any authenticated user" (the prototype's
-- `using (true)`) to client-scoped access.
--
-- The owning client is reached through the existing relationships:
--   targets              -> client_id (added here)
--   search_queries       -> target_id  -> targets.client_id
--   scan_runs            -> target_id  -> targets.client_id
--   discovered_videos    -> target_id  -> targets.client_id
--   analyses / claims    -> target_id  -> targets.client_id
--   monitoring_reports   -> target_id  -> targets.client_id
--   video_assets / transcripts / evidence / review_actions / removal_cases
--                        -> video_id   -> discovered_videos -> targets.client_id
--
-- Helper lookups are SECURITY DEFINER so a policy can resolve the owning client
-- without recursing back into RLS. Denormalised client_id columns on the child
-- tables are intentionally deferred to Sprint 2, where the shared-content
-- dedupe model (PRD SN-4) reworks discovered_videos and its consumers.

-- ---------------------------------------------------------------------------
-- 1. targets.client_id (root of the tenant relationship)
-- ---------------------------------------------------------------------------
alter table public.targets
  add column if not exists client_id uuid references public.clients (id) on delete cascade;

-- Backfill every existing target onto Client #1 (single-tenant prototype).
update public.targets t
set client_id = c.id
from public.clients c
where c.slug = 'acharya-prashant'
  and t.client_id is null;

alter table public.targets alter column client_id set not null;

create index if not exists idx_targets_client on public.targets (client_id);

-- ---------------------------------------------------------------------------
-- 2. Owner-resolution helpers
-- ---------------------------------------------------------------------------
create or replace function public.client_of_target(p_target_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select client_id from public.targets where id = p_target_id;
$$;

create or replace function public.client_of_video(p_video_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select t.client_id
  from public.discovered_videos v
  join public.targets t on t.id = v.target_id
  where v.id = p_video_id;
$$;

revoke execute on function public.client_of_target(uuid) from public, anon;
revoke execute on function public.client_of_video(uuid) from public, anon;
grant execute on function public.client_of_target(uuid) to authenticated, service_role;
grant execute on function public.client_of_video(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Replace the prototype's blanket policies with client-scoped policies
-- ---------------------------------------------------------------------------

-- targets
drop policy if exists "Authenticated users read targets" on public.targets;
drop policy if exists "Authenticated users insert targets" on public.targets;
drop policy if exists "Authenticated users update targets" on public.targets;
create policy "targets read" on public.targets
  for select to authenticated using (public.has_client_access(client_id));
create policy "targets insert" on public.targets
  for insert to authenticated with check (public.has_client_access(client_id));
create policy "targets update" on public.targets
  for update to authenticated using (public.has_client_access(client_id))
  with check (public.has_client_access(client_id));

-- search_queries
drop policy if exists "Authenticated users read search_queries" on public.search_queries;
drop policy if exists "Authenticated users insert search_queries" on public.search_queries;
drop policy if exists "Authenticated users update search_queries" on public.search_queries;
drop policy if exists "Authenticated users delete search_queries" on public.search_queries;
create policy "search_queries read" on public.search_queries
  for select to authenticated using (public.has_client_access(public.client_of_target(target_id)));
create policy "search_queries insert" on public.search_queries
  for insert to authenticated with check (public.has_client_access(public.client_of_target(target_id)));
create policy "search_queries update" on public.search_queries
  for update to authenticated using (public.has_client_access(public.client_of_target(target_id)))
  with check (public.has_client_access(public.client_of_target(target_id)));
create policy "search_queries delete" on public.search_queries
  for delete to authenticated using (public.has_client_access(public.client_of_target(target_id)));

-- scan_runs
drop policy if exists "Authenticated users read scan_runs" on public.scan_runs;
drop policy if exists "Authenticated users insert scan_runs" on public.scan_runs;
drop policy if exists "Authenticated users update scan_runs" on public.scan_runs;
create policy "scan_runs read" on public.scan_runs
  for select to authenticated using (public.has_client_access(public.client_of_target(target_id)));
create policy "scan_runs insert" on public.scan_runs
  for insert to authenticated with check (public.has_client_access(public.client_of_target(target_id)));
create policy "scan_runs update" on public.scan_runs
  for update to authenticated using (public.has_client_access(public.client_of_target(target_id)))
  with check (public.has_client_access(public.client_of_target(target_id)));

-- discovered_videos
drop policy if exists "Authenticated users read discovered_videos" on public.discovered_videos;
drop policy if exists "Authenticated users insert discovered_videos" on public.discovered_videos;
drop policy if exists "Authenticated users update discovered_videos" on public.discovered_videos;
create policy "discovered_videos read" on public.discovered_videos
  for select to authenticated using (public.has_client_access(public.client_of_target(target_id)));
create policy "discovered_videos insert" on public.discovered_videos
  for insert to authenticated with check (public.has_client_access(public.client_of_target(target_id)));
create policy "discovered_videos update" on public.discovered_videos
  for update to authenticated using (public.has_client_access(public.client_of_target(target_id)))
  with check (public.has_client_access(public.client_of_target(target_id)));

-- analyses
drop policy if exists "Authenticated users read analyses" on public.analyses;
create policy "analyses read" on public.analyses
  for select to authenticated using (public.has_client_access(public.client_of_target(target_id)));

-- claims
drop policy if exists "Authenticated users read claims" on public.claims;
create policy "claims read" on public.claims
  for select to authenticated using (public.has_client_access(public.client_of_target(target_id)));

-- monitoring_reports
drop policy if exists "Authenticated users read monitoring_reports" on public.monitoring_reports;
create policy "monitoring_reports read" on public.monitoring_reports
  for select to authenticated using (public.has_client_access(public.client_of_target(target_id)));

-- video_assets (reached through the video)
drop policy if exists "Authenticated users read video_assets" on public.video_assets;
create policy "video_assets read" on public.video_assets
  for select to authenticated using (public.has_client_access(public.client_of_video(video_id)));

-- transcripts
drop policy if exists "Authenticated users read transcripts" on public.transcripts;
create policy "transcripts read" on public.transcripts
  for select to authenticated using (public.has_client_access(public.client_of_video(video_id)));

-- evidence
drop policy if exists "Authenticated users read evidence" on public.evidence;
create policy "evidence read" on public.evidence
  for select to authenticated using (public.has_client_access(public.client_of_video(video_id)));

-- review_actions
drop policy if exists "Authenticated users read review_actions" on public.review_actions;
drop policy if exists "Authenticated users insert own review_actions" on public.review_actions;
create policy "review_actions read" on public.review_actions
  for select to authenticated using (public.has_client_access(public.client_of_video(video_id)));
create policy "review_actions insert" on public.review_actions
  for insert to authenticated
  with check (
    auth.uid() = reviewer_id
    and public.has_client_access(public.client_of_video(video_id))
  );

-- removal_cases
drop policy if exists "Authenticated users read removal_cases" on public.removal_cases;
drop policy if exists "Authenticated users insert removal_cases" on public.removal_cases;
drop policy if exists "Authenticated users update removal_cases" on public.removal_cases;
create policy "removal_cases read" on public.removal_cases
  for select to authenticated using (public.has_client_access(public.client_of_video(video_id)));
create policy "removal_cases insert" on public.removal_cases
  for insert to authenticated with check (public.has_client_access(public.client_of_video(video_id)));
create policy "removal_cases update" on public.removal_cases
  for update to authenticated using (public.has_client_access(public.client_of_video(video_id)))
  with check (public.has_client_access(public.client_of_video(video_id)));
