/**
 * Review workflow service (Sprint 5) — reads for the review queue / match detail
 * (Screens C, D) and the writes behind a decision.
 *
 * Reads lean on RLS for tenant isolation (the caller only ever sees its own
 * client's matches); because the generated types do not describe joins, related
 * rows are fetched with follow-up `in` queries and merged in memory. The pure
 * filter / sort helpers are exported so they can be unit-tested without a DB.
 *
 * Writes:
 *   * recordDecision          — append-only decision + match status/labels (RV-4/5)
 *   * recordBulkDecisions     — the same audit record per selected item (RV-6)
 *   * addMatchComment         — internal comment (RV-9)
 *   * resolveSuggestedExclusion — accept/reject a dismissal-derived suggestion,
 *                                 applying it to the search when accepted (RV-8)
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { Database, MatchStatus, SignalType } from "@/lib/supabase/types";
import {
  exclusionColumnFor,
  filterValidLabels,
  statusForDecision,
  suggestedExclusionFor,
  type ExclusionRuleType,
  type MatchDecisionInput,
} from "@/modules/review/taxonomy";

const logger = createLogger("review-service");

type MatchRow = Database["public"]["Tables"]["match"]["Row"];
type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type SearchRow = Database["public"]["Tables"]["search"]["Row"];
type SignalRow = Database["public"]["Tables"]["signal"]["Row"];
type DecisionRow = Database["public"]["Tables"]["match_decision"]["Row"];
type CommentRow = Database["public"]["Tables"]["match_comment"]["Row"];
type SuggestedExclusionRow = Database["public"]["Tables"]["suggested_exclusion"]["Row"];

const MATCH_FETCH_BATCH_SIZE = 250;

export type ReviewStatusFilter = MatchStatus | "all";
export type ReviewSort = "confidence" | "recency";

export interface MatchListFilters {
  searchId?: string;
  platform?: string;
  language?: string;
  account?: string;
  signalType?: SignalType | "all";
  status?: ReviewStatusFilter;
  dateFrom?: string;
  dateTo?: string;
  minConfidence?: number;
  sort?: ReviewSort;
  limit?: number;
  offset?: number;
}

export interface MatchListItem {
  match: MatchRow;
  video: VideoRow;
  search: SearchRow;
  signalTypes: SignalType[];
}

export interface MatchDetailData {
  match: MatchRow;
  video: VideoRow;
  search: SearchRow;
  signals: SignalRow[];
  decisions: DecisionRow[];
  comments: CommentRow[];
  suggestedExclusions: SuggestedExclusionRow[];
  /** Matches from the same account, for the repeat-offender roll-up (RV-7). */
  accountMatchCount: number;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/** The date a queue user thinks of: when the post went up, else when found. */
export function effectiveMatchDate(item: MatchListItem): string {
  return item.video.published_at ?? item.match.created_at;
}

export function isVisibleInReviewQueue(match: Pick<MatchRow, "metadata">): boolean {
  const metadata = match.metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return true;
  return (metadata as Record<string, unknown>).meetsThreshold !== false;
}

export function matchesFilters(item: MatchListItem, filters: MatchListFilters): boolean {
  if (!isVisibleInReviewQueue(item.match)) return false;
  if (filters.status && filters.status !== "all" && item.match.status !== filters.status) {
    return false;
  }
  if (filters.searchId && item.match.search_id !== filters.searchId) return false;
  if (filters.platform && filters.platform !== "all" && item.video.platform !== filters.platform) {
    return false;
  }
  if (filters.language && filters.language !== "all" && item.video.language !== filters.language) {
    return false;
  }
  if (filters.signalType && filters.signalType !== "all" && !item.signalTypes.includes(filters.signalType)) {
    return false;
  }
  if (filters.account) {
    const needle = filters.account.toLowerCase();
    const haystack = `${item.video.channel_name ?? ""} ${item.video.channel_id ?? ""}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (filters.minConfidence !== undefined && item.match.confidence < filters.minConfidence) {
    return false;
  }
  const date = effectiveMatchDate(item);
  if (filters.dateFrom && date < filters.dateFrom) return false;
  if (filters.dateTo && date > filters.dateTo) return false;
  return true;
}

/** Confidence first (dest), then recency; or the reverse for the recency sort. */
export function sortMatchItems(items: MatchListItem[], sort: ReviewSort = "confidence"): MatchListItem[] {
  return [...items].sort((a, b) => {
    if (sort === "recency") {
      const byDate = effectiveMatchDate(b).localeCompare(effectiveMatchDate(a));
      if (byDate !== 0) return byDate;
      return b.match.confidence - a.match.confidence;
    }
    if (b.match.confidence !== a.match.confidence) {
      return b.match.confidence - a.match.confidence;
    }
    return effectiveMatchDate(b).localeCompare(effectiveMatchDate(a));
  });
}

/** Account key for the roll-up view: the channel id, else its name. */
export function accountKeyFor(video: Pick<VideoRow, "channel_id" | "channel_name">): string | null {
  if (video.channel_id) return video.channel_id;
  if (video.channel_name) return video.channel_name;
  return null;
}

/** The strongest matched term across a match's non-LLM signals (RV-8 context). */
export function strongestMatchedTerm(signals: SignalRow[]): string | null {
  const ranked = signals
    .filter((signal) => signal.signal_type !== "llm")
    .sort((a, b) => Number(b.contribution) - Number(a.contribution));
  for (const signal of ranked) {
    const detail = signal.detail as { matchedTerms?: unknown; matchedText?: unknown };
    const terms = Array.isArray(detail?.matchedTerms) ? detail.matchedTerms : [];
    const first = terms.find((term): term is string => typeof term === "string" && term.trim().length > 0);
    if (first) return first;
    if (typeof detail?.matchedText === "string" && detail.matchedText.trim()) {
      return detail.matchedText.trim();
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function loadSignalsForMatches(
  supabase: SupabaseClient<Database>,
  matchIds: string[],
): Promise<{ items: Map<string, SignalRow[]>; error?: string }> {
  const items = new Map<string, SignalRow[]>();
  for (let offset = 0; offset < matchIds.length; offset += MATCH_FETCH_BATCH_SIZE) {
    const chunk = matchIds.slice(offset, offset + MATCH_FETCH_BATCH_SIZE);
    const { data, error } = await supabase.from("signal").select("*").in("match_id", chunk);
    if (error) return { items, error: error.message };
    for (const signal of data ?? []) {
      const bucket = items.get(signal.match_id) ?? [];
      bucket.push(signal);
      items.set(signal.match_id, bucket);
    }
  }
  return { items };
}

/** Review-queue listing: scored matches for the caller's clients (Screen C). */
export async function listMatches(
  supabase: SupabaseClient<Database>,
  filters: MatchListFilters = {},
): Promise<{ items: MatchListItem[]; hasMore: boolean; total: number; error?: string }> {
  const matchRows: MatchRow[] = [];
  let databaseOffset = 0;
  while (true) {
    let query = supabase
      .from("match")
      .select("*")
      .order("confidence", { ascending: false })
      .order("created_at", { ascending: false })
      .range(databaseOffset, databaseOffset + MATCH_FETCH_BATCH_SIZE - 1);

    if (filters.searchId) query = query.eq("search_id", filters.searchId);
    if (filters.status && filters.status !== "all") query = query.eq("status", filters.status);
    if (filters.minConfidence !== undefined) query = query.gte("confidence", filters.minConfidence);
    query = query.or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true");

    const { data, error } = await query;
    if (error) return { items: [], hasMore: false, total: 0, error: error.message };
    const batch = data ?? [];
    matchRows.push(...batch);
    databaseOffset += batch.length;
    if (batch.length < MATCH_FETCH_BATCH_SIZE) break;
  }
  if (matchRows.length === 0) return { items: [], hasMore: false, total: 0 };

  const signalResult = await loadSignalsForMatches(
    supabase,
    matchRows.map((row) => row.id),
  );
  if (signalResult.error) {
    return { items: [], hasMore: false, total: 0, error: signalResult.error };
  }
  const signalByMatch = signalResult.items;

  // Optionally narrow to matches carrying a given signal type.
  let filtered = matchRows;
  if (filters.signalType && filters.signalType !== "all") {
    filtered = filtered.filter((row) =>
      (signalByMatch.get(row.id) ?? []).some((signal) => signal.signal_type === filters.signalType),
    );
  }
  if (filtered.length === 0) return { items: [], hasMore: false, total: 0 };

  const videoIds = [...new Set(filtered.map((row) => row.content_item_id))];
  const searchIds = [...new Set(filtered.map((row) => row.search_id))];
  const videoRows: VideoRow[] = [];
  const searchRows: SearchRow[] = [];
  for (let offset = 0; offset < videoIds.length; offset += MATCH_FETCH_BATCH_SIZE) {
    const { data, error } = await supabase
      .from("discovered_videos")
      .select("*")
      .in("id", videoIds.slice(offset, offset + MATCH_FETCH_BATCH_SIZE));
    if (error) return { items: [], hasMore: false, total: 0, error: error.message };
    videoRows.push(...(data ?? []));
  }
  for (let offset = 0; offset < searchIds.length; offset += MATCH_FETCH_BATCH_SIZE) {
    const { data, error } = await supabase
      .from("search")
      .select("*")
      .in("id", searchIds.slice(offset, offset + MATCH_FETCH_BATCH_SIZE));
    if (error) return { items: [], hasMore: false, total: 0, error: error.message };
    searchRows.push(...(data ?? []));
  }

  const videoById = new Map(videoRows.map((video) => [video.id, video]));
  const searchById = new Map(searchRows.map((search) => [search.id, search]));

  const items: MatchListItem[] = [];
  for (const match of filtered) {
    const video = videoById.get(match.content_item_id);
    const search = searchById.get(match.search_id);
    if (!video || !search) continue;
    items.push({
      match,
      video,
      search,
      signalTypes: [...new Set((signalByMatch.get(match.id) ?? []).map((s) => s.signal_type))],
    });
  }

  const kept = items.filter((item) => matchesFilters(item, filters));
  const sorted = sortMatchItems(kept, filters.sort ?? "confidence");
  const limit = Math.max(1, Math.min(filters.limit ?? 50, 100));
  const offset = Math.max(0, filters.offset ?? 0);
  return {
    items: sorted.slice(offset, offset + limit),
    hasMore: sorted.length > offset + limit,
    total: sorted.length,
  };
}

/** Everything Screen D needs for one match. */
export async function getMatchDetail(
  supabase: SupabaseClient<Database>,
  matchId: string,
): Promise<MatchDetailData | null> {
  const { data: match } = await supabase.from("match").select("*").eq("id", matchId).maybeSingle();
  if (!match) return null;

  const [{ data: video }, { data: search }, signalsRes, decisionsRes, commentsRes, suggestionsRes] =
    await Promise.all([
      supabase.from("discovered_videos").select("*").eq("id", match.content_item_id).maybeSingle(),
      supabase.from("search").select("*").eq("id", match.search_id).maybeSingle(),
      supabase
        .from("signal")
        .select("*")
        .eq("match_id", match.id)
        .order("contribution", { ascending: false }),
      supabase
        .from("match_decision")
        .select("*")
        .eq("match_id", match.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("match_comment")
        .select("*")
        .eq("match_id", match.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("suggested_exclusion")
        .select("*")
        .eq("match_id", match.id)
        .order("created_at", { ascending: false }),
    ]);

  if (!video || !search) return null;

  const accountMatchCount = await countAccountMatches(supabase, video);

  return {
    match,
    video,
    search,
    signals: signalsRes.data ?? [],
    decisions: decisionsRes.data ?? [],
    comments: commentsRes.data ?? [],
    suggestedExclusions: suggestionsRes.data ?? [],
    accountMatchCount,
  };
}

async function countAccountMatches(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
): Promise<number> {
  let videoQuery = supabase.from("discovered_videos").select("id");
  if (video.channel_id) {
    videoQuery = videoQuery.eq("channel_id", video.channel_id);
  } else if (video.channel_name) {
    videoQuery = videoQuery.eq("channel_name", video.channel_name);
  } else {
    return 0;
  }
  const { data: videos } = await videoQuery;
  const ids = (videos ?? []).map((row) => row.id);
  if (ids.length === 0) return 0;
  const { count } = await supabase
    .from("match")
    .select("id", { count: "exact", head: true })
    .in("content_item_id", ids)
    .or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true");
  return count ?? 0;
}

/** Per-status counts for the queue's status tabs (RV-1). */
export async function getStatusCounts(
  supabase: SupabaseClient<Database>,
): Promise<Record<MatchStatus, number>> {
  const statuses: MatchStatus[] = ["new", "confirmed", "dismissed", "escalated"];
  const entries = await Promise.all(
    statuses.map(async (status) => {
      const { count } = await supabase
        .from("match")
        .select("id", { count: "exact", head: true })
        .eq("status", status)
        .or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true");
      return [status, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<MatchStatus, number>;
}

/** All matches from one account, for repeat-offender review (RV-7). */
export async function listAccountMatches(
  supabase: SupabaseClient<Database>,
  accountKey: string,
): Promise<{ accountName: string | null; items: MatchListItem[] }> {
  const { data: videos } = await supabase
    .from("discovered_videos")
    .select("*")
    .or(`channel_id.eq.${accountKey},channel_name.eq.${accountKey}`);
  const videoRows = videos ?? [];
  if (videoRows.length === 0) return { accountName: null, items: [] };

  const videoById = new Map(videoRows.map((video) => [video.id, video]));
  const { data: matches } = await supabase
    .from("match")
    .select("*")
    .in("content_item_id", videoRows.map((video) => video.id))
    .or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true");
  const matchRows = matches ?? [];
  if (matchRows.length === 0) return { accountName: videoRows[0]!.channel_name, items: [] };

  const searchIds = [...new Set(matchRows.map((row) => row.search_id))];
  const { data: searches } = await supabase.from("search").select("*").in("id", searchIds);
  const searchById = new Map((searches ?? []).map((search) => [search.id, search]));
  const signalResult = await loadSignalsForMatches(
    supabase,
    matchRows.map((row) => row.id),
  );
  if (signalResult.error) throw new Error(signalResult.error);

  const items: MatchListItem[] = [];
  for (const match of matchRows) {
    const video = videoById.get(match.content_item_id);
    const search = searchById.get(match.search_id);
    if (!video || !search) continue;
    items.push({
      match,
      video,
      search,
      signalTypes: [
        ...new Set((signalResult.items.get(match.id) ?? []).map((signal) => signal.signal_type)),
      ],
    });
  }
  const sorted = sortMatchItems(items, "recency");
  return { accountName: videoRows[0]!.channel_name, items: sorted };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export interface RecordDecisionInput {
  matchId: string;
  actorId: string;
  decision: MatchDecisionInput;
  reasonCode?: string | null;
  reason?: string | null;
  labels?: string[] | null;
}

export interface RecordDecisionResult {
  decision: DecisionRow;
  status: MatchStatus;
  labels: string[];
  suggestedExclusion: SuggestedExclusionRow | null;
}

/**
 * Record a decision: append the audit row, set the match status + labels, and
 * (for an exclusion-worthy dismissal) raise a suggested exclusion (RV-4/5/8).
 */
export async function recordDecision(
  supabase: SupabaseClient<Database>,
  input: RecordDecisionInput,
): Promise<RecordDecisionResult> {
  const { data: match, error: matchError } = await supabase
    .from("match")
    .select("*")
    .eq("id", input.matchId)
    .maybeSingle();
  if (matchError || !match) {
    throw new Error(matchError?.message ?? `Match ${input.matchId} not found.`);
  }

  const { data: search } = await supabase
    .from("search")
    .select("id, category")
    .eq("id", match.search_id)
    .maybeSingle();
  const category = search?.category ?? null;

  const labels = input.decision === "confirmed" ? filterValidLabels(category, input.labels ?? []) : [];
  const status = statusForDecision(input.decision) as MatchStatus;

  const { data: decision, error: decisionError } = await supabase
    .from("match_decision")
    .insert({
      match_id: match.id,
      client_id: match.client_id,
      actor_id: input.actorId,
      decision: input.decision,
      reason_code: input.reasonCode ?? "",
      reason: input.reason ?? "",
      labels,
    })
    .select("*")
    .single();
  if (decisionError || !decision) {
    throw new Error(decisionError?.message ?? "Failed to record decision.");
  }

  const patch: Database["public"]["Tables"]["match"]["Update"] = { status };
  // Confirming replaces the labels; other decisions leave them untouched.
  if (input.decision === "confirmed" || input.decision === "reopened") patch.labels = labels;
  const { error: updateError } = await supabase.from("match").update(patch).eq("id", match.id);
  if (updateError) throw new Error(updateError.message);

  let suggestedExclusion: SuggestedExclusionRow | null = null;
  if (input.decision === "dismissed") {
    suggestedExclusion = await maybeCreateSuggestedExclusion(supabase, {
      match,
      actorId: input.actorId,
      reasonCode: input.reasonCode ?? null,
      reason: input.reason ?? "",
      category,
    });
  }

  logger.info("Recorded match decision", {
    matchId: match.id,
    decision: input.decision,
    status,
    labels,
    suggestedExclusion: suggestedExclusion?.rule_value ?? null,
  });

  return { decision, status, labels, suggestedExclusion };
}

async function maybeCreateSuggestedExclusion(
  supabase: SupabaseClient<Database>,
  params: {
    match: MatchRow;
    actorId: string;
    reasonCode: string | null;
    reason: string;
    category: string | null;
  },
): Promise<SuggestedExclusionRow | null> {
  const { data: video } = await supabase
    .from("discovered_videos")
    .select("*")
    .eq("id", params.match.content_item_id)
    .maybeSingle();
  const { data: signals } = await supabase
    .from("signal")
    .select("*")
    .eq("match_id", params.match.id);

  const suggestion = suggestedExclusionFor(params.reasonCode, {
    matchedTerm: strongestMatchedTerm(signals ?? []),
    accountHandle: readChannelHandle(video?.raw_metadata),
    accountName: video?.channel_name ?? null,
    canonicalUrl: video?.canonical_url ?? null,
  });
  if (!suggestion) return null;

  const { data, error } = await supabase
    .from("suggested_exclusion")
    .upsert(
      {
        client_id: params.match.client_id,
        search_id: params.match.search_id,
        match_id: params.match.id,
        rule_type: suggestion.ruleType,
        rule_value: suggestion.ruleValue,
        reason: params.reason,
        created_by: params.actorId,
      },
      { onConflict: "search_id,rule_type,rule_value", ignoreDuplicates: true },
    )
    .select("*")
    .maybeSingle();
  if (error) {
    logger.warn("Could not raise suggested exclusion", { error: error.message });
    return null;
  }
  return data ?? null;
}

function readChannelHandle(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = (raw as { channelHandle?: unknown }).channelHandle;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export interface BulkDecisionResult {
  updated: number;
  failed: number;
  errors: string[];
  suggestedExclusions: number;
}

/** Apply the same decision to many matches, auditing each item (RV-6). */
export async function recordBulkDecisions(
  supabase: SupabaseClient<Database>,
  matchIds: string[],
  input: Omit<RecordDecisionInput, "matchId">,
): Promise<BulkDecisionResult> {
  let updated = 0;
  let failed = 0;
  let suggestedExclusions = 0;
  const errors: string[] = [];

  for (const matchId of matchIds) {
    try {
      const result = await recordDecision(supabase, { ...input, matchId });
      updated += 1;
      if (result.suggestedExclusion) suggestedExclusions += 1;
    } catch (error) {
      failed += 1;
      errors.push(error instanceof Error ? error.message : "unknown error");
    }
  }

  return { updated, failed, errors, suggestedExclusions };
}

/** Add an internal comment to a match (RV-9). */
export async function addMatchComment(
  supabase: SupabaseClient<Database>,
  params: { matchId: string; authorId: string; body: string },
): Promise<CommentRow> {
  const { data: match } = await supabase
    .from("match")
    .select("id, client_id")
    .eq("id", params.matchId)
    .maybeSingle();
  if (!match) throw new Error(`Match ${params.matchId} not found.`);

  const { data, error } = await supabase
    .from("match_comment")
    .insert({
      match_id: match.id,
      client_id: match.client_id,
      author_id: params.authorId,
      body: params.body.trim(),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to add comment.");
  return data;
}

export type SuggestedExclusionAction = "accept" | "reject";

export interface ResolveSuggestionResult {
  suggestion: SuggestedExclusionRow;
  applied: boolean;
  exclusionValue?: string;
}

/**
 * Accept or reject a suggested exclusion. Accepting appends the rule value to
 * the target search's exclusion list (RV-8). The caller passes a client that is
 * permitted to update the search (an admin/service-role client), because search
 * configuration is admin-owned.
 */
export async function resolveSuggestedExclusion(
  supabase: SupabaseClient<Database>,
  params: { id: string; actorId: string; action: SuggestedExclusionAction },
): Promise<ResolveSuggestionResult> {
  const { data: suggestion } = await supabase
    .from("suggested_exclusion")
    .select("*")
    .eq("id", params.id)
    .maybeSingle();
  if (!suggestion) throw new Error(`Suggested exclusion ${params.id} not found.`);
  if (suggestion.status !== "pending") {
    throw new Error("This suggestion has already been decided.");
  }

  let applied = false;
  if (params.action === "accept") {
    await applyExclusionToSearch(supabase, suggestion);
    applied = true;
  }

  const { data, error } = await supabase
    .from("suggested_exclusion")
    .update({
      status: params.action === "accept" ? "accepted" : "rejected",
      decided_by: params.actorId,
      decided_at: new Date().toISOString(),
    })
    .eq("id", suggestion.id)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to resolve suggestion.");

  return { suggestion: data, applied, exclusionValue: applied ? suggestion.rule_value : undefined };
}

async function applyExclusionToSearch(
  supabase: SupabaseClient<Database>,
  suggestion: SuggestedExclusionRow,
): Promise<void> {
  const { data: search } = await supabase
    .from("search")
    .select("*")
    .eq("id", suggestion.search_id)
    .maybeSingle();
  if (!search) throw new Error("Search for suggestion no longer exists.");

  const column = exclusionColumnFor(suggestion.rule_type as ExclusionRuleType) as
    | "exclusion_keywords"
    | "exclusion_accounts"
    | "exclusion_domains";
  const existing = search[column] ?? [];
  const has = existing.some((value) => value.toLowerCase() === suggestion.rule_value.toLowerCase());
  if (has) return;

  const patch: Database["public"]["Tables"]["search"]["Update"] = {};
  patch[column] = [...existing, suggestion.rule_value];
  const { error } = await supabase.from("search").update(patch).eq("id", search.id);
  if (error) throw new Error(error.message);
}
