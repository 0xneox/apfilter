import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { parseJsonObjectFromModelText } from "@/modules/classification/prompts";
import type { DiscoveredVideoCandidate } from "@/modules/providers/discovery";

const logger = createLogger("sarvam-screener");

const ScreeningItemSchema = z.object({
  index: z.number().int().nonnegative(),
  isAboutTarget: z.boolean(),
  verdict: z.enum([
    "ADVERSE_OR_SUSPICIOUS",
    "NEEDS_DEEP_CHECK",
    "NORMAL_OR_POSITIVE",
    "UNRELATED",
  ]),
  confidence: z.number().min(0).max(1).default(0.5),
  reason: z.string().default(""),
});

const ScreeningResponseSchema = z.object({
  items: z.array(ScreeningItemSchema).default([]),
});

export interface ScreenedCandidatesResult {
  kept: DiscoveredVideoCandidate[];
  filteredIrrelevantCount: number;
  filteredNormalCount: number;
  filteredByExclusionCount: number;
  filteredSamples: Array<{
    title: string;
    channelName: string | null;
    verdict: string;
    reason: string;
  }>;
}

export interface ScreenCandidatesInput {
  candidates: DiscoveredVideoCandidate[];
  targetName: string;
  monitoredNames: string[];
  category: string;
  contextNotes?: string;
  exclusionKeywords?: string[];
  fetcher?: typeof fetch;
  apiKeyOverride?: string;
}

const BATCH_SIZE = 15;
const DROP_CONFIDENCE_THRESHOLD = 0.7;

function matchesExclusionKeyword(
  candidate: DiscoveredVideoCandidate,
  exclusions: string[],
): string | null {
  if (exclusions.length === 0) return null;
  const haystack = `${candidate.title} ${candidate.description} ${candidate.channelName ?? ""}`.toLowerCase();
  for (const raw of exclusions) {
    const term = raw.trim().toLowerCase();
    if (term && haystack.includes(term)) {
      return raw.trim();
    }
  }
  return null;
}

/**
 * Stage 0 AI Triage: screen discovery candidates in batches with Sarvam-105B
 * before persisting them or consuming heavy extraction/transcription tokens.
 * Fails open on network/model errors so genuine matches are never dropped blindly.
 */
export async function screenDiscoveryCandidatesWithSarvam(
  input: ScreenCandidatesInput,
): Promise<ScreenedCandidatesResult> {
  if (input.candidates.length === 0) {
    return {
      kept: [],
      filteredIrrelevantCount: 0,
      filteredNormalCount: 0,
      filteredByExclusionCount: 0,
      filteredSamples: [],
    };
  }

  const exclusions = (input.exclusionKeywords ?? []).map((k) => k.trim()).filter(Boolean);
  const preFiltered: DiscoveredVideoCandidate[] = [];
  let filteredByExclusionCount = 0;
  const filteredSamples: ScreenedCandidatesResult["filteredSamples"] = [];

  for (const candidate of input.candidates) {
    const hit = matchesExclusionKeyword(candidate, exclusions);
    if (hit) {
      filteredByExclusionCount += 1;
      if (filteredSamples.length < 10) {
        filteredSamples.push({
          title: candidate.title,
          channelName: candidate.channelName,
          verdict: "EXCLUSION_KEYWORD",
          reason: `Matched excluded keyword "${hit}"`,
        });
      }
      continue;
    }
    preFiltered.push(candidate);
  }

  if (preFiltered.length === 0) {
    return {
      kept: [],
      filteredIrrelevantCount: 0,
      filteredNormalCount: 0,
      filteredByExclusionCount,
      filteredSamples,
    };
  }

  const apiKey = input.apiKeyOverride ?? getServerEnv().SARVAM_API_KEY;
  if (!apiKey) {
    return {
      kept: preFiltered,
      filteredIrrelevantCount: 0,
      filteredNormalCount: 0,
      filteredByExclusionCount,
      filteredSamples,
    };
  }

  const fetcher = input.fetcher ?? fetch;
  const kept: DiscoveredVideoCandidate[] = [];
  let filteredIrrelevantCount = 0;
  let filteredNormalCount = 0;

  for (let start = 0; start < preFiltered.length; start += BATCH_SIZE) {
    const batch = preFiltered.slice(start, start + BATCH_SIZE);
    const itemsPrompt = batch.map((c, idx) => ({
      index: idx,
      channel: c.channelName ?? "Unknown",
      title: c.title.slice(0, 180),
      description: c.description.slice(0, 260),
    }));

    const prompt = [
      "You are a precision triage filter for a paid Reputation & Brand Monitoring engine.",
      "Goal: Remove completely UNRELATED videos (wrong person/topic/namesake) and clearly NORMAL_OR_POSITIVE videos (harmless appreciation, routine news, official talks) so users only see genuine threats or suspicious items worth deep analysis.",
      "",
      `Primary Target: ${input.targetName}`,
      `Monitored Names: ${input.monitoredNames.join(", ") || input.targetName}`,
      `Monitoring Category: ${input.category}`,
      `Who/What is the Target (Context): ${input.contextNotes?.trim() || "Not specified"}`,
      `Excluded Unrelated Keywords: ${exclusions.join(", ") || "None"}`,
      "",
      "For each item below, classify strictly as one of:",
      "- ADVERSE_OR_SUSPICIOUS: Likely defamation, mockery, troll, abuse, allegation, misleading edit, piracy copy, or fake impersonating account targeting the monitored subject.",
      "- NEEDS_DEEP_CHECK: Mentions the target in an ambiguous, clickbait, investigative, or debatable context where transcript/frames are needed to be sure.",
      "- NORMAL_OR_POSITIVE: Clearly benign supportive clip, fan appreciation, neutral routine mention, or ordinary educational video with NO harm/piracy/impersonation.",
      "- UNRELATED: Clearly about a different person, brand, product, movie, game, or unrelated topic.",
      "",
      "Return strict JSON ONLY:",
      '{"items":[{"index":0,"isAboutTarget":true,"verdict":"NEEDS_DEEP_CHECK","confidence":0.85,"reason":"short reason"}]}',
      "",
      "Candidates:",
      JSON.stringify(itemsPrompt),
    ].join("\n");

    try {
      const response = await fetcher("https://api.sarvam.ai/v2/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-subscription-key": apiKey,
        },
        body: JSON.stringify({
          model: "sarvam-105b",
          temperature: 0,
          reasoning_effort: "low",
          max_tokens: 2048,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "Filter out unrelated namesake videos and clearly benign normal videos with high precision. Output strict JSON only.",
            },
            { role: "user", content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!response.ok) {
        logger.warn("Sarvam candidate screener returned non-OK status; keeping batch", {
          status: response.status,
        });
        kept.push(...batch);
        continue;
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const raw = payload.choices?.[0]?.message?.content?.trim();
      if (!raw) {
        kept.push(...batch);
        continue;
      }

      const parsed = ScreeningResponseSchema.parse(parseJsonObjectFromModelText(raw));
      const byIndex = new Map(parsed.items.map((item) => [item.index, item]));

      for (let i = 0; i < batch.length; i += 1) {
        const candidate = batch[i]!;
        const decision = byIndex.get(i);
        if (!decision) {
          kept.push(candidate);
          continue;
        }

        const shouldDropIrrelevant =
          (!decision.isAboutTarget || decision.verdict === "UNRELATED") &&
          decision.confidence >= DROP_CONFIDENCE_THRESHOLD;
        const shouldDropNormal =
          decision.verdict === "NORMAL_OR_POSITIVE" &&
          decision.confidence >= DROP_CONFIDENCE_THRESHOLD;

        if (shouldDropIrrelevant) {
          filteredIrrelevantCount += 1;
          if (filteredSamples.length < 10) {
            filteredSamples.push({
              title: candidate.title,
              channelName: candidate.channelName,
              verdict: "UNRELATED",
              reason: decision.reason,
            });
          }
          continue;
        }

        if (shouldDropNormal) {
          filteredNormalCount += 1;
          if (filteredSamples.length < 10) {
            filteredSamples.push({
              title: candidate.title,
              channelName: candidate.channelName,
              verdict: "NORMAL_OR_POSITIVE",
              reason: decision.reason,
            });
          }
          continue;
        }

        kept.push(candidate);
      }
    } catch (error) {
      logger.warn("Sarvam candidate screener failed; failing open for batch", {
        error: error instanceof Error ? error.message : "unknown",
      });
      kept.push(...batch);
    }
  }

  return {
    kept,
    filteredIrrelevantCount,
    filteredNormalCount,
    filteredByExclusionCount,
    filteredSamples,
  };
}
