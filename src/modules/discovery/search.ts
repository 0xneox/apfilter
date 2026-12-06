import type { SupabaseClient } from "@supabase/supabase-js";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { GeminiClassificationProvider } from "@/modules/classification/gemini-classifier";
import { OpenAIClassificationProvider } from "@/modules/classification/openai-classifier";
import {
  queryFilteredDiscoveries,
  type DiscoveryFilterOptions,
  type EnrichedDiscoveryItem,
} from "@/modules/discovery/queries";

const logger = createLogger("discovery-search");

export type SearchMode = "keyword" | "semantic" | "hybrid";

export interface SearchDiscoveriesOptions extends DiscoveryFilterOptions {
  mode?: SearchMode;
}

export function mergeHybridCandidateIds(options: {
  semanticMatches: Array<{ videoId: string; similarity: number }>;
  fulltextIds: string[];
  keywordFallbackIds: string[];
}): { orderedIds: string[]; similarityByVideo: Map<string, number> } {
  const similarityByVideo = new Map<string, number>();
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  for (const match of options.semanticMatches) {
    similarityByVideo.set(match.videoId, match.similarity);
    if (!seen.has(match.videoId)) {
      seen.add(match.videoId);
      orderedIds.push(match.videoId);
    }
  }

  for (const id of options.fulltextIds) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  for (const id of options.keywordFallbackIds) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  return { orderedIds, similarityByVideo };
}

async function generateQueryEmbedding(text: string): Promise<string | null> {
  const envStatus = getEnvironmentStatus();
  const provider = envStatus.geminiConfigured
    ? new GeminiClassificationProvider()
    : envStatus.openaiConfigured
      ? new OpenAIClassificationProvider()
      : null;

  if (!provider) return null;

  try {
    const result = await provider.generateEmbedding(text);
    if (result.vector.length === 1536) {
      return `[${result.vector.join(",")}]`;
    }
    return null;
  } catch (error) {
    logger.warn("Query embedding generation failed; falling back to text search", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

export async function searchDiscoveries(
  options: SearchDiscoveriesOptions = {},
  client?: SupabaseClient<Database>,
): Promise<{
  items: EnrichedDiscoveryItem[];
  modeUsed: SearchMode;
  error: string | null;
}> {
  const mode: SearchMode = options.mode ?? "keyword";
  const query = options.query?.trim() ?? "";

  if (!query || mode === "keyword") {
    const res = await queryFilteredDiscoveries(options, client);
    return { items: res.items, modeUsed: "keyword", error: res.error };
  }

  const supabase = client ?? (await createServerSupabaseClient());
  const limit = options.limit ?? 200;

  let semanticMatches: Array<{ videoId: string; similarity: number }> = [];
  let fulltextIds: string[] = [];

  if (mode === "semantic" || mode === "hybrid") {
    const vectorLiteral = await generateQueryEmbedding(query);
    if (vectorLiteral) {
      const { data: semData, error: semError } = await supabase.rpc(
        "search_analyses_semantic",
        {
          query_embedding: vectorLiteral,
          match_target_id: options.targetId ?? null,
          match_count: Math.min(limit, 200),
          min_similarity: 0.35,
        },
      );
      if (semError) {
        logger.warn("Semantic search RPC unavailable or failed", {
          error: semError.message,
        });
      } else if (Array.isArray(semData)) {
        semanticMatches = semData.map((row) => ({
          videoId: row.video_id,
          similarity: row.similarity,
        }));
      }
    }
  }

  if (mode === "hybrid") {
    const { data: ftData, error: ftError } = await supabase.rpc(
      "search_videos_fulltext",
      {
        search_query: query,
        match_target_id: options.targetId ?? null,
        match_count: Math.min(limit, 200),
      },
    );
    if (ftError) {
      logger.warn("Full-text search RPC unavailable or failed", {
        error: ftError.message,
      });
    } else if (Array.isArray(ftData)) {
      fulltextIds = ftData.map((row) => row.video_id);
    }
  }

  // Always include substring matches in hybrid mode (important for Devanagari/exact handles)
  // or when semantic RPC returned nothing.
  let keywordFallbackIds: string[] = [];
  if (mode === "hybrid" || (semanticMatches.length === 0 && fulltextIds.length === 0)) {
    const keywordRes = await queryFilteredDiscoveries(
      { ...options, query },
      supabase,
    );
    keywordFallbackIds = keywordRes.items.map((item) => item.video.id);
  }

  const { orderedIds, similarityByVideo } = mergeHybridCandidateIds({
    semanticMatches,
    fulltextIds,
    keywordFallbackIds,
  });

  if (orderedIds.length === 0) {
    return { items: [], modeUsed: mode, error: null };
  }

  // Enrich matched videoIds WITHOUT re-applying substring `query` filter so semantic matches aren't dropped.
  const enrichedRes = await queryFilteredDiscoveries(
    {
      ...options,
      videoIds: orderedIds,
      query: undefined,
      limit,
    },
    supabase,
  );

  if (enrichedRes.error) {
    return { items: [], modeUsed: mode, error: enrichedRes.error };
  }

  const byId = new Map(enrichedRes.items.map((item) => [item.video.id, item]));
  const orderedItems: EnrichedDiscoveryItem[] = [];
  for (const id of orderedIds) {
    const item = byId.get(id);
    if (!item) continue;
    orderedItems.push({
      ...item,
      similarityScore: similarityByVideo.get(id) ?? null,
    });
  }

  return { items: orderedItems, modeUsed: mode, error: null };
}

