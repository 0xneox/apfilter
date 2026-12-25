import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { parseJsonObjectFromModelText } from "@/modules/classification/prompts";
import type { SearchCategory } from "@/modules/search/schema";
import { z } from "zod";

const logger = createLogger("sarvam-query-planner");

const PlannerOutputSchema = z.object({
  variants: z.record(z.array(z.string())).default({}),
  additionalKeywords: z.string().default(""),
  exclusionKeywords: z.array(z.string()).default([]),
  disambiguationSummary: z.string().default(""),
});

export interface AgentQuerySuggestion {
  provider: "sarvam-105b" | "deterministic-fallback";
  variants: Record<string, string[]>;
  additionalKeywords: string;
  exclusionKeywords: string[];
  disambiguationSummary: string;
}

function deterministicFallbackSuggestion(input: {
  monitoredNames: string[];
  category: SearchCategory;
  contextNotes?: string;
}): AgentQuerySuggestion {
  const variants: Record<string, string[]> = {};
  for (const name of input.monitoredNames) {
    variants[name] = [];
  }

  const additionalKeywords =
    input.category === "defamation"
      ? "scam OR fraud OR fake OR exposed OR allegation"
      : input.category === "piracy"
        ? '"full video" OR download OR leak OR "hd copy"'
        : 'official OR "real account" OR fake OR impersonator';

  return {
    provider: "deterministic-fallback",
    variants,
    additionalKeywords,
    exclusionKeywords: [],
    disambiguationSummary: input.contextNotes?.trim() ?? "",
  };
}

/**
 * Use Sarvam-105B to produce accurate requested-language name variants,
 * high-signal adverse query terms, and unrelated-namesake exclusions so
 * discovery scans do not pull normal or unrelated videos.
 */
export async function suggestAgentConfigWithSarvam(input: {
  monitoredNames: string[];
  category: SearchCategory;
  contextNotes?: string;
  languages?: string[];
}): Promise<AgentQuerySuggestion> {
  const env = getServerEnv();
  if (!env.SARVAM_API_KEY) {
    return deterministicFallbackSuggestion(input);
  }

  const languages = input.languages?.length ? input.languages : ["en", "hi"];
  const prompt = [
    "You configure a reputation and brand monitoring agent for the requested languages.",
    "Given the monitored name(s), monitoring category, and optional context about who the person/brand is, return strict JSON ONLY:",
    "{",
    '  "variants": { "<exact input name>": ["accurate spelling or transliteration in a requested language (max 3)"] },',
    '  "additionalKeywords": "concise boolean OR string of 4-6 high-signal adverse keywords (e.g. scam OR fraud OR exposed OR fake)",',
    '  "exclusionKeywords": ["up to 6 unrelated namesake/off-topic keywords to filter out"],',
    '  "disambiguationSummary": "1 concise sentence describing who the target is so unrelated people/brands are rejected"',
    "}",
    "",
    `Monitored names: ${input.monitoredNames.join(", ")}`,
    `Category: ${input.category}`,
    `Languages: ${languages.join(", ")}`,
    `User-supplied context: ${input.contextNotes?.trim() || "None provided"}`,
    "",
    "Rules:",
    "- Suggest accurate, natural name variants only in the requested languages and scripts; never invent garbled transliterations.",
    "- If a requested-language variant is uncertain, omit it rather than guessing.",
    "- Keep additionalKeywords tightly focused on adverse/harmful intent so normal appreciative or unrelated videos are avoided.",
  ].join("\n");

  try {
    const response = await fetch("https://api.sarvam.ai/v2/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-subscription-key": env.SARVAM_API_KEY,
      },
      body: JSON.stringify({
        model: "sarvam-105b",
        temperature: 0.1,
        reasoning_effort: "low",
        max_tokens: 1024,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are a multilingual search engineer. Follow the requested languages and scripts; output strict JSON only.",
          },
          { role: "user", content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) {
      logger.warn("Sarvam query planner returned non-OK status; using fallback", {
        status: response.status,
      });
      return deterministicFallbackSuggestion(input);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const raw = payload.choices?.[0]?.message?.content?.trim();
    if (!raw) return deterministicFallbackSuggestion(input);

    const parsed = PlannerOutputSchema.parse(parseJsonObjectFromModelText(raw));
    const cleanedVariants: Record<string, string[]> = {};
    for (const name of input.monitoredNames) {
      const list = parsed.variants[name] ?? [];
      cleanedVariants[name] = [
        ...new Set(list.map((v) => v.trim()).filter((v) => v && v.toLowerCase() !== name.toLowerCase())),
      ].slice(0, 3);
    }

    return {
      provider: "sarvam-105b",
      variants: cleanedVariants,
      additionalKeywords: parsed.additionalKeywords.trim(),
      exclusionKeywords: [
        ...new Set(parsed.exclusionKeywords.map((k) => k.trim()).filter(Boolean)),
      ].slice(0, 8),
      disambiguationSummary:
        parsed.disambiguationSummary.trim() || (input.contextNotes?.trim() ?? ""),
    };
  } catch (error) {
    logger.warn("Sarvam query planner failed; using fallback", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return deterministicFallbackSuggestion(input);
  }
}
