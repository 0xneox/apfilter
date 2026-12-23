import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  assertAgentConfigAllowed,
  assertFeatureAllowed,
  assertScanAllowed,
  assertSubscriptionActive,
  isSubscriptionActiveNow,
  type WorkspaceEntitlements,
} from "@/modules/billing/entitlements";
import { FREE_PLAN, PRO_15_PLAN, TOKEN_COSTS, formatPriceUsd } from "@/modules/billing/pricing";
import { subscribeWorkspace } from "@/modules/billing/service";
import { mapTokenError } from "@/modules/billing/tokens";
import { deriveWorkspaceName, personalWorkspaceSlug } from "@/modules/tenancy/workspace";

function buildEntitlements(
  overrides: Partial<WorkspaceEntitlements> = {},
): WorkspaceEntitlements {
  return {
    clientId: "11111111-1111-1111-1111-111111111111",
    plan: FREE_PLAN,
    subscriptionStatus: "inactive",
    subscriptionActive: false,
    cancelAtPeriodEnd: false,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    tokenBalance: 0,
    monthlyTokenAllowance: 0,
    tokensUsedThisPeriod: 0,
    queryBalance: 0,
    monthlyQueryAllowance: 0,
    queriesUsedThisPeriod: 0,
    activeAgentCount: 0,
    ...overrides,
  };
}

describe("workspace onboarding helpers", () => {
  it("derives readable workspace names and deterministic slugs", () => {
    expect(deriveWorkspaceName({ fullName: "Ada Lovelace", email: "ada@example.com" })).toBe(
      "Ada Lovelace",
    );
    expect(deriveWorkspaceName({ email: "alex@example.com" })).toBe("alex");
    expect(deriveWorkspaceName({})).toBe("My Workspace");
    expect(personalWorkspaceSlug("11111111-2222-3333-4444-555555555555")).toBe(
      "ws-11111111222233334444555555555555",
    );
  });
});

describe("plan entitlements & paywall guards", () => {
  it("formats USD prices cleanly", () => {
    expect(formatPriceUsd(1500)).toBe("$15");
    expect(formatPriceUsd(0)).toBe("$0");
  });

  it("checks active status against period end timestamps", () => {
    const now = new Date("2026-12-23T00:00:00.000Z");
    expect(
      isSubscriptionActiveNow(
        { status: "active", current_period_end: "2026-12-30T00:00:00.000Z" },
        now,
      ),
    ).toBe(true);
    expect(
      isSubscriptionActiveNow(
        { status: "active", current_period_end: "2026-12-20T00:00:00.000Z" },
        now,
      ),
    ).toBe(false);
    expect(
      isSubscriptionActiveNow(
        { status: "cancelled", current_period_end: "2026-12-30T00:00:00.000Z" },
        now,
      ),
    ).toBe(false);
  });

  it("blocks activation, scans, multi-name agents, and exports on free preview", () => {
    const free = buildEntitlements();

    expect(() => assertSubscriptionActive(free)).toThrow(/Pro Monitor/i);
    expect(() => assertFeatureAllowed(free, "exports", "exports")).toThrow(/Pro Monitor/i);
    expect(() =>
      assertAgentConfigAllowed(free, {
        targetStatus: "active",
        monitoredNamesCount: 1,
        platforms: ["youtube"],
        schedule: "daily",
        intervalHours: 24,
      }),
    ).toThrow(/Pro Monitor/i);

    // Drafting 1 name is allowed on Free Preview, but multi-name drafting is gated.
    expect(() =>
      assertAgentConfigAllowed(free, {
        targetStatus: "draft",
        monitoredNamesCount: 1,
        platforms: ["youtube"],
        schedule: "manual",
        intervalHours: null,
      }),
    ).not.toThrow();

    expect(() =>
      assertAgentConfigAllowed(free, {
        targetStatus: "draft",
        monitoredNamesCount: 2,
        platforms: ["youtube"],
        schedule: "manual",
        intervalHours: null,
      }),
    ).toThrow(/Multi-name monitoring/i);
  });

  it("enforces $15/mo Pro Monitor limits and token/query balances", () => {
    const pro = buildEntitlements({
      plan: PRO_15_PLAN,
      subscriptionStatus: "active",
      subscriptionActive: true,
      tokenBalance: 50,
      monthlyTokenAllowance: 1000,
      queryBalance: 10,
      monthlyQueryAllowance: 300,
      activeAgentCount: 2,
    });

    expect(() =>
      assertAgentConfigAllowed(pro, {
        targetStatus: "active",
        monitoredNamesCount: 5,
        platforms: ["youtube", "instagram"],
        schedule: "daily",
        intervalHours: 24,
      }),
    ).not.toThrow();

    // Exceeding active agent limit
    expect(() =>
      assertAgentConfigAllowed(
        { ...pro, activeAgentCount: 5 },
        {
          targetStatus: "active",
          wasActive: false,
          monitoredNamesCount: 1,
          platforms: ["youtube"],
          schedule: "daily",
          intervalHours: 24,
        },
      ),
    ).toThrow(/up to 5 active agents/i);

    // Exceeding interval minimum
    expect(() =>
      assertAgentConfigAllowed(pro, {
        targetStatus: "active",
        monitoredNamesCount: 1,
        platforms: ["youtube"],
        schedule: "daily",
        intervalHours: 4,
      }),
    ).toThrow(/minimum run interval/i);

    // Scan allowed while tokens & queries remain
    expect(() => assertScanAllowed(pro, { platform: "youtube" })).not.toThrow();

    // Blocked when queries or tokens are exhausted
    expect(() =>
      assertScanAllowed({ ...pro, queryBalance: 0 }, { platform: "youtube" }),
    ).toThrow(/query allowance exhausted/i);

    expect(() =>
      assertScanAllowed(
        { ...pro, tokenBalance: TOKEN_COSTS.SCAN_QUERY_TOKENS - 1 },
        { platform: "youtube" },
      ),
    ).toThrow(/Token balance is too low/i);
  });
});

describe("token error mapping & mock $15/mo subscription", () => {
  it("maps database credit errors to HTTP 402 AppErrors", () => {
    expect(mapTokenError(new Error("INSUFFICIENT_TOKENS"))).toMatchObject({
      code: "INSUFFICIENT_TOKENS",
      statusCode: 402,
    });
    expect(mapTokenError(new Error("INSUFFICIENT_QUERIES"))).toMatchObject({
      code: "INSUFFICIENT_QUERIES",
      statusCode: 402,
    });
  });

  it("activates Pro Monitor ($15/mo) and grants monthly tokens + queries", async () => {
    const mockAccount = {
      client_id: "c1",
      user_id: "u1",
      token_balance: 1000,
      monthly_token_allowance: 1000,
      tokens_used_this_period: 0,
      query_balance: 300,
      monthly_query_allowance: 300,
      queries_used_this_period: 0,
      period_start: "2026-12-23T00:00:00.000Z",
      period_end: "2027-01-22T00:00:00.000Z",
      updated_at: "2026-12-23T00:00:00.000Z",
    };

    const planChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const subChain = {
      upsert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: { id: "sub-1", client_id: "c1", plan_id: "pro_15", status: "active" },
        error: null,
      }),
    };
    const insertChain = {
      insert: vi.fn().mockResolvedValue({ error: null }),
    };

    const admin = {
      from: vi.fn((table: string) => {
        if (table === "plans") return planChain;
        if (table === "subscriptions") return subChain;
        return insertChain;
      }),
      rpc: vi.fn().mockResolvedValue({ data: mockAccount, error: null }),
    } as unknown as SupabaseClient<Database>;

    const result = await subscribeWorkspace(admin, {
      clientId: "c1",
      userId: "u1",
      planId: "pro_15",
    });

    expect(result.plan.priceCents).toBe(1500);
    expect(result.subscription.status).toBe("active");
    expect(admin.rpc).toHaveBeenCalledWith(
      "grant_plan_credits",
      expect.objectContaining({
        p_client_id: "c1",
        p_tokens: 1000,
        p_queries: 300,
        p_action: "subscription.grant",
      }),
    );
  });
});
