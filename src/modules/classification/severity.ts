import type { ContentCategory } from "@/modules/providers/types";

export const SeverityTierValues = [
  "HIGH_RISK_DEFAMATION",
  "TEASING_HARASSMENT",
  "CRITICAL_OPINION",
  "NON_ADVERSE",
] as const;

export type SeverityTier = (typeof SeverityTierValues)[number];

export type SeverityFilter =
  | "all"
  | "high_and_teasing"
  // Actionable-only default: defamation + critical commentary, excluding low-signal trolls/memes.
  | "high_risk_and_criticism"
  | SeverityTier;

const HIGH_RISK_CATEGORIES = new Set<string>([
  "PERSONAL_ATTACK",
  "ALLEGATION",
  "MISLEADING_CONTEXT",
]);

const TEASING_CATEGORIES = new Set<string>(["TROLL", "MEME"]);

export function computeSeverityTier(
  category: ContentCategory | "UNANALYZED" | null | undefined,
): SeverityTier {
  if (!category) return "NON_ADVERSE";
  if (HIGH_RISK_CATEGORIES.has(category)) return "HIGH_RISK_DEFAMATION";
  if (TEASING_CATEGORIES.has(category)) return "TEASING_HARASSMENT";
  if (category === "NEGATIVE_COMMENTARY") return "CRITICAL_OPINION";
  return "NON_ADVERSE";
}

export function formatSeverityTierLabel(tier: SeverityTier): string {
  switch (tier) {
    case "HIGH_RISK_DEFAMATION":
      return "High Risk (Attack / Allegation / Misleading)";
    case "TEASING_HARASSMENT":
      return "Teasing / Mockery (Troll / Meme)";
    case "CRITICAL_OPINION":
      return "Critical Commentary";
    case "NON_ADVERSE":
      return "Non-Adverse";
  }
}

export function matchesSeverityFilter(
  tier: SeverityTier,
  filter: SeverityFilter | undefined,
): boolean {
  if (!filter || filter === "all") return true;
  if (filter === "high_and_teasing") {
    return tier === "HIGH_RISK_DEFAMATION" || tier === "TEASING_HARASSMENT";
  }
  if (filter === "high_risk_and_criticism") {
    return tier === "HIGH_RISK_DEFAMATION" || tier === "CRITICAL_OPINION";
  }
  return tier === filter;
}

