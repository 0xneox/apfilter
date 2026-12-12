-- 0023_client_quota_enforcement.sql
-- Enforce configured search and daily scan caps in the database so concurrent
-- API requests, scheduled scans, and service-role writes share the same guard.

create or replace function public.enforce_client_search_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer;
  v_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.client_id is not distinct from old.client_id
      and new.status is not distinct from old.status then
      return new;
    end if;
  end if;

  if new.status = 'archived' then
    return new;
  end if;

  select max_searches into v_limit
  from public.clients
  where id = new.client_id
  for update;

  if v_limit is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    select count(*) into v_count
    from public.search
    where client_id = new.client_id
      and status <> 'archived'
      and id <> old.id;
  else
    select count(*) into v_count
    from public.search
    where client_id = new.client_id
      and status <> 'archived';
  end if;

  if v_count >= v_limit then
    raise exception using
      errcode = 'P0001',
      message = 'CLIENT_SEARCH_LIMIT_REACHED',
      detail = format('Client search limit is %s.', v_limit);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_client_search_limit on public.search;
create trigger trg_enforce_client_search_limit
before insert or update on public.search
for each row execute function public.enforce_client_search_limit();

create or replace function public.enforce_client_daily_scan_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer;
  v_count integer;
  v_day_start timestamptz;
begin
  if new.client_id is null then
    return new;
  end if;

  -- Quota admission is based on server time, not a caller-supplied timestamp.
  new.created_at := now();

  select max_scans_per_day into v_limit
  from public.clients
  where id = new.client_id
  for update;

  if v_limit is null then
    return new;
  end if;

  v_day_start := date_trunc('day', timezone('utc', now()))
    at time zone 'utc';

  select count(*) into v_count
  from public.scan_runs
  where client_id = new.client_id
    and created_at >= v_day_start
    and created_at < v_day_start + interval '1 day';

  if v_count >= v_limit then
    raise exception using
      errcode = 'P0001',
      message = 'CLIENT_DAILY_SCAN_LIMIT_REACHED',
      detail = format('Client daily scan limit is %s.', v_limit);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_client_daily_scan_limit on public.scan_runs;
create trigger trg_enforce_client_daily_scan_limit
before insert on public.scan_runs
for each row execute function public.enforce_client_daily_scan_limit();

revoke all on function public.enforce_client_search_limit() from public, anon, authenticated;
revoke all on function public.enforce_client_daily_scan_limit() from public, anon, authenticated;

comment on function public.enforce_client_search_limit() is
  'Serializes search creation per client and enforces max_searches across non-archived searches.';
comment on function public.enforce_client_daily_scan_limit() is
  'Serializes scan admission per client and enforces max_scans_per_day in UTC.';
