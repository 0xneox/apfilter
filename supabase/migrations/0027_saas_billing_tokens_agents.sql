-- 0027_saas_billing_tokens_agents.sql
-- Self-serve SaaS onboarding, $15/month plans & subscriptions, unified token/query
-- accounting ledger, single/multi-name auto-running agents, and strict per-user
-- tenant isolation.

-- ---------------------------------------------------------------------------
-- 1. Personal workspace ownership on clients + multi-tenant video isolation
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists owner_user_id uuid references auth.users (id) on delete set null;

create index if not exists idx_clients_owner_user on public.clients (owner_user_id);

create or replace function public.is_client_owner(target_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.clients
    where id = target_client_id and owner_user_id = auth.uid()
  );
$$;

revoke execute on function public.is_client_owner(uuid) from public, anon;
grant execute on function public.is_client_owner(uuid) to authenticated, service_role;

-- Allow workspace owners to read/update their own client and manage their own
-- protected entities and search agents while keeping admin access intact.
drop policy if exists "clients read" on public.clients;
create policy "clients read" on public.clients
  for select to authenticated
  using (
    public.has_client_access(id)
    or owner_user_id = auth.uid()
    or public.is_admin()
  );

drop policy if exists "clients update" on public.clients;
create policy "clients update" on public.clients
  for update to authenticated
  using (public.is_admin() or owner_user_id = auth.uid())
  with check (public.is_admin() or owner_user_id = auth.uid());

drop policy if exists "protected_entity insert" on public.protected_entity;
create policy "protected_entity insert" on public.protected_entity
  for insert to authenticated
  with check (public.is_admin() or public.is_client_owner(client_id));

drop policy if exists "protected_entity update" on public.protected_entity;
create policy "protected_entity update" on public.protected_entity
  for update to authenticated
  using (public.is_admin() or public.is_client_owner(client_id))
  with check (public.is_admin() or public.is_client_owner(client_id));

drop policy if exists "protected_entity delete" on public.protected_entity;
create policy "protected_entity delete" on public.protected_entity
  for delete to authenticated
  using (public.is_admin() or public.is_client_owner(client_id));

drop policy if exists "search insert" on public.search;
create policy "search insert" on public.search
  for insert to authenticated
  with check (public.is_admin() or public.is_client_owner(client_id));

drop policy if exists "search update" on public.search;
create policy "search update" on public.search
  for update to authenticated
  using (public.is_admin() or public.is_client_owner(client_id))
  with check (public.is_admin() or public.is_client_owner(client_id));

drop policy if exists "search delete" on public.search;
create policy "search delete" on public.search
  for delete to authenticated
  using (public.is_admin() or public.is_client_owner(client_id));

-- Scope discovered_videos uniqueness per client so separate tenants never collide
-- on the same platform video ID or violate RLS.
alter table public.discovered_videos
  drop constraint if exists uq_discovered_videos_platform_id;

create unique index if not exists uq_discovered_videos_client_platform_id
  on public.discovered_videos (client_id, platform, platform_video_id)
  where client_id is not null;

create unique index if not exists uq_discovered_videos_legacy_platform_id
  on public.discovered_videos (platform, platform_video_id)
  where client_id is null;

-- ---------------------------------------------------------------------------
-- 2. Plans & Subscriptions ($15/month Pro Monitor + Free Preview)
-- ---------------------------------------------------------------------------
create table if not exists public.plans (
  id text primary key,
  name text not null,
  description text not null default '',
  price_cents integer not null check (price_cents >= 0),
  currency text not null default 'USD',
  billing_interval text not null default 'month',
  monthly_tokens integer not null check (monthly_tokens >= 0),
  monthly_queries integer not null check (monthly_queries >= 0),
  max_active_agents integer not null check (max_active_agents >= 0),
  max_names_per_agent integer not null check (max_names_per_agent >= 1),
  allowed_platforms text[] not null default array['youtube']::text[],
  allowed_schedules text[] not null default array['manual']::text[],
  min_interval_hours integer not null default 24 check (min_interval_hours >= 1),
  features jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_plans_updated_at on public.plans;
create trigger trg_plans_updated_at
before update on public.plans
for each row execute function public.set_updated_at();

alter table public.plans enable row level security;

drop policy if exists "plans read" on public.plans;
create policy "plans read" on public.plans
  for select to authenticated using (true);

insert into public.plans (
  id,
  name,
  description,
  price_cents,
  currency,
  billing_interval,
  monthly_tokens,
  monthly_queries,
  max_active_agents,
  max_names_per_agent,
  allowed_platforms,
  allowed_schedules,
  min_interval_hours,
  features,
  is_active
)
values
  (
    'free',
    'Free Preview',
    'Explore your workspace and draft agents. Subscribe to Pro Monitor to activate auto-running agents and scans.',
    0,
    'USD',
    'month',
    0,
    0,
    0,
    1,
    array['youtube']::text[],
    array['manual']::text[],
    24,
    '{"autoAgents":false,"multiNameAgents":false,"manualScans":false,"aiClassification":false,"exports":false,"evidencePacks":false,"reviewQueue":true}'::jsonb,
    true
  ),
  (
    'pro_15',
    'Pro Monitor',
    'Automated single-name and multi-name monitoring agents with monthly tokens, search queries, AI analysis, and exports.',
    1500,
    'USD',
    'month',
    1000,
    300,
    5,
    10,
    array['youtube', 'instagram', 'facebook']::text[],
    array['manual', 'daily', 'weekly']::text[],
    24,
    '{"autoAgents":true,"multiNameAgents":true,"manualScans":true,"aiClassification":true,"exports":true,"evidencePacks":true,"reviewQueue":true}'::jsonb,
    true
  )
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  price_cents = excluded.price_cents,
  monthly_tokens = excluded.monthly_tokens,
  monthly_queries = excluded.monthly_queries,
  max_active_agents = excluded.max_active_agents,
  max_names_per_agent = excluded.max_names_per_agent,
  allowed_platforms = excluded.allowed_platforms,
  allowed_schedules = excluded.allowed_schedules,
  min_interval_hours = excluded.min_interval_hours,
  features = excluded.features,
  is_active = excluded.is_active;

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_id text not null references public.plans (id),
  status text not null default 'inactive' check (status in ('inactive', 'active', 'past_due', 'cancelled')),
  provider text not null default 'mock' check (provider in ('mock', 'stripe', 'razorpay')),
  provider_customer_id text,
  provider_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_user on public.subscriptions (user_id);
create index if not exists idx_subscriptions_status on public.subscriptions (status);

drop trigger if exists trg_subscriptions_updated_at on public.subscriptions;
create trigger trg_subscriptions_updated_at
before update on public.subscriptions
for each row execute function public.set_updated_at();

alter table public.subscriptions enable row level security;

drop policy if exists "subscriptions read" on public.subscriptions;
create policy "subscriptions read" on public.subscriptions
  for select to authenticated
  using (
    public.has_client_access(client_id)
    or public.is_client_owner(client_id)
    or public.is_admin()
  );

revoke insert, update, delete on public.subscriptions from authenticated, anon;

create table if not exists public.billing_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  provider text not null default 'mock',
  event_type text not null,
  amount_cents integer not null default 0,
  currency text not null default 'USD',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_billing_events_client on public.billing_events (client_id, created_at desc);

alter table public.billing_events enable row level security;

drop policy if exists "billing_events read" on public.billing_events;
create policy "billing_events read" on public.billing_events
  for select to authenticated
  using (
    public.has_client_access(client_id)
    or public.is_client_owner(client_id)
    or public.is_admin()
  );

revoke insert, update, delete on public.billing_events from authenticated, anon;

-- ---------------------------------------------------------------------------
-- 3. Unified Token & Query Accounting Ledger
-- ---------------------------------------------------------------------------
create table if not exists public.token_accounts (
  client_id uuid primary key references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_balance integer not null default 0 check (token_balance >= 0),
  monthly_token_allowance integer not null default 0 check (monthly_token_allowance >= 0),
  tokens_used_this_period integer not null default 0 check (tokens_used_this_period >= 0),
  query_balance integer not null default 0 check (query_balance >= 0),
  monthly_query_allowance integer not null default 0 check (monthly_query_allowance >= 0),
  queries_used_this_period integer not null default 0 check (queries_used_this_period >= 0),
  period_start timestamptz,
  period_end timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_token_accounts_user on public.token_accounts (user_id);

drop trigger if exists trg_token_accounts_updated_at on public.token_accounts;
create trigger trg_token_accounts_updated_at
before update on public.token_accounts
for each row execute function public.set_updated_at();

alter table public.token_accounts enable row level security;

drop policy if exists "token_accounts read" on public.token_accounts;
create policy "token_accounts read" on public.token_accounts
  for select to authenticated
  using (
    public.has_client_access(client_id)
    or public.is_client_owner(client_id)
    or public.is_admin()
  );

revoke insert, update, delete on public.token_accounts from authenticated, anon;

create table if not exists public.token_ledger (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  entry_type text not null check (entry_type in ('grant', 'consume', 'refund', 'expire', 'adjustment')),
  token_delta integer not null,
  query_delta integer not null default 0,
  balance_after integer not null,
  query_balance_after integer not null,
  action text not null,
  reference_type text,
  reference_id text,
  provider_tokens_used integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_token_ledger_client_created
  on public.token_ledger (client_id, created_at desc);

alter table public.token_ledger enable row level security;

drop policy if exists "token_ledger read" on public.token_ledger;
create policy "token_ledger read" on public.token_ledger
  for select to authenticated
  using (
    public.has_client_access(client_id)
    or public.is_client_owner(client_id)
    or public.is_admin()
  );

revoke insert, update, delete on public.token_ledger from authenticated, anon;

-- Grant/reset monthly token + query allowances atomically.
create or replace function public.grant_plan_credits(
  p_client_id uuid,
  p_user_id uuid,
  p_tokens integer,
  p_queries integer,
  p_action text,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_reference_id text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.token_accounts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account public.token_accounts;
  v_token_delta integer;
  v_query_delta integer;
begin
  if p_tokens < 0 or p_queries < 0 then
    raise exception 'Grant amounts must be non-negative.';
  end if;

  insert into public.token_accounts (
    client_id,
    user_id,
    token_balance,
    monthly_token_allowance,
    tokens_used_this_period,
    query_balance,
    monthly_query_allowance,
    queries_used_this_period,
    period_start,
    period_end
  )
  values (
    p_client_id,
    p_user_id,
    p_tokens,
    p_tokens,
    0,
    p_queries,
    p_queries,
    0,
    p_period_start,
    p_period_end
  )
  on conflict (client_id) do update set
    user_id = excluded.user_id,
    token_balance = p_tokens,
    monthly_token_allowance = p_tokens,
    tokens_used_this_period = 0,
    query_balance = p_queries,
    monthly_query_allowance = p_queries,
    queries_used_this_period = 0,
    period_start = p_period_start,
    period_end = p_period_end
  returning * into v_account;

  v_token_delta := p_tokens;
  v_query_delta := p_queries;

  insert into public.token_ledger (
    client_id,
    user_id,
    entry_type,
    token_delta,
    query_delta,
    balance_after,
    query_balance_after,
    action,
    reference_type,
    reference_id,
    metadata
  )
  values (
    p_client_id,
    p_user_id,
    'grant',
    v_token_delta,
    v_query_delta,
    v_account.token_balance,
    v_account.query_balance,
    p_action,
    'subscription',
    p_reference_id,
    coalesce(p_metadata, '{}'::jsonb)
  );

  return v_account;
end;
$$;

-- Atomically deduct tokens and/or queries from a workspace ledger.
create or replace function public.consume_usage_credits(
  p_client_id uuid,
  p_user_id uuid,
  p_tokens integer,
  p_queries integer,
  p_action text,
  p_reference_type text default null,
  p_reference_id text default null,
  p_provider_tokens integer default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.token_accounts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account public.token_accounts;
begin
  if p_tokens < 0 or p_queries < 0 then
    raise exception 'Consume amounts must be non-negative.';
  end if;

  select * into v_account
  from public.token_accounts
  where client_id = p_client_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'TOKEN_ACCOUNT_NOT_FOUND',
      detail = 'No token account exists for this workspace.';
  end if;

  if v_account.token_balance < p_tokens then
    raise exception using
      errcode = 'P0001',
      message = 'INSUFFICIENT_TOKENS',
      detail = format('Required %s tokens, available %s.', p_tokens, v_account.token_balance);
  end if;

  if v_account.query_balance < p_queries then
    raise exception using
      errcode = 'P0001',
      message = 'INSUFFICIENT_QUERIES',
      detail = format('Required %s queries, available %s.', p_queries, v_account.query_balance);
  end if;

  update public.token_accounts
  set
    token_balance = token_balance - p_tokens,
    tokens_used_this_period = tokens_used_this_period + p_tokens,
    query_balance = query_balance - p_queries,
    queries_used_this_period = queries_used_this_period + p_queries
  where client_id = p_client_id
  returning * into v_account;

  insert into public.token_ledger (
    client_id,
    user_id,
    entry_type,
    token_delta,
    query_delta,
    balance_after,
    query_balance_after,
    action,
    reference_type,
    reference_id,
    provider_tokens_used,
    metadata
  )
  values (
    p_client_id,
    coalesce(p_user_id, v_account.user_id),
    'consume',
    -p_tokens,
    -p_queries,
    v_account.token_balance,
    v_account.query_balance,
    p_action,
    p_reference_type,
    p_reference_id,
    p_provider_tokens,
    coalesce(p_metadata, '{}'::jsonb)
  );

  return v_account;
end;
$$;

revoke all on function public.grant_plan_credits(uuid, uuid, integer, integer, text, timestamptz, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.grant_plan_credits(uuid, uuid, integer, integer, text, timestamptz, timestamptz, text, jsonb) to service_role;

revoke all on function public.consume_usage_credits(uuid, uuid, integer, integer, text, text, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.consume_usage_credits(uuid, uuid, integer, integer, text, text, text, integer, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Agent metadata on search (single-name & multi-name auto-running agents)
-- ---------------------------------------------------------------------------
alter table public.search
  add column if not exists monitored_names text[] not null default array[]::text[],
  add column if not exists last_run_at timestamptz,
  add column if not exists next_run_at timestamptz,
  add column if not exists last_run_status text,
  add column if not exists last_run_error text;

create index if not exists idx_search_next_run
  on public.search (status, schedule, next_run_at);

-- ---------------------------------------------------------------------------
-- 5. Auto-provision personal workspace on signup
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client_id uuid;
  v_display_name text;
  v_slug text;
begin
  v_display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'My Workspace'
  );

  insert into public.app_users (id, email, full_name, role)
  values (new.id, new.email, v_display_name, 'reviewer')
  on conflict (id) do update set
    email = coalesce(excluded.email, public.app_users.email),
    full_name = coalesce(public.app_users.full_name, excluded.full_name);

  select id into v_client_id
  from public.clients
  where owner_user_id = new.id
  limit 1;

  if v_client_id is null then
    v_slug := 'ws-' || replace(new.id::text, '-', '');
    insert into public.clients (
      slug,
      name,
      owner_user_id,
      status,
      categories,
      platforms,
      languages
    )
    values (
      v_slug,
      v_display_name,
      new.id,
      'active',
      array['defamation']::text[],
      array['youtube', 'instagram', 'facebook']::text[],
      array['en', 'hi']::text[]
    )
    on conflict (slug) do update set owner_user_id = excluded.owner_user_id
    returning id into v_client_id;
  end if;

  insert into public.user_client_assignments (user_id, client_id)
  values (new.id, v_client_id)
  on conflict (user_id, client_id) do nothing;

  insert into public.subscriptions (client_id, user_id, plan_id, status, provider)
  values (v_client_id, new.id, 'free', 'inactive', 'mock')
  on conflict (client_id) do nothing;

  insert into public.token_accounts (
    client_id,
    user_id,
    token_balance,
    monthly_token_allowance,
    query_balance,
    monthly_query_allowance
  )
  values (v_client_id, new.id, 0, 0, 0, 0)
  on conflict (client_id) do nothing;

  return new;
end;
$$;
