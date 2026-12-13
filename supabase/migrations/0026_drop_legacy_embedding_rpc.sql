-- 0026_drop_legacy_embedding_rpc.sql
-- The OpenAI 1536-dimensional embedding pipeline was replaced by Sarvam
-- 768-dimensional embeddings (0025). Nothing calls the legacy RPC anymore;
-- the analyses.embedding column and its data are retained for audit purposes.

drop function if exists public.search_analyses_semantic(
  extensions.vector,
  uuid,
  integer,
  double precision
);
