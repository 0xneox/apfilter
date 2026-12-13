import { describe, expect, it } from "vitest";
import { buildSearchTargetContext } from "@/modules/detection/service";
import type { Json } from "@/lib/supabase/types";

describe("search-specific classification context", () => {
  it("uses the chosen search subject instead of the client's unrelated target profile", () => {
    const context = buildSearchTargetContext(
      {
        id: "search-1",
        name: "Baba Ramdev",
        keywords: '"Baba Ramdev" OR Patanjali',
        approved_variants: {
          Baba: ["Swami Ramdev"],
        } as Json,
        exclusion_keywords: ["unrelated organization"],
      },
      {
        id: "target-client",
        slug: "client-agency",
        primary_name: "Monitoring Agency",
        aliases: ["Agency Alias"],
        context_keywords: ["Agency Industry"],
        exclusion_keywords: [],
        disambiguation_notes: "Agency-specific instructions",
      },
      [{
        name: "Patanjali",
        aliases: ["Patanjali Yogpeeth"],
        handles: { youtube: ["@patanjali"] } as Json,
        official_accounts: { youtube: ["@patanjali"] } as Json,
      }],
    );

    expect(context.primaryName).toBe("Baba Ramdev");
    expect(context.aliases).toContain("Swami Ramdev");
    expect(context.aliases).toContain("Patanjali Yogpeeth");
    expect(context.aliases).not.toContain("Agency Alias");
    expect(context.contextKeywords).toContain("Patanjali");
    expect(context.exclusionKeywords).toContain("unrelated organization");
    expect(context.disambiguationNotes).toBe("");
    expect(context.officialAccounts).toContain("@patanjali");
  });
});
