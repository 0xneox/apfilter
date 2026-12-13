import { createLogger } from "@/lib/logger";
import { getEnvironmentStatus } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import {
  INITIAL_TARGET_SLUG,
  normalizeStringList,
} from "@/modules/targets/defaults";
import type {
  CreateSearchQueryInput,
  SearchQueryConfig,
  TargetProfile,
  UpdateTargetProfileInput,
} from "@/modules/targets/types";

const logger = createLogger("targets-service");

type TargetRow = Database["public"]["Tables"]["targets"]["Row"];
type SearchQueryRow = Database["public"]["Tables"]["search_queries"]["Row"];

function mapTargetRow(row: TargetRow): TargetProfile {
  return {
    id: row.id,
    slug: row.slug,
    primaryName: row.primary_name,
    aliases: row.aliases,
    contextKeywords: row.context_keywords,
    exclusionKeywords: row.exclusion_keywords,
    disambiguationNotes: row.disambiguation_notes,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSearchQueryRow(row: SearchQueryRow): SearchQueryConfig {
  return {
    id: row.id,
    targetId: row.target_id,
    platform: row.platform,
    queryText: row.query_text,
    includeShorts: row.include_shorts,
    isEnabled: row.is_enabled,
    priority: row.priority,
    lastRunAt: row.last_run_at,
  };
}

export interface TargetWorkspaceState {
  configured: boolean;
  target: TargetProfile | null;
  queries: SearchQueryConfig[];
  error?: string;
}

export async function getActiveTargetWorkspace(): Promise<TargetWorkspaceState> {
  const envStatus = getEnvironmentStatus();
  if (!envStatus.supabasePublicConfigured) {
    return {
      configured: false,
      target: null,
      queries: [],
      error: "Supabase public credentials are not configured.",
    };
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { data: targets, error: targetError } = await supabase
      .from("targets")
      .select("*")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1);

    if (targetError) {
      logger.error("Failed to fetch active target", { message: targetError.message });
      return {
        configured: true,
        target: null,
        queries: [],
        error: targetError.message,
      };
    }

    const activeTarget = targets?.[0];
    if (!activeTarget) {
      const { data: slugTarget } = await supabase
        .from("targets")
        .select("*")
        .eq("slug", INITIAL_TARGET_SLUG)
        .maybeSingle();

      if (!slugTarget) {
        return {
          configured: true,
          target: null,
          queries: [],
          error: "No target profile found in the database. Apply the Supabase migrations to seed the initial target.",
        };
      }

      const { data: queries } = await supabase
        .from("search_queries")
        .select("*")
        .eq("target_id", slugTarget.id)
        .order("priority", { ascending: true });

      return {
        configured: true,
        target: mapTargetRow(slugTarget),
        queries: (queries ?? []).map(mapSearchQueryRow),
      };
    }

    const { data: queries, error: queriesError } = await supabase
      .from("search_queries")
      .select("*")
      .eq("target_id", activeTarget.id)
      .order("priority", { ascending: true });

    if (queriesError) {
      logger.warn("Failed to fetch search queries for active target", {
        targetId: activeTarget.id,
        message: queriesError.message,
      });
    }

    return {
      configured: true,
      target: mapTargetRow(activeTarget),
      queries: (queries ?? []).map(mapSearchQueryRow),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown database error";
    logger.error("Unexpected error reading target workspace", { error });
    return {
      configured: true,
      target: null,
      queries: [],
      error: message,
    };
  }
}

export async function updateTargetProfile(
  targetId: string,
  input: UpdateTargetProfileInput,
): Promise<TargetProfile> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("targets")
    .update({
      primary_name: input.primaryName.trim(),
      aliases: normalizeStringList(input.aliases),
      context_keywords: normalizeStringList(input.contextKeywords),
      exclusion_keywords: normalizeStringList(input.exclusionKeywords),
      disambiguation_notes: input.disambiguationNotes.trim(),
      ...(typeof input.isActive === "boolean" ? { is_active: input.isActive } : {}),
    })
    .eq("id", targetId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update target profile.");
  }

  return mapTargetRow(data);
}

export async function createSearchQuery(
  input: CreateSearchQueryInput,
): Promise<SearchQueryConfig> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("search_queries")
    .insert({
      target_id: input.targetId,
      platform: input.platform,
      query_text: input.queryText.trim(),
      include_shorts: input.includeShorts,
      is_enabled: input.isEnabled,
      priority: input.priority,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to create search query.");
  }

  return mapSearchQueryRow(data);
}

export async function toggleSearchQuery(
  queryId: string,
  isEnabled: boolean,
): Promise<SearchQueryConfig> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("search_queries")
    .update({ is_enabled: isEnabled })
    .eq("id", queryId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update search query.");
  }

  return mapSearchQueryRow(data);
}

export async function deleteSearchQuery(queryId: string): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.from("search_queries").delete().eq("id", queryId);

  if (error) {
    throw new Error(error.message);
  }
}

