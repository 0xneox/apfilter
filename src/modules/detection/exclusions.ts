/**
 * Detection stage 5 — Exclusions (PRD).
 *
 * Drop candidates with excluded words, accounts or domains, and the client's
 * official accounts. Exclusions are LOGGED, not deleted, so recall can be
 * audited (a reviewer can later see what was dropped and why).
 */

import { normalizeText } from "@/modules/detection/normalize";

export type ExclusionRuleType = "keyword" | "account" | "domain" | "official_account";

export interface ExclusionHit {
  ruleType: ExclusionRuleType;
  ruleValue: string;
  detail: Record<string, unknown>;
}

export interface ExclusionInput {
  /** Candidate text (title + description + transcript + OCR joined). */
  text: string;
  channelName?: string | null;
  channelHandle?: string | null;
  canonicalUrl: string;
  exclusionKeywords: string[];
  exclusionAccounts: string[];
  exclusionDomains: string[];
  /** The client's own official account handles (never a finding). */
  officialAccounts?: string[];
}

function normalizeAccount(value: string): string {
  return value.trim().toLowerCase().replace(/^@/, "");
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Every exclusion that fires for a candidate, each with the rule that matched. */
export function evaluateExclusions(input: ExclusionInput): ExclusionHit[] {
  const hits: ExclusionHit[] = [];
  const normalizedText = normalizeText(input.text ?? "");

  for (const keyword of input.exclusionKeywords) {
    const needle = normalizeText(keyword);
    if (needle && normalizedText.includes(needle)) {
      hits.push({ ruleType: "keyword", ruleValue: keyword, detail: { keyword } });
    }
  }

  const account = normalizeAccount(input.channelHandle ?? input.channelName ?? "");
  if (account) {
    for (const excluded of input.exclusionAccounts) {
      if (normalizeAccount(excluded) === account) {
        hits.push({ ruleType: "account", ruleValue: excluded, detail: { account } });
      }
    }
    for (const official of input.officialAccounts ?? []) {
      if (normalizeAccount(official) === account) {
        hits.push({
          ruleType: "official_account",
          ruleValue: official,
          detail: { account },
        });
      }
    }
  }

  const hostname = hostnameOf(input.canonicalUrl ?? "");
  if (hostname) {
    for (const domain of input.exclusionDomains) {
      const suffix = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (suffix && (hostname === suffix || hostname.endsWith(`.${suffix}`))) {
        hits.push({ ruleType: "domain", ruleValue: domain, detail: { hostname } });
      }
    }
  }

  return hits;
}
