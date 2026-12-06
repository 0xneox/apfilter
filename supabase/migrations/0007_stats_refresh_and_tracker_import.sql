-- 0007_stats_refresh_and_tracker_import.sql
-- Phase 3: live stats refresh support + historical tracker import.

-- Historical spreadsheet / URL-list imports are recorded with a distinct access
-- method so they can be told apart from live API discovery.
alter type public.access_method add value if not exists 'tracker_import';

-- Track when a video's live view/like statistics were last refreshed from the
-- platform, so scheduled "refresh before export" jobs can skip fresh rows.
alter table public.discovered_videos
  add column if not exists stats_refreshed_at timestamptz;

create index if not exists idx_discovered_videos_stats_refreshed
  on public.discovered_videos (stats_refreshed_at);
