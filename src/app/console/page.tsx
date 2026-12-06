import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileSpreadsheet,
  Search,
  Target,
  XCircle,
} from "lucide-react";
import { ScanAndIntakePanel } from "@/components/console/ScanAndIntakePanel";
import { getEnvironmentStatus } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import { createDefaultProviderRegistry } from "@/modules/providers";
import { getActiveTargetWorkspace } from "@/modules/targets/service";

export const dynamic = "force-dynamic";

function StatusBadge({
  ready,
  label,
}: {
  ready: boolean;
  label: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
        ready
          ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border border-slate-700 bg-slate-800/80 text-slate-400"
      }`}
    >
      {ready ? (
        <CheckCircle2 className="h-3 w-3 text-emerald-400" />
      ) : (
        <XCircle className="h-3 w-3 text-slate-500" />
      )}
      {label}
    </span>
  );
}

export default async function ConsoleOverviewPage() {
  const envStatus = getEnvironmentStatus();
  const registry = createDefaultProviderRegistry();
  const providerHealth = await registry.checkAllHealth();
  const workspace = await getActiveTargetWorkspace();

  const supabase = await createServerSupabaseClient();

  const [videosResult, scansResult, analysesResult, adverseResult, reportsResult] =
    await Promise.all([
      supabase
        .from("discovered_videos")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("scan_runs")
        .select("id, platform, status, videos_discovered, videos_analyzed, created_at")
        .order("created_at", { ascending: false })
        .limit(5),
      supabase.from("analyses").select("id", { count: "exact", head: true }),
      supabase
        .from("analyses")
        .select("id", { count: "exact", head: true })
        .eq("is_about_target", true)
        .in("category", [...ADVERSE_CATEGORIES]),
      supabase
        .from("monitoring_reports")
        .select("id, total_videos, adverse_videos, csv_storage_path, xlsx_storage_path, created_at")
        .order("created_at", { ascending: false })
        .limit(8),
    ]);

  const dbError =
    videosResult.error?.message ??
    scansResult.error?.message ??
    analysesResult.error?.message ??
    adverseResult.error?.message ??
    reportsResult.error?.message ??
    null;

  const recentScans = scansResult.data ?? [];
  const recentReports = reportsResult.data ?? [];

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
            Reputation Intelligence Engine
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-white">
            Operations Console
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Discover YouTube & Meta Instagram videos, filter trolls, memes, and negative material, and export verifiable evidence.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/console/discoveries?adverseOnly=true"
            className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
          >
            View Flagged Trolls & Memes
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/console/target"
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Target className="h-4 w-4" />
            Configure Target Profile
          </Link>
        </div>
      </div>

      {dbError && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">
              Database schema check returned an error
            </p>
            <p className="mt-0.5 text-xs text-amber-200/80">
              {dbError} — Apply the migrations in <code className="font-mono">supabase/migrations/</code> before running scans.
            </p>
          </div>
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="text-xs font-medium text-slate-400">Active Target</div>
          <div className="mt-2 text-lg font-semibold text-white">
            {workspace.target?.primaryName ?? "Not seeded"}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {workspace.queries.filter((q) => q.isEnabled).length} enabled search queries
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="text-xs font-medium text-slate-400">Discovered Videos</div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {videosResult.count ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            YouTube, Instagram & manual intake
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="text-xs font-medium text-slate-400">Analyzed Videos</div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {analysesResult.count ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Target resolution & classification completed
          </div>
        </div>

        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5">
          <div className="text-xs font-medium text-rose-200">
            Flagged Adverse / Trolls / Memes
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {adverseResult.count ?? 0}
          </div>
          <div className="mt-1 text-xs text-rose-200/80">
            <Link href="/console/discoveries?adverseOnly=true" className="underline">
              Filter & export flagged videos
            </Link>
          </div>
        </div>
      </section>

      {workspace.target && (
        <ScanAndIntakePanel
          targetId={workspace.target.id}
          targetName={workspace.target.primaryName}
          youtubeReady={envStatus.youtubeConfigured}
          metaReady={envStatus.metaConfigured}
          aiClassifierReady={
            envStatus.sarvamConfigured ||
            envStatus.openaiConfigured ||
            envStatus.geminiConfigured
          }
        />
      )}

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Database className="h-4 w-4 text-sky-400" />
            Environment & Credential Readiness
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Live server-side validation of configured environment variables. No secrets are exposed to the client.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <StatusBadge
              ready={envStatus.supabasePublicConfigured}
              label="Supabase Public"
            />
            <StatusBadge
              ready={envStatus.supabaseAdminConfigured}
              label="Supabase Service Role"
            />
            <StatusBadge
              ready={envStatus.youtubeConfigured}
              label="YouTube Data API"
            />
            <StatusBadge ready={envStatus.openaiConfigured} label="OpenAI API" />
            <StatusBadge ready={envStatus.sarvamConfigured} label="Sarvam AI" />
            <StatusBadge ready={envStatus.geminiConfigured} label="Gemini API" />
            <StatusBadge ready={envStatus.metaConfigured} label="Meta / Instagram" />
            <StatusBadge
              ready={envStatus.googleSyncConfigured}
              label="Google Drive / Sheets"
            />
            <StatusBadge ready={envStatus.cronSecretConfigured} label="Cron Secret" />
            <StatusBadge ready={envStatus.sentryConfigured} label="Sentry" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Cpu className="h-4 w-4 text-sky-400" />
            Registered Pipeline Providers
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Live readiness of each modular provider adapter.
          </p>

          <dl className="mt-4 space-y-2 text-xs">
            {Object.entries(providerHealth).map(([capability, items]) => (
              <div
                key={capability}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <dt className="font-medium capitalize text-slate-300">
                  {capability}
                </dt>
                <dd className="flex flex-wrap gap-1.5">
                  {items.map((item) => (
                    <StatusBadge
                      key={item.providerName}
                      ready={item.ready}
                      label={item.providerName}
                    />
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Search className="h-4 w-4 text-sky-400" />
            Recent Scan Runs
          </div>
          <Link
            href="/console/discoveries"
            className="text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            View all discoveries →
          </Link>
        </div>

        {recentScans.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
            No scan runs recorded yet. Use the controls above to run a YouTube or Instagram discovery scan.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-4 font-medium">Platform</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Discovered</th>
                  <th className="py-2 pr-4 font-medium">Analyzed</th>
                  <th className="py-2 font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {recentScans.map((scan) => (
                  <tr key={scan.id}>
                    <td className="py-2.5 pr-4 font-mono text-slate-200">
                      {scan.platform}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-slate-300">
                      {scan.status}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-300">
                      {scan.videos_discovered}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-300">
                      {scan.videos_analyzed}
                    </td>
                    <td className="py-2.5 text-slate-400">
                      {new Date(scan.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileSpreadsheet className="h-4 w-4 text-sky-400" />
              Automated 24/7 CSV &amp; Excel Snapshots
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Persisted flagged-video snapshots generated automatically by the monitoring worker or cron endpoint.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href="/api/export?format=orm"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              <Download className="h-3.5 w-3.5" />
              ORM Tracker (.xlsx)
            </a>
            <a
              href="/api/export?format=csv&adverseOnly=true"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Live Flagged CSV
            </a>
            <a
              href="/api/export?format=xlsx&adverseOnly=true"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
            >
              <Download className="h-3.5 w-3.5" />
              Live Flagged XLSX
            </a>
          </div>
        </div>

        {recentReports.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
            No automated snapshots saved yet. Click &ldquo;Run Full 24/7 Cycle Now&rdquo; above or start <code className="font-mono">npm run worker</code>.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-4 font-medium">Generated</th>
                  <th className="py-2 pr-4 font-medium">Flagged Videos</th>
                  <th className="py-2 pr-4 font-medium">Total Videos</th>
                  <th className="py-2 font-medium">Downloads</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {recentReports.map((report) => (
                  <tr key={report.id}>
                    <td className="py-2.5 pr-4 text-slate-300">
                      {new Date(report.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-semibold text-rose-300">
                      {report.adverse_videos}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-300">
                      {report.total_videos}
                    </td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap gap-2">
                        {report.csv_storage_path && (
                          <a
                            href={`/api/monitoring/reports/${report.id}/download?format=csv`}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                          >
                            <Download className="h-3 w-3" />
                            CSV
                          </a>
                        )}
                        {report.xlsx_storage_path && (
                          <a
                            href={`/api/monitoring/reports/${report.id}/download?format=xlsx`}
                            className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25"
                          >
                            <Download className="h-3 w-3" />
                            XLSX
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
