import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AGENT_PLATFORMS,
  CreateAgentSchema,
  buildAgentBooleanQuery,
  computeNextRunAt,
  normalizeMonitoredNames,
  resolveIntervalHours,
} from "@/modules/agents/schema";
import { createAgent, deriveAgentName } from "@/modules/agents/service";
import type { WorkspaceEntitlements } from "@/modules/billing/entitlements";
import { FREE_PLAN } from "@/modules/billing/pricing";
import { ManualIntakeInputSchema } from "@/modules/discovery/service";
import { collectTerms, parseBooleanQuery } from "@/modules/search/boolean-query";
import type { Database } from "@/lib/supabase/types";

describe("single and multi-name monitoring agents", () => {
  it("normalizes and deduplicates monitored names safely", () => {
    expect(
      normalizeMonitoredNames(['  Alice "Smith" ', "alice smith", "Bob Jones", ""]),
    ).toEqual(["Alice Smith", "Bob Jones"]);
  });

  it("derives readable agent names for 1 or N monitored names", () => {
    expect(deriveAgentName(undefined, ["Acme Corp"])).toBe("Acme Corp");
    expect(deriveAgentName(undefined, ["Acme Corp", "John Doe", "Jane"])).toBe(
      "Acme Corp (+2 more)",
    );
    expect(deriveAgentName("Executive Watch", ["Acme Corp", "John Doe"])).toBe(
      "Executive Watch",
    );
  });

  it("builds valid boolean queries for single and multiple names", () => {
    const single = buildAgentBooleanQuery(["Acharya Prashant"]);
    const singleParsed = parseBooleanQuery(single);
    expect(singleParsed.ok).toBe(true);
    expect(collectTerms(singleParsed.ast!)).toEqual(["Acharya Prashant"]);

    const multi = buildAgentBooleanQuery(
      ["Alice Smith", "Bob Jones"],
      "scam OR fraud",
    );
    const multiParsed = parseBooleanQuery(multi);
    expect(multiParsed.ok).toBe(true);
    expect(collectTerms(multiParsed.ast!)).toEqual(
      expect.arrayContaining(["Alice Smith", "Bob Jones", "scam", "fraud"]),
    );
  });

  it("computes intervals and next run timestamps for active scheduled agents", () => {
    const base = new Date("2026-12-23T00:00:00.000Z");
    expect(resolveIntervalHours("manual", 24)).toBeNull();
    expect(resolveIntervalHours("daily", undefined)).toBe(24);
    expect(resolveIntervalHours("weekly", undefined)).toBe(168);

    expect(computeNextRunAt("daily", 24, "active", base)).toBe(
      "2026-12-24T00:00:00.000Z",
    );
    expect(computeNextRunAt("daily", 24, "paused", base)).toBeNull();
    expect(computeNextRunAt("manual", null, "active", base)).toBeNull();
  });

  it("restricts automated agent platforms to search-capable connectors and allows URL intake via clientId", () => {
    expect([...AGENT_PLATFORMS]).toEqual(["youtube", "instagram"]);
    expect(
      CreateAgentSchema.safeParse({
        monitoredNames: ["Acme"],
        platforms: ["facebook"],
      }).success,
    ).toBe(false);

    expect(
      ManualIntakeInputSchema.safeParse({
        clientId: "11111111-1111-1111-1111-111111111111",
        url: "https://www.facebook.com/watch/?v=1234567890",
      }).success,
    ).toBe(true);
  });

  it("does not silently approve generated variants when creating an agent", async () => {
    const savedSearches: Record<string, unknown>[] = [];
    const fakeSupabase = {
      from(table: string) {
        if (table === "protected_entity") {
          return {
            select: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: "entity-id" }, error: null }),
              }),
            }),
          };
        }
        if (table === "search") {
          return {
            insert: (row: Record<string, unknown>) => {
              savedSearches.push(row);
              return {
                select: () => ({
                  single: async () => ({
                    data: {
                      id: "search-id",
                      ...row,
                      created_at: "2026-12-25T00:00:00.000Z",
                      updated_at: "2026-12-25T00:00:00.000Z",
                      last_run_at: null,
                      last_run_status: null,
                      last_run_error: null,
                    },
                    error: null,
                  }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient<Database>;
    const entitlements: WorkspaceEntitlements = {
      clientId: "client-id",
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
    };
    const input = CreateAgentSchema.parse({
      monitoredNames: ["Acme"],
      platforms: ["youtube"],
      languages: ["en", "ta", "hi-Latn"],
      schedule: "manual",
      activate: false,
    });

    await createAgent(fakeSupabase, entitlements, {
      ...input,
      clientId: "client-id",
      ownerId: "owner-id",
    });

    expect(savedSearches[0]?.approved_variants).toEqual({});
    expect(savedSearches[0]?.languages).toEqual(["en", "ta", "hi-Latn"]);
  });
});
