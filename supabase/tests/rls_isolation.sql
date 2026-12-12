-- supabase/tests/rls_isolation.sql
--
-- DB-level RLS isolation suite for the multi-tenant foundation (Sprint 0).
--
-- Run against a DISPOSABLE database that has migrations 0001-0024 applied:
--   psql "$DATABASE_URL" -f supabase/tests/rls_isolation.sql
--
-- It creates two clients and one staff user per client, then impersonates each
-- user to prove they can only read their own client's rows. Everything runs in
-- a single transaction that is rolled back, so no data is left behind.
--
-- The script RAISES on any isolation breach, so a non-zero exit code fails CI.

begin;

-- ---------------------------------------------------------------------------
-- Fixed identifiers so assertions read clearly.
-- ---------------------------------------------------------------------------
-- userA@test -> clientA ; userB@test -> clientB
-- (UUIDs are inserted directly so the test does not depend on auth sign-up flow.)

-- Setup runs as the table owner (RLS bypassed), so we can seed both tenants.
insert into auth.users (id, email, aud, role)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'usera@test.local', 'authenticated', 'authenticated'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'userb@test.local', 'authenticated', 'authenticated'),
  ('cccccccc-0000-0000-0000-000000000003', 'admin@test.local', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.clients (id, slug, name, status)
values
  ('c1111111-0000-0000-0000-000000000001', 'rls-client-a', 'RLS Client A', 'active'),
  ('c2222222-0000-0000-0000-000000000002', 'rls-client-b', 'RLS Client B', 'active')
on conflict (slug) do nothing;

insert into public.app_users (id, email, role)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'usera@test.local', 'reviewer'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'userb@test.local', 'reviewer'),
  ('cccccccc-0000-0000-0000-000000000003', 'admin@test.local', 'admin')
on conflict (id) do nothing;

update public.app_users
set role = 'admin'
where id = 'cccccccc-0000-0000-0000-000000000003';

insert into public.user_client_assignments (user_id, client_id)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c1111111-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'c2222222-0000-0000-0000-000000000002')
on conflict (user_id, client_id) do nothing;

insert into public.audit_events (client_id, actor_id, action)
values
  ('c1111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'seed.a'),
  ('c2222222-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'seed.b');

-- One target per client, then a search query hanging off each target. This
-- exercises the join-based policies added in migration 0014.
insert into public.targets (id, slug, primary_name, client_id)
values
  ('11111111-1111-1111-1111-111111111111', 'rls-target-a', 'RLS Target A', 'c1111111-0000-0000-0000-000000000001'),
  ('22222222-2222-2222-2222-222222222222', 'rls-target-b', 'RLS Target B', 'c2222222-0000-0000-0000-000000000002')
on conflict (slug) do nothing;

insert into public.search_queries (id, target_id, platform, query_text)
values
  ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'youtube', 'rls-query-a'),
  ('44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222', 'youtube', 'rls-query-b')
on conflict (target_id, platform, query_text) do nothing;

-- One protected entity per client (migration 0015).
insert into public.protected_entity (id, client_id, name, is_primary)
values
  ('55555555-5555-5555-5555-555555555555', 'c1111111-0000-0000-0000-000000000001', 'RLS Entity A', true),
  ('66666666-6666-6666-6666-666666666666', 'c2222222-0000-0000-0000-000000000002', 'RLS Entity B', true)
on conflict (id) do nothing;

-- One client-scoped search per client (migration 0016). Templates are global.
insert into public.search (id, client_id, category, name, keywords)
values
  ('77777777-7777-7777-7777-777777777777', 'c1111111-0000-0000-0000-000000000001', 'defamation', 'RLS Search A', 'kalia'),
  ('88888888-8888-8888-8888-888888888888', 'c2222222-0000-0000-0000-000000000002', 'defamation', 'RLS Search B', 'kalia')
on conflict (client_id, name) do nothing;

-- One discovered item per client, then a content_item_search link. This
-- exercises the search-scoped policies added in migration 0017 (SN-4).
insert into public.discovered_videos
  (id, target_id, platform, platform_video_id, canonical_url, normalized_url, access_method)
values
  ('99999999-9999-9999-9999-999999999991', '11111111-1111-1111-1111-111111111111', 'youtube', 'rls-video-a', 'https://youtu.be/rls-a', 'https://youtu.be/rls-a', 'youtube_data_api'),
  ('99999999-9999-9999-9999-999999999992', '22222222-2222-2222-2222-222222222222', 'youtube', 'rls-video-b', 'https://youtu.be/rls-b', 'https://youtu.be/rls-b', 'youtube_data_api')
on conflict (platform, platform_video_id) do nothing;

insert into public.content_item_search (id, content_item_id, search_id)
values
  ('aaaaaaaa-1111-1111-1111-111111111111', '99999999-9999-9999-9999-999999999991', '77777777-7777-7777-7777-777777777777'),
  ('aaaaaaaa-2222-2222-2222-222222222222', '99999999-9999-9999-9999-999999999992', '88888888-8888-8888-8888-888888888888')
on conflict (content_item_id, search_id) do nothing;

-- Detection findings (migration 0018): one match + signal + exclusion_event per
-- client, so we can prove the new tables are tenant-isolated too. Writes are
-- service-role only, so seeding runs here as the owner with RLS bypassed.
insert into public."match" (id, client_id, search_id, content_item_id, confidence, why_matched, metadata)
values
  ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', '99999999-9999-9999-9999-999999999991', 0.675, 'Keyword "kalia" in title (strength 1.00)', '{"seed":"a"}'::jsonb),
  ('b0000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', '88888888-8888-8888-8888-888888888888', '99999999-9999-9999-9999-999999999992', 0.500, 'Keyword "kalia" in title (strength 1.00)', '{"seed":"b"}'::jsonb)
on conflict (search_id, content_item_id) do nothing;

insert into public.signal (id, match_id, client_id, signal_type, strength, weight, contribution, detail)
values
  ('a1000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'keyword', 1.000, 0.500, 0.500, '{"field":"title"}'::jsonb),
  ('b1000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'keyword', 1.000, 0.500, 0.500, '{"field":"title"}'::jsonb)
on conflict (id) do nothing;

insert into public.exclusion_event (id, client_id, search_id, content_item_id, rule_type, rule_value, detail)
values
  ('a2000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', '99999999-9999-9999-9999-999999999991', 'keyword', 'unrelated namesake', '{"seed":"a"}'::jsonb),
  ('b2000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', '88888888-8888-8888-8888-888888888888', '99999999-9999-9999-9999-999999999992', 'keyword', 'unrelated namesake', '{"seed":"b"}'::jsonb)
on conflict (id) do nothing;

-- Review workflow (migration 0019): one decision / comment / suggested exclusion
-- per client, so the isolation assertions below have data to see.
insert into public.match_decision (id, match_id, client_id, actor_id, decision, reason_code, reason, labels)
values
  ('a3000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'confirmed', '', 'looks genuine', array['false_allegation']),
  ('b3000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'dismissed', 'different_person', 'namesake', array[]::text[])
on conflict (id) do nothing;

insert into public.match_comment (id, match_id, client_id, author_id, body)
values
  ('a4000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'internal note A'),
  ('b4000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'internal note B')
on conflict (id) do nothing;

insert into public.suggested_exclusion (id, client_id, search_id, match_id, rule_type, rule_value, reason, created_by)
values
  ('a5000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', 'a0000000-0000-0000-0000-00000000000a', 'keyword', 'different-person', 'dismissed as different person', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('b5000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', '88888888-8888-8888-8888-888888888888', 'b0000000-0000-0000-0000-00000000000b', 'keyword', 'different-person', 'dismissed as different person', 'bbbbbbbb-0000-0000-0000-000000000002')
on conflict (id) do nothing;

-- Evidence capture (migration 0020): one write-once pack + file per client, so
-- the isolation and append-only assertions below have rows to exercise.
insert into public.evidence_pack (id, match_id, client_id, version, captured_by, tool_version, manifest)
values
  ('a6000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 1, 'aaaaaaaa-0000-0000-0000-000000000001', 'scanning-tools-evidence-v1', '{"schemaVersion":"1.0"}'::jsonb),
  ('b6000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 1, 'bbbbbbbb-0000-0000-0000-000000000002', 'scanning-tools-evidence-v1', '{"schemaVersion":"1.0"}'::jsonb)
on conflict (id) do nothing;

insert into public.evidence_file (id, pack_id, kind, file_name, storage_bucket, storage_path, sha256, byte_size)
values
  ('a7000000-0000-0000-0000-00000000000a', 'a6000000-0000-0000-0000-00000000000a', 'screenshot', 'screenshot.jpg', 'video-artifacts', 'evidence/c1111111/a0000000/v1/screenshot.jpg', repeat('a', 64), 1024),
  ('b7000000-0000-0000-0000-00000000000b', 'b6000000-0000-0000-0000-00000000000b', 'screenshot', 'screenshot.jpg', 'video-artifacts', 'evidence/c2222222/b0000000/v1/screenshot.jpg', repeat('b', 64), 2048)
on conflict (id) do nothing;

-- Sprint 7 records for cross-tenant read/write policy checks.
insert into public.export_preset (id, client_id, name, created_by)
values
  ('a8000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'RLS preset A', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('b8000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'RLS preset B', 'bbbbbbbb-0000-0000-0000-000000000002')
on conflict (id) do nothing;

insert into public.period_report (id, client_id, title, period_start, period_end, preset_id, created_by)
values
  ('a8100000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'RLS report A', now() - interval '1 day', now(), 'a8000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('b8100000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'RLS report B', now() - interval '1 day', now(), 'b8000000-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-000000000002')
on conflict (id) do nothing;

insert into public.export_schedule (id, client_id, preset_id, name, cadence, next_run_at, created_by)
values
  ('a8200000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-00000000000a', 'RLS schedule A', 'daily', now() + interval '1 day', 'cccccccc-0000-0000-0000-000000000003'),
  ('b8200000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'b8000000-0000-0000-0000-00000000000b', 'RLS schedule B', 'daily', now() + interval '1 day', 'cccccccc-0000-0000-0000-000000000003'),
  ('c8200000-0000-0000-0000-00000000000c', 'c1111111-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-00000000000a', 'RLS due schedule', 'daily', now() - interval '2 days', 'cccccccc-0000-0000-0000-000000000003')
on conflict (id) do nothing;

insert into public.report_recipient (id, client_id, method, address)
values
  ('a8300000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'email', 'a@example.test'),
  ('b8300000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'email', 'b@example.test')
on conflict (id) do nothing;

insert into public.report_delivery (id, report_id, recipient_id)
values
  ('a8400000-0000-0000-0000-00000000000a', 'a8100000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-00000000000a'),
  ('b8400000-0000-0000-0000-00000000000b', 'b8100000-0000-0000-0000-00000000000b', 'b8300000-0000-0000-0000-00000000000b')
on conflict (id) do nothing;

insert into public.export_audit (client_id, actor_id, action)
values
  ('c1111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'seed.export.a'),
  ('c2222222-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'seed.export.b');

-- ---------------------------------------------------------------------------
-- Impersonate user A (assigned to Client A only).
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}';

do $$
declare
  leaked int;
  updated int;
begin
  -- Client A is visible.
  select count(*) into leaked
  from public.clients
  where id = 'c1111111-0000-0000-0000-000000000001';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own client (count=%)', leaked;
  end if;

  -- Client B must be invisible.
  select count(*) into leaked
  from public.clients
  where id = 'c2222222-0000-0000-0000-000000000002';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B (count=%)', leaked;
  end if;

  -- Auditing for Client B must be invisible; Client A's must be visible.
  select count(*) into leaked
  from public.audit_events
  where client_id = 'c2222222-0000-0000-0000-000000000002';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can read Client B audit events (count=%)', leaked;
  end if;

  select count(*) into leaked
  from public.audit_events
  where client_id = 'c1111111-0000-0000-0000-000000000001';
  if leaked < 1 then
    raise exception 'isolation breach: user A cannot read their own audit events (count=%)', leaked;
  end if;

  -- Targets: Client A's visible, Client B's hidden.
  select count(*) into leaked from public.targets where id = '11111111-1111-1111-1111-111111111111';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own target (count=%)', leaked;
  end if;

  select count(*) into leaked from public.targets where id = '22222222-2222-2222-2222-222222222222';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B target (count=%)', leaked;
  end if;

  -- search_queries (scoped via target_id): only Client A's is visible.
  select count(*) into leaked from public.search_queries where id = '33333333-3333-3333-3333-333333333333';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own search query (count=%)', leaked;
  end if;

  select count(*) into leaked from public.search_queries where id = '44444444-4444-4444-4444-444444444444';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B search query (count=%)', leaked;
  end if;

  -- protected_entity: Client A's visible, Client B's hidden.
  select count(*) into leaked from public.protected_entity where id = '55555555-5555-5555-5555-555555555555';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own protected entity (count=%)', leaked;
  end if;

  select count(*) into leaked from public.protected_entity where id = '66666666-6666-6666-6666-666666666666';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B protected entity (count=%)', leaked;
  end if;

  -- search: Client A's visible, Client B's hidden.
  select count(*) into leaked from public.search where id = '77777777-7777-7777-7777-777777777777';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own search (count=%)', leaked;
  end if;

  select count(*) into leaked from public.search where id = '88888888-8888-8888-8888-888888888888';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B search (count=%)', leaked;
  end if;

  -- search_template is global config: any authenticated staff user may read it.
  select count(*) into leaked from public.search_template;
  if leaked < 1 then
    raise exception 'isolation breach: user A cannot read search templates (count=%)', leaked;
  end if;

  -- connector_config is global config: readable by any staff, but only admins
  -- may write it (migration 0017, SN-2).
  select count(*) into leaked from public.connector_config;
  if leaked < 1 then
    raise exception 'isolation breach: user A cannot read connector config (count=%)', leaked;
  end if;

  begin
    insert into public.connector_config (platform) values ('should-not-exist');
    raise exception 'authorization breach: reviewer was allowed to insert connector config';
  exception
    when insufficient_privilege then null; -- expected: RLS blocks the insert
  end;

  update public.connector_config set enabled = false where platform = 'youtube';
  get diagnostics updated = row_count;
  if updated <> 0 then
    raise exception 'authorization breach: reviewer was allowed to update connector config';
  end if;

  -- content_item_search is isolated by the owning client of the linked search.
  select count(*) into leaked from public.content_item_search
  where id = 'aaaaaaaa-1111-1111-1111-111111111111';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own content item link (count=%)', leaked;
  end if;

  select count(*) into leaked from public.content_item_search
  where id = 'aaaaaaaa-2222-2222-2222-222222222222';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B content item link (count=%)', leaked;
  end if;

  -- content_item_search writes are service-role only.
  begin
    insert into public.content_item_search (content_item_id, search_id)
    values ('99999999-9999-9999-9999-999999999992', '77777777-7777-7777-7777-777777777777');
    raise exception 'authorization breach: authenticated user was allowed to write content_item_search';
  exception
    when insufficient_privilege then null; -- expected: no write grants
  end;

  -- Detection findings (migration 0018): Client A's match/signal/exclusion_event
  -- are visible; Client B's are hidden.
  select count(*) into leaked from public."match" where id = 'a0000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own match (count=%)', leaked;
  end if;

  select count(*) into leaked from public."match" where id = 'b0000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B match (count=%)', leaked;
  end if;

  select count(*) into leaked from public.signal where id = 'a1000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own signal (count=%)', leaked;
  end if;

  select count(*) into leaked from public.signal where id = 'b1000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B signal (count=%)', leaked;
  end if;

  select count(*) into leaked from public.exclusion_event where id = 'a2000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own exclusion event (count=%)', leaked;
  end if;

  select count(*) into leaked from public.exclusion_event where id = 'b2000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B exclusion event (count=%)', leaked;
  end if;

  -- Review workflow (migration 0019): Client A's decision / comment / suggested
  -- exclusion are visible; Client B's are hidden.
  select count(*) into leaked from public.match_decision where id = 'a3000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own decision (count=%)', leaked;
  end if;

  select count(*) into leaked from public.match_decision where id = 'b3000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B decision (count=%)', leaked;
  end if;

  select count(*) into leaked from public.match_comment where id = 'a4000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own comment (count=%)', leaked;
  end if;

  select count(*) into leaked from public.match_comment where id = 'b4000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B comment (count=%)', leaked;
  end if;

  select count(*) into leaked from public.suggested_exclusion where id = 'a5000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own suggested exclusion (count=%)', leaked;
  end if;

  select count(*) into leaked from public.suggested_exclusion where id = 'b5000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B suggested exclusion (count=%)', leaked;
  end if;

  -- A reviewer may record a decision for their own client, as themselves.
  insert into public.match_decision (match_id, client_id, actor_id, decision)
  values ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'escalated');

  -- ... but not on behalf of another user (actor_id must equal auth.uid()).
  begin
    insert into public.match_decision (match_id, client_id, actor_id, decision)
    values ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'escalated');
    raise exception 'authorization breach: reviewer recorded a decision as another user';
  exception
    when insufficient_privilege then null; -- expected: actor_id must be auth.uid()
  end;

  -- ... nor for a client they cannot access.
  begin
    insert into public.match_decision (match_id, client_id, actor_id, decision)
    values ('b0000000-0000-0000-0000-00000000000b', 'c2222222-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'escalated');
    raise exception 'authorization breach: reviewer recorded a decision for another client';
  exception
    when insufficient_privilege then null; -- expected: no access to Client B
  end;

  -- A reviewer may comment on their own client's match, as themselves.
  insert into public.match_comment (match_id, client_id, author_id, body)
  values ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'follow-up note');

  begin
    insert into public.match_comment (match_id, client_id, author_id, body)
    values ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'spoofed note');
    raise exception 'authorization breach: reviewer commented as another user';
  exception
    when insufficient_privilege then null; -- expected: author_id must be auth.uid()
  end;

  -- A reviewer may raise a suggested exclusion for their own client.
  insert into public.suggested_exclusion (client_id, search_id, match_id, rule_type, rule_value, created_by)
  values ('c1111111-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', 'a0000000-0000-0000-0000-00000000000a', 'account', '@namesake', 'aaaaaaaa-0000-0000-0000-000000000001');

  -- ... but not for another client.
  begin
    insert into public.suggested_exclusion (client_id, search_id, match_id, rule_type, rule_value, created_by)
    values ('c2222222-0000-0000-0000-000000000002', '88888888-8888-8888-8888-888888888888', 'b0000000-0000-0000-0000-00000000000b', 'account', '@namesake', 'aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'authorization breach: reviewer raised a suggested exclusion for another client';
  exception
    when insufficient_privilege then null; -- expected: no access to Client B
  end;

  -- The decision + comment trails are append-only: no update or delete.
  begin
    update public.match_decision set reason = 'tampered' where id = 'a3000000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer was allowed to update a decision';
  exception
    when insufficient_privilege then null; -- expected: update revoked
  end;

  begin
    delete from public.match_decision where id = 'a3000000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer was allowed to delete a decision';
  exception
    when insufficient_privilege then null; -- expected: delete revoked
  end;

  begin
    delete from public.match_comment where id = 'a4000000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer was allowed to delete a comment';
  exception
    when insufficient_privilege then null; -- expected: delete revoked
  end;

  -- Evidence capture (migration 0020): Client A's pack + file are visible;
  -- Client B's are hidden. Files are read through their owning pack.
  select count(*) into leaked from public.evidence_pack where id = 'a6000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own evidence pack (count=%)', leaked;
  end if;

  select count(*) into leaked from public.evidence_pack where id = 'b6000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B evidence pack (count=%)', leaked;
  end if;

  select count(*) into leaked from public.evidence_file where id = 'a7000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then
    raise exception 'isolation breach: user A cannot see their own evidence file (count=%)', leaked;
  end if;

  select count(*) into leaked from public.evidence_file where id = 'b7000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then
    raise exception 'isolation breach: user A can see Client B evidence file (count=%)', leaked;
  end if;

  -- Sprint 7: all report and delivery data follows the owning client.
  select count(*) into leaked from public.export_preset where id = 'a8000000-0000-0000-0000-00000000000a';
  if leaked <> 1 then raise exception 'user A cannot read own export preset'; end if;
  select count(*) into leaked from public.export_preset where id = 'b8000000-0000-0000-0000-00000000000b';
  if leaked <> 0 then raise exception 'user A can read Client B export preset'; end if;
  select count(*) into leaked from public.period_report where id = 'a8100000-0000-0000-0000-00000000000a';
  if leaked <> 1 then raise exception 'user A cannot read own period report'; end if;
  select count(*) into leaked from public.period_report where id = 'b8100000-0000-0000-0000-00000000000b';
  if leaked <> 0 then raise exception 'user A can read Client B period report'; end if;
  select count(*) into leaked from public.export_schedule where id = 'a8200000-0000-0000-0000-00000000000a';
  if leaked <> 1 then raise exception 'user A cannot read own export schedule'; end if;
  select count(*) into leaked from public.export_schedule where id = 'b8200000-0000-0000-0000-00000000000b';
  if leaked <> 0 then raise exception 'user A can read Client B export schedule'; end if;
  select count(*) into leaked from public.report_recipient where id = 'a8300000-0000-0000-0000-00000000000a';
  if leaked <> 1 then raise exception 'user A cannot read own report recipient'; end if;
  select count(*) into leaked from public.report_recipient where id = 'b8300000-0000-0000-0000-00000000000b';
  if leaked <> 0 then raise exception 'user A can read Client B report recipient'; end if;
  select count(*) into leaked from public.report_delivery where id = 'a8400000-0000-0000-0000-00000000000a';
  if leaked <> 1 then raise exception 'user A cannot read own report delivery'; end if;
  select count(*) into leaked from public.report_delivery where id = 'b8400000-0000-0000-0000-00000000000b';
  if leaked <> 0 then raise exception 'user A can read Client B report delivery'; end if;
  select count(*) into leaked from public.export_audit where action = 'seed.export.b';
  if leaked <> 0 then raise exception 'user A can read Client B export audit'; end if;
  select count(*) into leaked from public.export_audit where action = 'seed.export.a';
  if leaked <> 1 then raise exception 'user A cannot read own export audit'; end if;

  begin
    insert into public.period_report (client_id, title, period_start, period_end, status, created_by, approved_by, approved_at)
    values ('c1111111-0000-0000-0000-000000000001', 'forged approved', now() - interval '1 day', now(), 'approved', auth.uid(), auth.uid(), now());
    raise exception 'authorization breach: reviewer created an approved report';
  exception
    when insufficient_privilege then null;
  end;
  begin
    insert into public.export_schedule (client_id, preset_id, name, cadence, created_by)
    values ('c1111111-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-00000000000a', 'reviewer schedule', 'daily', auth.uid());
    raise exception 'authorization breach: reviewer created an auto-approved schedule';
  exception
    when insufficient_privilege then null;
  end;
  begin
    insert into public.export_audit (client_id, actor_id, action)
    values ('c1111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'spoofed.actor');
    raise exception 'authorization breach: reviewer spoofed export audit actor';
  exception
    when insufficient_privilege then null;
  end;
  begin
    update public.report_recipient
    set verified_at = now()
    where id = 'a8300000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer bypassed recipient OTP verification';
  exception
    when insufficient_privilege then null;
  end;

  -- Evidence is write-once / append-only: a reviewer can never mutate or
  -- remove a pack or file, and cannot insert one (captures run in the worker).
  begin
    update public.evidence_pack set manifest = '{"tampered":true}'::jsonb
    where id = 'a6000000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer was allowed to update an evidence pack';
  exception
    when insufficient_privilege then null; -- expected: update revoked
  end;

  begin
    delete from public.evidence_pack where id = 'a6000000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer was allowed to delete an evidence pack';
  exception
    when insufficient_privilege then null; -- expected: delete revoked
  end;

  begin
    delete from public.evidence_file where id = 'a7000000-0000-0000-0000-00000000000a';
    raise exception 'authorization breach: reviewer was allowed to delete an evidence file';
  exception
    when insufficient_privilege then null; -- expected: delete revoked
  end;

  begin
    insert into public.evidence_pack (match_id, client_id, version, tool_version)
    values ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 2, 'scanning-tools-evidence-v1');
    raise exception 'authorization breach: reviewer was allowed to insert an evidence pack';
  exception
    when insufficient_privilege then null; -- expected: no insert grant to authenticated
  end;

  -- A reviewer may set the match status/labels (RV-4/RV-5) on their own client.
  update public."match" set status = 'confirmed'
  where id = 'a0000000-0000-0000-0000-00000000000a';
  get diagnostics updated = row_count;
  if updated <> 1 then
    raise exception 'authorization breach: reviewer cannot set their own match status (updated=%)', updated;
  end if;

  -- Detection findings are written by workers only; a reviewer cannot write.
  begin
    insert into public."match" (client_id, search_id, content_item_id)
    values ('c1111111-0000-0000-0000-000000000001', '77777777-7777-7777-7777-777777777777', '99999999-9999-9999-9999-999999999991');
    raise exception 'authorization breach: authenticated user was allowed to write match';
  exception
    when insufficient_privilege then null; -- expected: no write grants
  end;

  begin
    insert into public.signal (match_id, client_id, signal_type)
    values ('a0000000-0000-0000-0000-00000000000a', 'c1111111-0000-0000-0000-000000000001', 'keyword');
    raise exception 'authorization breach: authenticated user was allowed to write signal';
  exception
    when insufficient_privilege then null; -- expected: no write grants
  end;

  begin
    insert into public.exclusion_event (client_id, rule_type)
    values ('c1111111-0000-0000-0000-000000000001', 'keyword');
    raise exception 'authorization breach: authenticated user was allowed to write exclusion_event';
  exception
    when insufficient_privilege then null; -- expected: no write grants
  end;

  -- A reviewer must not be able to create a search.
  begin
    insert into public.search (client_id, category, name, keywords)
    values ('c1111111-0000-0000-0000-000000000001', 'defamation', 'should-not-exist', 'x');
    raise exception 'authorization breach: reviewer was allowed to create a search';
  exception
    when insufficient_privilege then null; -- expected: RLS blocks the insert
  end;

  -- The job queue is service-role only: a reviewer must not be able to read it.
  begin
    perform count(*) from public.job_queue;
    raise exception 'authorization breach: reviewer was allowed to read the job queue';
  exception
    when insufficient_privilege then null; -- expected: no grants to authenticated
  end;

  -- A reviewer must not be able to create a client.
  begin
    insert into public.clients (slug, name) values ('should-not-exist', 'Nope');
    raise exception 'authorization breach: reviewer was allowed to create a client';
  exception
    when insufficient_privilege then null; -- expected: RLS blocks the insert
  end;
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- Impersonate user B (assigned to Client B only).
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}';

do $$
declare
  leaked int;
  updated int;
begin
  select count(*) into leaked
  from public.clients
  where id = 'c1111111-0000-0000-0000-000000000001';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A (count=%)', leaked;
  end if;

  select count(*) into leaked
  from public.clients
  where id = 'c2222222-0000-0000-0000-000000000002';
  if leaked <> 1 then
    raise exception 'isolation breach: user B cannot see their own client (count=%)', leaked;
  end if;

  -- User B cannot read or modify Client A's target.
  select count(*) into leaked from public.targets where id = '11111111-1111-1111-1111-111111111111';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A target (count=%)', leaked;
  end if;

  update public.targets set primary_name = 'tampered'
  where id = '11111111-1111-1111-1111-111111111111';
  -- (an UPDATE filtered by RLS simply matches no rows for user B)

  -- Detection findings: user B cannot see Client A's match.
  select count(*) into leaked from public."match" where id = 'a0000000-0000-0000-0000-00000000000a';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A match (count=%)', leaked;
  end if;

  -- Review workflow: user B cannot see Client A's decision/comment/suggestion.
  select count(*) into leaked from public.match_decision where id = 'a3000000-0000-0000-0000-00000000000a';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A decision (count=%)', leaked;
  end if;

  select count(*) into leaked from public.match_comment where id = 'a4000000-0000-0000-0000-00000000000a';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A comment (count=%)', leaked;
  end if;

  select count(*) into leaked from public.suggested_exclusion where id = 'a5000000-0000-0000-0000-00000000000a';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A suggested exclusion (count=%)', leaked;
  end if;

  -- Evidence capture (migration 0020): user B cannot see Client A's pack or its
  -- files (file read access follows the owning pack's client).
  select count(*) into leaked from public.evidence_pack where id = 'a6000000-0000-0000-0000-00000000000a';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A evidence pack (count=%)', leaked;
  end if;

  select count(*) into leaked from public.evidence_file where id = 'a7000000-0000-0000-0000-00000000000a';
  if leaked <> 0 then
    raise exception 'isolation breach: user B can see Client A evidence file (count=%)', leaked;
  end if;

  -- User B cannot change Client A's match status (RLS filters the row away).
  update public."match" set status = 'confirmed'
  where id = 'a0000000-0000-0000-0000-00000000000a';
  get diagnostics updated = row_count;
  if updated <> 0 then
    raise exception 'isolation breach: user B changed Client A match status (updated=%)', updated;
  end if;
end $$;

reset role;

-- Admins without client assignments retain access to all client data.
set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000003"}';

do $$
declare
  visible_count int;
begin
  select count(*) into visible_count from public.targets
  where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');
  if visible_count <> 2 then
    raise exception 'admin without assignments cannot read legacy targets (count=%)', visible_count;
  end if;
  select count(*) into visible_count from public."match"
  where id in ('a0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000b');
  if visible_count <> 2 then
    raise exception 'admin without assignments cannot read matches (count=%)', visible_count;
  end if;
  select count(*) into visible_count from public.period_report
  where id in ('a8100000-0000-0000-0000-00000000000a', 'b8100000-0000-0000-0000-00000000000b');
  if visible_count <> 2 then
    raise exception 'admin without assignments cannot read Sprint 7 reports (count=%)', visible_count;
  end if;
end $$;

reset role;

-- Schedule processing is atomic and repeat calls do not duplicate reports/jobs.
set local role service_role;

do $$
declare
  first_count integer;
  second_count integer;
  report_count integer;
  job_count integer;
begin
  first_count := public.enqueue_due_export_jobs(now(), 100);
  second_count := public.enqueue_due_export_jobs(now(), 100);
  select count(*) into report_count
  from public.period_report
  where schedule_id = 'c8200000-0000-0000-0000-00000000000c';
  select count(*) into job_count
  from public.job_queue q
  where q.job_type = 'export.report'
    and q.payload ->> 'reportId' in (
      select id::text from public.period_report
      where schedule_id = 'c8200000-0000-0000-0000-00000000000c'
    );
  if first_count <> 1 or second_count <> 0 or report_count <> 1 or job_count <> 1 then
    raise exception 'scheduled report was not idempotent (first %, second %, reports %, jobs %)',
      first_count, second_count, report_count, job_count;
  end if;
end $$;

reset role;

do $$ begin raise notice 'RLS isolation suite passed: tenant boundaries hold.'; end $$;

rollback;
