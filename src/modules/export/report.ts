import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { Database, Json } from "@/lib/supabase/types";
import { ContentCategorySchema } from "@/modules/providers/types";
import {
  buildAccountLink,
  buildCsvString,
  buildXlsxBuffer,
  formatAiDetectionLabel,
  type ExportScreenshotAttachment,
  type ExportIntelligenceRow,
  validExportColumns,
} from "./formatter";
import { ExportFiltersSchema } from "./schema";

export const REPORT_BUCKET = "video-artifacts";

const logger = createLogger("period-report");

type MatchRow = Database["public"]["Tables"]["match"]["Row"];
type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type SearchRow = Database["public"]["Tables"]["search"]["Row"];
type ReportRow = Database["public"]["Tables"]["period_report"]["Row"];
type AnalysisRow = Database["public"]["Tables"]["analyses"]["Row"];
type DecisionRow = Pick<
  Database["public"]["Tables"]["match_decision"]["Row"],
  "match_id" | "decision" | "created_at"
>;
type DecisionDetailRow = DecisionRow & Pick<
  Database["public"]["Tables"]["match_decision"]["Row"],
  "actor_id" | "reason"
>;
type EvidencePackRow = Database["public"]["Tables"]["evidence_pack"]["Row"];
type EvidenceFileRow = Database["public"]["Tables"]["evidence_file"]["Row"];
type AppUserRow = Pick<Database["public"]["Tables"]["app_users"]["Row"], "id" | "full_name">;

export interface ReportGenerationResult {
  storagePath: string;
  rowCount: number;
  sha256: string;
  byteSize: number;
  format: "csv" | "xlsx";
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sha256(data: Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function nextScheduledRun(
  cadence: "daily" | "weekly",
  now: Date,
  hourUtc: number,
  weekday?: number | null,
): Date {
  const next = new Date(now);
  next.setUTCHours(hourUtc, 0, 0, 0);

  if (cadence === "daily") {
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }

  const desired = weekday ?? 1;
  const delta = (desired - next.getUTCDay() + 7) % 7;
  next.setUTCDate(next.getUTCDate() + delta);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 7);
  return next;
}

async function fetchInChunks<T>(
  ids: string[],
  fetcher: (chunk: string[]) => Promise<T[]>,
  chunkSize = 200,
): Promise<T[]> {
  const result: T[] = [];
  for (let index = 0; index < ids.length; index += chunkSize) {
    result.push(...await fetcher(ids.slice(index, index + chunkSize)));
  }
  return result;
}

async function loadConfirmedMatches(
  supabase: SupabaseClient<Database>,
  report: ReportRow,
): Promise<{
  matches: MatchRow[];
  videos: VideoRow[];
  searches: SearchRow[];
  analyses: AnalysisRow[];
  decisions: DecisionDetailRow[];
}> {
  const filtersResult = ExportFiltersSchema.safeParse(report.filters);
  if (!filtersResult.success) throw new Error("Report contains unsupported export filters.");
  const filters = filtersResult.data;
  const decisionCandidates: Array<{ match_id: string; created_at: string }> = [];
  let rangeStart = 0;
  const rangeSize = 1000;
  while (true) {
    const { data, error } = await supabase
      .from("match_decision")
      .select("match_id,created_at")
      .eq("client_id", report.client_id)
      .eq("decision", "confirmed")
      .gte("created_at", report.period_start)
      .lte("created_at", report.period_end)
      .order("created_at", { ascending: false })
      .range(rangeStart, rangeStart + rangeSize - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    decisionCandidates.push(...page);
    if (page.length < rangeSize) break;
    rangeStart += rangeSize;
  }

  const candidateMatchIds = [...new Set(decisionCandidates.map(({ match_id }) => match_id))];
  if (candidateMatchIds.length === 0) {
    return { matches: [], videos: [], searches: [], analyses: [], decisions: [] };
  }
  const latestDecisions = await fetchInChunks(candidateMatchIds, async (chunk) => {
    const rows: DecisionDetailRow[] = [];
    let pageStart = 0;
    const pageSize = 1000;
    while (true) {
      const { data, error } = await supabase
        .from("match_decision")
        .select("match_id,decision,created_at,actor_id,reason")
        .eq("client_id", report.client_id)
        .in("match_id", chunk)
        .order("created_at", { ascending: false })
        .range(pageStart, pageStart + pageSize - 1);
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if ((data ?? []).length < pageSize) break;
      pageStart += pageSize;
    }
    return rows;
  });
  const matchIds = confirmedMatchIdsForPeriod(
    latestDecisions,
    report.period_start,
    report.period_end,
  );
  if (matchIds.length === 0) {
    return { matches: [], videos: [], searches: [], analyses: [], decisions: [] };
  }
  const latestDecisionByMatch = new Map<string, DecisionDetailRow>();
  for (const decision of [...latestDecisions].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at),
  )) {
    if (!latestDecisionByMatch.has(decision.match_id)) {
      latestDecisionByMatch.set(decision.match_id, decision);
    }
  }
  const reportDecisions = matchIds.flatMap((id) => {
    const decision = latestDecisionByMatch.get(id);
    return decision ? [decision] : [];
  });
  const matches = await fetchInChunks(matchIds, async (chunk) => {
    let query = supabase
      .from("match")
      .select("*")
      .eq("client_id", report.client_id)
      .eq("status", "confirmed")
      .in("id", chunk);
    if (report.search_id) query = query.eq("search_id", report.search_id);
    if (filters.searchId) query = query.eq("search_id", filters.searchId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  if (matches.length === 0) {
    return { matches, videos: [], searches: [], analyses: [], decisions: reportDecisions };
  }

  const videoIds = [...new Set(matches.map((match) => match.content_item_id))];
  const searchIds = [...new Set(matches.map((match) => match.search_id))];
  const [videos, searches] = await Promise.all([
    fetchInChunks(videoIds, async (chunk) => {
      const { data, error } = await supabase.from("discovered_videos").select("*").in("id", chunk);
      if (error) throw new Error(error.message);
      return data ?? [];
    }),
    fetchInChunks(searchIds, async (chunk) => {
      const { data, error } = await supabase.from("search").select("*").in("id", chunk);
      if (error) throw new Error(error.message);
      return data ?? [];
    }),
  ]);
  const analyses = await fetchInChunks(videoIds, async (chunk) => {
    const { data, error } = await supabase
      .from("analyses")
      .select("*")
      .in("video_id", chunk)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  return { matches, videos, searches, analyses, decisions: reportDecisions };
}

export function reportCategory(category: unknown): ExportIntelligenceRow["category"] {
  const parsed = ContentCategorySchema.safeParse(category);
  return parsed.success ? parsed.data : "UNANALYZED";
}

export function confirmedMatchIdsForPeriod(
  decisions: DecisionRow[],
  periodStart: string,
  periodEnd: string,
): string[] {
  const latestDecision = new Map<string, DecisionRow>();
  for (const decision of [...decisions].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at),
  )) {
    if (!latestDecision.has(decision.match_id)) {
      latestDecision.set(decision.match_id, decision);
    }
  }
  return [...latestDecision.values()]
    .filter((decision) =>
      decision.decision === "confirmed"
      && Date.parse(decision.created_at) >= Date.parse(periodStart)
      && Date.parse(decision.created_at) <= Date.parse(periodEnd),
    )
    .map(({ match_id }) => match_id);
}

export function filterReportRows(
  rows: ExportIntelligenceRow[],
  filters: { platform?: string; category?: string },
): ExportIntelligenceRow[] {
  return rows.filter((row) =>
    (!filters.platform || row.platform === filters.platform)
    && (!filters.category || row.category === filters.category),
  );
}

export function matchConfidenceInRange(
  confidence: number,
  filters: { minConfidence?: number; maxConfidence?: number },
): boolean {
  return (filters.minConfidence === undefined || confidence >= filters.minConfidence)
    && (filters.maxConfidence === undefined || confidence <= filters.maxConfidence);
}

/**
 * Download evidence-pack screenshots for report rows and embed them in the
 * XLSX "Evidence Screenshots" sheet. Missing or unreadable files downgrade the
 * row's screenshot status instead of failing report generation.
 */
export async function loadEvidenceScreenshotAttachments(options: {
  supabase: SupabaseClient<Database>;
  rows: ExportIntelligenceRow[];
  screenshotFileByVideoId: Map<string, EvidenceFileRow>;
  videoById: Map<string, VideoRow>;
}): Promise<ExportScreenshotAttachment[]> {
  const { supabase, rows, screenshotFileByVideoId, videoById } = options;
  const screenshots: ExportScreenshotAttachment[] = [];

  for (const row of rows) {
    const file = screenshotFileByVideoId.get(row.videoId);
    if (!file) continue;

    const mimeType = file.mime_type?.toLowerCase() ?? "";
    const extension = mimeType.includes("png")
      ? ("png" as const)
      : mimeType.includes("jpeg") || mimeType.includes("jpg")
        ? ("jpeg" as const)
        : null;
    if (!extension) {
      row.screenshotStatus = "Screenshot format unsupported";
      continue;
    }

    const { data: blob, error } = await supabase.storage
      .from(file.storage_bucket)
      .download(file.storage_path);
    if (error || !blob) {
      logger.warn("Could not download evidence screenshot for report", {
        videoId: row.videoId,
        fileName: file.file_name,
        error: error?.message ?? "file not found",
      });
      row.screenshotStatus = "Screenshot download failed";
      continue;
    }

    const video = videoById.get(row.videoId);
    if (!video) continue;
    screenshots.push({
      videoId: row.videoId,
      title: video.title,
      publishedAt: video.published_at ?? "",
      buffer: Buffer.from(await blob.arrayBuffer()),
      extension,
    });
    row.screenshotStatus = "Attached to Evidence Screenshots sheet";
  }

  return screenshots;
}

export async function generatePeriodReport(
  supabase: SupabaseClient<Database>,
  reportId: string,
): Promise<ReportGenerationResult> {
  const { data: report, error: reportError } = await supabase
    .from("period_report")
    .select("*")
    .eq("id", reportId)
    .maybeSingle();
  if (reportError || !report) {
    throw new Error(reportError?.message ?? `Report ${reportId} not found.`);
  }
  if (report.status !== "approved") {
    throw new Error(`Report ${reportId} cannot generate from status ${report.status}.`);
  }

  const { data: claimed, error: claimError } = await supabase
    .from("period_report")
    .update({ status: "generating", error: null })
    .eq("id", report.id)
    .eq("status", "approved")
    .select("id")
    .maybeSingle();
  if (claimError) throw new Error(claimError.message);
  if (!claimed) throw new Error(`Report ${reportId} is no longer approved for generation.`);

  try {
    const presetId = report.preset_id;
    let format: "csv" | "xlsx" = "xlsx";
    let columns: string[] = [];
    let presetFilters: unknown = {};
    if (presetId) {
      const { data: preset, error: presetError } = await supabase
        .from("export_preset")
        .select("format,columns,filters")
        .eq("id", presetId)
        .maybeSingle();
      if (presetError) throw new Error(presetError.message);
      if (!preset) throw new Error(`Export preset ${presetId} not found.`);
      if (preset?.format === "csv") format = "csv";
      if (preset) {
        columns = preset.columns;
        presetFilters = preset.filters;
      }
    }

    const reportFilters = ExportFiltersSchema.safeParse(report.filters);
    const savedFilters = ExportFiltersSchema.safeParse(presetFilters);
    if (!reportFilters.success || !savedFilters.success) {
      throw new Error("Report or preset contains unsupported export filters.");
    }
    const filters = { ...savedFilters.data, ...reportFilters.data };
    const { matches, videos, searches, analyses, decisions } = await loadConfirmedMatches(supabase, {
      ...report,
      filters: filters as Json,
    });
    const confidenceFilteredMatches = matches.filter((match) =>
      matchConfidenceInRange(Number(match.confidence), filters),
    );
    const videoById = new Map(videos.map((video) => [video.id, video]));
    const searchById = new Map(searches.map((search) => [search.id, search]));
    const analysisByVideoId = new Map<string, AnalysisRow>();
    for (const analysis of analyses) {
      if (!analysisByVideoId.has(analysis.video_id)) {
        analysisByVideoId.set(analysis.video_id, analysis);
      }
    }
    const decisionByMatch = new Map(decisions.map((decision) => [decision.match_id, decision]));
    const matchIds = confidenceFilteredMatches.map((match) => match.id);
    const evidencePacks = matchIds.length === 0
      ? []
      : await fetchInChunks(matchIds, async (chunk) => {
          const result: EvidencePackRow[] = [];
          let from = 0;
          while (true) {
            const { data, error } = await supabase
              .from("evidence_pack")
              .select("*")
              .in("match_id", chunk)
              .not("storage_path", "is", null)
              .order("version", { ascending: false })
              .range(from, from + 999);
            if (error) throw new Error(error.message);
            result.push(...(data ?? []));
            if ((data ?? []).length < 1000) break;
            from += 1000;
          }
          return result;
        });
    const latestPackByMatch = new Map<string, EvidencePackRow>();
    for (const pack of evidencePacks) {
      if (!latestPackByMatch.has(pack.match_id)) latestPackByMatch.set(pack.match_id, pack);
    }
    const packIds = [...new Set([...latestPackByMatch.values()].map((pack) => pack.id))];
    const evidenceFiles = packIds.length === 0
      ? []
      : await fetchInChunks(packIds, async (chunk) => {
          const result: EvidenceFileRow[] = [];
          let from = 0;
          while (true) {
            const { data, error } = await supabase
              .from("evidence_file")
              .select("*")
              .in("pack_id", chunk)
              .order("created_at", { ascending: true })
              .range(from, from + 999);
            if (error) throw new Error(error.message);
            result.push(...(data ?? []));
            if ((data ?? []).length < 1000) break;
            from += 1000;
          }
          return result;
        });
    const filesByPack = new Map<string, EvidenceFileRow[]>();
    for (const file of evidenceFiles) {
      const current = filesByPack.get(file.pack_id) ?? [];
      current.push(file);
      filesByPack.set(file.pack_id, current);
    }
    const screenshotFileByVideoId = new Map<string, EvidenceFileRow>();
    for (const match of confidenceFilteredMatches) {
      const video = videoById.get(match.content_item_id);
      const pack = latestPackByMatch.get(match.id);
      if (!video || !pack || screenshotFileByVideoId.has(video.id)) continue;
      const screenshot = (filesByPack.get(pack.id) ?? []).find(
        (file) => file.kind === "screenshot",
      );
      if (screenshot) screenshotFileByVideoId.set(video.id, screenshot);
    }
    const actorIds = [...new Set(decisions.flatMap((decision) => decision.actor_id ? [decision.actor_id] : []))];
    const userRows = actorIds.length > 0
      ? await fetchInChunks(actorIds, async (chunk) => {
          const { data, error } = await supabase.from("app_users").select("id,full_name").in("id", chunk);
          if (error) throw new Error(error.message);
          return data ?? [];
        })
      : [];
    const userById = new Map((userRows as AppUserRow[]).map((user) => [user.id, user]));

    const rows: ExportIntelligenceRow[] = confidenceFilteredMatches.flatMap((match) => {
      const video = videoById.get(match.content_item_id);
      if (!video) return [];
      const search = searchById.get(match.search_id);
      const analysis = analysisByVideoId.get(video.id);
      const decision = decisionByMatch.get(match.id);
      const actor = decision?.actor_id ? userById.get(decision.actor_id) : null;
      const evidencePack = latestPackByMatch.get(match.id);
      const packFiles = evidencePack ? filesByPack.get(evidencePack.id) ?? [] : [];
      const metadata = recordValue(video.raw_metadata);
      const statistics = recordValue(metadata?.statistics);
      const screenshotFile = screenshotFileByVideoId.get(video.id);
      return [{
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
        views: video.platform === "youtube"
          ? numberValue(statistics?.viewCount)
          : null,
        comments: video.platform === "youtube"
          ? numberValue(statistics?.commentCount)
          : null,
        channelCountry:
          video.platform === "youtube" && typeof metadata?.channelCountry === "string"
            ? metadata.channelCountry
            : "",
        discoveredAt: video.discovered_at,
        matchConfidence: Number(match.confidence),
        isAboutTarget: analysis?.is_about_target ?? null,
        identityConfidence: analysis?.identity_confidence ?? null,
        category: reportCategory(analysis?.category),
        categoryConfidence: analysis?.category_confidence ?? null,
        aiSummary: analysis?.summary ?? match.why_matched,
        reasoning: analysis?.reasoning ?? `Search: ${search?.name ?? "Unknown"}; match confidence: ${Number(match.confidence).toFixed(3)}`,
        evidenceSummary: "",
        claimsSummary: "",
        latestReviewDecision: decision?.decision.toUpperCase() ?? "CONFIRMED",
        decisionMaker: actor?.full_name ?? decision?.actor_id ?? "",
        decisionAt: decision?.created_at ?? "",
        accountLink: buildAccountLink(video),
        evidencePackLink: evidencePack
          ? `/api/matches/${encodeURIComponent(match.id)}/evidence/${encodeURIComponent(evidencePack.id)}/download`
          : "",
        screenshotStatus: screenshotFile
          ? "Included in evidence pack"
          : "No screenshot captured",
        evidenceHashes: packFiles.map((file) => `${file.file_name}: ${file.sha256}`).join("\n"),
        aiDetection: formatAiDetectionLabel(analysis ?? null),
      }];
    });
    const filteredRows = filterReportRows(rows, filters);
    if (columns.length > 0 && validExportColumns(columns).length !== columns.length) {
      throw new Error("Export preset contains unsupported columns.");
    }

    const screenshots = format === "xlsx"
      ? await loadEvidenceScreenshotAttachments({
          supabase,
          rows: filteredRows,
          screenshotFileByVideoId,
          videoById,
        })
      : [];

    const buffer = format === "csv"
      ? Buffer.from(buildCsvString(filteredRows, columns), "utf8")
      : await buildXlsxBuffer(filteredRows, columns, screenshots);
    const digest = sha256(buffer);
    const extension = format;
    const storagePath = `reports/${report.client_id}/${report.id}/report-${report.period_start.slice(0, 10)}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from(REPORT_BUCKET)
      .upload(storagePath, buffer, {
        contentType: format === "csv"
          ? "text/csv"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        upsert: true,
      });
    if (uploadError) throw new Error(uploadError.message);

    const { error: updateError } = await supabase
      .from("period_report")
      .update({
        status: "generated",
        row_count: filteredRows.length,
        storage_bucket: REPORT_BUCKET,
        storage_path: storagePath,
        sha256: digest,
        error: null,
      })
      .eq("id", report.id);
    if (updateError) throw new Error(updateError.message);

    const { error: auditError } = await supabase.from("export_audit").insert({
      client_id: report.client_id,
      actor_id: report.created_by,
      report_id: report.id,
      action: "report.generated",
      format,
      row_count: filteredRows.length,
      filter: report.filters as Json,
      storage_path: storagePath,
      sha256: digest,
    });
    if (auditError) throw new Error(auditError.message);

    return {
      storagePath,
      rowCount: filteredRows.length,
      sha256: digest,
      byteSize: buffer.byteLength,
      format,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Report generation failed.";
    const { error: statusError } = await supabase
      .from("period_report")
      .update({ status: "failed", error: message })
      .eq("id", report.id);
    if (statusError) {
      throw new Error(`${message}; also failed to record report failure: ${statusError.message}`);
    }
    throw error;
  }
}

export async function enqueueDueSchedules(
  supabase: SupabaseClient<Database>,
): Promise<{ checked: number; enqueued: number }> {
  const { data, error } = await supabase.rpc("enqueue_due_export_jobs", {
    p_now: new Date().toISOString(),
    p_limit: 100,
  });
  if (error) throw new Error(error.message);
  return { checked: Number(data ?? 0), enqueued: Number(data ?? 0) };
}
