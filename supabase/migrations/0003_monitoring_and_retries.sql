-- 0003_monitoring_and_retries.sql
-- Adds retry tracking for reliable background job retries and persisted monitoring report snapshots.

alter table public.discovered_videos
  add column if not exists retry_count integer not null default 0,
  add column if not exists last_error text;

create index if not exists idx_discovered_videos_pending_retry
  on public.discovered_videos (target_id, ingestion_status, retry_count)
  where ingestion_status in ('discovered', 'failed');

create table if not exists public.monitoring_reports (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.targets (id) on delete cascade,
  scan_run_id uuid references public.scan_runs (id) on delete set null,
  total_videos integer not null default 0,
  adverse_videos integer not null default 0,
  storage_bucket text not null default 'video-artifacts',
  csv_storage_path text,
  xlsx_storage_path text,
  created_at timestamptz not null default now()
);

create index if not exists idx_monitoring_reports_target_created
  on public.monitoring_reports (target_id, created_at desc);

alter table public.monitoring_reports enable row level security;

create policy "Authenticated users read monitoring_reports"
  on public.monitoring_reports for select to authenticated using (true);

