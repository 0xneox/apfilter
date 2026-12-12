-- 0016_search_config.sql
-- Sprint 1 — Client setup & search configuration.
--
-- Introduces the per-client, per-category Search entity (the PRD's "Search",
-- evolving the target-scoped search_queries) plus per-category search
-- templates. A search carries its boolean keyword expression, approved
-- variants, exclusions, platforms/languages, schedule and confidence
-- threshold, so the pipeline can be driven entirely from configuration.
--
-- Additive + non-breaking: the legacy search_queries table is left intact and
-- its rows are backfilled so the existing target keeps working.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'search_status') then
    create type public.search_status as enum ('draft', 'active', 'paused', 'archived');
  end if;
  if not exists (select 1 from pg_type where typname = 'search_schedule') then
    create type public.search_schedule as enum ('manual', 'daily', 'weekly');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. search: one per client + category.
-- ---------------------------------------------------------------------------
create table if not exists public.search (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  owner_id uuid references auth.users (id) on delete set null,
  category text not null,
  name text not null,
  status public.search_status not null default 'draft',
  keywords text not null,
  approved_variants jsonb not null default '{}'::jsonb,
  exclusion_keywords text[] not null default array[]::text[],
  exclusion_accounts text[] not null default array[]::text[],
  exclusion_domains text[] not null default array[]::text[],
  platforms text[] not null default array[]::text[],
  languages text[] not null default array[]::text[],
  schedule public.search_schedule not null default 'manual',
  interval_hours integer,
  back_search_from date,
  back_search_to date,
  confidence_threshold numeric(4, 3) not null default 0.500,
  linked_entity_ids uuid[] not null default array[]::uuid[],
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_search_client_name unique (client_id, name)
);

create index if not exists idx_search_client_status on public.search (client_id, status);
create index if not exists idx_search_category on public.search (category);

drop trigger if exists trg_search_updated_at on public.search;
create trigger trg_search_updated_at
before update on public.search
for each row execute function public.set_updated_at();

alter table public.search enable row level security;

create policy "search read" on public.search
  for select to authenticated using (public.has_client_access(client_id) or public.is_admin());
create policy "search insert" on public.search
  for insert to authenticated with check (public.is_admin());
create policy "search update" on public.search
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "search delete" on public.search
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 2. search_template: per-category defaults (SC-10).
-- ---------------------------------------------------------------------------
create table if not exists public.search_template (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  name text not null,
  description text not null default '',
  keywords text not null default '',
  exclusion_keywords text[] not null default array[]::text[],
  exclusion_accounts text[] not null default array[]::text[],
  exclusion_domains text[] not null default array[]::text[],
  platforms text[] not null default array['youtube', 'instagram', 'facebook']::text[],
  languages text[] not null default array['en', 'hi']::text[],
  confidence_threshold numeric(4, 3) not null default 0.500,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_search_template_category_name unique (category, name)
);

drop trigger if exists trg_search_template_updated_at on public.search_template;
create trigger trg_search_template_updated_at
before update on public.search_template
for each row execute function public.set_updated_at();

alter table public.search_template enable row level security;

create policy "search_template read" on public.search_template
  for select to authenticated using (true);
create policy "search_template insert" on public.search_template
  for insert to authenticated with check (public.is_admin());
create policy "search_template update" on public.search_template
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "search_template delete" on public.search_template
  for delete to authenticated using (public.is_admin());

insert into public.search_template
  (category, name, description, keywords, exclusion_keywords, exclusion_domains, platforms, languages, confidence_threshold)
values
  ('defamation', 'Defamation — name plus damaging claim',
   'Posts, videos and comments that name the target alongside a damaging claim.',
   '("target name" OR "target nickname") AND (fake OR fraud OR scam OR cheat OR abusive)',
   array['parody', 'satire', 'stand-up', 'comedy'],
   array['wikipedia.org', 'linkedin.com'],
   array['youtube', 'instagram', 'facebook'], array['en', 'hi'], 0.550),
  ('piracy', 'Piracy — re-upload or copy',
   'Re-uploads or copies of the client''s media across platforms.',
   '("content title" OR "content title full") AND (download OR watch online OR full video OR hd)',
   array['review', 'reaction', 'trailer', 'behind the scenes'],
   array[]::text[],
   array['youtube', 'instagram', 'facebook'], array['en', 'hi'], 0.600),
  ('impersonation', 'Impersonation — fake account',
   'Accounts, pages or channels posing as the person or brand.',
   '("protected name") AND (official OR real OR original OR verified)',
   array['parody', 'fan page', 'fan club', 'tribute'],
   array[]::text[],
   array['youtube', 'instagram', 'facebook'], array['en', 'hi'], 0.500)
on conflict (category, name) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Backfill: one search per existing target, seeded from its search_queries.
-- ---------------------------------------------------------------------------
insert into public.search (client_id, category, name, keywords, platforms, languages, status)
select
  t.client_id,
  'defamation',
  t.primary_name,
  coalesce(
    array_to_string(
      array_agg(distinct sq.query_text) filter (where sq.query_text is not null),
      ' OR '
    ),
    t.primary_name
  ),
  array['youtube', 'instagram', 'facebook'],
  array['en', 'hi'],
  'active'
from public.targets t
left join public.search_queries sq on sq.target_id = t.id
where t.client_id is not null
group by t.client_id, t.primary_name
on conflict (client_id, name) do nothing;
