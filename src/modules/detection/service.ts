/**
 * Detection service (Sprint 4) — the orchestrator behind the `detect.analyze`
 * queue job.
 *
 * Runs the PRD detection chain over one (content item, search) pair:
 *   1/2 normalise + transliterate  (inside every matcher)
 *   3   keyword match
 *   4   fuzzy match
 *   5   exclusions        → logged as exclusion_event, candidate dropped
 *   10  LLM classification → a signal, never a verdict
 * then combines the fired signals with the confidence formula and persists the
 * Match + its Signals so every finding is explainable ("why it matched").
 *
 * The boolean keyword expression is the gate: a candidate whose expression is
 * not satisfied is not a match, so the expensive LLM stage only runs on likely
 * candidates (PRD: "runs only above a keyword or transcript threshold").
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { Database, Json } from "@/lib/supabase/types";
import { collectOfficialExclusions } from "@/modules/clients/service";
import { classifyWithSarvam } from "@/modules/classification/classify";
import { roundTo3 } from "@/modules/detection/confidence";
import { evaluateExclusions } from "@/modules/detection/exclusions";
import { runFuzzyStage } from "@/modules/detection/fuzzy";
import { runKeywordStage } from "@/modules/detection/keyword";
import { buildLlmSignal } from "@/modules/detection/llm-signal";
import { buildSignals, buildWhyMatched, scoreMatch } from "@/modules/detection/score";
import type { DetectionSignal, ScoredSignal, TextSource } from "@/modules/detection/types";
import type { ClassificationResult } from "@/modules/providers/classification";
import type { TranscriptSegment } from "@/modules/providers/transcription";
import type { TargetContextInput } from "@/modules/providers/types";
import { collectTerms, parseBooleanQuery } from "@/modules/search/boolean-query";

const logger = createLogger("detection-service");

const MAX_TRANSCRIPT_SOURCES = 300;
const MAX_OCR_SOURCES = 40;

type TargetRow = Database["public"]["Tables"]["targets"]["Row"];
type SearchRow = Database["public"]["Tables"]["search"]["Row"];
type ProtectedEntityRow = Database["public"]["Tables"]["protected_entity"]["Row"];
type MatchUpdate = Database["public"]["Tables"]["match"]["Update"];

export type DetectionOutcome = "match" | "excluded" | "below_gate";

export interface DetectionResult {
  outcome: DetectionOutcome;
  contentItemId: string;
  searchId: string;
  matchId?: string;
  confidence?: number;
  signals?: number;
  exclusionsLogged?: number;
  reason?: string;
}

/** Everything a matcher can look at, as labelled text channels. */
export function buildTextSources(input: {
  title: string;
  description: string;
  transcriptText: string;
  transcriptSegments: TranscriptSegment[];
  ocrEntries: Array<{ timestampMs: number; text: string }>;
}): TextSource[] {
  const sources: TextSource[] = [
    { field: "title", text: input.title ?? "", timestampMs: null },
    { field: "description", text: input.description ?? "", timestampMs: null },
  ];

  const segments = (input.transcriptSegments ?? []).slice(0, MAX_TRANSCRIPT_SOURCES);
  if (segments.length > 0) {
    for (const segment of segments) {
      if (!segment.text?.trim()) continue;
      sources.push({
        field: "transcript",
        text: segment.text,
        timestampMs: segment.startMs ?? null,
      });
    }
  } else if (input.transcriptText?.trim()) {
    sources.push({ field: "transcript", text: input.transcriptText, timestampMs: null });
  }

  for (const entry of (input.ocrEntries ?? []).slice(0, MAX_OCR_SOURCES)) {
    if (!entry.text?.trim()) continue;
    sources.push({ field: "ocr", text: entry.text, timestampMs: entry.timestampMs ?? null });
  }

  return sources;
}

function readApprovedVariants(raw: Json): Record<string, string[]> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, string[]>)
    : {};
}

function readChannelHandle(raw: Json): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = (raw as { channelHandle?: unknown }).channelHandle;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function buildSearchTargetContext(
  search: Pick<
    SearchRow,
    "id" | "name" | "keywords" | "approved_variants" | "exclusion_keywords"
  >,
  target: Pick<
    TargetRow,
    | "id"
    | "slug"
    | "primary_name"
    | "aliases"
    | "context_keywords"
    | "exclusion_keywords"
    | "disambiguation_notes"
  > | null,
  linkedEntities: Array<
    Pick<ProtectedEntityRow, "name" | "aliases" | "handles" | "official_accounts">
  >,
): TargetContextInput {
  const searchName = search.name.trim();
  const targetMatchesSearch =
    target?.primary_name.trim().toLocaleLowerCase() === searchName.toLocaleLowerCase();
  const approvedVariants = readApprovedVariants(search.approved_variants);
  const parsed = parseBooleanQuery(search.keywords ?? "");
  const queryTerms = parsed.ok && parsed.ast ? collectTerms(parsed.ast) : [];
  const entityAliases = linkedEntities.flatMap((entity) => [
    entity.name,
    ...(entity.aliases ?? []),
    ...collectOfficialExclusions([entity]),
  ]);
  const aliases = new Set([
    ...Object.values(approvedVariants).flat(),
    ...entityAliases,
    ...(targetMatchesSearch ? target?.aliases ?? [] : []),
  ]);
  const contextKeywords = new Set([
    ...queryTerms,
    ...linkedEntities.map((entity) => entity.name),
    ...(targetMatchesSearch ? target?.context_keywords ?? [] : []),
  ]);

  return {
    id: targetMatchesSearch ? target.id : search.id,
    slug: targetMatchesSearch ? target.slug : `search-${search.id}`,
    primaryName: searchName,
    aliases: [...aliases].filter(Boolean),
    officialAccounts: collectOfficialExclusions(linkedEntities),
    contextKeywords: [...contextKeywords].filter(Boolean),
    exclusionKeywords: [
      ...(search.exclusion_keywords ?? []),
      ...(targetMatchesSearch ? target?.exclusion_keywords ?? [] : []),
    ],
    disambiguationNotes: targetMatchesSearch ? target?.disambiguation_notes ?? "" : "",
  };
}

/**
 * Run the detection chain for one content item against one search, persisting
 * the Match, its Signals, or (when excluded) an audit ExclusionEvent.
 */
export async function runDetection(options: {
  supabase: SupabaseClient<Database>;
  contentItemId: string;
  searchId: string;
  scanRunId?: string | null;
}): Promise<DetectionResult> {
  const { supabase, contentItemId, searchId } = options;

  const { data: video, error: videoError } = await supabase
    .from("discovered_videos")
    .select("*")
    .eq("id", contentItemId)
    .single();
  if (videoError || !video) {
    throw new Error(videoError?.message ?? `Content item ${contentItemId} not found.`);
  }

  const { data: search, error: searchError } = await supabase
    .from("search")
    .select("*")
    .eq("id", searchId)
    .single();
  if (searchError || !search) {
    throw new Error(searchError?.message ?? `Search ${searchId} not found.`);
  }

  const clientId = search.client_id;
  if (video.client_id && video.client_id !== clientId) {
    throw new Error("Content item and search belong to different clients.");
  }
  let linkedTarget: TargetRow | null = null;
  if (video.target_id) {
    const { data: target, error: targetError } = await supabase
      .from("targets")
      .select("*")
      .eq("id", video.target_id)
      .maybeSingle();
    if (targetError) throw new Error(targetError.message);
    linkedTarget = target ?? null;
  }
  const linkedEntityIds = Array.isArray(search.linked_entity_ids)
    ? search.linked_entity_ids
    : [];
  let linkedEntities: ProtectedEntityRow[] = [];
  if (linkedEntityIds.length > 0) {
    const { data, error } = await supabase
      .from("protected_entity")
      .select("*")
      .eq("client_id", clientId)
      .in("id", linkedEntityIds);
    if (error) throw new Error(error.message);
    linkedEntities = data ?? [];
  }

  // Gather the text channels: metadata plus any extracted transcript / OCR.
  const { data: transcriptRow } = await supabase
    .from("transcripts")
    .select("full_text, segments")
    .eq("video_id", video.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: assetRows } = await supabase
    .from("video_assets")
    .select("asset_type, ocr_text, timestamp_ms")
    .eq("video_id", video.id);
  const assets = assetRows ?? [];

  const ocrEntries = assets
    .filter((asset) => Boolean(asset.ocr_text?.trim()))
    .map((asset) => ({ timestampMs: asset.timestamp_ms ?? 0, text: asset.ocr_text ?? "" }));

  const transcriptSegments: TranscriptSegment[] = Array.isArray(transcriptRow?.segments)
    ? (transcriptRow?.segments as unknown as TranscriptSegment[])
    : [];
  const transcriptText = transcriptRow?.full_text ?? "";
  const hasTranscript = transcriptText.trim().length > 0 || transcriptSegments.length > 0;
  const hasFrames = assets.some((asset) => asset.asset_type === "frame");

  const sources = buildTextSources({
    title: video.title,
    description: video.description,
    transcriptText,
    transcriptSegments,
    ocrEntries,
  });

  // Stage 5 — exclusions run before scoring so an excluded candidate never
  // becomes a Match. The drop is logged, not deleted, so recall can be audited.
  const officialAccounts = collectOfficialExclusions(linkedEntities);
  const exclusionHits = evaluateExclusions({
    text: sources.map((source) => source.text).join("\n"),
    channelName: video.channel_name,
    channelHandle: readChannelHandle(video.raw_metadata),
    canonicalUrl: video.canonical_url,
    exclusionKeywords: search.exclusion_keywords ?? [],
    exclusionAccounts: search.exclusion_accounts ?? [],
    exclusionDomains: search.exclusion_domains ?? [],
    officialAccounts,
  });

  if (exclusionHits.length > 0) {
    await supabase.from("exclusion_event").insert(
      exclusionHits.map((hit) => ({
        client_id: clientId,
        search_id: searchId,
        content_item_id: video.id,
        rule_type: hit.ruleType,
        rule_value: hit.ruleValue,
        detail: hit.detail as Json,
      })),
    );
    logger.info("Candidate excluded by stage 5 (logged for recall audit)", {
      contentItemId: video.id,
      searchId,
      rules: exclusionHits.map((hit) => `${hit.ruleType}:${hit.ruleValue}`),
    });
    return {
      outcome: "excluded",
      contentItemId: video.id,
      searchId,
      exclusionsLogged: exclusionHits.length,
      reason: `Excluded by ${exclusionHits.map((hit) => hit.ruleType).join(", ")}.`,
    };
  }

  const variants = readApprovedVariants(search.approved_variants);
  const parsed = parseBooleanQuery(search.keywords ?? "");
  const terms = parsed.ok && parsed.ast ? collectTerms(parsed.ast) : [];

  // Stages 1-3 — keyword match. The boolean expression gates the candidate.
  const keyword = runKeywordStage({ keywords: search.keywords, variants, sources });
  if (!keyword.passes) {
    return {
      outcome: "below_gate",
      contentItemId: video.id,
      searchId,
      reason: "Keyword expression not satisfied.",
    };
  }

  // Stage 4 — fuzzy match corroborates the keyword hits.
  const fuzzy = runFuzzyStage({ terms, variants, sources });

  // Stage 10 — LLM classification, a signal only, above the keyword gate.
  let classification: ClassificationResult | null = null;
  let llmSignal: DetectionSignal | null = null;
  try {
    classification = await classifyWithSarvam({
      videoId: video.id,
      canonicalUrl: video.canonical_url,
      title: video.title,
      description: video.description,
      channelName: video.channel_name,
      transcriptText,
      transcriptSegments,
      ocrTextEntries: ocrEntries,
      visualSummary: "",
      visionFindings: [],
      target: buildSearchTargetContext(search, linkedTarget, linkedEntities),
    });
    llmSignal = buildLlmSignal({ classification, hasTranscript, hasFrames });
  } catch (error) {
    logger.warn("LLM classification unavailable; scoring keyword/fuzzy signals only", {
      contentItemId: video.id,
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  // Combine and score: confidence = 1 − ∏ (1 − wᵢ · sᵢ).
  const signals = buildSignals({ keyword, fuzzy, termCount: terms.length, llm: llmSignal });
  const breakdown = scoreMatch({ signals, category: search.category });
  const whyMatched = buildWhyMatched(breakdown.signals);

  const matchId = await persistMatch(supabase, {
    contentItemId: video.id,
    searchId,
    clientId,
    scanRunId: options.scanRunId,
    confidence: breakdown.confidence,
    whyMatched,
    metadata: {
      searchCategory: search.category,
      confidenceThreshold: search.confidence_threshold,
      meetsThreshold: breakdown.confidence >= search.confidence_threshold,
      signalCount: signals.length,
      llm: classification
        ? {
            provider: classification.provider,
            modelName: classification.modelName,
            promptVersion: classification.promptVersion,
          }
        : null,
    } as Json,
    signals: breakdown.signals,
  });

  logger.info("Detection produced a Match", {
    contentItemId: video.id,
    searchId,
    matchId,
    confidence: breakdown.confidence,
    signals: signals.length,
  });

  return {
    outcome: "match",
    contentItemId: video.id,
    searchId,
    matchId,
    confidence: breakdown.confidence,
    signals: signals.length,
  };
}

async function persistMatch(
  supabase: SupabaseClient<Database>,
  params: {
    contentItemId: string;
    searchId: string;
    clientId: string;
    scanRunId?: string | null;
    confidence: number;
    whyMatched: string;
    metadata: Json;
    signals: ScoredSignal[];
  },
): Promise<string> {
  const { data: existing } = await supabase
    .from("match")
    .select("id")
    .eq("search_id", params.searchId)
    .eq("content_item_id", params.contentItemId)
    .maybeSingle();

  let matchId: string;

  if (existing) {
    // Re-run: refresh the score and rebuild signals, but never clobber the
    // reviewer's decision status (Sprint 5 owns that).
    matchId = existing.id;
    const patch: MatchUpdate = {
      confidence: roundTo3(params.confidence),
      why_matched: params.whyMatched,
      metadata: params.metadata,
    };
    if (params.scanRunId !== undefined) patch.scan_run_id = params.scanRunId;
    const { error } = await supabase.from("match").update(patch).eq("id", matchId);
    if (error) throw new Error(error.message);
    await supabase.from("signal").delete().eq("match_id", matchId);
  } else {
    const { data: created, error } = await supabase
      .from("match")
      .insert({
        client_id: params.clientId,
        search_id: params.searchId,
        content_item_id: params.contentItemId,
        scan_run_id: params.scanRunId ?? null,
        confidence: roundTo3(params.confidence),
        why_matched: params.whyMatched,
        labels: [],
        metadata: params.metadata,
      })
      .select("id")
      .single();
    if (error || !created) {
      throw new Error(error?.message ?? "Failed to persist match.");
    }
    matchId = created.id;
  }

  if (params.signals.length > 0) {
    const { error } = await supabase.from("signal").insert(
      params.signals.map((signal) => ({
        match_id: matchId,
        client_id: params.clientId,
        signal_type: signal.type,
        strength: roundTo3(signal.strength),
        weight: roundTo3(signal.weight),
        contribution: roundTo3(signal.contribution),
        detail: signal.detail as Json,
      })),
    );
    if (error) throw new Error(error.message);
  }

  return matchId;
}
