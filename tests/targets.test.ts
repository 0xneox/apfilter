import { describe, expect, it } from "vitest";
import {
  buildTargetSearchTerms,
  INITIAL_TARGET_PROFILE_TEMPLATE,
  normalizeStringList,
} from "@/modules/targets/defaults";
import {
  CreateSearchQuerySchema,
  UpdateTargetProfileSchema,
} from "@/modules/targets/types";

describe("target profile configuration", () => {
  it("defaults to Acharya Prashant with official aliases as the initial target profile", () => {
    expect(INITIAL_TARGET_PROFILE_TEMPLATE.slug).toBe("acharya-prashant");
    expect(INITIAL_TARGET_PROFILE_TEMPLATE.primaryName).toBe("Acharya Prashant");
    expect(INITIAL_TARGET_PROFILE_TEMPLATE.aliases).toContain("आचार्य प्रशान्त");
    expect(INITIAL_TARGET_PROFILE_TEMPLATE.aliases).toContain("Advait_Prashant");
    expect(INITIAL_TARGET_PROFILE_TEMPLATE.aliases).toContain("acharyaprashant.org");
    expect(INITIAL_TARGET_PROFILE_TEMPLATE.isActive).toBe(true);
  });

  it("normalizes and deduplicates lists case-insensitively", () => {
    expect(
      normalizeStringList([
        " Acharya Prashant ",
        "acharya prashant",
        "",
        "Advait_Prashant",
      ]),
    ).toEqual(["Acharya Prashant", "Advait_Prashant"]);
  });

  it("builds deduplicated search terms from target profile fields", () => {
    const terms = buildTargetSearchTerms({
      primaryName: "Acharya Prashant",
      aliases: ["Acharya Prashant", "आचार्य प्रशान्त", "Advait_Prashant"],
      contextKeywords: ["Vedanta", "Acharya Prashant roast"],
    });

    expect(terms).toEqual([
      '"Acharya Prashant"',
      "Acharya Prashant",
      "आचार्य प्रशान्त",
      "Advait_Prashant",
      "Acharya Prashant Vedanta",
      "Acharya Prashant roast",
    ]);
  });

  it("validates target profile and search query payloads", () => {
    const targetPayload = UpdateTargetProfileSchema.safeParse({
      primaryName: "Acharya Prashant",
      aliases: ["आचार्य प्रशान्त", "Advait_Prashant", "acharyaprashant.org"],
      contextKeywords: ["Vedanta", "Gita"],
      exclusionKeywords: [],
      disambiguationNotes: "Require explicit verbal, text, or handle reference.",
    });
    expect(targetPayload.success).toBe(true);

    const queryPayload = CreateSearchQuerySchema.safeParse({
      targetId: "550e8400-e29b-41d4-a716-446655440000",
      platform: "youtube",
      queryText: '"Acharya Prashant" meme',
    });
    expect(queryPayload.success).toBe(true);
  });
});
