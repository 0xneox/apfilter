import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";

export type ConnectorConfigRow = Database["public"]["Tables"]["connector_config"]["Row"];

export const DEFAULT_RATE_LIMIT_PER_MINUTE = 60;

/** A connector with no config row is treated as enabled with the default rate. */
export function isConnectorEnabled(config: ConnectorConfigRow | undefined | null): boolean {
  if (!config) return true;
  return config.enabled;
}

export function resolveRateLimitPerMinute(config: ConnectorConfigRow | undefined | null): number {
  const value = config?.rate_limit_per_minute ?? DEFAULT_RATE_LIMIT_PER_MINUTE;
  return value > 0 ? value : DEFAULT_RATE_LIMIT_PER_MINUTE;
}

export interface QuotaEvaluation {
  allowed: boolean;
  remaining: number | null;
}

/**
 * Evaluate a platform's daily unit quota (SN-7 "quota left"). A null/absent
 * quota means unlimited. Pure so it can be tested and reused by the health page.
 */
export function evaluateQuota(
  config: ConnectorConfigRow | undefined | null,
  usedUnits: number,
): QuotaEvaluation {
  const quota = config?.daily_quota_units ?? null;
  if (quota === null) return { allowed: true, remaining: null };
  const remaining = quota - usedUnits;
  return { allowed: remaining > 0, remaining };
}

/** All connector configs keyed by platform. Service-role or authenticated read. */
export async function loadConnectorConfigs(
  supabase: SupabaseClient<Database>,
): Promise<Map<string, ConnectorConfigRow>> {
  const { data, error } = await supabase.from("connector_config").select("*");
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((row) => [row.platform, row]));
}

export async function getConnectorConfig(
  supabase: SupabaseClient<Database>,
  platform: string,
): Promise<ConnectorConfigRow | null> {
  const { data, error } = await supabase
    .from("connector_config")
    .select("*")
    .eq("platform", platform)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export interface ConnectorConfigPatch {
  enabled?: boolean;
  rateLimitPerMinute?: number;
  dailyQuotaUnits?: number | null;
}

/** Build the update row for a connector config. Pure for testing. */
export function buildConnectorConfigPatch(
  patch: ConnectorConfigPatch,
): Database["public"]["Tables"]["connector_config"]["Update"] {
  const row: Database["public"]["Tables"]["connector_config"]["Update"] = {};
  if (patch.enabled !== undefined) row.enabled = patch.enabled;
  if (patch.rateLimitPerMinute !== undefined) row.rate_limit_per_minute = patch.rateLimitPerMinute;
  if (patch.dailyQuotaUnits !== undefined) row.daily_quota_units = patch.dailyQuotaUnits;
  return row;
}

/** Apply a patch to a connector config. Admin-only via RLS. */
export async function updateConnectorConfig(
  supabase: SupabaseClient<Database>,
  platform: string,
  patch: ConnectorConfigPatch,
): Promise<ConnectorConfigRow> {
  const { data, error } = await supabase
    .from("connector_config")
    .update(buildConnectorConfigPatch(patch))
    .eq("platform", platform)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to update connector config.");
  return data;
}
