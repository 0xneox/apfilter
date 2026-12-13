# Scanning Tools — Delivery Plan (Sprints · Deliverables · Milestones · SDLC)

Dec 8, 2026 · Companion to **Scanning Tools User Flow and PRD.md**
Status: **Historical baseline plan. Implementation has since advanced; verify current status against code, migrations, and tests.**

This is the baseline plan for the pivot from the current single-target prototype
(`reputation-intelligence-engine`, hardcoded to Acharya Prashant) into the production-grade,
multi-tenant **Scanning Tools** product described in the PRD.

### Current implementation notes (Dec 12, 2026)
- Client search-count and daily scan limits are database-enforced in migration `0023_client_quota_enforcement.sql`; monthly spend remains unmetered and is not enforced.
- Search-backed scans chain through media extraction, transcription, and detection. Extraction only processes permitted/local media, uses YouTube captions when available, and continues with an explicit warning when media enrichment is unavailable.
- Reports include decision-maker/time, live status, match confidence, YouTube upload date, views, comments, channel country, account links, evidence-pack links, and evidence file hashes; XLSX reports attach captured screenshots on a dedicated worksheet.
- Classification, transcription, embeddings, and vision/OCR use the Sarvam API key; OpenAI and Gemini API credentials are no longer required.
- Migrations `0023`–`0025` and their SQL tests have not yet been confirmed against the live database. OTP/email/SMS delivery remains dependent on provider configuration.

---

## 1. Purpose & how to read this

| Section | What it answers |
| --- | --- |
| §2 Confirmed decisions & assumptions | What is locked, and what still needs sign-off |
| §3 Definition of Done | The quality bar every story must clear |
| §4 SDLC | How we work: environments, branching, CI/CD, testing, security, release |
| §5 Target architecture | From the current prototype → to the PRD's multi-tenant + worker model, with a data-model map |
| §6 Sprint plan (Phase 1) | Sprint 0–8: goal, scope (PRD IDs), deliverables, exit criteria |
| §7 Post-Phase-1 sprints | X, regional languages, piracy, impersonation, later modules |
| §8 Milestones | M0–M11 with hard exit criteria |
| §9 Risk register | Top risks and mitigations |
| §10 External gates | Legal + platform approvals that block phases |
| §11 Open decisions | Everything that still needs an owner decision |

Requirement IDs (`CS-`, `SC-`, `SN-`, `RV-`, `EV-`, `EX-`) and screen names (A–E) are taken
directly from the PRD so traceability is one-to-one.

---

## 2. Confirmed decisions & assumptions

### 2.1 Confirmed (from you)
- **Full pivot** to the PRD product; **production-ready, full Phase 1 feature set**.
- **Plan first**; coding starts only after this plan is approved.
- Scanning must move **out of web requests into background workers**; every record is **client-scoped**.
- Defamation first; YouTube, Instagram, Facebook first.

### 2.2 Assumptions taken from PRD defaults (please confirm or override)
| # | Assumption | PRD ref |
| --- | --- | --- |
| A1 | **Extend this repo in place** (not a new codebase) | Q9 default = extend |
| A2 | **Migrate Acharya Prashant as Client #1**; keep existing data; convert the hardcoded target into a Client + ProtectedEntity | architecture §, "moves onto it" |
| A3 | Report cadence = set per agency, weekly default | Q1 |
| A4 | Urgent finds: principal team decides case-by-case | Q2 |
| A5 | Telegram = not in Phase 1 (legal gate) | Q3 |
| A6 | Sizing = plan for ~10 agencies, plural names each | Q4 |
| A7 | Evidence retention = follow counsel; dismissed matches purged sooner | Q5 |
| A8 | Store screenshots/frames/links only; no pirated media copies unless counsel agrees | Q6 |
| A9 | No third-party data vendors in P1 | Q7 |
| A10 | First report = no hard time cap; export whatever exists at the moment | Q10 |
| A11 | Each recipient's email + mobile OTP-verified once, then saved per agency | Q11 |
| A12 | Facebook reach = Public Pages + pasted links only | Q12 |
| A13 | No agency login in P1 | Q13 |
| A14 | Public free scan = parked | Q14 |

---

## 3. Definition of Done (applies to every story)

A story is **Done** only when **all** are true:
1. Meets the acceptance criteria of its PRD ID(s).
2. Unit tests added/updated; integration test where DB or providers are involved.
3. **RLS isolation test** added if the story touches any client-scoped table (an analyst must not read another client's rows).
4. An **append-only audit event** is emitted for any create/update/decision/export.
5. No secrets in the database or logs; secrets only via the secrets store.
6. CI green: `typecheck`, `lint`, `test`, `build`.
7. Docs updated (README / migration notes / connector contract) as needed.
8. Reviewed and merged; rollback path noted for anything touching a live connector.

---

## 4. SDLC — how we build, ship and operate

### 4.1 Environments
| Env | Purpose | Notes |
| --- | --- | --- |
| **Local** | Dev + tests | Supabase (local or dev project), worker run via `npm run worker:once` |
| **Staging** | Pre-prod validation, connector contract tests, UAT | Separate Supabase project + separate worker VM; real but low-quota API keys |
| **Production** | Team daily use | Supabase prod, Vercel web, GCP worker (`acharya-rie-worker` → renamed), secrets store |

### 4.2 Branching & review
- **Trunk-based development**: `main` is always deployable; short-lived feature branches (`feat/…`, `fix/…`, `chore/…`).
- Every change lands via **PR with review**; PR template lists PRD IDs, tests added, migration flag, rollback note.
- No direct commits to `main`. Migrations are **forward-only** files.

### 4.3 CI/CD pipeline & quality gates
Pipeline on every PR → `typecheck` → `lint` → `vitest` (unit + integration) → **RLS isolation suite** → `next build`.
- Merge is blocked on any red gate.
- Migrations applied via Supabase CLI / SQL editor; **migrations are applied manually** where no runner exists (project constraint), tracked in a migration log.
- **Deploy**: web → Vercel; worker → GCP VM via `deploy/setup-vm.sh` + systemd (or container later). Node ≥ 22 is mandatory.
- **Rollback**: web = previous Vercel deployment; worker = previous release + clean restart; a single **connector can be paused** without touching others (per-platform kill switch).

### 4.4 Testing strategy
| Layer | Tool | Coverage |
| --- | --- | --- |
| Unit | Vitest | Detection stages, scoring, URL canonicalisation, formatters |
| Integration | Vitest + DB | Persistence, dedupe, queue transitions, evidence write-once |
| **Security / RLS** | Vitest + DB roles | Client isolation; role permissions (admin vs reviewer) |
| Connector contract | Vitest + recorded fixtures | One per platform; run when a platform's API changes |
| End-to-end | Playwright | Screens A→E golden path, OTP email flow |
| Evaluation | `scripts/run-eval.ts` | Classification precision/recall against the labelled `Decision` dataset |

### 4.5 Security & secrets
- Platform tokens / API keys in a **secrets store**, never plain text in DB (NFR).
- **SSO + 2FA** for staff; public surface limited to login + a minimal health check.
- API keys passed via **headers, never URL query params** (existing constraint).
- Encryption in transit and at rest; storage paths prefixed by `client_id`.

### 4.6 Observability
- Structured JSON logs (stdout → journald) + Sentry for errors; secret redaction stays on.
- Per-tab metrics/traces per **scan run** and **connector** (items, new matches, cost units, errors).
- Dashboards: **queue depth** and **review backlog per client**.

### 4.7 Operational jobs
- Queue workers are the only place heavy work runs (no FFmpeg/vision in web requests).
- Retention/purge job (per-client retention; dismissed-match purge), export job, evidence job — all queued.
- Cost guards: per-client caps on API spend, transcription minutes, LLM tokens, enforced on the queue.

---

## 5. Target architecture — from prototype → PRD product

### 5.1 Multi-tenancy
Every client-owned table carries `client_id` and is protected by **RLS**. Staff roles:
`admin` (team lead) and `reviewer` (analyst); reviewers are scoped to clients via an assignment table.
The DB-level tenant boundary is the single most important change; it lands in **Sprint 0**.

### 5.2 Worker + queue model
- A **Postgres-backed job queue** (claim rows with `SELECT … FOR UPDATE SKIP LOCKED`) — no new infra; scales per platform queue.
- Queues: `discovery`, `extract`, `transcribe`, `detect`, `evidence`, `export`.
- Existing `scripts/worker.ts` becomes the **queue consumer**; the cron endpoint only **enqueues** (enqueue-only rule).

### 5.3 Connector model
One **connector per platform** behind a common interface: `search`, `fetchPost`, `fetchAccount`, `fetchMedia`, `fetchComments`, and a capability declaration. Adding a platform = adding one connector, with no change to detection/review/export. Reuses current `modules/discovery/{youtube,instagram,facebook}.ts`.

### 5.4 Data-model map (current tables → PRD entities)
| Current (migrations 0001–0011) | PRD entity | Change |
| --- | --- | --- |
| `targets` | **Client** + **ProtectedEntity** | Split: tenant vs protected name/handles/logo; add quotas, retention |
| — (new) | **User**, **user_client_assignment** | Roles admin/reviewer + assignments |
| `search_queries` | **Search** | Per client+category; add approved variants, exclusions, schedule, threshold |
| `scan_runs` | **ScanRun** | Add `search_id`, cost units, errors, times |
| `discovered_videos` | **ContentItem** | Add `client_id`, first/last seen, live status; stored once, shared across searches |
| `video_assets` | part of **ContentItem** / **ReferenceAsset** | Media URLs vs fingerprint library |
| `transcripts` | **ContentItem.transcript** (or kept) | Transcript + timestamps |
| `analyses` | **Match** + **Signal** | Analyse result becomes match + per-signal rows |
| `claims` | **Signal** (`type=llm`) | Reason/claim folded into signals |
| `evidence` | **EvidencePack** + **EvidenceFile** | Version, manifest, SHA-256, write-once |
| `review_actions` | **Decision** | Append-only; latest sets Match.status |
| `monitoring_reports` (0003) | **Export** | Filters, columns, row count, file path |
| removal cases (0008) | **removal case workflow** (kept, separate module later) | Stays; takedown is a later module |
| — (new) | **Account**, **AuditEvent** | Impersonation unit; append-only audit |

---

## 6. Sprint plan — Phase 1

> Sprints are ordered **increments**, not calendar commitments; duration is set by the team.
> "Scope" lists the PRD IDs each sprint must satisfy.

### Sprint 0 — Multi-tenant foundation
- **Goal:** Every table client-scoped with RLS; roles; audit; job-queue skeleton. Nothing user-facing yet.
- **Scope:** Architecture §, NFR (isolation, audit, security), PRD Q9.
- **Deliverables:**
  - Migrations: `client`, `app_user`, `user_client_assignment`, `protected_entity`, `audit_event`; add `client_id` to all existing tables; RLS policies for admin/reviewer.
  - Postgres-backed job queue + worker consumer skeleton (enqueue on scan; handler stubs).
  - Secrets/config layer; audit-event emitter; **migrate AP → Client #1**.
  - RLS isolation test suite.
- **Exit criteria:** RLS isolation tests pass; AP data present as Client #1; a scan enqueues a job without error; audit events recorded.

### Sprint 1 — Client setup & search configuration
- **Goal:** Replace all Acharya-Prashant hardcoding with configuration.
- **Scope:** CS-1, CS-2, CS-3, CS-4; SC-1, SC-2, SC-3, SC-4, SC-5, SC-6, SC-7, SC-10.
- **Deliverables:** Client CRUD (categories/platforms/languages/retention/quotas); analyst assignment; protected entities + official-account auto-exclusion; search builder with boolean operators; **automatic variant generation** (Devanagari, Hinglish, misspellings, hashtags) with review-before-save; exclusions; schedule + optional back-search; confidence threshold; per-category templates.
- **Exit criteria:** A brand-new client + category-defined search can be created and run entirely through config — no code change. AP reproduced via config.

### Sprint 2 — Connector framework & scanning pipeline
- **Goal:** Scans run in the background, reliably, with health visibility.
- **Scope:** SN-1, SN-2, SN-3, SN-4, SN-6, SN-7.
- **Deliverables:** Common connector interface + capability flags; YouTube / Instagram / Facebook connectors; queue with retries, back-off, per-platform rate limits; ScanRun records (items, new matches, cost, errors); single-stored ContentItem dedupe linked to multiple searches; manual URL intake; connector health page (last success, error rate, quota left).
- **Exit criteria:** Scheduled + manual scans complete in background; duplicates stored once; health page accurate; pausing one connector stops only that platform.

### Sprint 3 — Screens A, B, B2 (dashboard · new scan · live scan)
- **Goal:** The team can start a scan and watch results arrive.
- **Scope:** Screens A, B, B2; supports SC-*, SN-3; first-report output.
- **Deliverables:** Dashboard (work-waiting view, clients sorted by new matches, platform status strip); New scan page (wraps Sprint 1 builder); live scan view (results newest-first tagged platform/language/risk); first **Excel/CSV download or email mid-scan**; scan continues in background.
- **Exit criteria:** Golden path — create a scan, see live results, export a first report before the scan ends.

### Sprint 4 — Detection & confidence
- **Goal:** Produce trustworthy, explainable findings.
- **Scope:** Detection stages 1–5 and 10; Signals; confidence formula.
- **Deliverables:** Normalise → transliterate → keyword → fuzzy → exclusions (logged, not deleted); **LLM classification** above a threshold (signal, never a verdict); Signals persisted with matched span/timestamp/reason; **confidence = 1 − ∏(1 − wᵢsᵢ)** with per-signal contribution; low-evidence gate retained.
- **Exit criteria:** Every match shows a confidence breakdown and "why it matched"; recall audit via logged exclusions.

### Sprint 5 — Screens C, D (review queue · match detail)
- **Goal:** The analyst's core workflow.
- **Scope:** RV-1, RV-2, RV-3, RV-4, RV-5, RV-6, RV-7, RV-8, RV-9.
- **Deliverables:** Review queue (sorted confidence/recency, filter by search/platform/language/date/account/signal/status); status tabs + check chips; match detail (post + matched words; each reason + strength + score + labels); confirm / dismiss-with-reason / escalate (audited, changeable); category labels; bulk actions; account roll-up; dismiss reasons → suggested exclusions; internal comments.
- **Exit criteria:** Analysts can triage a full day's queue end-to-end with a complete, editable audit trail.

### Sprint 6 — Evidence capture
- **Goal:** Proof that is court-submittable and unalterable.
- **Scope:** EV-1, EV-2, EV-3, EV-4, EV-5.
- **Deliverables:** Auto-capture on confirm (screenshot, HTML/archive, lawful media, post/account metadata, shown comments); **SHA-256 per file + server timestamp + capturing user + tool version**; **write-once** versions (re-capture = new version); ZIP pack with `manifest.json`; India electronic-records **certificate template**.
- **Exit criteria:** Confirming a match yields a downloadable write-once pack with hashes; no path overwrites evidence.

### Sprint 7 — Export & reporting (Screen E)
- **Goal:** The checked report that goes to the agency.
- **Scope:** EX-1…EX-5; Screen E; Q1, Q11.
- **Deliverables:** CSV/Excel of the filtered view with **no row cap**; large exports as background jobs; fixed column set + per-export columns + saved presets; scheduled exports; export logging; report screen (build from confirmed matches for a period) with **team-lead approval**; **emailed summary to OTP-verified email + mobile**.
- **Exit criteria:** Team lead can approve and send a period report; a scheduled weekly export runs unattended.
- **Verification status:** Report correctness, filters/columns, tenant safeguards and idempotent schedule enqueue are implemented. Forward-only migrations `0022_sprint7_integrity.sql`, `0023_client_quota_enforcement.sql`, `0024_report_live_status.sql`, and `0025_sarvam_embeddings.sql` are present. Sprint 7 is not production-verified until migrations are confirmed applied and the RLS suite passes against the database. OTP/email/SMS provider setup and live delivery remain deferred; do not treat delivery as verified.

### Sprint 8 — Mobile, alerts & ops hardening
- **Goal:** Close Phase 1 and reach "in daily use".
- **Scope:** Mobile view; Q2 urgent alerts; SN-5; NFR (observability, cost, retention, reliability).
- **Deliverables:** Same web app in phone browser (alerts, quick confirm/dismiss, report approval); urgent-alert routing to team lead; SN-5 re-check (live/edited/removed); observability dashboards (queue depth, backlog); per-client cost caps enforced; retention + dismissed-match purge + offboarding deletion record; reliability (connector failure isolates platform, success-rate alerts).
- **Exit criteria:** **Phase 1 in daily team use** across real agencies; the M6 gate is met.

---

## 7. Post-Phase-1 sprints

| Sprint | Phase | Scope | PRD refs |
| --- | --- | --- | --- |
| S9 | 1.1 | **Add X**: connector behind the same interface; pay-per-read cost tracking | Platform table (X) |
| S10 | 1.2 | **Regional Indian languages**: transliteration expansion + detection; order from agency demand | SC-3, Q8 |
| S11–S12 | 2 | **Piracy**: ReferenceAsset fingerprint library (video/audio/image), similarity signals, duration overlap; piracy labels | CS-5, SC-8, Detection 8, Category table |
| S13–S14 | 3 | **Impersonation**: Account as the returned unit, account-similarity scoring, protected-entity matching, profile snapshot evidence | SC-9, Detection 9, Category table |
| Later | — | Agency logins, public free scan (with verification rules), **takedown module** | Q13, Q14, PRD "Later" |

---

## 8. Milestones

| # | Milestone | Hard exit criteria | Unlocks |
| --- | --- | --- | --- |
| **M0** | Multi-tenant foundation | RLS isolation green; AP as Client #1; enqueue works | Everything |
| **M1** | Config-driven (no hardcoding) | New client + search via config; AP reproduced by config | Reliable scans |
| **M2** | Live scan → first report | Screens A/B/B2; background scans; first export mid-scan | Real usage |
| **M3** | Trustworthy findings | Signals + confidence + "why it matched" | Review value |
| **M4** | Review loop | Screens C/D; full audited decisions | Analyst throughput |
| **M5** | Evidence-backed exports | Write-once packs + Excel/CSV + approved emailed report (E) | Client deliverable |
| **M6** | **Phase 1 in daily use** | Team runs real agencies end-to-end; **legal review of data sources done** | Phase 1.1 |
| **M7** | Phase 1.1 (X) | X connector live behind common interface | — |
| **M8** | Phase 1.2 (regional languages) | Languages added per agency demand | — |
| **M9** | Phase 2 (Piracy) | Fingerprint library + similarity + labels live | Phase 3 |
| **M10** | Phase 3 (Impersonation) | Account unit + similarity + profile evidence | Later |
| **M11** | Later (parked) | Agency logins / public free scan / takedown module | — |

> **Gate rule (from PRD):** a phase starts only when the previous phase is **in daily use** *and* the **legal check** for its data sources is complete.

---

## 9. Risk register

| Risk | Impact | Mitigation | Owner |
| --- | --- | --- | --- |
| Platform access / developer terms | Lose API access for all clients at once | Official APIs only in P1; per-platform pause; app reviews in company name | Tech team |
| Evidence rejected in court | Reports unusable | SHA-256, server timestamps, write-once storage, manifest, certificate template (India s63 BSA) | Counsel + tech |
| DPDP Act 2023 compliance | Legal exposure | Collect only needed public data; per-client retention; purge dismissed; role access; offboarding deletion | Counsel |
| API quotas / cost blow-up | Scans silently stop; budget overrun | Per-client caps; low cadence; cost line per run; queue-level guards | Tech team |
| Connector breakage (API changes) | Coverage gaps | Contract tests + health page; isolate failure per platform | Tech team |
| Telegram legal risk | Access cut / terms breach | Excluded from P1; no AI training on its data; legal review before enabling | Counsel |
| Scope creep (3 categories at once) | Slipped Phase 1 | Defamation-only first; piracy/impersonation gated | Bhawesh |
| Multi-tenant leakage | Cross-client data exposure | RLS everywhere + mandatory isolation tests in DoD | Tech team |

---

## 10. External gates & dependencies

- **Legal review** (blocks M6 and any Telegram/vendor work): evidence admissibility, DPDP lawful basis, platform terms, defamation wording, stored-media copyright, cross-border data.
- **Meta App Review** for Instagram hashtag search + Facebook Page Public Content Access (business verification).
- **YouTube compliance audit** if higher search quota needed (default 100 `search.list` calls/day).
- **X pay-per-use budget** before Phase 1.1.
- **Counsel sign-off** on the electronic-records certificate template and who signs it.

---

## 11. Open decisions (need an owner)

| # | Decision | Default we build to | Owner |
| --- | --- | --- | --- |
| A1 | Extend repo vs new codebase | **Extend this repo** | Tech team |
| A2 | Migrate AP as Client #1 vs fresh schema | **Migrate as Client #1** | Bhawesh + tech |
| A3 | Worker host: keep GCP VM vs move to containers | Keep GCP VM (systemd) for P1 | Tech team |
| A4 | Report cadence, urgent-alert rule | Per-agency weekly; case-by-case urgent | Bhawesh |
| A5 | Retention & purge periods | Follow counsel | Lawyer |
| A6 | Regional-language order | From agency demand | Bhawesh |
| A7 | Queue tech: Postgres `SKIP LOCKED` vs managed queue | **Postgres queue** (no new infra) | Tech team |

---

## 12. Next step

1. Reconcile this historical baseline with the current code, migrations, and test results.
2. Confirm or override the assumptions in §2.2 and the open decisions in §11.
3. Use current implementation notes and verification gates—not the original Sprint 0 kickoff text—as the remaining-work checklist.

---

## 13. Cost & API appendix (added Dec 9, 2026)

Costs split into what already exists vs. what the pivot newly introduces. Prices change — verify before budgeting.

### 13.1 Baseline (unchanged vendors)
Supabase (Postgres/Auth/Storage/pgvector) · Vercel (web) · GCP VM (worker) · YouTube Data API v3 (free quota) · Sarvam API (classification + embeddings + STT + vision) · Meta Graph API (free) · Google Sheets/Drive (free) · Sentry (free tier).
> Only `SARVAM_API_KEY` is used for language, embedding, transcription, and vision model calls.

### 13.2 New APIs / paid services the pivot adds
| New need | PRD ref | Cost type |
| --- | --- | --- |
| Transactional email + OTP delivery (reports, verified recipients) | EX, Q11, NFR | **New vendor** (Resend/SES/SendGrid) |
| SMS OTP (India) | Q11 | **New, per-SMS** |
| X (Twitter) API | Phase 1.1 | **New, paid per read** (~$0.005/post, $0.010/user, 3M/mo cap) |
| On-screen text OCR (detection stage 7) | Detection § | New; free local (Tesseract) possible, else paid vision/OCR |
| Image embeddings in pgvector (Phase 2) | Detection 8 | New (embeddings + storage) |

### 13.3 Existing APIs whose cost/limits grow with multi-tenancy
- **More clients → more scans**: Sarvam API usage scales ≈ linearly with searches × platforms.
- **Regional languages (Phase 1.2)**: more STT minutes.
- **Transcripts + OCR**: caption download = 200 YouTube units/call; STT per minute.
- **YouTube search quota**: >100 searches/day needs a compliance audit (free, but a process).
- **Evidence write-once storage**: screenshots + HTML + lawful media, versioned forever → **compounding Supabase storage** — the sleeper line item.

### 13.4 Infrastructure tiers that may need upgrading
GCP VM (bigger instance) · Supabase tier + storage · Vercel Pro · Supabase SSO/2FA (higher tier) · secrets store (GCP Secret Manager / Vault) · Sentry above free tier.

### 13.5 One-off / non-API
**Indian technology-lawyer review** (evidence admissibility, DPDP, platform terms, certificate template) — largest single new non-API cost and a **launch gate** (M6).

### 13.6 Free but effort (gates)
Meta App Review + business verification · YouTube compliance audit · X pay-per-use budget approval.

### 13.7 Explicitly not added
Telegram (legal-gated) · third-party data vendors/scrapers (out of scope P1) · Meta Content Library (not eligible) · Gemini (rejected).

### 13.8 The three real budget drivers
1. Usage-scaled Sarvam LLM/STT/vision/embedding requests — grows with every client × platform × video.
2. Evidence storage (write-once, versioned) — grows silently, never shrinks inside retention.
3. Genuinely new vendors: email/OTP (incl. SMS) + X API + possible paid OCR.

> Search-count and daily scan caps are enforced in the database. `monthly_spend_cap_cents` is currently stored but not enforced: provider usage and price attribution must be defined before a monetary cap can be enforced reliably. Connector API-unit quotas are separate from spend caps.

---

_This document records the baseline plan; implementation and verification status must be kept current._
