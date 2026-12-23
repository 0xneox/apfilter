import { describe, expect, it } from "vitest";
import {
  AGENT_PLATFORMS,
  CreateAgentSchema,
  buildAgentBooleanQuery,
  computeNextRunAt,
  normalizeMonitoredNames,
  resolveIntervalHours,
} from "@/modules/agents/schema";
import { deriveAgentName } from "@/modules/agents/service";
import { ManualIntakeInputSchema } from "@/modules/discovery/service";
import { collectTerms, parseBooleanQuery } from "@/modules/search/boolean-query";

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
});
