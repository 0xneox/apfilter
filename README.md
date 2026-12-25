# Apfilter — Scanning Tools

Apfilter is a multi-tenant reputation monitoring application for agencies and Apfilter analyst teams. Agency owners create self-service workspaces to monitor their clients; analysts sign in with provisioned accounts and work only in assigned client spaces. Both paths support searches, recurring agents, reviewable alerts, evidence, and exports.

## Status

The implementation for Sprints 0–7 is in the repository, but it has not yet been fully verified against a staging database and live providers. As of Dec 12, 2026:

- The local automated suite (229 tests), TypeScript typecheck, production build, and ESLint CLI completed successfully.
- A browser smoke test loaded the dashboard, connectors, discoveries, review, reports, and scan-setup pages; the scan setup also had no horizontal overflow at a 390px viewport. The staging test accounts are now admins. Duplicate search names return an actionable `409` conflict; a full provider-backed scan has not yet been run.
- A visible smoke test found that suggested Hindi/Latin transliterations can be inaccurate. Review generated variants before activating searches.
- Database RLS/quota tests and real provider-backed scans still need to be run in an authorized staging environment. Email/SMS OTP delivery is not configured.

See [Scanning Tools Delivery Plan.md](./Scanning%20Tools%20Delivery%20Plan.md) for sprint scope, dependencies, and exit gates.

## Stack

- Next.js 15 App Router and TypeScript
- Supabase PostgreSQL, Auth, Storage, RLS, and `pgvector`
- Tailwind CSS, Zod, Vitest, and ExcelJS
- Separate Node.js worker for queued discovery, media enrichment, detection, evidence, and export jobs

## Main areas

```text
src/
  app/api/                 # Authenticated client, search, scan, review, evidence, and report APIs
  app/console/             # Dashboard, scan setup/live status, discoveries, review, and reports
  modules/
    clients/               # Client configuration, entities, assignments, and quota errors
    connectors/            # Connector registry, health, limits, and platform configuration
    detection/             # Normalization, matching, signals, confidence, and exclusions
    discovery/             # Platform search, URL intake, deduplication, and scan orchestration
    evidence/              # Capture, hashes, manifests, and evidence packs
    export/                # CSV/XLSX formats, report generation, presets, and schedules
    pipeline/              # Media enrichment and staged detection jobs
    queue/                  # Postgres-backed queue consumer and handlers
    review/                 # Match decisions, comments, and review taxonomy
    search/                 # Boolean queries, templates, and variant suggestions
  lib/                     # Environment validation, logging, API guards, and Supabase clients
supabase/
  migrations/              # Forward-only schema changes through 0025_sarvam_embeddings.sql
  tests/                   # RLS isolation and client-quota SQL checks
scripts/
  worker.ts                # Monitoring cycle and queue worker
tests/                     # Vitest tests
```

## Setup

Use Node.js 22 or later. Copy `.env.example` to `.env.local` and configure the required Supabase values:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only)

Add provider keys for the connectors and enrichment features you intend to use: `YOUTUBE_DATA_API_KEY`, `SARVAM_API_KEY`, and Meta Graph credentials when scanning Instagram/Facebook. All AI requests go through the Sarvam API and use `SARVAM_API_KEY` (Sarvam-105B classification, Sarvam-hosted GLM vision, Sarvam-served embeddings, and Saaras transcription); no OpenAI or Gemini API key is required. `CRON_SECRET` is needed for scheduled cron requests. Email and SMS OTP require `RESEND_API_KEY` / `REPORT_FROM_EMAIL` and Twilio credentials, respectively.

YouTube exports include the upload date, view and comment counts, and the channel country when YouTube provides it. XLSX reports attach captured evidence images in an **Evidence Screenshots** sheet; CSV reports link to the evidence pack ZIP, which contains captured screenshots when available.

Keep credentials in local environment files or a secrets manager; never commit them. `.env` and `.env.local` are ignored by Git. The app runs locally but uses the Supabase project configured in the environment, so confirm that it is local or isolated staging before testing any write operation.

## Run locally

```powershell
npm install
Copy-Item .env.example .env.local
npm run dev
```

Agency customers can create a workspace at `/signup`; Apfilter analysts sign in with a provisioned account and client assignment. Search creation and report management require a workspace owner or team lead.

Run local checks:

```powershell
npm run typecheck
npx eslint .
npm test
npm run build
```

## Database migrations and checks

Apply every numbered migration in `supabase/migrations/` in order. The repository currently includes migrations through `0025_sarvam_embeddings.sql`. Check the target database’s migration history first; do not run the SQL test scripts against production.

Run these checks only against a disposable or staging database:

```powershell
$env:DATABASE_URL = "<local or staging PostgreSQL URL>"
psql $env:DATABASE_URL -f supabase/tests/rls_isolation.sql
psql $env:DATABASE_URL -f supabase/tests/client_quotas.sql
```

The database tests cover tenant isolation and search/daily-scan quota enforcement. A configured `monthly_spend_cap_cents` is not yet a monetary usage cap; cost accounting and pricing rules still need to be defined.

## Worker safety

`npm run worker` runs the monitoring cycle and then processes queued jobs. `npm run worker:once` also runs a monitoring cycle and drains each configured queue; it is **not** a single-job test command. Use it only with a disposable/staging database and after checking what work is queued. Live scans and provider calls can consume API quota or incur charges.

For production, deploy the Next.js app and run the worker on a dedicated host. Do not run long FFmpeg/media processing inside standard serverless requests.

## Remaining roadmap

- **Sprint 8:** mobile workflow validation, urgent email/SMS/webhook alerts (new findings are available in the in-app Alerts inbox), compliant content rechecks, queue/backlog observability, monetary cost limits, retention purge, and offboarding.
- **Sprint 9:** X connector and pay-per-read cost accounting; requires API access, budget, and legal/platform review.
- **Sprint 10:** expand beyond current Hindi/Devanagari/Hinglish foundations, with language-specific transcription and labeled evaluation.
- **Sprints 11–12:** piracy reference library, media fingerprints, similarity/duration matching, labels, and review flow.
- **Sprints 13–14:** impersonation matching, account-level similarity, protected-profile snapshots, evidence, and review flow.

Legal review, platform terms, provider access, and labeled evaluation data are release gates for the relevant features.
