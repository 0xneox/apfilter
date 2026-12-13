-- Keep existing 1536-dimensional embeddings while adding Sarvam embeddings.
alter table public.analyses
  add column if not exists embedding_sarvam extensions.vector(768);

create index if not exists idx_analyses_embedding_sarvam
  on public.analyses using hnsw (embedding_sarvam extensions.vector_cosine_ops)
  where embedding_sarvam is not null;

create or replace function public.search_analyses_semantic_sarvam(
  query_embedding extensions.vector(768),
  match_target_id uuid default null,
  match_count integer default 50,
  min_similarity double precision default 0.35
)
returns table (
  video_id uuid,
  analysis_id uuid,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with latest_analyses as (
    select distinct on (a.video_id)
      a.id as analysis_id,
      a.video_id,
      a.target_id,
      a.embedding_sarvam
    from public.analyses a
    where (match_target_id is null or a.target_id = match_target_id)
      and a.embedding_sarvam is not null
    order by a.video_id, a.created_at desc
  )
  select
    la.video_id,
    la.analysis_id,
    1 - (la.embedding_sarvam <=> query_embedding) as similarity
  from latest_analyses la
  where 1 - (la.embedding_sarvam <=> query_embedding) >= min_similarity
  order by la.embedding_sarvam <=> query_embedding asc
  limit greatest(1, least(match_count, 500));
$$;
