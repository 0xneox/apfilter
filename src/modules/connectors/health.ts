import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  evaluateQuota,
  isConnectorEnabled,
  loadConnectorConfigs,
  resolveRateLimitPerMinute,
  type ConnectorConfigRow,
} from "@/modules/connectors/config";
import { listConnectors } from "@/modules/connectors/registry";
import type { ConnectorCapabilities } from "@/modules/connectors/types";
import type { ProviderHealth, SourcePlatform } from "@/modules/providers/types";

export type ScanRunSummaryRow = Pick<
  Database["public"]["Tables"]["scan_runs"]["Row"],
  "platform" | "status" | "error_message" | "cost_units" | "completed_at" | "created_at"
>;

export interface ConnectorHealthSummary {
  platform: SourcePlatform;
  providerName: string;
  enabled: boolean;
  capabilities: ConnectorCapabilities;
  configured: boolean;
  ready: boolean;
  details: string;
  rateLimitPerMinute: number;
  runs: number;
  erroredRuns: number;
  errorRate: number;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  costUnitsToday: number;
  quotaLeft: number | null;
}

const ERRORED_STATUSES = new Set(["failed", "partial_failure"]);

function isSameUtcDay(iso: string | null, now: Date): boolean {
  if (!iso) return false;
  const value = new Date(iso);
  return (
    value.getUTCFullYear() === now.getUTCFullYear() &&
    value.getUTCMonth() === now.getUTCMonth() &&
    value.getUTCDate() === now.getUTCDate()
  );
}

export interface BuildConnectorHealthInput {
  platform: SourcePlatform;
  providerName: string;
  capabilities: ConnectorCapabilities;
  providerHealth: ProviderHealth;
  config?: ConnectorConfigRow | null;
  runs: ScanRunSummaryRow[];
  now?: Date;
}

/**
 * Assemble one platform's health from its recent runs (PRD SN-7): last success,
 * error rate and quota left. Pure, so it can be unit tested without a database.
 */
export function buildConnectorHealth(input: BuildConnectorHealthInput): ConnectorHealthSummary {
  const now = input.now ?? new Date();
  const runs = input.runs;

  let erroredRuns = 0;
  let costUnitsToday = 0;
  let lastRunAt: string | null = null;
  let lastSuccessAt: string | null = null;
  let lastError: string | null = null;

  const sorted = [...runs].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );

  for (const run of sorted) {
    if (!lastRunAt) lastRunAt = run.created_at;
    if (ERRORED_STATUSES.has(run.status)) {
      erroredRuns += 1;
      if (!lastError && run.error_message) lastError = run.error_message;
    }
    if (run.status === "completed" && run.completed_at && !lastSuccessAt) {
      lastSuccessAt = run.completed_at;
    }
    if (isSameUtcDay(run.created_at, now)) {
      costUnitsToday += run.cost_units ?? 0;
    }
  }

  const { remaining } = evaluateQuota(input.config, costUnitsToday);

  return {
    platform: input.platform,
    providerName: input.providerName,
    enabled: isConnectorEnabled(input.config),
    capabilities: input.capabilities,
    configured: input.providerHealth.configured,
    ready: input.providerHealth.ready,
    details: input.providerHealth.details ?? "",
    rateLimitPerMinute: resolveRateLimitPerMinute(input.config),
    runs: sorted.length,
    erroredRuns,
    errorRate: sorted.length > 0 ? erroredRuns / sorted.length : 0,
    lastRunAt,
    lastSuccessAt,
    lastError,
    costUnitsToday,
    quotaLeft: remaining,
  };
}

/** Load every platform's health with its recent scan runs. */
export async function loadConnectorHealth(
  supabase: SupabaseClient<Database>,
  options: { now?: Date; runsPerPlatform?: number } = {},
): Promise<ConnectorHealthSummary[]> {
  const now = options.now ?? new Date();
  const runsPerPlatform = options.runsPerPlatform ?? 50;

  const configs = await loadConnectorConfigs(supabase);
  const connectors = listConnectors();
  const summaries: ConnectorHealthSummary[] = [];

  for (const connector of connectors) {
    const { data, error } = await supabase
      .from("scan_runs")
      .select("platform, status, error_message, cost_units, completed_at, created_at")
      .eq("platform", connector.platform)
      .order("created_at", { ascending: false })
      .limit(runsPerPlatform);
    if (error) throw new Error(error.message);

    const providerHealth = await connector.healthCheck();
    summaries.push(
      buildConnectorHealth({
        platform: connector.platform,
        providerName: connector.providerName,
        capabilities: connector.capabilities,
        providerHealth,
        config: configs.get(connector.platform) ?? null,
        runs: data ?? [],
        now,
      }),
    );
  }

  return summaries;
}
