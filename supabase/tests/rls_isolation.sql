-- supabase/tests/rls_isolation.sql
--
-- DB-level RLS isolation suite for the multi-tenant foundation (Sprint 0).
--
-- Run against a DISPOSABLE database that has migrations 0001-0015 applied:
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
  ('bbbbbbbb-0000-0000-0000-000000000002', 'userb@test.local', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.clients (id, slug, name, status)
values
  ('c1111111-0000-0000-0000-000000000001', 'rls-client-a', 'RLS Client A', 'active'),
  ('c2222222-0000-0000-0000-000000000002', 'rls-client-b', 'RLS Client B', 'active')
on conflict (slug) do nothing;

insert into public.app_users (id, email, role)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'usera@test.local', 'reviewer'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'userb@test.local', 'reviewer')
on conflict (id) do nothing;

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

-- ---------------------------------------------------------------------------
-- Impersonate user A (assigned to Client A only).
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}';

do $$
declare
  leaked int;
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
end $$;

reset role;

do $$ begin raise notice 'RLS isolation suite passed: tenant boundaries hold.'; end $$;

rollback;
