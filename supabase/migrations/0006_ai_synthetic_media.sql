-- 0006_ai_synthetic_media.sql
-- Track AI-generated / manipulated media detection on analyses so legal can
-- prioritise deepfakes, voice clones, and synthetic negative edits.
alter table public.analyses
  add column if not exists is_ai_generated boolean,
  add column if not exists ai_likelihood text,
  add column if not exists manipulation_type text,
  add column if not exists manipulation_evidence jsonb;

-- Constrain the text columns to the enums the application validates.
alter table public.analyses
  drop constraint if exists analyses_ai_likelihood_check;
alter table public.analyses
  add constraint analyses_ai_likelihood_check
  check (ai_likelihood is null or ai_likelihood in ('none', 'possible', 'likely', 'confirmed'));

alter table public.analyses
  drop constraint if exists analyses_manipulation_type_check;
alter table public.analyses
  add constraint analyses_manipulation_type_check
  check (
    manipulation_type is null
    or manipulation_type in (
      'deepfake_face_swap',
      'ai_voiceover',
      'voice_clone',
      'ai_generated_scene',
      'spliced_edit',
      'caption_meme_edit',
      'none'
    )
  );

create index if not exists analyses_ai_likelihood_idx
  on public.analyses (ai_likelihood)
  where is_ai_generated is true;
