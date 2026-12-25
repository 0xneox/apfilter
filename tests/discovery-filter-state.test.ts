import { describe, expect, it } from "vitest";
import { resolveDiscoveryFeedFilters } from "@/modules/discovery/filter-state";

const validSeverities = new Set([
  "all",
  "high_and_teasing",
  "high_risk_and_criticism",
  "HIGH_RISK_DEFAMATION",
  "TEASING_HARASSMENT",
  "CRITICAL_OPINION",
  "NON_ADVERSE",
]);

describe("discovery feed filter defaults", () => {
  it("shows pending items regardless of the submitted default adverse severity", () => {
    expect(
      resolveDiscoveryFeedFilters({
        status: "pending",
        requestedSeverity: "high_risk_and_criticism",
        category: "all",
        adverseOnlyValue: "true",
        validSeverities,
      }),
    ).toEqual({
      severity: "all",
      adverseOnly: false,
      aboutTargetOnly: false,
    });
  });

  it("keeps the actionable adverse-only defaults for the normal feed", () => {
    expect(
      resolveDiscoveryFeedFilters({
        status: "all",
        category: "all",
        validSeverities,
      }),
    ).toEqual({
      severity: "high_risk_and_criticism",
      adverseOnly: true,
      aboutTargetOnly: true,
    });
  });

  it("honors an unchecked adverse-only box when its checkbox value is omitted", () => {
    expect(
      resolveDiscoveryFeedFilters({
        status: "all",
        category: "all",
        uncheckedAdverseOnlyValue: "false",
        validSeverities,
      }),
    ).toEqual({
      severity: "all",
      adverseOnly: false,
      aboutTargetOnly: false,
    });
  });
});
