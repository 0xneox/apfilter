# Reputation Intelligence Engine

Single-repository modular Next.js App Router + TypeScript + Supabase platform for discovering publicly accessible YouTube and Meta Instagram videos mentioning or referring to **Acharya Prashant** (`acharyaprashant.org`, `आचार्य प्रशान्त - Acharya Prashant`, `@Advait_Prashant`), analyzing multimodal content, classifying trolls, memes, personal attacks, and negative material, and exporting verifiable evidence.

> **Current Implementation:**
> Includes the Supabase PostgreSQL schema (`pgvector`, RLS, private storage bucket), configurable target profile (`Acharya Prashant`), YouTube Data API v3 discovery, permitted Meta Graph / Instagram oEmbed discovery, direct Reel & YouTube URL intake, URL deduplication, YouTube caption extraction, worker-ready FFmpeg & Whisper/Gemini Vision adapters, replaceable Gemini & OpenAI structured classifiers, adverse filtering console, human review actions, and UTF-8 CSV / styled XLSX exports. No fake/mocked API integrations are used.

## Tech Stack

- **Application & Backend API**: Next.js 15 App Router + TypeScript
- **Styling**: Tailwind CSS
- **Database, Auth, Storage & Vector Search**: Supabase PostgreSQL (`pgvector`), Supabase Auth (`@supabase/ssr`), Supabase Storage (`video-artifacts` private bucket)
- **Validation & Testing**: Zod + Vitest
- **Deployment**: Vercel (web console & control-plane APIs; long-running media/AI jobs will run on a separate worker host in later batches)

## Repository Structure

```text
src/
  app/
    api/
      auth/signout/route.ts         # Supabase Auth sign-out endpoint
      export/route.ts               # Filtered CSV & XLSX intelligence export
      health/route.ts               # Real environment, DB & provider readiness endpoint
      search/route.ts               # Hybrid full-text + pgvector semantic search API
      cron/monitor/route.ts         # CRON_SECRET-protected 24/7 monitoring trigger
      monitoring/run/route.ts       # Authenticated manual full-cycle trigger
      monitoring/reports/[id]/download/route.ts # Download stored CSV/XLSX snapshots
      scans/route.ts                # Trigger YouTube / Instagram discovery scans
      targets/route.ts              # Authenticated target & search query API
      targets/[id]/route.ts         # Update target profile API
      targets/queries/[queryId]/    # Toggle/delete search query API
      videos/intake/route.ts        # Direct Reel / YouTube URL intake
      videos/analyze-pending/       # Batch analyze discovered videos
      videos/[id]/analyze/route.ts  # Single video analysis pipeline
      videos/[id]/media/route.ts    # Upload permitted video/audio clip for worker extraction
      videos/[id]/review/route.ts   # Human review decision API
    console/
      layout.tsx                    # Authenticated console shell
      page.tsx                      # Operations overview, scan controls & URL intake
      target/page.tsx               # Target profile & search query config
      discoveries/page.tsx          # Filtered feed (Trolls / Memes / Adverse) & exports
      discoveries/[id]/page.tsx     # Video inspection, evidence, claims & review
    login/page.tsx                  # Supabase Auth sign-in page
    page.tsx                        # Root auth redirect
  components/
    auth/LoginForm.tsx
    console/ReviewActionForm.tsx
    console/ScanAndIntakePanel.tsx
    console/TargetConfigForm.tsx
  lib/
    env.ts                          # Zod environment validation & readiness check
    errors.ts                       # Typed domain & provider errors
    logger.ts                       # Structured JSON logger with secret redaction
    supabase/                       # Browser, server, admin & middleware clients
  modules/
    classification/                 # Structured prompts, severity triage, eval & Gemini/OpenAI classifiers
    dedup/                          # Canonical URL parsing & 64-bit dHash perceptual dedup
    discovery/                      # YouTube, Meta Instagram, scan orchestrator, queries & hybrid search
    export/                         # UTF-8 CSV & ExcelJS XLSX formatters
    extraction/                     # YouTube timedtext, official thumbnails & FFmpeg scene/frame extractor
    monitoring/                     # 24/7 monitoring cycle runner & snapshot exporter
    pipeline/                       # End-to-end video analysis & persistence orchestrator
    providers/                      # Replaceable interfaces & ProviderRegistry
    targets/                        # Target profile schema, defaults & persistence service
    transcription/                  # OpenAI Whisper transcription adapter
    vision/                         # Gemini multimodal frame/OCR analyzer
  middleware.ts                     # Route protection & Supabase session refresh
supabase/
  config.toml                       # Local Supabase CLI config
  migrations/
    0001_initial_schema.sql         # Core 10 tables, enums, indexes, pgvector, RLS, storage bucket
    0002_seed_initial_target.sql    # Seeds initial target profile: Acharya Prashant
    0003_monitoring_and_retries.sql # Retry tracking & monitoring_reports snapshot table
    0004_hybrid_search_rpc.sql      # pgvector semantic & tsvector full-text search RPCs
scripts/
  run-eval.ts                       # Live labelled precision evaluation runner
  worker.ts                         # Standalone 24/7 monitoring worker daemon
tests/                              # Vitest unit tests
vercel.json                         # Vercel deployment config
```

## Database Schema & Migrations

Apply the SQL migrations in `supabase/migrations/` to your Supabase project (via `supabase db push` or the Supabase SQL Editor):

1. `0001_initial_schema.sql`:
   - Enables `pgcrypto` and `vector` (`pgvector`) extensions.
   - Creates core tables: `targets`, `search_queries`, `scan_runs`, `discovered_videos`, `video_assets`, `transcripts`, `analyses`, `claims`, `evidence`, `review_actions`.
   - Adds foreign keys, deduplication constraints, full-text search GIN indexes, HNSW `pgvector` index, `updated_at` triggers, private `video-artifacts` storage bucket, and Row Level Security (RLS) policies requiring authenticated sessions.
2. `0002_seed_initial_target.sql`:
   - Idempotently seeds the initial target profile (`Acharya Prashant`, slug `acharya-prashant`) with aliases (`आचार्य प्रशान्त`, `Advait_Prashant`, `acharyaprashant.org`) and starter YouTube/Instagram search queries.

## Required Environment Variables

Copy `.env.example` to `.env.local` and configure:

| Variable | Required for Batch 01 | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase anonymous/public key for SSR auth |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (server-only) | Server-side health checks & background workers |
| `NEXT_PUBLIC_APP_URL` | Recommended | Base URL of the deployed app (`http://localhost:3000` locally) |
| `YOUTUBE_DATA_API_KEY` | Batch 02+ | YouTube Data API v3 discovery |
| `GEMINI_API_KEY` | Batch 03+ | Multimodal vision & classification |
| `OPENAI_API_KEY` | Batch 03+ | Alternative LLM / transcription provider |
| `META_APP_ID` / `META_APP_SECRET` / `META_ACCESS_TOKEN` | Day 2 (P1) | Permitted Instagram integrations |
| `CRON_SECRET` | 24/7 Cron | Bearer secret protecting `/api/cron/monitor` |
| `SCAN_INTERVAL_MINUTES` | Optional (default `30`) | Interval between 24/7 worker cycles (`5`–`1440`) |
| `YOUTUBE_MAX_QUERIES_PER_CYCLE` | Optional (default `3`) | Max YouTube queries rotated per scheduled cycle to protect daily quota |
| `MAX_ANALYSIS_RETRIES` | Optional (default `3`) | Max retries for failed video analyses |
| `STALE_JOB_TIMEOUT_MINUTES` | Optional (default `15`) | Timeout before stale `extracting`/`analyzing` jobs are recovered for retry |
| `EXPORT_OUTPUT_DIR` | Optional | Local folder for latest `*-flagged-latest.csv` / `.xlsx` exports |
| `PAF_PLATFORM_NAME` | Optional | Platform name printed on generated per-case removal notices (evidence packs) |
| `ALERT_WEBHOOK_URL` | Optional | Webhook POSTed when new adverse videos are flagged |
| `SENTRY_DSN` | Optional | Error monitoring |
| `LOG_LEVEL` | Optional | `debug` \| `info` \| `warn` \| `error` (default `info`) |

All secret keys remain strictly server-side.

## Local Development & Verification

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
npm run dev
```

Create an operator user in Supabase Auth (Authentication → Users) and sign in at `/login` to access `/console`.

## Running 24/7 Always-On Monitoring

1. **Apply all migrations** (`0001`, `0002`, `0003`) in Supabase.
2. **Option 1 — Dedicated 24/7 Worker (Recommended for Railway / VPS / Local Server)**:
   ```bash
   # Single cycle test
   npm run worker:once

   # Continuous 24/7 loop (runs every SCAN_INTERVAL_MINUTES, writes DB + Storage + optional EXPORT_OUTPUT_DIR)
   npm run worker
   ```
3. **Option 2 — Scheduled HTTP Cron (`/api/cron/monitor`)**:
   - `vercel.json` configures a daily fallback cron at `0 6 * * *`.
   - For sub-hour schedules (e.g., every 30 minutes), call `POST /api/cron/monitor` with header `Authorization: Bearer <CRON_SECRET>` from an external scheduler.

## Deployment Notes (Vercel + Worker)

- Deploy the Next.js application to **Vercel** (`vercel.json` included) and configure all environment variables in Vercel Project Settings.
- Do **not** run long-running FFmpeg / Whisper / multimodal video processing inside standard Vercel serverless requests; subsequent batches will execute heavy extraction and analysis jobs in a separate worker process from this same repository (e.g., Railway).

