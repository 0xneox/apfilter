/**
 * Review workflow taxonomy (Sprint 5) — the small, pure vocabularies that the
 * review queue and match detail share, kept separate so they can be unit-tested
 * without a database.
 *
 *   * DISMISS_REASONS  — the reasons an analyst can dismiss a match, and which
 *                        of them should feed a suggested exclusion back to the
 *                        search owner (RV-8).
 *   * CATEGORY_LABELS  — the category-specific labels applied on confirm (RV-5).
 *   * statusForDecision— how a decision maps onto the match status column.
 */

/** Exclusion lists a suggestion can target (mirrors the `search` columns). */
export const EXCLUSION_RULE_TYPES = ["keyword", "account", "domain"] as const;
export type ExclusionRuleType = (typeof EXCLUSION_RULE_TYPES)[number];

export interface DismissReason {
  code: string;
  label: string;
  /** Which exclusion a dismissal should suggest, or null for none. */
  suggests: ExclusionRuleType | null;
}

/**
 * Dismissal reasons. The ones that describe a *class* of false positive (a name
 * clash, an authorised channel) also yield a suggested exclusion so the search
 * owner can stop the same noise recurring; pure judgement calls do not.
 */
export const DISMISS_REASONS: readonly DismissReason[] = [
  { code: "not_about_target", label: "Not about the target", suggests: null },
  { code: "different_person", label: "Different person with a similar name", suggests: "keyword" },
  { code: "sarcasm_or_opinion", label: "Sarcasm, humour or fair opinion", suggests: "keyword" },
  { code: "news_or_public_interest", label: "Legitimate news / public interest", suggests: "keyword" },
  { code: "official_channel", label: "Official / authorised channel", suggests: "account" },
  { code: "aggregator_site", label: "Aggregator / scraped repost site", suggests: "domain" },
  { code: "duplicate", label: "Duplicate of another item", suggests: null },
  { code: "out_of_scope", label: "Out of scope", suggests: null },
  { code: "other", label: "Other (explain in the note)", suggests: null },
];

const DISMISS_REASON_BY_CODE = new Map(DISMISS_REASONS.map((reason) => [reason.code, reason]));

export function dismissReasonByCode(code: string | null | undefined): DismissReason | null {
  if (!code) return null;
  return DISMISS_REASON_BY_CODE.get(code) ?? null;
}

export function isValidDismissReason(code: string): boolean {
  return DISMISS_REASON_BY_CODE.has(code);
}

export interface CategoryLabel {
  code: string;
  label: string;
}

/** Category-specific labels offered when confirming a match (RV-5). */
export const CATEGORY_LABELS: Record<string, readonly CategoryLabel[]> = {
  defamation: [
    { code: "false_allegation", label: "False allegation" },
    { code: "character_assassination", label: "Character assassination" },
    { code: "professional_incompetence", label: "Professional incompetence claim" },
    { code: "moral_conduct", label: "Moral / personal-conduct claim" },
  ],
  piracy: [
    { code: "unauthorized_upload", label: "Unauthorized re-upload" },
    { code: "audio_reuse", label: "Audio / music reuse" },
    { code: "video_reuse", label: "Video / clip reuse" },
  ],
  impersonation: [
    { code: "fake_account", label: "Fake account" },
    { code: "identity_misuse", label: "Identity misuse" },
    { code: "brand_impersonation", label: "Brand impersonation" },
  ],
};

export function labelsForCategory(category: string | null | undefined): readonly CategoryLabel[] {
  if (!category) return [];
  return CATEGORY_LABELS[category] ?? [];
}

export function allLabelCodes(): string[] {
  return Object.values(CATEGORY_LABELS).flatMap((labels) => labels.map((label) => label.code));
}

export function labelByCode(code: string | null | undefined): CategoryLabel | null {
  if (!code) return null;
  for (const labels of Object.values(CATEGORY_LABELS)) {
    const found = labels.find((label) => label.code === code);
    if (found) return found;
  }
  return null;
}

/** Keep only the labels that belong to the given category (RV-5 guard). */
export function filterValidLabels(
  category: string | null | undefined,
  codes: readonly string[],
): string[] {
  const valid = new Set(labelsForCategory(category).map((label) => label.code));
  return codes.filter((code) => valid.has(code));
}

export interface ExclusionSuggestion {
  ruleType: ExclusionRuleType;
  ruleValue: string;
}

export interface SuggestionContext {
  /** The strongest matched keyword/phrase, used for keyword suggestions. */
  matchedTerm?: string | null;
  /** The posting account's handle, preferred for account suggestions. */
  accountHandle?: string | null;
  /** Fallback account display name. */
  accountName?: string | null;
  /** The post URL, used to derive a domain suggestion. */
  canonicalUrl?: string | null;
}

function hostnameOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/**
 * Translate a dismissal reason into a concrete suggested exclusion, or null when
 * the reason should not produce one (RV-8). Returns null when the context does
 * not carry the value a suggestion would need.
 */
export function suggestedExclusionFor(
  reasonCode: string | null | undefined,
  context: SuggestionContext,
): ExclusionSuggestion | null {
  const reason = dismissReasonByCode(reasonCode);
  if (!reason || !reason.suggests) return null;

  if (reason.suggests === "keyword") {
    const value = context.matchedTerm?.trim();
    return value ? { ruleType: "keyword", ruleValue: value } : null;
  }
  if (reason.suggests === "account") {
    const value = (context.accountHandle ?? context.accountName ?? "").trim();
    return value ? { ruleType: "account", ruleValue: value.replace(/^@/, "") } : null;
  }
  const value = hostnameOf(context.canonicalUrl);
  return value ? { ruleType: "domain", ruleValue: value } : null;
}

/** The `search` column a suggested exclusion writes to when accepted. */
export function exclusionColumnFor(ruleType: ExclusionRuleType): string {
  switch (ruleType) {
    case "account":
      return "exclusion_accounts";
    case "domain":
      return "exclusion_domains";
    default:
      return "exclusion_keywords";
  }
}

export type MatchDecisionInput = "confirmed" | "dismissed" | "escalated" | "reopened";

/** Map an analyst decision onto the stored match status column. */
export function statusForDecision(decision: MatchDecisionInput): string {
  return decision === "reopened" ? "new" : decision;
}
