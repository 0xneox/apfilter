-- 0013_job_queue.sql
-- Sprint 0 - Postgres-backed background job queue (no new infrastructure).
--
-- Heavy work (discovery, extraction, transcription, detection, evidence,
-- export) moves out of web requests into workers. Workers claim jobs with
-- SELECT ... FOR UPDATE SKIP LOCKED through claim_jobs(), so multiple
-- consumers can run safely without double-processing.
--
-- The queue is service-role only: RLS is enabled with no policies and all
-- access is revoked from authenticated/anon. claim_jobs() is SECURITY DEFINER
-- and executable only by service_role.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'job_status') then
    create type public.job_status as enum (
      'pending',
      'running',
      'done',
      'failed',
      'dead',
      'cancelled'
    );
  end if;
end $$;

create table if not exists public.job_queue (
  id bigint generated always as identity primary key,
  client_id uuid references public.clients (id) on delete cascade,
  queue text not null,
  job_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status public.job_status not null default 'pending',
  priority integer not null default 100,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Covers the claim query: filter by queue/status/run_after, order the rest.
create index if not exists idx_job_queue_claim
  on public.job_queue (queue, status, run_after, priority);
create index if not exists idx_job_queue_client
  on public.job_queue (client_id, status);
create index if not exists idx_job_queue_stale
  on public.job_queue (status, locked_at)
  where status = 'running';

drop trigger if exists trg_job_queue_updated_at on public.job_queue;
create trigger trg_job_queue_updated_at
before update on public.job_queue
for each row execute function public.set_updated_at();

-- Atomically claim up to p_limit pending jobs from a queue and mark them
-- running. SKIP LOCKED lets several workers pull work concurrently.
create or replace function public.claim_jobs(
  p_queue text,
  p_limit integer default 1,
  p_worker text default 'worker'
)
returns setof public.job_queue
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  update public.job_queue j
  set status = 'running',
      locked_at = now(),
      locked_by = p_worker,
      attempts = j.attempts + 1,
      updated_at = now()
  where j.id in (
    select id
    from public.job_queue
    where queue = p_queue
      and status = 'pending'
      and run_after <= now()
    order by priority asc, run_after asc, id asc
    for update skip locked
    limit greatest(1, least(p_limit, 100))
  )
  returning j.*;
end;
$$;

alter table public.job_queue enable row level security;
-- No policies on purpose: only service_role (which bypasses RLS) may touch jobs.
revoke all on public.job_queue from authenticated, anon;
revoke execute on function public.claim_jobs(text, integer, text) from public, anon, authenticated;
grant execute on function public.claim_jobs(text, integer, text) to service_role;
