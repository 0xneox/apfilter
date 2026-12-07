-- 0011_facebook_platform.sql
-- Add Facebook as a supported source platform. Facebook exposes no public keyword
-- search API, so it is intake-only (manual URL submission enriched via Meta Graph
-- oEmbed); no automated search queries are seeded for it.
alter type public.source_platform add value if not exists 'facebook';
