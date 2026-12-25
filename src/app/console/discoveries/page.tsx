import Link from "next/link";
import { canManagePrimaryWorkspace, getApiActor } from "@/lib/api/guard";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Filter,
  Search,
} from "lucide-react";
import {
  formatSeverityTierLabel,
  SeverityTierValues,
  type SeverityTier,
} from "@/modules/classification/severity";
import type { DiscoveryStatusFilter } from "@/modules/discovery/queries";
import { resolveDiscoveryFeedFilters } from "@/modules/discovery/filter-state";
import {
  searchDiscoveries,
  type SearchMode,
} from "@/modules/discovery/search";
import {
  ContentCategorySchema,
  SourcePlatformSchema,
  type ContentCategory,
  type SourcePlatform,
} from "@/modules/providers/types";

export const dynamic = "force-dynamic";

function categoryBadgeStyle(category: ContentCategory | null): string {
  switch (category) {
    case "TROLL":
    case "PERSONAL_ATTACK":
    case "ALLEGATION":
      return "border-rose-500/40 bg-rose-500/15 text-rose-200";
    case "MEME":
    case "NEGATIVE_COMMENTARY":
    case "MISLEADING_CONTEXT":
      return "border-amber-500/40 bg-amber-500/15 text-amber-200";
    case "POSITIVE":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-200";
    default:
      return "border-slate-700 bg-slate-800 text-slate-300";
  }
}

function severityBadgeStyle(tier: SeverityTier): string {
  switch (tier) {
    case "HIGH_RISK_DEFAMATION":
      return "border-rose-500/40 bg-rose-500/15 text-rose-200";
    case "TEASING_HARASSMENT":
      return "border-amber-500/40 bg-amber-500/15 text-amber-200";
    case "CRITICAL_OPINION":
      return "border-sky-500/40 bg-sky-500/15 text-sky-200";
    default:
      return "border-slate-700 bg-slate-800 text-slate-400";
  }
}

export default async function DiscoveriesPage({
  searchParams,
}: {
  searchParams: Promise<{
    platform?: string;
    category?: string;
    severity?: string;
    status?: string;
    mode?: string;
    adverseOnly?: string;
    _adverseOnly?: string;
    includeOfficial?: string;
    q?: string;
  }>;
}) {
  const params = await searchParams;
  const actor = await getApiActor();
  const canManageWorkspace = actor
    ? await canManagePrimaryWorkspace(actor)
    : false;
  const platform: SourcePlatform | "all" =
    params.platform && SourcePlatformSchema.safeParse(params.platform).success
      ? (params.platform as SourcePlatform)
      : "all";
  const category: ContentCategory | "all" =
    params.category && ContentCategorySchema.safeParse(params.category).success
      ? ContentCategorySchema.parse(params.category)
      : "all";
  const validSeverities = new Set<string>([
    "all",
    "high_and_teasing",
    "high_risk_and_criticism",
    ...SeverityTierValues,
  ]);
  const validStatuses = new Set<string>(["all", "analyzed", "pending", "failed"]);
  const status: DiscoveryStatusFilter =
    params.status && validStatuses.has(params.status)
      ? (params.status as DiscoveryStatusFilter)
      : "all";
  // Default Intelligence Feed to actionable defamation + critical commentary,
  // hiding normal/unrelated videos even when searching by keyword or platform.
  const { severity, adverseOnly, aboutTargetOnly } = resolveDiscoveryFeedFilters({
    status,
    requestedSeverity: params.severity,
    category,
    adverseOnlyValue: params.adverseOnly,
    uncheckedAdverseOnlyValue: params._adverseOnly,
    validSeverities,
  });
  const mode: SearchMode =
    params.mode === "semantic" || params.mode === "hybrid" ? params.mode : "keyword";
  const includeOfficial = params.includeOfficial === "true";
  const query = params.q?.trim() ?? "";

  const { items, error } = await searchDiscoveries({
    mode,
    platform,
    category,
    severity,
    status,
    excludeOfficial: !includeOfficial,
    adverseOnly,
    aboutTargetOnly,
    excludeDismissed: adverseOnly,
    query: query || undefined,
    limit: 500,
  });

  const exportQuery = new URLSearchParams();
  if (platform !== "all") exportQuery.set("platform", platform);
  if (category !== "all") exportQuery.set("category", category);
  if (severity !== "all") exportQuery.set("severity", severity);
  if (status !== "all") exportQuery.set("status", status);
  if (includeOfficial) exportQuery.set("includeOfficial", "true");
  exportQuery.set("mode", mode);
  if (adverseOnly) exportQuery.set("adverseOnly", "true");
  if (query) exportQuery.set("q", query);
  const exportQuerySuffix = exportQuery.toString()
    ? `&${exportQuery.toString()}`
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
            Intelligence Feed
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-white">
            Discovered & Classified Videos
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Filter YouTube and Meta Instagram content by troll, meme, personal attack, or criticism categories and export verifiable reports.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/export?format=orm${exportQuerySuffix}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
          >
            <Download className="h-3.5 w-3.5" />
            Tracking Report (.xlsx)
          </a>
          <a
            href={`/api/export?format=csv${exportQuerySuffix}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
          <a
            href={`/api/export?format=xlsx${exportQuerySuffix}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Download className="h-3.5 w-3.5" />
            Export XLSX
          </a>
        </div>
      </div>

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        <div className="min-w-[200px] flex-1">
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            Keyword Search
          </label>
          <input
            type="text"
            name="q"
            defaultValue={query}
            placeholder="Search title, channel, or AI summary..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            Search Mode
          </label>
          <select
            name="mode"
            defaultValue={mode}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="keyword">Keyword</option>
            <option value="hybrid">Hybrid (Full-Text + Semantic)</option>
            <option value="semantic">Semantic Meaning (pgvector)</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            Triage Severity
          </label>
          <select
            name="severity"
            defaultValue={severity}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="high_risk_and_criticism">Defamation &amp; Critical Commentary (Default)</option>
            <option value="HIGH_RISK_DEFAMATION">High Risk Defamation (Attack / Allegation / Misleading)</option>
            <option value="CRITICAL_OPINION">Critical Commentary</option>
            <option value="high_and_teasing">Defamation + Serious Trolls / Memes</option>
            <option value="TEASING_HARASSMENT">Serious Trolls / Memes</option>
            <option value="all">All Videos (incl. Neutral, Positive &amp; Pending)</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            Platform
          </label>
          <select
            name="platform"
            defaultValue={platform}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">All Platforms</option>
            <option value="youtube">YouTube</option>
            <option value="instagram">Instagram</option>
            <option value="facebook">Facebook</option>
            <option value="manual">Manual URL</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            Category
          </label>
          <select
            name="category"
            defaultValue={category}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">All Categories</option>
            {ContentCategorySchema.options.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            Status
          </label>
          <select
            name="status"
            defaultValue={status}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="analyzed">Analyzed</option>
            <option value="pending">Unanalyzed / Pending</option>
            <option value="failed">Failed</option>
          </select>
        </div>

        <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200">
          <input type="hidden" name="_adverseOnly" value="false" />
          <input
            type="checkbox"
            name="adverseOnly"
            value="true"
            defaultChecked={adverseOnly}
            className="rounded border-slate-600 bg-slate-900"
          />
          Adverse Only (exclude Neutral / Positive)
        </label>

        <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-400">
          <input
            type="checkbox"
            name="includeOfficial"
            value="true"
            defaultChecked={includeOfficial}
            className="rounded border-slate-600 bg-slate-900"
          />
          Include Official Channels
        </label>

        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-700"
        >
          <Filter className="h-3.5 w-3.5" />
          Apply Filters
        </button>
      </form>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">Unable to query discoveries</p>
            <p className="mt-0.5 text-xs text-amber-200/80">{error}</p>
          </div>
        </div>
      )}

      {!error && items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <Search className="mx-auto h-8 w-8 text-slate-500" />
          <h2 className="mt-3 text-sm font-semibold text-white">
            No matching videos found
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            {canManageWorkspace ? (
              <>
                Start a scan from <Link href="/console/scans/new" className="text-sky-400 hover:text-sky-300">New scan</Link>, or submit a direct URL from <Link href="/console/agents" className="text-sky-400 hover:text-sky-300">Agents</Link>. You can also adjust the active filters above.
              </>
            ) : (
              <>You can adjust the active filters or check the <Link href="/console/alerts" className="text-sky-400 hover:text-sky-300">Alerts inbox</Link> for findings that need review.</>
            )}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Platform</th>
                <th className="px-4 py-3 font-medium">Classification</th>
                <th className="px-4 py-3 font-medium">Video & Summary</th>
                <th className="px-4 py-3 font-medium">Channel</th>
                <th className="px-4 py-3 font-medium">Status / Review</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map(
                ({
                  video,
                  latestAnalysis,
                  effectiveCategory,
                  severityTier,
                  similarityScore,
                  evidence,
                  latestReview,
                }) => (
                  <tr key={video.id} className="align-top">
                    <td className="px-4 py-3 font-mono text-slate-300">
                      <div>{video.platform}</div>
                      {video.is_short && (
                        <span className="mt-1 inline-block rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                          short/reel
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {latestAnalysis ? (
                        <div className="space-y-1">
                          <span
                            className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${categoryBadgeStyle(
                              effectiveCategory === "UNANALYZED"
                                ? null
                                : effectiveCategory,
                            )}`}
                          >
                            {effectiveCategory}
                          </span>
                          <div>
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[10px] ${severityBadgeStyle(
                                severityTier,
                              )}`}
                            >
                              {formatSeverityTierLabel(severityTier)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Target:{" "}
                            {latestAnalysis.is_about_target ? "Match" : "Unrelated"} (
                            {Math.round(latestAnalysis.category_confidence * 100)}%)
                          </div>
                          {typeof similarityScore === "number" && (
                            <div className="text-[10px] text-sky-400">
                              Semantic match: {Math.round(similarityScore * 100)}%
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
                          UNANALYZED
                        </span>
                      )}
                    </td>
                  <td className="max-w-md px-4 py-3">
                    <Link
                      href={`/console/discoveries/${video.id}`}
                      className="font-medium text-white hover:text-sky-300"
                    >
                      {video.title || video.platform_video_id}
                    </Link>
                    {latestAnalysis?.summary && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                        {latestAnalysis.summary}
                      </p>
                    )}
                    {evidence.length > 0 && (
                      <div className="mt-1 text-[10px] text-sky-400">
                        {evidence.length} evidence reference(s)
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {video.channel_name ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-mono text-slate-300">
                      {video.ingestion_status}
                    </div>
                    {latestReview && (
                      <div className="mt-1 text-[11px] text-emerald-300">
                        {latestReview.decision}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-1.5">
                      <Link
                        href={`/console/discoveries/${video.id}`}
                        className="text-sky-400 hover:text-sky-300"
                      >
                        Inspect →
                      </Link>
                      <a
                        href={video.canonical_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200"
                      >
                        Source
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
