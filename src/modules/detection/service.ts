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
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import type { Database, Json } from "@/lib/supabase/types";
import { collectOfficialExclusions } from "@/modules/clients/service";
import { classifyWithSarvam } from "@/modules/classification/classify";
import { applyLowEvidenceGate } from "@/modules/classification/evidence-gate";
import { applyStanceHarmGate } from "@/modules/classification/harm-gate";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import {
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { TOKEN_COSTS } from "@/modules/billing/pricing";
import { consumeUsageCredits } from "@/modules/billing/tokens";
import { roundTo3 } from "@/modules/detection/confidence";
import { evaluateExclusions } from "@/modules/detection/exclusions";
import { runFuzzyStage } from "@/modules/detection/fuzzy";
import { runKeywordStage } from "@/modules/detection/keyword";
import { buildLlmSignal } from "@/modules/detection/llm-signal";
import { buildSignals, buildWhyMatched, scoreMatch } from "@/modules/detection/score";
import type { DetectionSignal, ScoredSignal, TextSource } from "@/modules/detection/types";
import type { ClassificationResult } from "@/modules/providers/classification";
import type { TranscriptSegment } from "@/modules/providers/transcription";
import type { ContentCategory, TargetContextInput } from "@/modules/providers/types";
import { collectPositiveTerms, parseBooleanQuery } from "@/modules/search/boolean-query";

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
  > & { metadata?: Json },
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
  const searchContextNotes =
    search.metadata &&
    typeof search.metadata === "object" &&
    !Array.isArray(search.metadata) &&
    typeof (search.metadata as Record<string, unknown>).contextNotes === "string"
      ? ((search.metadata as Record<string, unknown>).contextNotes as string).trim()
      : "";
  const approvedVariants = readApprovedVariants(search.approved_variants);
  const parsed = parseBooleanQuery(search.keywords ?? "");
  const queryTerms = parsed.ok && parsed.ast ? collectPositiveTerms(parsed.ast) : [];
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
    disambiguationNotes:
      searchContextNotes ||
      (targetMatchesSearch ? target?.disambiguation_notes ?? "" : ""),
  };
}

const ADVERSE_CATEGORY_SET = new Set<string>(ADVERSE_CATEGORIES);

export interface ClassificationVerdict {
  effectiveCategory: ContentCategory;
  isAboutTarget: boolean;
  shouldDropMatch: boolean;
  dropRuleType: "sarvam_irrelevant_target" | "sarvam_non_adverse" | null;
  explanation: string;
}

/**
 * Pure Sarvam verdict evaluation after applying stance-harm and low-evidence
 * guardrails. Unrelated videos (isAboutTarget=false) and normal/positive
 * videos (NEUTRAL/POSITIVE or non-adversarial UNCERTAIN) must not create
 * review queue matches for paying users.
 */
export function evaluateClassificationVerdict(
  classification: ClassificationResult,
  evidenceState: { hasTranscript: boolean; hasFrames: boolean },
): ClassificationVerdict {
  const { output } = classification;
  const stanceGate = applyStanceHarmGate({
    category: output.category,
    targetStance: output.targetStance,
  });
  const lowEvidenceGate = applyLowEvidenceGate({
    category: stanceGate.category,
    hasTranscript: evidenceState.hasTranscript,
    hasFrames: evidenceState.hasFrames,
  });
  const effectiveCategory = lowEvidenceGate.category;

  if (!output.isAboutTarget) {
    return {
      effectiveCategory: "NEUTRAL",
      isAboutTarget: false,
      shouldDropMatch: true,
      dropRuleType: "sarvam_irrelevant_target",
      explanation: `Filtered by Sarvam AI: content is not about the monitored target (${output.summary}).`,
    };
  }

  const isAdverse = ADVERSE_CATEGORY_SET.has(effectiveCategory);
  const isSuspiciousUncertain =
    effectiveCategory === "UNCERTAIN" && output.targetStance === "ADVERSARIAL";

  if (!isAdverse && !isSuspiciousUncertain) {
    return {
      effectiveCategory,
      isAboutTarget: true,
      shouldDropMatch: true,
      dropRuleType: "sarvam_non_adverse",
      explanation: `Filtered by Sarvam AI: classified as ${effectiveCategory} (${output.targetStance}) with no adverse reputation risk.`,
    };
  }

  return {
    effectiveCategory,
    isAboutTarget: true,
    shouldDropMatch: false,
    dropRuleType: null,
    explanation: output.summary,
  };
}

async function persistDetectionAnalysis(
  supabase: SupabaseClient<Database>,
  params: {
    video: Database["public"]["Tables"]["discovered_videos"]["Row"];
    classification: ClassificationResult;
    effectiveCategory: ContentCategory;
    isAboutTarget: boolean;
    generateEmbedding: boolean;
    visualSummary: string;
    transcriptText: string;
    ocrEntries: Array<{ timestampMs: number; text: string }>;
  },
): Promise<void> {
  if (!params.video.target_id) return;

  const { output } = params.classification;
  let embeddingLiteral: string | null = null;
  try {
    if (params.generateEmbedding && getEnvironmentStatus().sarvamConfigured) {
      const embeddingText = [
        output.summary,
        params.visualSummary,
        params.ocrEntries.map((o) => o.text).join(" "),
        params.transcriptText.slice(0, 2000),
      ]
        .filter(Boolean)
        .join("\n\n");
      if (embeddingText) {
        const provider = new SarvamClassificationProvider();
        const embedding = await provider.generateEmbedding(
          `title: ${params.video.title} | text: ${embeddingText}`,
        );
        if (embedding.vector.length === 768) {
          embeddingLiteral = `[${embedding.vector.join(",")}]`;
        }
      }
    }
  } catch (embedError) {
    logger.warn("Detection embedding generation skipped", {
      contentItemId: params.video.id,
      error: embedError instanceof Error ? embedError.message : "unknown",
    });
  }

  const { data: analysisRow, error: analysisError } = await supabase
    .from("analyses")
    .insert({
      video_id: params.video.id,
      target_id: params.video.target_id,
      is_about_target: params.isAboutTarget,
      identity_confidence: output.identityConfidence,
      identity_signals: output.identitySignals as unknown as Json,
      category: effectiveCategoryOrFallback(params.effectiveCategory),
      category_confidence: output.categoryConfidence,
      summary: output.summary,
      reasoning: output.reasoning,
      is_ai_generated: output.isAiGenerated,
      ai_likelihood: output.aiLikelihood,
      manipulation_type: output.manipulationType,
      manipulation_evidence: output.manipulationEvidence as unknown as Json,
      model_provider: params.classification.provider,
      model_name: params.classification.modelName,
      prompt_version: params.classification.promptVersion,
      raw_output: params.classification.rawOutput as Json,
      embedding_sarvam: embeddingLiteral,
    })
    .select("id")
    .single();

  if (analysisError || !analysisRow) {
    logger.warn("Failed to persist detection analysis row", {
      contentItemId: params.video.id,
      error: analysisError?.message ?? "unknown",
    });
    return;
  }

  if (output.claims.length > 0) {
    await supabase.from("claims").insert(
      output.claims.map((claim) => ({
        analysis_id: analysisRow.id,
        video_id: params.video.id,
        target_id: params.video.target_id,
        claim_text: claim.claimText,
        verification_status: claim.verificationStatus,
        supporting_evidence: claim.supportingEvidence,
        contradicting_evidence: claim.contradictingEvidence,
        unknowns: claim.unknowns,
        confidence: claim.confidence,
      })),
    );
  }

  if (output.evidence.length > 0) {
    await supabase.from("evidence").insert(
      output.evidence.map((ev) => ({
        analysis_id: analysisRow.id,
        video_id: params.video.id,
        evidence_type: ev.evidenceType,
        excerpt: ev.excerpt,
        timestamp_start_ms: ev.timestampStartMs,
        timestamp_end_ms: ev.timestampEndMs,
        source_url: ev.sourceUrl ?? params.video.canonical_url,
        confidence: ev.confidence,
      })),
    );
  }
}

function effectiveCategoryOrFallback(category: ContentCategory): ContentCategory {
  return category;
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
  const terms = parsed.ok && parsed.ast ? collectPositiveTerms(parsed.ast) : [];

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
    const billedWorkspace = await isBilledUserWorkspace(supabase, clientId);
    let canClassify = true;
    if (billedWorkspace) {
      const entitlements = await getWorkspaceEntitlements(supabase, clientId);
      if (!entitlements.subscriptionActive || !entitlements.plan.features.aiClassification) {
        canClassify = false;
      } else {
        await consumeUsageCredits(supabase, {
          clientId,
          tokens: TOKEN_COSTS.AI_CLASSIFY_TOKENS,
          queries: 0,
          action: "ai.classify",
          referenceType: "discovered_video",
          referenceId: video.id,
          metadata: { searchId },
        });
      }
    }

    if (canClassify) {
      const visualSummary = ocrEntries.map((entry) => entry.text).join(" | ");
      classification = await classifyWithSarvam({
        videoId: video.id,
        canonicalUrl: video.canonical_url,
        title: video.title,
        description: video.description,
        channelName: video.channel_name,
        transcriptText,
        transcriptSegments,
        ocrTextEntries: ocrEntries,
        visualSummary,
        visionFindings: [],
        target: buildSearchTargetContext(search, linkedTarget, linkedEntities),
      });

      const verdict = evaluateClassificationVerdict(classification, {
        hasTranscript,
        hasFrames,
      });

      await persistDetectionAnalysis(supabase, {
        video,
        classification,
        effectiveCategory: verdict.effectiveCategory,
        isAboutTarget: verdict.isAboutTarget,
        generateEmbedding: !verdict.shouldDropMatch,
        visualSummary,
        transcriptText,
        ocrEntries,
      });

      if (verdict.shouldDropMatch && verdict.dropRuleType) {
        await supabase.from("exclusion_event").insert({
          client_id: clientId,
          search_id: searchId,
          content_item_id: video.id,
          rule_type: verdict.dropRuleType,
          rule_value: verdict.effectiveCategory,
          detail: {
            isAboutTarget: verdict.isAboutTarget,
            targetStance: classification.output.targetStance,
            summary: classification.output.summary,
            reasoning: classification.output.reasoning,
          } as Json,
        });

        logger.info("Candidate filtered out by Sarvam verdict gate", {
          contentItemId: video.id,
          searchId,
          ruleType: verdict.dropRuleType,
          category: verdict.effectiveCategory,
        });

        return {
          outcome: "excluded",
          contentItemId: video.id,
          searchId,
          exclusionsLogged: 1,
          reason: verdict.explanation,
        };
      }

      llmSignal = buildLlmSignal({ classification, hasTranscript, hasFrames });
    }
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
