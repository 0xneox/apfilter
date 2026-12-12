-- Client quota trigger checks. Run against a disposable database after
-- migrations 0001-0024: psql "$DATABASE_URL" -f supabase/tests/client_quotas.sql
begin;

insert into public.clients (id, slug, name, max_searches, max_scans_per_day)
values ('d1111111-0000-0000-0000-000000000001', 'quota-test-client', 'Quota test client', 1, 1);

insert into public.targets (id, slug, primary_name, client_id)
values ('d2222222-0000-0000-0000-000000000002', 'quota-test-target', 'Quota test', 'd1111111-0000-0000-0000-000000000001');

insert into public.search (client_id, category, name, keywords, status)
values ('d1111111-0000-0000-0000-000000000001', 'defamation', 'Quota search 1', 'quota', 'draft');

do $$
begin
  begin
    insert into public.search (client_id, category, name, keywords, status)
    values ('d1111111-0000-0000-0000-000000000001', 'defamation', 'Quota search 2', 'quota', 'draft');
    raise exception 'search quota was not enforced';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'CLIENT_SEARCH_LIMIT_REACHED' then raise; end if;
  end;
end;
$$;

insert into public.scan_runs (target_id, client_id, platform, trigger_type, status)
values ('d2222222-0000-0000-0000-000000000002', 'd1111111-0000-0000-0000-000000000001', 'youtube', 'manual', 'queued');

do $$
begin
  begin
    insert into public.scan_runs (target_id, client_id, platform, trigger_type, status, created_at)
    values (
      'd2222222-0000-0000-0000-000000000002',
      'd1111111-0000-0000-0000-000000000001',
      'youtube',
      'manual',
      'queued',
      now() - interval '1 day'
    );
    raise exception 'daily scan quota was not enforced';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'CLIENT_DAILY_SCAN_LIMIT_REACHED' then raise; end if;
  end;
end;
$$;

rollback;
