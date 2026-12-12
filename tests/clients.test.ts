import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/types";
import {
  assignAnalystSchema,
  createClientSchema,
  createProtectedEntitySchema,
  updateClientSchema,
} from "@/modules/clients/schema";
import {
  buildClientPatch,
  buildClientRow,
  buildProtectedEntityPatch,
  buildProtectedEntityRow,
  collectOfficialExclusions,
  slugify,
} from "@/modules/clients/service";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";

type ProtectedEntityRow = Database["public"]["Tables"]["protected_entity"]["Row"];

const CLIENT_ID = "11111111-1111-1111-1111-111111111111";

describe("client quota errors", () => {
  it("maps database search and daily scan quota errors to client responses", () => {
    expect(clientQuotaErrorResponse(new Error("CLIENT_SEARCH_LIMIT_REACHED"))).toEqual({
      status: 409,
      error: "Client search limit reached. Archive an existing search or increase the client limit.",
    });
    expect(clientQuotaErrorResponse(new Error("CLIENT_DAILY_SCAN_LIMIT_REACHED"))).toMatchObject({
      status: 429,
    });
    expect(clientQuotaErrorResponse(new Error("unrelated database error"))).toBeNull();
  });
});

describe("client config (CS-1, CS-3)", () => {
  it("derives a URL-safe slug from a name", () => {
    expect(slugify("Acharya Prashant")).toBe("acharya-prashant");
    expect(slugify("  Brand — Pvt. Ltd!  ")).toBe("brand-pvt-ltd");
  });

  it("builds an active client row with defaults and an auto slug", () => {
    const input = createClientSchema.parse({ name: "Acme Brand" });
    expect(buildClientRow(input)).toMatchObject({
      slug: "acme-brand",
      name: "Acme Brand",
      status: "active",
      categories: ["defamation"],
      platforms: ["youtube", "instagram", "facebook"],
      languages: ["en"],
      retention_days: null,
      max_searches: null,
    });
  });

  it("honours an explicit slug and quota values", () => {
    const input = createClientSchema.parse({
      name: "Acme Brand",
      slug: "acme",
      maxSearches: 5,
      maxScansPerDay: 20,
      monthlySpendCapCents: 100000,
    });
    expect(buildClientRow(input)).toMatchObject({
      slug: "acme",
      max_searches: 5,
      max_scans_per_day: 20,
      monthly_spend_cap_cents: 100000,
    });
  });

  it("requires at least one category and platform", () => {
    expect(createClientSchema.safeParse({ name: "x", categories: [] }).success).toBe(false);
    expect(createClientSchema.safeParse({ name: "x", platforms: [] }).success).toBe(false);
    expect(createClientSchema.safeParse({ name: "" }).success).toBe(false);
  });

  it("rejects an invalid slug format", () => {
    expect(createClientSchema.safeParse({ name: "x", slug: "Has Spaces" }).success).toBe(false);
  });

  it("only includes provided keys in a client patch, including status", () => {
    expect(buildClientPatch({ maxSearches: 3 })).toEqual({ max_searches: 3 });
    expect(buildClientPatch({ status: "paused" })).toEqual({ status: "paused" });
    expect(updateClientSchema.safeParse({ status: "archived" }).success).toBe(true);
    expect(updateClientSchema.safeParse({ status: "unknown" }).success).toBe(false);
  });
});

describe("analyst assignment (CS-2)", () => {
  it("requires uuid client and user ids", () => {
    expect(
      assignAnalystSchema.safeParse({ clientId: CLIENT_ID, userId: CLIENT_ID }).success,
    ).toBe(true);
    expect(assignAnalystSchema.safeParse({ clientId: CLIENT_ID, userId: "nope" }).success).toBe(
      false,
    );
  });
});

describe("protected entities (CS-4)", () => {
  const base = createProtectedEntitySchema.parse({
    clientId: CLIENT_ID,
    name: "Acharya Prashant",
    aliases: ["AP"],
    handles: { youtube: ["@ShriPrashant"], instagram: ["acharya_prashant_ap"] },
    officialAccounts: { youtube: ["UCMgapddJymOC6MBOiOqia1A"] },
    logoUrl: "https://cdn.example.com/logo.png",
  });

  it("builds a protected-entity row and stores logo in metadata", () => {
    expect(buildProtectedEntityRow(base)).toMatchObject({
      client_id: CLIENT_ID,
      name: "Acharya Prashant",
      entity_type: "person",
      aliases: ["AP"],
      handles: { youtube: ["@ShriPrashant"], instagram: ["acharya_prashant_ap"] },
      is_primary: false,
      metadata: { logoUrl: "https://cdn.example.com/logo.png" },
    });
  });

  it("merges and clears metadata on update", () => {
    const merged = buildProtectedEntityPatch(
      { avatarUrl: "https://cdn.example.com/a.png" },
      { logoUrl: "https://cdn.example.com/logo.png" },
    );
    expect(merged.metadata).toMatchObject({
      logoUrl: "https://cdn.example.com/logo.png",
      avatarUrl: "https://cdn.example.com/a.png",
    });

    const cleared = buildProtectedEntityPatch(
      { logoUrl: null },
      { logoUrl: "https://cdn.example.com/logo.png" },
    );
    expect(cleared.metadata).toEqual({});
  });

  it("collects official handles and accounts for auto-exclusion", () => {
    const entity = buildProtectedEntityRow(base) as ProtectedEntityRow;
    const exclusions = collectOfficialExclusions([entity]);
    expect(exclusions).toEqual(
      expect.arrayContaining([
        "@ShriPrashant",
        "acharya_prashant_ap",
        "UCMgapddJymOC6MBOiOqia1A",
      ]),
    );
    expect(exclusions).toHaveLength(3);
  });

  it("tolerates an empty or malformed handle map", () => {
    const entity = { handles: {}, official_accounts: null } as unknown as ProtectedEntityRow;
    expect(collectOfficialExclusions([entity])).toEqual([]);
  });
});
