import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import type { Database, Json } from "@/lib/supabase/types";
import {
  assertAgentConfigAllowed,
  assertScanAllowed,
  type WorkspaceEntitlements,
} from "@/modules/billing/entitlements";
import { ensureClientTarget } from "@/modules/discovery/service";
import { enqueueJob } from "@/modules/queue/service";
import { SourcePlatformSchema, type SourcePlatform } from "@/modules/providers/types";
import { buildVariantPreview, searchNameConflictError } from "@/modules/search/service";
import {
  buildAgentBooleanQuery,
  computeNextRunAt,
  normalizeMonitoredNames,
  resolveIntervalHours,
  type CreateAgentInput,
  type UpdateAgentInput,
} from "@/modules/agents/schema";

type SearchRow = Database["public"]["Tables"]["search"]["Row"];

export interface AgentSummary {
  id: string;
  clientId: string;
  name: string;
  status: SearchRow["status"];
  category: string;
  monitoredNames: string[];
  contextNotes: string;
  exclusionKeywords: string[];
  keywords: string;
  platforms: string[];
  languages: string[];
  schedule: SearchRow["schedule"];
  intervalHours: number | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastRunStatus: string | null;
  lastRunError: string | null;
  createdAt: string;
  updatedAt: string;
  totalDiscovered: number;
  latestScanId: string | null;
  latestScanStatus: string | null;
}

export function deriveAgentName(
  explicitName: string | undefined,
  monitoredNames: string[],
): string {
  const trimmed = explicitName?.trim();
  if (trimmed) return trimmed;
  if (monitoredNames.length === 1) return monitoredNames[0]!;
  return `${monitoredNames[0]} (+${monitoredNames.length - 1} more)`;
}

function readMetaString(metadata: Json, key: string): string {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return "";
  }
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

async function syncMonitoredEntities(
  supabase: SupabaseClient<Database>,
  clientId: string,
  names: string[],
): Promise<string[]> {
  const { data: existing, error: readError } = await supabase
    .from("protected_entity")
    .select("id, name")
    .eq("client_id", clientId);
  if (readError) throw new Error(readError.message);

  const byLowerName = new Map<string, string>();
  for (const row of existing ?? []) {
    byLowerName.set(row.name.trim().toLowerCase(), row.id);
  }

  const ids: string[] = [];
  for (const name of names) {
    const key = name.toLowerCase();
    const existingId = byLowerName.get(key);
    if (existingId) {
      ids.push(existingId);
      continue;
    }

    const { data: created, error: createError } = await supabase
      .from("protected_entity")
      .insert({
        client_id: clientId,
        name,
        entity_type: "person",
        aliases: [],
        handles: {},
        official_accounts: {},
        is_primary: byLowerName.size === 0 && ids.length === 0,
      })
      .select("id")
      .single();
    if (createError || !created) {
      throw new Error(createError?.message ?? `Failed to save monitored name "${name}".`);
    }
    byLowerName.set(key, created.id);
    ids.push(created.id);
  }

  return ids;
}

export async function listAgents(
  supabase: SupabaseClient<Database>,
  clientId: string,
): Promise<AgentSummary[]> {
  const { data: searches, error } = await supabase
    .from("search")
    .select("*")
    .eq("client_id", clientId)
    .neq("status", "archived")
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);

  const rows = searches ?? [];
  if (rows.length === 0) return [];

  const searchIds = rows.map((row) => row.id);
  const [runsRes, linksRes] = await Promise.all([
    supabase
      .from("scan_runs")
      .select("id, search_id, status, created_at")
      .in("search_id", searchIds)
      .order("created_at", { ascending: false }),
    supabase
      .from("content_item_search")
      .select("search_id")
      .in("search_id", searchIds),
  ]);

  const latestScanBySearch = new Map<string, { id: string; status: string }>();
  for (const run of runsRes.data ?? []) {
    if (!run.search_id || latestScanBySearch.has(run.search_id)) continue;
    latestScanBySearch.set(run.search_id, { id: run.id, status: run.status });
  }

  const discoveredCountBySearch = new Map<string, number>();
  for (const link of linksRes.data ?? []) {
    discoveredCountBySearch.set(
      link.search_id,
      (discoveredCountBySearch.get(link.search_id) ?? 0) + 1,
    );
  }

  return rows.map((row) => {
    const names =
      Array.isArray(row.monitored_names) && row.monitored_names.length > 0
        ? row.monitored_names
        : [row.name];
    const latestScan = latestScanBySearch.get(row.id) ?? null;
    return {
      id: row.id,
      clientId: row.client_id,
      name: row.name,
      status: row.status,
      category: row.category,
      monitoredNames: names,
      contextNotes: readMetaString(row.metadata, "contextNotes"),
      exclusionKeywords: row.exclusion_keywords ?? [],
      keywords: row.keywords,
      platforms: row.platforms,
      languages: row.languages,
      schedule: row.schedule,
      intervalHours: row.interval_hours,
      lastRunAt: row.last_run_at,
      nextRunAt: row.next_run_at,
      lastRunStatus: row.last_run_status,
      lastRunError: row.last_run_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      totalDiscovered: discoveredCountBySearch.get(row.id) ?? 0,
      latestScanId: latestScan?.id ?? null,
      latestScanStatus: latestScan?.status ?? null,
    };
  });
}

export async function createAgent(
  supabase: SupabaseClient<Database>,
  entitlements: WorkspaceEntitlements,
  input: CreateAgentInput & { clientId: string; ownerId: string },
): Promise<AgentSummary> {
  const monitoredNames = normalizeMonitoredNames(input.monitoredNames);
  if (monitoredNames.length === 0) {
    throw new AppError("Add at least one valid name to monitor.", {
      code: "INVALID_AGENT_NAMES",
      statusCode: 400,
    });
  }

  const targetStatus: SearchRow["status"] = input.activate ? "active" : "draft";
  const intervalHours = resolveIntervalHours(input.schedule, input.intervalHours);

  assertAgentConfigAllowed(entitlements, {
    targetStatus,
    wasActive: false,
    monitoredNamesCount: monitoredNames.length,
    platforms: input.platforms,
    schedule: input.schedule,
    intervalHours,
  });

  const name = deriveAgentName(input.name, monitoredNames);
  const keywords = buildAgentBooleanQuery(monitoredNames, input.additionalKeywords);
  const generatedVariants = buildVariantPreview(keywords);
  const approvedVariants =
    input.approvedVariants && Object.keys(input.approvedVariants).length > 0
      ? input.approvedVariants
      : generatedVariants;
  const exclusionKeywords = (input.exclusionKeywords ?? []).map((k) => k.trim()).filter(Boolean);
  const contextNotes = input.contextNotes?.trim() ?? "";
  const linkedEntityIds = await syncMonitoredEntities(
    supabase,
    input.clientId,
    monitoredNames,
  );

  const nextRunAt = computeNextRunAt(input.schedule, intervalHours, targetStatus);

  const { data: created, error } = await supabase
    .from("search")
    .insert({
      client_id: input.clientId,
      owner_id: input.ownerId,
      category: input.category,
      name,
      status: targetStatus,
      keywords,
      approved_variants: approvedVariants as Json,
      exclusion_keywords: exclusionKeywords,
      platforms: input.platforms,
      languages: input.languages,
      schedule: input.schedule,
      interval_hours: intervalHours,
      confidence_threshold: input.confidenceThreshold,
      linked_entity_ids: linkedEntityIds,
      monitored_names: monitoredNames,
      next_run_at: nextRunAt,
      metadata: {
        isAgent: true,
        additionalKeywords: input.additionalKeywords ?? "",
        contextNotes,
      } as Json,
    })
    .select("*")
    .single();

  if (error) {
    const conflict = searchNameConflictError(error);
    if (conflict) throw conflict;
    throw new Error(error.message);
  }
  if (!created) throw new Error("Failed to create agent.");

  return {
    id: created.id,
    clientId: created.client_id,
    name: created.name,
    status: created.status,
    category: created.category,
    monitoredNames: created.monitored_names,
    contextNotes,
    exclusionKeywords: created.exclusion_keywords ?? [],
    keywords: created.keywords,
    platforms: created.platforms,
    languages: created.languages,
    schedule: created.schedule,
    intervalHours: created.interval_hours,
    lastRunAt: created.last_run_at,
    nextRunAt: created.next_run_at,
    lastRunStatus: created.last_run_status,
    lastRunError: created.last_run_error,
    createdAt: created.created_at,
    updatedAt: created.updated_at,
    totalDiscovered: 0,
    latestScanId: null,
    latestScanStatus: null,
  };
}

export async function updateAgent(
  supabase: SupabaseClient<Database>,
  entitlements: WorkspaceEntitlements,
  agentId: string,
  patch: UpdateAgentInput,
): Promise<SearchRow> {
  const { data: existing, error: readError } = await supabase
    .from("search")
    .select("*")
    .eq("id", agentId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!existing) {
    throw new AppError("Agent not found", { code: "NOT_FOUND", statusCode: 404 });
  }

  const monitoredNames = patch.monitoredNames
    ? normalizeMonitoredNames(patch.monitoredNames)
    : existing.monitored_names.length > 0
      ? existing.monitored_names
      : [existing.name];
  if (monitoredNames.length === 0) {
    throw new AppError("Agent must monitor at least one name.", {
      code: "INVALID_AGENT_NAMES",
      statusCode: 400,
    });
  }

  const targetStatus = patch.status ?? existing.status;
  const platforms = patch.platforms ?? existing.platforms;
  const schedule = patch.schedule ?? existing.schedule;
  const intervalHours = resolveIntervalHours(
    schedule,
    patch.intervalHours !== undefined ? patch.intervalHours : existing.interval_hours,
  );

  assertAgentConfigAllowed(entitlements, {
    targetStatus,
    wasActive: existing.status === "active",
    monitoredNamesCount: monitoredNames.length,
    platforms,
    schedule,
    intervalHours,
  });

  const additionalKeywords =
    patch.additionalKeywords !== undefined
      ? patch.additionalKeywords
      : readMetaString(existing.metadata, "additionalKeywords");
  const contextNotes =
    patch.contextNotes !== undefined
      ? patch.contextNotes.trim()
      : readMetaString(existing.metadata, "contextNotes");

  const shouldRebuildQuery =
    patch.monitoredNames !== undefined || patch.additionalKeywords !== undefined;

  const keywords = shouldRebuildQuery
    ? buildAgentBooleanQuery(monitoredNames, additionalKeywords)
    : existing.keywords;
  const approvedVariants =
    patch.approvedVariants !== undefined
      ? (patch.approvedVariants as Json)
      : shouldRebuildQuery
        ? (buildVariantPreview(keywords) as Json)
        : existing.approved_variants;
  const linkedEntityIds = patch.monitoredNames
    ? await syncMonitoredEntities(supabase, existing.client_id, monitoredNames)
    : existing.linked_entity_ids;

  const baseMeta =
    existing.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
      ? (existing.metadata as Record<string, unknown>)
      : {};

  const { data: updated, error: updateError } = await supabase
    .from("search")
    .update({
      name: patch.name ?? existing.name,
      category: patch.category ?? existing.category,
      status: targetStatus,
      platforms,
      languages: patch.languages ?? existing.languages,
      schedule,
      interval_hours: intervalHours,
      monitored_names: monitoredNames,
      exclusion_keywords: patch.exclusionKeywords ?? existing.exclusion_keywords,
      keywords,
      approved_variants: approvedVariants,
      linked_entity_ids: linkedEntityIds,
      next_run_at: computeNextRunAt(schedule, intervalHours, targetStatus),
      metadata: {
        ...baseMeta,
        isAgent: true,
        additionalKeywords,
        contextNotes,
      } as Json,
    })
    .eq("id", agentId)
    .select("*")
    .single();

  if (updateError) {
    const conflict = searchNameConflictError(updateError);
    if (conflict) throw conflict;
    throw new Error(updateError.message);
  }
  if (!updated) throw new Error("Failed to update agent.");
  return updated;
}

export async function triggerAgentRunNow(
  supabase: SupabaseClient<Database>,
  admin: SupabaseClient<Database>,
  entitlements: WorkspaceEntitlements,
  agentId: string,
  userId: string,
): Promise<{ runs: Array<{ platform: SourcePlatform; scanRunId: string; jobId: number }> }> {
  const { data: agent, error } = await supabase
    .from("search")
    .select("*")
    .eq("id", agentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!agent) {
    throw new AppError("Agent not found", { code: "NOT_FOUND", statusCode: 404 });
  }

  const platforms = agent.platforms
    .map((p) => SourcePlatformSchema.safeParse(p))
    .filter((res): res is { success: true; data: SourcePlatform } => res.success)
    .map((res) => res.data);

  if (platforms.length === 0) {
    throw new AppError("Agent has no valid platforms configured.", {
      code: "INVALID_PLATFORMS",
      statusCode: 400,
    });
  }

  for (const platform of platforms) {
    assertScanAllowed(entitlements, { platform, triggerType: "manual" });
  }

  const targetId = await ensureClientTarget(admin, agent.client_id);
  const runs: Array<{ platform: SourcePlatform; scanRunId: string; jobId: number }> = [];

  for (const platform of platforms) {
    const { data: scanRun, error: runError } = await admin
      .from("scan_runs")
      .insert({
        target_id: targetId,
        client_id: agent.client_id,
        search_id: agent.id,
        platform,
        trigger_type: "manual",
        triggered_by: userId,
        status: "queued",
      })
      .select("id")
      .single();

    if (runError || !scanRun) {
      throw new Error(runError?.message ?? "Failed to queue scan run.");
    }

    const job = await enqueueJob(admin, {
      queue: "discovery",
      jobType: "discovery.scan",
      clientId: agent.client_id,
      payload: {
        targetId,
        platform,
        maxResultsPerQuery: 10,
        searchId: agent.id,
        scanRunId: scanRun.id,
        triggeredBy: userId,
      },
    });

    runs.push({ platform, scanRunId: scanRun.id, jobId: job.id });
  }

  const now = new Date();
  await admin
    .from("search")
    .update({
      last_run_at: now.toISOString(),
      last_run_status: "queued",
      last_run_error: null,
      next_run_at: computeNextRunAt(
        agent.schedule,
        agent.interval_hours,
        agent.status,
        now,
      ),
    })
    .eq("id", agent.id);

  return { runs };
}
