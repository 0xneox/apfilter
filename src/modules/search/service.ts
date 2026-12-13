import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import type { Database, Json } from "@/lib/supabase/types";
import { collectTerms, parseBooleanQuery } from "@/modules/search/boolean-query";
import type { CreateSearchInput, UpdateSearchInput } from "@/modules/search/schema";
import { generateVariants } from "@/modules/search/variants";

type SearchRow = Database["public"]["Tables"]["search"]["Row"];
type SearchInsert = Database["public"]["Tables"]["search"]["Insert"];
type SearchUpdate = Database["public"]["Tables"]["search"]["Update"];

export type VariantPreview = Record<string, string[]>;

export function searchNameConflictError(error: {
  code?: string;
  message?: string;
}): AppError | null {
  if (error.code !== "23505" || !error.message?.includes("uq_search_client_name")) {
    return null;
  }

  return new AppError("A search with this name already exists for this client. Choose a different name.", {
    code: "SEARCH_NAME_CONFLICT",
    statusCode: 409,
    cause: error,
  });
}

/**
 * Preview the variant suggestions for a keyword expression (SC-3). Existing
 * approved variants win; otherwise suggestions are generated fresh. Returns an
 * empty map for an invalid expression so the UI can prompt for a fix.
 */
export function buildVariantPreview(
  keywords: string,
  approved: Record<string, string[]> = {},
): VariantPreview {
  const parsed = parseBooleanQuery(keywords);
  if (!parsed.ok || !parsed.ast) return {};

  const preview: VariantPreview = {};
  for (const term of collectTerms(parsed.ast)) {
    preview[term] = approved[term] ?? generateVariants(term);
  }
  return preview;
}

/**
 * The literal query strings a scan should send to a connector for a search:
 * every term in the boolean expression plus its approved variants (SC-2/SC-3).
 * The detection matcher (Sprint 4) still applies the full expression; discovery
 * only needs a broad net of terms to fetch candidate posts.
 */
export function buildSearchQueryTexts(
  search: Pick<SearchRow, "keywords" | "approved_variants">,
): string[] {
  const parsed = parseBooleanQuery(search.keywords);
  if (!parsed.ok || !parsed.ast) return [];

  const raw = search.approved_variants;
  const approved =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, string[]>)
      : {};

  const seen = new Set<string>();
  const texts: string[] = [];
  for (const term of collectTerms(parsed.ast)) {
    for (const value of [term, ...(approved[term] ?? [])]) {
      const trimmed = value.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      texts.push(trimmed);
    }
  }
  return texts;
}

/** Build the insert row for a new search. Pure for testing. */
export function buildSearchRow(input: CreateSearchInput): SearchInsert {
  return {
    client_id: input.clientId,
    owner_id: input.ownerId,
    category: input.category,
    name: input.name,
    keywords: input.keywords,
    approved_variants: input.approvedVariants as Json,
    exclusion_keywords: input.exclusionKeywords,
    exclusion_accounts: input.exclusionAccounts,
    exclusion_domains: input.exclusionDomains,
    platforms: input.platforms,
    languages: input.languages,
    schedule: input.schedule,
    interval_hours: input.intervalHours,
    back_search_from: input.backSearchFrom,
    back_search_to: input.backSearchTo,
    confidence_threshold: input.confidenceThreshold,
    linked_entity_ids: input.linkedEntityIds,
    status: "draft",
  };
}

/** Build a partial update row from a validated patch. Pure for testing. */
export function buildSearchPatch(input: UpdateSearchInput): SearchUpdate {
  const patch: SearchUpdate = {};
  if (input.ownerId !== undefined) patch.owner_id = input.ownerId;
  if (input.category !== undefined) patch.category = input.category;
  if (input.name !== undefined) patch.name = input.name;
  if (input.keywords !== undefined) patch.keywords = input.keywords;
  if (input.approvedVariants !== undefined) patch.approved_variants = input.approvedVariants as Json;
  if (input.exclusionKeywords !== undefined) patch.exclusion_keywords = input.exclusionKeywords;
  if (input.exclusionAccounts !== undefined) patch.exclusion_accounts = input.exclusionAccounts;
  if (input.exclusionDomains !== undefined) patch.exclusion_domains = input.exclusionDomains;
  if (input.platforms !== undefined) patch.platforms = input.platforms;
  if (input.languages !== undefined) patch.languages = input.languages;
  if (input.schedule !== undefined) patch.schedule = input.schedule;
  if (input.intervalHours !== undefined) patch.interval_hours = input.intervalHours;
  if (input.backSearchFrom !== undefined) patch.back_search_from = input.backSearchFrom;
  if (input.backSearchTo !== undefined) patch.back_search_to = input.backSearchTo;
  if (input.confidenceThreshold !== undefined) patch.confidence_threshold = input.confidenceThreshold;
  if (input.linkedEntityIds !== undefined) patch.linked_entity_ids = input.linkedEntityIds;
  if (input.status !== undefined) patch.status = input.status;
  return patch;
}

export async function createSearch(
  supabase: SupabaseClient<Database>,
  input: CreateSearchInput,
): Promise<SearchRow> {
  const { data, error } = await supabase
    .from("search")
    .insert(buildSearchRow(input))
    .select("*")
    .single();
  if (error) {
    const conflict = searchNameConflictError(error);
    if (conflict) throw conflict;
    throw new Error(error.message);
  }
  if (!data) throw new Error("Failed to create search");
  return data;
}

export async function listSearches(
  supabase: SupabaseClient<Database>,
  clientId?: string,
): Promise<SearchRow[]> {
  let query = supabase.from("search").select("*").order("updated_at", { ascending: false });
  if (clientId) query = query.eq("client_id", clientId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function getSearch(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<SearchRow | null> {
  const { data, error } = await supabase.from("search").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function getSearchByClientAndName(
  supabase: SupabaseClient<Database>,
  clientId: string,
  name: string,
): Promise<Pick<SearchRow, "id" | "name"> | null> {
  const { data, error } = await supabase
    .from("search")
    .select("id, name")
    .eq("client_id", clientId)
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateSearch(
  supabase: SupabaseClient<Database>,
  id: string,
  input: UpdateSearchInput,
): Promise<SearchRow> {
  const { data, error } = await supabase
    .from("search")
    .update(buildSearchPatch(input))
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to update search");
  return data;
}

export async function deleteSearch(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<void> {
  const { error } = await supabase.from("search").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
