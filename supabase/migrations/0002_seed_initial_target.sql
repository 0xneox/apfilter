-- 0002_seed_initial_target.sql
-- Seed the initial target profile: Acharya Prashant
insert into public.targets (
  slug,
  primary_name,
  aliases,
  context_keywords,
  exclusion_keywords,
  disambiguation_notes,
  is_active
)
values (
  'acharya-prashant',
  'Acharya Prashant',
  array[
    'Acharya Prashant',
    'आचार्य प्रशान्त',
    'आचार्य प्रशांत',
    'Advait_Prashant',
    '@Advait_Prashant',
    'acharyaprashant.org',
    'Prashant Tripathi',
    'PrashantAdvait'
  ]::text[],
  array[
    'acharyaprashant.org',
    'PrashantAdvait Foundation',
    'Advait_Prashant',
    'Vedanta',
    'Gita',
    'Upanishad'
  ]::text[],
  array[]::text[],
  'Primary target profile: Acharya Prashant (acharyaprashant.org, आचार्य प्रशान्त - Acharya Prashant, @Advait_Prashant on X). Do not identify solely via facial resemblance; require speech, on-screen text (English or Devanagari), title/caption, handle/domain, or explicit contextual evidence.',
  true
)
on conflict (slug) do nothing;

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
    ('youtube', '"Acharya Prashant"', 10),
    ('youtube', 'Acharya Prashant troll OR meme OR roast', 20),
    ('youtube', 'आचार्य प्रशान्त', 30),
    ('youtube', 'Advait_Prashant', 40),
    ('youtube', 'acharyaprashant.org', 50),
    ('instagram', 'Acharya Prashant', 60),
    ('instagram', 'Advait_Prashant', 70)
) as q(platform, query_text, priority)
where t.slug = 'acharya-prashant'
on conflict (target_id, platform, query_text) do nothing;
