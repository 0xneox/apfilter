-- 0004_hybrid_search_rpc.sql
-- Adds PostgreSQL pgvector semantic search and tsvector full-text search RPCs.

create or replace function public.search_analyses_semantic(
  query_embedding extensions.vector(1536),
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
      a.embedding
    from public.analyses a
    where (match_target_id is null or a.target_id = match_target_id)
      and a.embedding is not null
    order by a.video_id, a.created_at desc
  )
  select
    la.video_id,
    la.analysis_id,
    1 - (la.embedding <=> query_embedding) as similarity
  from latest_analyses la
  where 1 - (la.embedding <=> query_embedding) >= min_similarity
  order by la.embedding <=> query_embedding asc
  limit greatest(1, least(match_count, 500));
$$;

create or replace function public.search_videos_fulltext(
  search_query text,
  match_target_id uuid default null,
  match_count integer default 100
)
returns table (
  video_id uuid,
  rank double precision
)
language sql
stable
security invoker
set search_path = public
as $$
  with ts_q as (
    select websearch_to_tsquery('english', trim(coalesce(search_query, ''))) as q
  )
  select
    dv.id as video_id,
    greatest(
      coalesce(ts_rank_cd(dv.search_vector, ts_q.q), 0),
      coalesce(max(ts_rank_cd(a.search_vector, ts_q.q)), 0),
      coalesce(max(ts_rank_cd(t.search_vector, ts_q.q)), 0)
    )::double precision as rank
  from public.discovered_videos dv
  cross join ts_q
  left join public.analyses a on a.video_id = dv.id
  left join public.transcripts t on t.video_id = dv.id
  where (match_target_id is null or dv.target_id = match_target_id)
    and trim(coalesce(search_query, '')) <> ''
    and (
      dv.search_vector @@ ts_q.q
      or a.search_vector @@ ts_q.q
      or t.search_vector @@ ts_q.q
    )
  group by dv.id, dv.search_vector, ts_q.q
  order by rank desc
  limit greatest(1, least(match_count, 500));
$$;

