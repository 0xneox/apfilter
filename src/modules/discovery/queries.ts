import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import {
  computeSeverityTier,
  matchesSeverityFilter,
  type SeverityFilter,
  type SeverityTier,
} from "@/modules/classification/severity";
import {
  buildAccountLink,
  formatAiDetectionLabel,
  type ExportIntelligenceRow,
} from "@/modules/export/formatter";
import { INITIAL_TARGET_SLUG } from "@/modules/targets/defaults";
import { isOfficialChannelForTarget } from "@/modules/targets/official-channels";

import type { ContentCategory, SourcePlatform } from "@/modules/providers/types";

export type DiscoveryStatusFilter = "all" | "analyzed" | "pending" | "failed";

export interface DiscoveryFilterOptions {
  targetId?: string;
  videoIds?: string[];
  /** Scope to the items linked to a Search config (Sprint 3 mid-scan report). */
  searchId?: string;
  platform?: SourcePlatform | "all";
  category?: ContentCategory | "all";
  severity?: SeverityFilter;
  status?: DiscoveryStatusFilter;
  excludeOfficial?: boolean;
  adverseOnly?: boolean;
  aboutTargetOnly?: boolean;
  excludeDismissed?: boolean;
  query?: string;
  limit?: number;
}

type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type AnalysisRow = Database["public"]["Tables"]["analyses"]["Row"];
type EvidenceRow = Database["public"]["Tables"]["evidence"]["Row"];
type ClaimRow = Database["public"]["Tables"]["claims"]["Row"];
type ReviewRow = Database["public"]["Tables"]["review_actions"]["Row"];

export interface EnrichedDiscoveryItem {
  video: VideoRow;
  latestAnalysis: AnalysisRow | null;
  effectiveCategory: ContentCategory | "UNANALYZED";
  severityTier: SeverityTier;
  similarityScore?: number | null;
  evidence: EvidenceRow[];
  claims: ClaimRow[];
  latestReview: ReviewRow | null;
}

const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

function formatTimestampMs(ms: number | null): string {
  if (ms === null || ms < 0) return "N/A";
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function metadataRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function metadataCount(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function filterAndEnrichDiscoveries(options: {
  videos: VideoRow[];
  analyses: AnalysisRow[];
  evidence: EvidenceRow[];
  claims: ClaimRow[];
  reviews: ReviewRow[];
  matchStatusesByVideo?: ReadonlyMap<string, readonly string[]>;
  filters: DiscoveryFilterOptions;
  officialChannelTargetIds?: ReadonlySet<string>;
}): EnrichedDiscoveryItem[] {
  const latestAnalysisByVideo = new Map<string, AnalysisRow>();
  for (const row of options.analyses) {
    const existing = latestAnalysisByVideo.get(row.video_id);
    if (!existing || row.created_at > existing.created_at) {
      latestAnalysisByVideo.set(row.video_id, row);
    }
  }

  const evidenceByVideo = new Map<string, EvidenceRow[]>();
  for (const row of options.evidence) {
    const existing = evidenceByVideo.get(row.video_id) ?? [];
    existing.push(row);
    evidenceByVideo.set(row.video_id, existing);
  }

  const claimsByVideo = new Map<string, ClaimRow[]>();
  for (const row of options.claims) {
    const existing = claimsByVideo.get(row.video_id) ?? [];
    existing.push(row);
    claimsByVideo.set(row.video_id, existing);
  }

  const latestReviewByVideo = new Map<string, ReviewRow>();
  for (const row of options.reviews) {
    const existing = latestReviewByVideo.get(row.video_id);
    if (!existing || row.created_at > existing.created_at) {
      latestReviewByVideo.set(row.video_id, row);
    }
  }

  const normalizedSearch = options.filters.query?.trim().toLowerCase() ?? "";
  const items: EnrichedDiscoveryItem[] = [];

  for (const video of options.videos) {
    if (options.filters.targetId && video.target_id !== options.filters.targetId) {
      continue;
    }
    if (
      options.filters.platform &&
      options.filters.platform !== "all" &&
      video.platform !== options.filters.platform
    ) {
      continue;
    }

    if (
      options.filters.excludeOfficial &&
      options.officialChannelTargetIds?.has(video.target_id)
    ) {
      const rawMeta =
        video.raw_metadata && typeof video.raw_metadata === "object"
          ? (video.raw_metadata as { channelHandle?: string | null })
          : null;
      if (
        isOfficialChannelForTarget(INITIAL_TARGET_SLUG, {
          channelId: video.channel_id,
          channelName: video.channel_name,
          channelHandle: rawMeta?.channelHandle ?? null,
        })
      ) {
        continue;
      }
    }

    const latestAnalysis = latestAnalysisByVideo.get(video.id) ?? null;
    const latestReview = latestReviewByVideo.get(video.id) ?? null;

    if (options.filters.status && options.filters.status !== "all") {
      if (options.filters.status === "analyzed" && video.ingestion_status !== "analyzed") {
        continue;
      }
      if (
        options.filters.status === "pending" &&
        !["discovered", "extracting", "extracted", "analyzing"].includes(
          video.ingestion_status,
        )
      ) {
        continue;
      }
      if (options.filters.status === "failed" && video.ingestion_status !== "failed") {
        continue;
      }
    }

    const effectiveCategory: ContentCategory | "UNANALYZED" =
      latestReview?.override_category ?? latestAnalysis?.category ?? "UNANALYZED";
    const severityTier = computeSeverityTier(effectiveCategory);

    if (options.filters.adverseOnly) {
      if (effectiveCategory === "UNANALYZED" || !ADVERSE_SET.has(effectiveCategory)) {
        continue;
      }
    }

    if (options.filters.category && options.filters.category !== "all") {
      if (effectiveCategory !== options.filters.category) {
        continue;
      }
    }

    if (!matchesSeverityFilter(severityTier, options.filters.severity)) {
      continue;
    }

    if (options.filters.aboutTargetOnly) {
      if (!latestAnalysis || !latestAnalysis.is_about_target) {
        continue;
      }
    }

    if (options.filters.excludeDismissed) {
      const matchStatuses = options.matchStatusesByVideo?.get(video.id) ?? [];
      const allMatchesDismissed = matchStatuses.length > 0 &&
        matchStatuses.every((status) => status === "dismissed");
      if (
        allMatchesDismissed ||
        (matchStatuses.length === 0 && latestReview?.decision === "DISMISSED")
      ) {
        continue;
      }
    }

    if (normalizedSearch) {
      const haystack = [
        video.title,
        video.description,
        video.channel_name ?? "",
        latestAnalysis?.summary ?? "",
        latestAnalysis?.reasoning ?? "",
      ]
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(normalizedSearch)) {
        continue;
      }
    }

    items.push({
      video,
      latestAnalysis,
      effectiveCategory,
      severityTier,
      evidence: evidenceByVideo.get(video.id) ?? [],
      claims: claimsByVideo.get(video.id) ?? [],
      latestReview,
    });
  }

  const limit = options.filters.limit ?? 100;
  return items.slice(0, limit);
}

async function fetchInChunks<T>(
  ids: string[],
  fetcher: (chunk: string[]) => Promise<T[]>,
  chunkSize = 200,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const results: T[] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const chunkRows = await fetcher(chunk);
    results.push(...chunkRows);
  }
  return results;
}

export async function queryFilteredDiscoveries(
  options: DiscoveryFilterOptions = {},
  client?: SupabaseClient<Database>,
): Promise<{ items: EnrichedDiscoveryItem[]; error: string | null }> {
  const supabase = client ?? (await createServerSupabaseClient());

  // Sprint 3: scope to a Search's linked items so a mid-scan report only shows
  // what that search has found (via the content_item_search link table).
  if (options.searchId && !options.videoIds) {
    const { data: links, error: linkError } = await supabase
      .from("content_item_search")
      .select("content_item_id")
      .eq("search_id", options.searchId);
    if (linkError) return { items: [], error: linkError.message };
    options.videoIds = (links ?? []).map((row) => row.content_item_id);
  }

  const limit = options.limit ?? 100;
  const requiresAnalysisMatch =
    !options.videoIds &&
    (Boolean(options.adverseOnly) ||
      Boolean(options.aboutTargetOnly) ||
      (Boolean(options.category) && options.category !== "all") ||
      (Boolean(options.severity) && options.severity !== "all"));

  let videos: VideoRow[] = [];

  if (options.videoIds) {
    if (options.videoIds.length === 0) {
      return { items: [], error: null };
    }
    videos = await fetchInChunks<VideoRow>(options.videoIds, async (chunk) => {
      let q = supabase.from("discovered_videos").select("*").in("id", chunk);
      if (options.targetId) {
        q = q.eq("target_id", options.targetId);
      }
      if (options.platform && options.platform !== "all") {
        q = q.eq("platform", options.platform);
      }
      const { data } = await q;
      return data ?? [];
    });
  } else if (requiresAnalysisMatch) {
    // Query analyses directly so large volumes of neutral/unanalyzed videos never truncate flagged exports.
    let analysisQuery = supabase
      .from("analyses")
      .select("video_id, category, is_about_target, created_at")
      .order("created_at", { ascending: false })
      .limit(Math.max(limit * 4, 2000));

    if (options.targetId) {
      analysisQuery = analysisQuery.eq("target_id", options.targetId);
    }
    if (options.aboutTargetOnly) {
      analysisQuery = analysisQuery.eq("is_about_target", true);
    }
    if (options.category && options.category !== "all") {
      analysisQuery = analysisQuery.eq("category", options.category);
    } else if (
      options.adverseOnly ||
      (options.severity && options.severity !== "all" && options.severity !== "NON_ADVERSE")
    ) {
      analysisQuery = analysisQuery.in("category", [...ADVERSE_CATEGORIES]);
    }

    const { data: matchedAnalyses, error: analysesErr } = await analysisQuery;
    if (analysesErr) {
      return { items: [], error: analysesErr.message };
    }

    // Also include videos whose human review override_category matches the requested filter.
    let overrideVideoIds: string[] = [];
    if (options.category && options.category !== "all") {
      const { data: overrideRows } = await supabase
        .from("review_actions")
        .select("video_id")
        .eq("override_category", options.category)
        .limit(500);
      overrideVideoIds = (overrideRows ?? []).map((r) => r.video_id);
    } else if (
      options.adverseOnly ||
      (options.severity && options.severity !== "all" && options.severity !== "NON_ADVERSE")
    ) {
      const { data: overrideRows } = await supabase
        .from("review_actions")
        .select("video_id")
        .in("override_category", [...ADVERSE_CATEGORIES])
        .limit(500);
      overrideVideoIds = (overrideRows ?? []).map((r) => r.video_id);
    }

    const candidateVideoIds = Array.from(
      new Set([
        ...(matchedAnalyses ?? []).map((row) => row.video_id),
        ...overrideVideoIds,
      ]),
    );

    if (candidateVideoIds.length === 0) {
      return { items: [], error: null };
    }

    videos = await fetchInChunks<VideoRow>(candidateVideoIds, async (chunk) => {
      let q = supabase.from("discovered_videos").select("*").in("id", chunk);
      if (options.platform && options.platform !== "all") {
        q = q.eq("platform", options.platform);
      }
      const { data } = await q;
      return data ?? [];
    });

    videos.sort((a, b) => b.discovered_at.localeCompare(a.discovered_at));
  } else {
    let videoQuery = supabase
      .from("discovered_videos")
      .select("*")
      .order("discovered_at", { ascending: false })
      .limit(limit);

    if (options.targetId) {
      videoQuery = videoQuery.eq("target_id", options.targetId);
    }
    if (options.platform && options.platform !== "all") {
      videoQuery = videoQuery.eq("platform", options.platform);
    }
    if (options.status === "analyzed") {
      videoQuery = videoQuery.eq("ingestion_status", "analyzed");
    } else if (options.status === "pending") {
      videoQuery = videoQuery.in("ingestion_status", [
        "discovered",
        "extracting",
        "extracted",
        "analyzing",
      ]);
    } else if (options.status === "failed") {
      videoQuery = videoQuery.eq("ingestion_status", "failed");
    }

    const { data, error: videoError } = await videoQuery;
    if (videoError) {
      return { items: [], error: videoError.message };
    }
    videos = data ?? [];
  }

  if (videos.length === 0) {
    return { items: [], error: null };
  }

  const officialChannelTargetIds = new Set<string>();
  if (options.excludeOfficial) {
    const targetIds = Array.from(new Set(videos.map((video) => video.target_id)));
    const { data: targets, error: targetError } = await supabase
      .from("targets")
      .select("id, slug")
      .in("id", targetIds);
    if (targetError) return { items: [], error: targetError.message };
    for (const target of targets ?? []) {
      if (target.slug === INITIAL_TARGET_SLUG) officialChannelTargetIds.add(target.id);
    }
  }

  const videoIds = videos.map((v) => v.id);

  const [analyses, evidence, claims, reviews] = await Promise.all([
    fetchInChunks<AnalysisRow>(videoIds, async (chunk) => {
      const { data } = await supabase
        .from("analyses")
        .select("*")
        .in("video_id", chunk)
        .order("created_at", { ascending: false });
      return data ?? [];
    }),
    fetchInChunks<EvidenceRow>(videoIds, async (chunk) => {
      const { data } = await supabase
        .from("evidence")
        .select("*")
        .in("video_id", chunk)
        .order("timestamp_start_ms", { ascending: true });
      return data ?? [];
    }),
    fetchInChunks<ClaimRow>(videoIds, async (chunk) => {
      const { data } = await supabase.from("claims").select("*").in("video_id", chunk);
      return data ?? [];
    }),
    fetchInChunks<ReviewRow>(videoIds, async (chunk) => {
      const { data } = await supabase
        .from("review_actions")
        .select("*")
        .in("video_id", chunk)
        .order("created_at", { ascending: false });
      return data ?? [];
    }),
  ]);
  const matchRows: Array<{ content_item_id: string; status: string }> = [];
  for (let offset = 0; offset < videoIds.length; offset += 200) {
    const { data, error } = await supabase
      .from("match")
      .select("content_item_id, status")
      .in("content_item_id", videoIds.slice(offset, offset + 200));
    if (error) return { items: [], error: error.message };
    matchRows.push(...(data ?? []));
  }
  const matchStatusesByVideo = new Map<string, string[]>();
  for (const match of matchRows) {
    const statuses = matchStatusesByVideo.get(match.content_item_id) ?? [];
    statuses.push(match.status);
    matchStatusesByVideo.set(match.content_item_id, statuses);
  }

  const items = filterAndEnrichDiscoveries({
    videos,
    analyses,
    evidence,
    claims,
    reviews,
    matchStatusesByVideo,
    filters: options,
    officialChannelTargetIds,
  });

  return { items, error: null };
}

export function mapToExportRows(
  items: EnrichedDiscoveryItem[],
): ExportIntelligenceRow[] {
  return items.map(
    ({
      video,
      latestAnalysis,
      effectiveCategory,
      severityTier,
      evidence,
      claims,
      latestReview,
    }) => {
      const evidenceSummary = evidence
        .map(
          (ev) =>
            `[${ev.evidence_type} @ ${formatTimestampMs(ev.timestamp_start_ms)}] ${ev.excerpt}`,
        )
        .join(" | ");

      const claimsSummary = claims
        .map((c) => `[${c.verification_status}] ${c.claim_text}`)
        .join(" | ");

      const metadata = metadataRecord(video.raw_metadata);
      const statistics = metadataRecord(metadata?.statistics);
      return {
        videoId: video.id,
        platform: video.platform,
        platformVideoId: video.platform_video_id,
        title: video.title,
        channelName: video.channel_name ?? "",
        originalUrl: video.canonical_url,
        accessMethod: video.access_method,
        ingestionStatus: video.ingestion_status,
        liveStatus: video.live_status,
        publishedAt: video.published_at ?? "",
        views: video.platform === "youtube" ? metadataCount(statistics?.viewCount) : null,
        comments: video.platform === "youtube" ? metadataCount(statistics?.commentCount) : null,
        channelCountry:
          video.platform === "youtube" && typeof metadata?.channelCountry === "string"
            ? metadata.channelCountry
            : "",
        discoveredAt: video.discovered_at,
        matchConfidence: null,
        isAboutTarget: latestAnalysis ? latestAnalysis.is_about_target : null,
        identityConfidence: latestAnalysis ? latestAnalysis.identity_confidence : null,
        category: effectiveCategory,
        severityTier,
        categoryConfidence: latestAnalysis ? latestAnalysis.category_confidence : null,
        aiSummary: latestAnalysis?.summary ?? "",
        reasoning: latestAnalysis?.reasoning ?? "",
        evidenceSummary,
        claimsSummary,
        decisionMaker: latestReview?.reviewer_id ?? "",
        decisionAt: latestReview?.created_at ?? "",
        accountLink: buildAccountLink(video),
        evidencePackLink: "",
        screenshotStatus: "Not available in discovery view",
        evidenceHashes: "",
        latestReviewDecision: latestReview
          ? latestReview.override_category
            ? `${latestReview.decision} (${latestReview.override_category})`
            : latestReview.decision
          : "",
        aiDetection: formatAiDetectionLabel(latestAnalysis),
      };
    },
  );
}

