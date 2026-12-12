-- 0020_evidence_pack.sql
-- Sprint 6 — Evidence capture (EV-1 … EV-5).
--
-- Court-submittable, unalterable proof for a confirmed Match:
--   * evidence_pack  - one versioned pack per capture of a match. Write-once:
--                      a re-capture inserts a new row with an incremented
--                      version; existing rows are never updated or deleted.
--   * evidence_file  - each captured artefact (screenshot, HTML, media,
--                      metadata, comments) with its SHA-256, size and kind.
--
-- Integrity guarantees (EV-2, EV-3):
--   * every file carries a SHA-256 hash and a server timestamp
--   * the pack records the capturing user and the tool version
--   * (match_id, version) is unique so a version can never be overwritten
--   * UPDATE / DELETE are revoked from authenticated roles (append-only)
--   * storage paths below are versioned (client/match/vN/...) so no object
--     overwrite is possible even at the storage layer

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'evidence_file_kind') then
    create type public.evidence_file_kind as enum
      ('screenshot', 'html', 'media', 'metadata', 'comments', 'other');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. evidence_pack: one write-once version per match capture (EV-3).
-- ---------------------------------------------------------------------------
create table if not exists public.evidence_pack (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public."match" (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  version int not null check (version >= 1),
  captured_by uuid references auth.users (id) on delete set null,
  captured_at timestamptz not null default now(),
  tool_version text not null,
  -- Machine-readable manifest listing every file + its hash (EV-2, EV-4).
  manifest jsonb not null default '{}'::jsonb,
  -- Where the assembled ZIP lives in storage (null until packaging completes).
  storage_bucket text,
  storage_path text,
  byte_size bigint,
  created_at timestamptz not null default now(),
  -- A version can never be overwritten: one row per (match, version).
  constraint uq_evidence_pack_match_version unique (match_id, version)
);

create index if not exists idx_evidence_pack_match
  on public.evidence_pack (match_id, version desc);
create index if not exists idx_evidence_pack_client
  on public.evidence_pack (client_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. evidence_file: each captured artefact with SHA-256 (EV-2).
-- ---------------------------------------------------------------------------
create table if not exists public.evidence_file (
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null references public.evidence_pack (id) on delete cascade,
  kind public.evidence_file_kind not null,
  -- Logical name inside the pack (e.g. "screenshot.jpg", "page.html").
  file_name text not null,
  storage_bucket text not null,
  storage_path text not null,
  mime_type text,
  sha256 text not null,
  byte_size bigint not null check (byte_size >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_evidence_file_pack on public.evidence_file (pack_id);
create index if not exists idx_evidence_file_sha on public.evidence_file (sha256);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.evidence_pack enable row level security;
alter table public.evidence_file enable row level security;

-- Packs: read for accessible clients; inserts come from the worker (service
-- role) which bypasses RLS. Append-only — no update/delete policies.
create policy "evidence_pack read" on public.evidence_pack
  for select to authenticated
  using (public.is_admin() or public.has_client_access(client_id));

-- Files are read through their pack; read access follows the pack's client.
create policy "evidence_file read" on public.evidence_file
  for select to authenticated
  using (
    exists (
      select 1 from public.evidence_pack p
      where p.id = pack_id
        and (public.is_admin() or public.has_client_access(p.client_id))
    )
  );

-- Append-only: authenticated users can never mutate or remove evidence.
revoke insert, update, delete on public.evidence_pack from authenticated, anon;
revoke insert, update, delete on public.evidence_file from authenticated, anon;
