-- 0001_initial_schema.sql
-- Reputation Intelligence Engine - Core Database Schema
-- Extensions
create schema if not exists extensions;
create extension if not exists pgcrypto;
create extension if not exists vector with schema extensions;

-- Custom enums for structured classification, platforms, and workflow status
do $$
begin
  if not exists (select 1 from pg_type where typname = 'source_platform') then
    create type public.source_platform as enum ('youtube', 'instagram', 'manual');
  end if;

  if not exists (select 1 from pg_type where typname = 'access_method') then
    create type public.access_method as enum (
      'youtube_data_api',
      'meta_permitted_api',
      'manual_url_submission'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'scan_status') then
    create type public.scan_status as enum (
      'queued',
      'running',
      'completed',
      'partial_failure',
      'failed',
      'cancelled'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'ingestion_status') then
    create type public.ingestion_status as enum (
      'discovered',
      'extracting',
      'extracted',
      'analyzing',
      'analyzed',
      'failed',
      'skipped'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'asset_type') then
    create type public.asset_type as enum (
      'audio',
      'video_clip',
      'frame',
      'thumbnail',
      'ocr_payload',
      'metadata_snapshot'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'content_category') then
    create type public.content_category as enum (
      'MEME',
      'TROLL',
      'PERSONAL_ATTACK',
      'NEGATIVE_COMMENTARY',
      'ALLEGATION',
      'MISLEADING_CONTEXT',
      'NEUTRAL',
      'POSITIVE',
      'UNCERTAIN'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'claim_verification_status') then
    create type public.claim_verification_status as enum (
      'UNVERIFIED',
      'SUPPORTED',
      'CONTRADICTED',
      'MIXED',
      'INSUFFICIENT_EVIDENCE'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'evidence_type') then
    create type public.evidence_type as enum (
      'TRANSCRIPT_EXCERPT',
      'OCR_TEXT',
      'FRAME_CAPTURE',
      'METADATA_MATCH',
      'CAPTION_EXCERPT'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'review_decision') then
    create type public.review_decision as enum (
      'CONFIRMED',
      'DISMISSED',
      'RECLASSIFIED',
      'NEEDS_FOLLOWUP',
      'ESCALATED'
    );
  end if;
end $$;

-- Shared updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. targets: Target identity profile
create table if not exists public.targets (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  primary_name text not null,
  aliases text[] not null default '{}',
  context_keywords text[] not null default '{}',
  exclusion_keywords text[] not null default '{}',
  disambiguation_notes text not null default '',
  is_active boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_targets_active on public.targets (is_active);

drop trigger if exists trg_targets_updated_at on public.targets;
create trigger trg_targets_updated_at
before update on public.targets
for each row execute function public.set_updated_at();

-- 2. search_queries: Search terms and discovery configuration
create table if not exists public.search_queries (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.targets (id) on delete cascade,
  platform public.source_platform not null default 'youtube',
  query_text text not null,
  include_shorts boolean not null default true,
  is_enabled boolean not null default true,
  priority integer not null default 100,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_search_queries_target_platform_query unique (target_id, platform, query_text)
);

create index if not exists idx_search_queries_target_enabled
  on public.search_queries (target_id, is_enabled, priority);

drop trigger if exists trg_search_queries_updated_at on public.search_queries;
create trigger trg_search_queries_updated_at
before update on public.search_queries
for each row execute function public.set_updated_at();

-- 3. scan_runs: Individual scanning jobs
create table if not exists public.scan_runs (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.targets (id) on delete cascade,
  platform public.source_platform not null default 'youtube',
  trigger_type text not null default 'manual',
  triggered_by uuid references auth.users (id) on delete set null,
  status public.scan_status not null default 'queued',
  queries_executed integer not null default 0,
  videos_discovered integer not null default 0,
  videos_analyzed integer not null default 0,
  error_message text,
  diagnostics jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scan_runs_target_created
  on public.scan_runs (target_id, created_at desc);
create index if not exists idx_scan_runs_status_created
  on public.scan_runs (status, created_at desc);

drop trigger if exists trg_scan_runs_updated_at on public.scan_runs;
create trigger trg_scan_runs_updated_at
before update on public.scan_runs
for each row execute function public.set_updated_at();

-- 4. discovered_videos: Video metadata and source
create table if not exists public.discovered_videos (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.targets (id) on delete cascade,
  scan_run_id uuid references public.scan_runs (id) on delete set null,
  platform public.source_platform not null,
  platform_video_id text not null,
  canonical_url text not null,
  normalized_url text not null,
  access_method public.access_method not null,
  title text not null default '',
  description text not null default '',
  channel_id text,
  channel_name text,
  published_at timestamptz,
  duration_seconds integer,
  is_short boolean not null default false,
  language text,
  ingestion_status public.ingestion_status not null default 'discovered',
  duplicate_of_video_id uuid references public.discovered_videos (id) on delete set null,
  raw_metadata jsonb not null default '{}'::jsonb,
  discovered_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_discovered_videos_platform_id unique (platform, platform_video_id)
);

create index if not exists idx_discovered_videos_target_discovered
  on public.discovered_videos (target_id, discovered_at desc);
create index if not exists idx_discovered_videos_scan_run
  on public.discovered_videos (scan_run_id);
create index if not exists idx_discovered_videos_normalized_url
  on public.discovered_videos (normalized_url);
create index if not exists idx_discovered_videos_status
  on public.discovered_videos (ingestion_status);
create index if not exists idx_discovered_videos_published
  on public.discovered_videos (published_at desc);
create index if not exists idx_discovered_videos_search
  on public.discovered_videos using gin (search_vector);

drop trigger if exists trg_discovered_videos_updated_at on public.discovered_videos;
create trigger trg_discovered_videos_updated_at
before update on public.discovered_videos
for each row execute function public.set_updated_at();

-- 5. video_assets: Permitted media and extracted artifacts
create table if not exists public.video_assets (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  asset_type public.asset_type not null,
  storage_bucket text not null default 'video-artifacts',
  storage_path text not null,
  mime_type text,
  byte_size bigint,
  sha256_hash text,
  perceptual_hash text,
  timestamp_ms integer,
  ocr_text text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_video_assets_video_type
  on public.video_assets (video_id, asset_type);
create index if not exists idx_video_assets_phash
  on public.video_assets (perceptual_hash)
  where perceptual_hash is not null;
create index if not exists idx_video_assets_sha256
  on public.video_assets (sha256_hash)
  where sha256_hash is not null;

-- 6. transcripts: Speech and timestamps
create table if not exists public.transcripts (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  provider text not null,
  model_name text,
  language text,
  full_text text not null default '',
  segments jsonb not null default '[]'::jsonb,
  confidence double precision,
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(full_text, ''))
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_transcripts_video on public.transcripts (video_id);
create index if not exists idx_transcripts_search on public.transcripts using gin (search_vector);

drop trigger if exists trg_transcripts_updated_at on public.transcripts;
create trigger trg_transcripts_updated_at
before update on public.transcripts
for each row execute function public.set_updated_at();

-- 7. analyses: AI interpretation and classification
create table if not exists public.analyses (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  target_id uuid not null references public.targets (id) on delete cascade,
  is_about_target boolean not null default false,
  identity_confidence double precision not null default 0 check (identity_confidence >= 0 and identity_confidence <= 1),
  identity_signals jsonb not null default '[]'::jsonb,
  category public.content_category not null default 'UNCERTAIN',
  category_confidence double precision not null default 0 check (category_confidence >= 0 and category_confidence <= 1),
  summary text not null default '',
  reasoning text not null default '',
  model_provider text not null,
  model_name text not null,
  prompt_version text not null default 'v1',
  raw_output jsonb not null default '{}'::jsonb,
  embedding extensions.vector(1536),
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(summary, '') || ' ' || coalesce(reasoning, ''))
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_analyses_video on public.analyses (video_id);
create index if not exists idx_analyses_target_category
  on public.analyses (target_id, is_about_target, category);
create index if not exists idx_analyses_search on public.analyses using gin (search_vector);
create index if not exists idx_analyses_embedding
  on public.analyses using hnsw (embedding extensions.vector_cosine_ops)
  where embedding is not null;

drop trigger if exists trg_analyses_updated_at on public.analyses;
create trigger trg_analyses_updated_at
before update on public.analyses
for each row execute function public.set_updated_at();

-- 8. claims: Extracted factual claims and verification status
create table if not exists public.claims (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.analyses (id) on delete cascade,
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  target_id uuid not null references public.targets (id) on delete cascade,
  claim_text text not null,
  verification_status public.claim_verification_status not null default 'UNVERIFIED',
  supporting_evidence text not null default '',
  contradicting_evidence text not null default '',
  unknowns text not null default '',
  confidence double precision not null default 0 check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_claims_analysis on public.claims (analysis_id);
create index if not exists idx_claims_video on public.claims (video_id);
create index if not exists idx_claims_target_status on public.claims (target_id, verification_status);

drop trigger if exists trg_claims_updated_at on public.claims;
create trigger trg_claims_updated_at
before update on public.claims
for each row execute function public.set_updated_at();

-- 9. evidence: Source excerpts, frame timestamps and supporting references
create table if not exists public.evidence (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.analyses (id) on delete cascade,
  claim_id uuid references public.claims (id) on delete set null,
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  video_asset_id uuid references public.video_assets (id) on delete set null,
  evidence_type public.evidence_type not null,
  excerpt text not null,
  timestamp_start_ms integer,
  timestamp_end_ms integer,
  source_url text,
  confidence double precision not null default 0 check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now()
);

create index if not exists idx_evidence_analysis on public.evidence (analysis_id);
create index if not exists idx_evidence_claim on public.evidence (claim_id);
create index if not exists idx_evidence_video on public.evidence (video_id);

-- 10. review_actions: Human verification decisions
create table if not exists public.review_actions (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.discovered_videos (id) on delete cascade,
  analysis_id uuid references public.analyses (id) on delete set null,
  reviewer_id uuid not null references auth.users (id) on delete restrict,
  decision public.review_decision not null,
  override_category public.content_category,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_review_actions_video_created
  on public.review_actions (video_id, created_at desc);
create index if not exists idx_review_actions_reviewer
  on public.review_actions (reviewer_id);

-- Row Level Security (RLS)
alter table public.targets enable row level security;
alter table public.search_queries enable row level security;
alter table public.scan_runs enable row level security;
alter table public.discovered_videos enable row level security;
alter table public.video_assets enable row level security;
alter table public.transcripts enable row level security;
alter table public.analyses enable row level security;
alter table public.claims enable row level security;
alter table public.evidence enable row level security;
alter table public.review_actions enable row level security;

-- Authenticated console users can read and manage intelligence data; anon has no access.
create policy "Authenticated users read targets"
  on public.targets for select to authenticated using (true);
create policy "Authenticated users insert targets"
  on public.targets for insert to authenticated with check (true);
create policy "Authenticated users update targets"
  on public.targets for update to authenticated using (true) with check (true);

create policy "Authenticated users read search_queries"
  on public.search_queries for select to authenticated using (true);
create policy "Authenticated users insert search_queries"
  on public.search_queries for insert to authenticated with check (true);
create policy "Authenticated users update search_queries"
  on public.search_queries for update to authenticated using (true) with check (true);
create policy "Authenticated users delete search_queries"
  on public.search_queries for delete to authenticated using (true);

create policy "Authenticated users read scan_runs"
  on public.scan_runs for select to authenticated using (true);
create policy "Authenticated users insert scan_runs"
  on public.scan_runs for insert to authenticated with check (true);
create policy "Authenticated users update scan_runs"
  on public.scan_runs for update to authenticated using (true) with check (true);

create policy "Authenticated users read discovered_videos"
  on public.discovered_videos for select to authenticated using (true);
create policy "Authenticated users insert discovered_videos"
  on public.discovered_videos for insert to authenticated with check (true);
create policy "Authenticated users update discovered_videos"
  on public.discovered_videos for update to authenticated using (true) with check (true);

create policy "Authenticated users read video_assets"
  on public.video_assets for select to authenticated using (true);

create policy "Authenticated users read transcripts"
  on public.transcripts for select to authenticated using (true);

create policy "Authenticated users read analyses"
  on public.analyses for select to authenticated using (true);

create policy "Authenticated users read claims"
  on public.claims for select to authenticated using (true);

create policy "Authenticated users read evidence"
  on public.evidence for select to authenticated using (true);

create policy "Authenticated users read review_actions"
  on public.review_actions for select to authenticated using (true);
create policy "Authenticated users insert own review_actions"
  on public.review_actions for insert to authenticated
  with check (auth.uid() = reviewer_id);

-- Private storage bucket for extracted audio/frames
insert into storage.buckets (id, name, public)
values ('video-artifacts', 'video-artifacts', false)
on conflict (id) do nothing;

create policy "Authenticated users read video-artifacts"
  on storage.objects for select to authenticated
  using (bucket_id = 'video-artifacts');
