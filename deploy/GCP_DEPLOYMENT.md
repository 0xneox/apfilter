# Deploying the Reputation Intelligence Engine 24/7 on Google Cloud

This is the end-to-end runbook for running the platform continuously and hosting
the console. It assumes you have a **Google Cloud project with billing credits**
and a **Cloudflare** account for DNS.

---

## 1. Architecture — what runs where

| Piece | What it is | Where it runs | Why |
| --- | --- | --- | --- |
| **Worker** | `scripts/worker.ts` — long-lived loop that runs the monitoring cycle (`discovery → analysis → stats → evidence exports → Drive sync`) | **GCE VM (always-on)** | Needs a persistent process, a writable filesystem, and `ffmpeg`. Serverless can't hold a 24/7 loop. |
| **Console + APIs** | Next.js app (`src/app`) | **Vercel** (or Cloud Run on GCP) | Stateless HTTP; Vercel is the least-effort host and already has `vercel.json`. |
| **Database + Storage** | Supabase Postgres (+ pgvector) & Storage | **Supabase** | Managed. Both the VM and console talk to it over the network. |
| **DNS / CDN / TLS** | Domain for the console | **Cloudflare** | Point the domain at Vercel; free TLS + proxy. |

> **Do not use Cloudflare Workers for the worker.** Workers are edge functions:
> no persistent process, no writable filesystem, no `ffmpeg` binary, and strict
> CPU limits. Cloudflare is used here only for DNS/CDN in front of the console.

Scheduled cycles visit eligible active clients and their due searches. Manual
searches remain on-demand; daily/weekly searches run after their configured
interval has elapsed. A best-effort per-target DB lease prevents redundant
work when the Vercel cron and VM worker overlap; an already leased target is
logged as skipped while other targets continue.

---

## 2. Prerequisites

1. `gcloud` CLI authenticated: `gcloud auth login` and `gcloud config set project YOUR_PROJECT`.
2. Supabase project URL + keys (Settings → API).
3. Provider keys: `YOUTUBE_DATA_API_KEY`, `SARVAM_API_KEY` (+ Meta keys if scanning Instagram).
4. Optional: a Sentry project DSN, an alert webhook URL (Slack/Teams/Discord).

---

## 3. Create the always-on VM

A small VM is plenty — the workload is I/O-bound, not CPU-bound.

```bash
gcloud compute instances create rie-worker \
  --project=YOUR_PROJECT \
  --zone=asia-south1-a \
  --machine-type=e2-small \
  --image-family=ubuntu-2204-lts \
  --image-project=ubuntu-os-cloud \
  --boot-disk-size=20GB \
  --boot-disk-type=pd-balanced \
  --tags=rie-worker \
  --metadata=enable-oslogin=TRUE
```

- `asia-south1` (Mumbai) keeps latency low to Indian target content.
- **No inbound firewall rules are needed** — the worker only makes outbound
  calls (YouTube, Sarvam, Supabase). Leave the default SSH rule as-is.
- e2-small fits comfortably inside typical GCP credits. Shrink to e2-micro if
  you want to stretch credits, at the cost of slower analysis.

SSH in:

```bash
gcloud compute ssh rie-worker --zone=asia-south1-a
```

---

## 4. Bootstrap the VM

On the VM, get the code and run the bundled setup script:

```bash
sudo apt-get update -y && sudo apt-get install -y git
sudo git clone <REPO_URL> /opt/apfilter
sudo bash /opt/apfilter/deploy/setup-vm.sh
```

[`deploy/setup-vm.sh`](./setup-vm.sh) installs `ffmpeg`, Node 22, creates the
unprivileged `rie` user, makes `/var/log/rie` and `/var/lib/rie/exports`, runs
`npm ci`, and installs the systemd unit.

---

## 5. Configure secrets

Edit the env file the script created:

```bash
sudo nano /etc/rie/worker.env      # fill in real values from deploy/worker.env.example
sudo chown root:rie /etc/rie/worker.env && sudo chmod 640 /etc/rie/worker.env
```

Key values:

- `SUPABASE_SERVICE_ROLE_KEY`, `YOUTUBE_DATA_API_KEY`, `SARVAM_API_KEY`
- `LOG_FILE_PATH=/var/log/rie/worker.log` (the app rotates this file itself)
- `EXPORT_OUTPUT_DIR=/var/lib/rie/exports`
- `SENTRY_DSN` (error tracking — see §8)
- `SCAN_INTERVAL_MINUTES=30`

> `EnvironmentFile` values are literal — no shell expansion and no `${VAR}`
> references. Quote values that contain spaces.

---

## 6. Apply Supabase migrations

Apply every numbered migration in `supabase/migrations/` in order, including new migrations added by this release. Either:

**Option A — Supabase CLI (from your laptop):**

```bash
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

**Option B — SQL editor:** paste each file in `supabase/migrations/` in numeric
order. After adding columns, run `notify pgrst, 'reload schema';` so PostgREST
picks up the change.

### 6a. Sarvam embedding rollout (migrations 0025–0026)

The semantic-search migration ships in two steps that must run in order:

1. Apply `0025_sarvam_embeddings.sql` — adds `analyses.embedding_sarvam`, its
   HNSW index, and the `search_analyses_semantic_sarvam` RPC. Semantic search
   starts working immediately for **new** analyses only.
2. Backfill existing analyses so previously scanned videos re-enter semantic
   results:

   ```bash
   cd /opt/apfilter
   sudo -u rie npm run backfill-embeddings -- --dry-run   # preview candidate count
   sudo -u rie npm run backfill-embeddings                # embed latest analysis per video
   ```

   Requires `SARVAM_API_KEY` in `/etc/rie/worker.env`. The script processes only
   the latest analysis per video (matching the RPC), rebuilds the embedding
   input from stored title + summary + OCR + transcript, and supports
   `--limit N` for a staged rollout. Re-run it any time new analyses land
   without vectors (it is idempotent — it only touches rows where
   `embedding_sarvam is null`).
3. Apply `0026_drop_legacy_embedding_rpc.sql` **after** the backfill completes.
   It drops the old OpenAI 1536-dim `search_analyses_semantic` RPC; the
   `analyses.embedding` column and its data are retained for audit.

> Note: backfilled vectors omit the vision model's visual summary (it is not
> persisted), so they are slightly less rich than vectors produced during the
> live pipeline. Re-running analysis on a video regenerates a full vector.

---

## 7. Start and verify the worker

```bash
sudo systemctl start acharya-rie-worker
sudo systemctl status acharya-rie-worker
journalctl -u acharya-rie-worker -f
```

You should see `24/7 Reputation Intelligence worker started` followed by
scheduled-batch and queue logs. The worker checks due searches across active
clients, while manual searches run when started from the console. Audio that
exceeds Sarvam's 30-second synchronous limit is sent through Sarvam's Batch API.
Sanity-check that scan runs are landing in the DB:

```sql
select id, trigger_type, status, started_at, finished_at
from scan_runs
order by started_at desc
limit 5;
```

A one-off run (useful on first boot, and for the historical backlog):

```bash
cd /opt/apfilter
sudo -u rie LOG_FILE_PATH=/var/log/rie/harvest.log npm run harvest -- --analyze
```

The worker is enabled to start on boot, so it survives reboots automatically.

---

## 8. Logging, rotation and error tracking

Three complementary sinks:

**a) journald (stdout/stderr)** — the unit uses `StandardOutput=journal`.

```bash
journalctl -u acharya-rie-worker -f            # live tail
journalctl -u acharya-rie-worker -n 200        # last 200 lines
journalctl -u acharya-rie-worker --since "1 hour ago"
```

Cap journald disk use in `/etc/systemd/journald.conf` (`SystemMaxUse=500M`) and
`sudo systemctl restart systemd-journald`.

**b) Rotating JSONL file** — set `LOG_FILE_PATH` and the app tee-writes every
record to it, rotating when it exceeds `LOG_FILE_MAX_BYTES`, keeping
`LOG_FILE_MAX_FILES` copies (e.g. `worker.log`, `worker.log.1`, …).

```bash
tail -f /var/log/rie/worker.log | jq -c '{level,module,message}'
grep '"level":"error"' /var/log/rie/worker.log
```

On serverless (Vercel) there is no writable disk, so leave `LOG_FILE_PATH` unset
there — the sink is a no-op and everything goes to the platform's log stream.

**c) Sentry** — set `SENTRY_DSN` (and optionally `SENTRY_RELEASE`) and error
events are captured automatically:

- the worker reports cycle failures and startup crashes with full stack traces,
- every logger `.error(...)` record (in the worker **and** in the console's
  server routes) is forwarded as a tagged Sentry message,
- Sentry self-initializes on the first error using the Node runtime only, so it
  stays out of the browser/edge bundles.

`GET /api/health` reports `sentryConfigured: true` once the DSN is picked up.

---

## 9. Host the console

**Recommended — Vercel + Cloudflare DNS:**

1. Push the repo to Git, then "Import Project" in Vercel.
2. Add the same env vars (Supabase, providers, `CRON_SECRET`, `SENTRY_DSN`,
   `NEXT_PUBLIC_*`). **Do not** set `LOG_FILE_PATH` on Vercel.
3. `vercel.json` already registers a daily cron hitting `/api/cron/monitor`,
   authenticated with the `CRON_SECRET` bearer token. With the VM worker also
   running you can keep it as a lightweight safety net or remove it — the lease
   makes overlap safe.
4. In Cloudflare, add a `CNAME` for your domain pointing at Vercel and enable
   the orange-cloud proxy for TLS/CDN.

**Alternative — GCP Cloud Run:** containerize the Next app with `output:
"standalone"`, deploy to Cloud Run (`--min-instances=0`), and drive the cron
with Cloud Scheduler hitting `/api/cron/monitor`. More setup than Vercel; only
worth it if you want everything inside one GCP project.

---

## 10. Monitoring and alerts

- **New adverse videos:** set `ALERT_WEBHOOK_URL` — the worker posts to it when
  a newly-analyzed video is flagged adverse.
- **Uptime:** add a GCP/UptimeRobot check against your console's `/api/health`
  (expect HTTP 200).
- **Stale cycles:** alert if no fresh `scan_runs` row in the last ~2× your
  `SCAN_INTERVAL_MINUTES`:

  ```sql
  select count(*) from scan_runs where started_at > now() - interval '90 minutes';
  ```

- **Process liveness:** Cloudflare/GCP can't see the private VM directly; rely
  on systemd's `Restart=always` plus the stale-cycle query above. If you want an
  external health endpoint, expose the worker's `/api/health` through a
  **Cloudflare Tunnel** rather than opening a firewall port.

---

## 11. Routine operations

```bash
# Deploy an update
cd /opt/apfilter
sudo git pull
sudo -u rie npm ci
sudo systemctl restart acharya-rie-worker

# Restart / stop
sudo systemctl restart acharya-rie-worker
sudo systemctl stop acharya-rie-worker

# Follow the unit's live log
journalctl -u acharya-rie-worker -f
```

- **Backups:** Supabase handles DB backups; `/var/lib/rie/exports` holds
  generated evidence snapshots — snapshot the disk or sync that folder
  elsewhere if you need it retained.
- **Cost:** one e2-small + 20 GB disk, plus Vercel/Supabase free tiers — well
  within typical credit budgets. Stop the VM (`gcloud compute instances stop`)
  to pause all scanning without losing config.

---

## 12. Staying safe with the APIs

Keep the worker's YouTube query volume sane: `YOUTUBE_MAX_QUERIES_PER_CYCLE`
(default 3) limits the scheduled cycle's quota spend, while the one-off
`npm run harvest` intentionally scans all queries to close the historical
backlog. Run harvest sparingly (e.g. weekly) to stay inside quota.
