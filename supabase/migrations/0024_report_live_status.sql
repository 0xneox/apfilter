-- 0024_report_live_status.sql
-- Persist a clear live/edited/removed state for reporting. Automated rechecks
-- are a later operational increment; until then the default remains unknown.

alter table public.discovered_videos
  add column if not exists live_status text not null default 'unknown';

alter table public.discovered_videos
  drop constraint if exists discovered_videos_live_status_check;

alter table public.discovered_videos
  add constraint discovered_videos_live_status_check
  check (live_status in ('unknown', 'live', 'edited', 'removed'));

comment on column public.discovered_videos.live_status is
  'Last known platform availability state; unknown until a compliant recheck is performed.';
