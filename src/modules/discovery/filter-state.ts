import type { SeverityFilter } from "@/modules/classification/severity";
import type { DiscoveryStatusFilter } from "@/modules/discovery/queries";

export function resolveDiscoveryFeedFilters(input: {
  status: DiscoveryStatusFilter;
  requestedSeverity?: string;
  category: string;
  adverseOnlyValue?: string;
  uncheckedAdverseOnlyValue?: string;
  validSeverities: ReadonlySet<string>;
}): {
  severity: SeverityFilter;
  adverseOnly: boolean;
  aboutTargetOnly: boolean;
} {
  const isPending = input.status === "pending";
  const explicitlyWantsNonAdverse =
    isPending ||
    input.requestedSeverity === "all" ||
    input.requestedSeverity === "NON_ADVERSE" ||
    input.category === "NEUTRAL" ||
    input.category === "POSITIVE" ||
    input.category === "UNCERTAIN" ||
    input.adverseOnlyValue === "false" ||
    (input.uncheckedAdverseOnlyValue === "false" && input.adverseOnlyValue !== "true");

  const severity: SeverityFilter = isPending
    ? "all"
    : input.requestedSeverity && input.validSeverities.has(input.requestedSeverity)
      ? (input.requestedSeverity as SeverityFilter)
      : explicitlyWantsNonAdverse
        ? "all"
        : "high_risk_and_criticism";
  const adverseOnly =
    !isPending &&
    !explicitlyWantsNonAdverse &&
    (input.adverseOnlyValue === "true" ||
      severity === "high_and_teasing" ||
      severity === "high_risk_and_criticism" ||
      severity === "HIGH_RISK_DEFAMATION" ||
      severity === "TEASING_HARASSMENT" ||
      input.category !== "all");

  return {
    severity,
    adverseOnly,
    aboutTargetOnly: !explicitlyWantsNonAdverse,
  };
}
