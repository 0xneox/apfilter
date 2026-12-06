-- 0005_adverse_discovery_queries.sql
-- Add high-signal adverse/roast/critique YouTube queries for the seeded Acharya Prashant target.
insert into public.search_queries (target_id, platform, query_text, include_shorts, is_enabled, priority)
select
  t.id,
  q.platform::public.source_platform,
  q.query_text,
  true,
  true,
  q.priority
from public.targets t
cross join (
  values
    ('youtube', '"Acharya Prashant" roast OR troll OR meme', 5),
    ('youtube', '"Acharya Prashant" exposed OR controversy OR "dark side"', 8),
    ('youtube', '"Acharya Prashant" reply OR critique OR fake OR scam', 12),
    ('youtube', '"Acharya Prashant" debate OR "copyright strike" OR boycott', 15),
    ('youtube', '"आचार्य प्रशांत" रोस्ट OR विवाद OR पाखंड', 18)
) as q(platform, query_text, priority)
where t.slug = 'acharya-prashant'
on conflict (target_id, platform, query_text) do nothing;
