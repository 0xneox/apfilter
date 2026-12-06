-- 0008_removal_cases.sql
-- Phase 4 (pulls Phase 1 forward): post-detection lifecycle for the notice -> strike
-- -> removal workflow. The manual ORM tracker's real value lives here.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'removal_case_status') then
    create type public.removal_case_status as enum (
      'DETECTED',
      'TRIAGED',
      'APPROVED',
      'NOTICE_SENT',
      'PLATFORM_REVIEW',
      'STRUCK',
      'REMOVED',
      'REJECTED',
      'COUNTER_NOTICE',
      'CLOSED'
    );
  end if;
end $$;

create table if not exists public.removal_cases (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  analysis_id uuid references public.analyses (id) on delete set null,
  status public.removal_case_status not null default 'DETECTED',
  notice_sent_at timestamptz,
  platform_response_at timestamptz,
  strike_date date,
  removal_date date,
  reported boolean not null default false,
  removed boolean not null default false,
  screenshot_path text,
  billing_tag text,
  platform_ticket_id text,
  assigned_to uuid references auth.users (id) on delete set null,
  notes text not null default '',
  evidence_pack_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_removal_cases_video
  on public.removal_cases (video_id);
create index if not exists idx_removal_cases_status_created
  on public.removal_cases (status, created_at desc);
create index if not exists idx_removal_cases_assigned
  on public.removal_cases (assigned_to);

drop trigger if exists trg_removal_cases_updated_at on public.removal_cases;
create trigger trg_removal_cases_updated_at
before update on public.removal_cases
for each row execute function public.set_updated_at();

alter table public.removal_cases enable row level security;

create policy "Authenticated users read removal_cases"
  on public.removal_cases for select to authenticated using (true);
create policy "Authenticated users insert removal_cases"
  on public.removal_cases for insert to authenticated with check (true);
create policy "Authenticated users update removal_cases"
  on public.removal_cases for update to authenticated using (true) with check (true);
