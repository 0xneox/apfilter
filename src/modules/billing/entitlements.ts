import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import type { Database, SubscriptionStatus } from "@/lib/supabase/types";
import {
  FREE_PLAN,
  PRO_15_PLAN,
  TOKEN_COSTS,
  parsePlanFeatures,
  type PlanDefinition,
  type PlanFeatures,
} from "@/modules/billing/pricing";

export interface WorkspaceEntitlements {
  clientId: string;
  plan: PlanDefinition;
  subscriptionStatus: SubscriptionStatus;
  subscriptionActive: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  tokenBalance: number;
  monthlyTokenAllowance: number;
  tokensUsedThisPeriod: number;
  queryBalance: number;
  monthlyQueryAllowance: number;
  queriesUsedThisPeriod: number;
  activeAgentCount: number;
}

export function mapPlanRow(
  row: Database["public"]["Tables"]["plans"]["Row"] | null | undefined,
): PlanDefinition {
  if (!row) return FREE_PLAN;
  const fallback = row.id === "pro_15" ? PRO_15_PLAN : FREE_PLAN;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    priceCents: row.price_cents,
    currency: row.currency,
    billingInterval: row.billing_interval,
    monthlyTokens: row.monthly_tokens,
    monthlyQueries: row.monthly_queries,
    maxActiveAgents: row.max_active_agents,
    maxNamesPerAgent: row.max_names_per_agent,
    allowedPlatforms: row.allowed_platforms ?? fallback.allowedPlatforms,
    allowedSchedules: row.allowed_schedules ?? fallback.allowedSchedules,
    minIntervalHours: row.min_interval_hours,
    features: parsePlanFeatures(row.features, fallback.features),
  };
}

export function isSubscriptionActiveNow(
  sub: { status: SubscriptionStatus; current_period_end: string | null } | null,
  now: Date = new Date(),
): boolean {
  if (!sub || sub.status !== "active") return false;
  if (!sub.current_period_end) return true;
  const endMs = Date.parse(sub.current_period_end);
  return Number.isFinite(endMs) ? endMs > now.getTime() : false;
}

export async function getWorkspaceEntitlements(
  supabase: SupabaseClient<Database>,
  clientId: string,
): Promise<WorkspaceEntitlements> {
  const [subRes, tokenRes, activeAgentsRes] = await Promise.all([
    supabase.from("subscriptions").select("*").eq("client_id", clientId).maybeSingle(),
    supabase.from("token_accounts").select("*").eq("client_id", clientId).maybeSingle(),
    supabase
      .from("search")
      .select("id", { count: "exact", head: true })
      .eq("client_id", clientId)
      .eq("status", "active"),
  ]);

  if (subRes.error) throw new Error(subRes.error.message);
  if (tokenRes.error) throw new Error(tokenRes.error.message);
  if (activeAgentsRes.error) throw new Error(activeAgentsRes.error.message);

  const sub = subRes.data;
  const active = isSubscriptionActiveNow(sub);
  const effectivePlanId = active && sub?.plan_id ? sub.plan_id : "free";

  const { data: planRow, error: planError } = await supabase
    .from("plans")
    .select("*")
    .eq("id", effectivePlanId)
    .maybeSingle();
  if (planError) throw new Error(planError.message);

  const plan = mapPlanRow(planRow ?? (effectivePlanId === "pro_15" ? null : undefined));
  const resolvedPlan =
    planRow
      ? plan
      : effectivePlanId === "pro_15"
        ? PRO_15_PLAN
        : FREE_PLAN;

  const account = tokenRes.data;

  return {
    clientId,
    plan: resolvedPlan,
    subscriptionStatus: sub?.status ?? "inactive",
    subscriptionActive: active,
    cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    currentPeriodStart: sub?.current_period_start ?? null,
    currentPeriodEnd: sub?.current_period_end ?? null,
    tokenBalance: account?.token_balance ?? 0,
    monthlyTokenAllowance: account?.monthly_token_allowance ?? 0,
    tokensUsedThisPeriod: account?.tokens_used_this_period ?? 0,
    queryBalance: account?.query_balance ?? 0,
    monthlyQueryAllowance: account?.monthly_query_allowance ?? 0,
    queriesUsedThisPeriod: account?.queries_used_this_period ?? 0,
    activeAgentCount: activeAgentsRes.count ?? 0,
  };
}

export function assertSubscriptionActive(entitlements: WorkspaceEntitlements): void {
  if (!entitlements.subscriptionActive) {
    throw new AppError(
      "An active Pro Monitor ($15/month) subscription is required for this ability.",
      {
        code: "SUBSCRIPTION_REQUIRED",
        statusCode: 402,
      },
    );
  }
}

export function assertFeatureAllowed(
  entitlements: WorkspaceEntitlements,
  feature: keyof PlanFeatures,
  label: string,
): void {
  assertSubscriptionActive(entitlements);
  if (!entitlements.plan.features[feature]) {
    throw new AppError(
      `Your ${entitlements.plan.name} plan does not include ${label}.`,
      {
        code: "PLAN_CAPABILITY_RESTRICTED",
        statusCode: 403,
      },
    );
  }
}

export function assertAgentConfigAllowed(
  entitlements: WorkspaceEntitlements,
  input: {
    targetStatus: "draft" | "active" | "paused" | "archived";
    wasActive?: boolean;
    monitoredNamesCount: number;
    platforms: string[];
    schedule: "manual" | "daily" | "weekly";
    intervalHours: number | null;
  },
): void {
  const plan = entitlements.plan;

  if (input.targetStatus === "active") {
    assertSubscriptionActive(entitlements);
    const additionalActive = input.wasActive ? 0 : 1;
    if (entitlements.activeAgentCount + additionalActive > plan.maxActiveAgents) {
      throw new AppError(
        `Your ${plan.name} plan allows up to ${plan.maxActiveAgents} active agents. Pause an existing agent before activating another.`,
        {
          code: "PLAN_LIMIT_REACHED",
          statusCode: 403,
        },
      );
    }
  }

  if (input.monitoredNamesCount > plan.maxNamesPerAgent) {
    throw new AppError(
      input.monitoredNamesCount > 1 && !plan.features.multiNameAgents
        ? `Multi-name monitoring requires an active ${PRO_15_PLAN.name} ($15/month) plan.`
        : `Your ${plan.name} plan supports up to ${plan.maxNamesPerAgent} monitored names per agent.`,
      {
        code: entitlements.subscriptionActive ? "PLAN_LIMIT_REACHED" : "SUBSCRIPTION_REQUIRED",
        statusCode: entitlements.subscriptionActive ? 403 : 402,
      },
    );
  }

  if (input.targetStatus === "active") {
    if (input.monitoredNamesCount > 1 && !plan.features.multiNameAgents) {
      throw new AppError(
        `Multi-name monitoring requires an active ${PRO_15_PLAN.name} plan.`,
        { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
      );
    }

    for (const platform of input.platforms) {
      if (!plan.allowedPlatforms.includes(platform)) {
        throw new AppError(
          `Platform "${platform}" is not included in your ${plan.name} plan.`,
          { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
        );
      }
    }

    if (!plan.allowedSchedules.includes(input.schedule)) {
      throw new AppError(
        `Schedule "${input.schedule}" is not included in your ${plan.name} plan.`,
        { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
      );
    }

    if (input.schedule !== "manual") {
      if (!plan.features.autoAgents) {
        throw new AppError(
          `Auto-running agents require an active ${PRO_15_PLAN.name} plan.`,
          { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
        );
      }
      const hours = input.intervalHours ?? (input.schedule === "weekly" ? 168 : 24);
      if (hours < plan.minIntervalHours) {
        throw new AppError(
          `Your ${plan.name} plan allows a minimum run interval of ${plan.minIntervalHours} hours.`,
          { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
        );
      }
    }
  }
}

export function assertScanAllowed(
  entitlements: WorkspaceEntitlements,
  input: { platform: string; triggerType?: "manual" | "scheduled" },
): void {
  assertSubscriptionActive(entitlements);

  if (input.triggerType === "scheduled") {
    if (!entitlements.plan.features.autoAgents) {
      throw new AppError(
        `Auto-running agents are not included in your ${entitlements.plan.name} plan.`,
        { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
      );
    }
  } else if (!entitlements.plan.features.manualScans) {
    throw new AppError(
      `Manual scans are not included in your ${entitlements.plan.name} plan.`,
      { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
    );
  }

  if (
    input.platform !== "manual" &&
    !entitlements.plan.allowedPlatforms.includes(input.platform)
  ) {
    throw new AppError(
      `Platform "${input.platform}" is not included in your ${entitlements.plan.name} plan.`,
      { code: "PLAN_CAPABILITY_RESTRICTED", statusCode: 403 },
    );
  }

  if (entitlements.queryBalance < TOKEN_COSTS.SCAN_QUERY_UNITS) {
    throw new AppError(
      "Monthly query allowance exhausted. Renew or upgrade your plan to continue scanning.",
      { code: "INSUFFICIENT_QUERIES", statusCode: 402 },
    );
  }

  if (entitlements.tokenBalance < TOKEN_COSTS.SCAN_QUERY_TOKENS) {
    throw new AppError(
      "Token balance is too low to execute a query. Renew or upgrade your plan to continue.",
      { code: "INSUFFICIENT_TOKENS", statusCode: 402 },
    );
  }
}

export async function isBilledUserWorkspace(
  supabase: SupabaseClient<Database>,
  clientId: string | null | undefined,
): Promise<boolean> {
  if (!clientId) return false;
  const { data } = await supabase
    .from("clients")
    .select("owner_user_id")
    .eq("id", clientId)
    .maybeSingle();
  return Boolean(data?.owner_user_id);
}
