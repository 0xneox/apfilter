import { SEARCH_CATEGORIES, type SearchCategory } from "@/modules/search/schema";

/**
 * Per-category search templates (SC-10): a new search starts from sensible
 * defaults instead of a blank form. These mirror the rows seeded in migration
 * 0016 so the UI and the database agree.
 */
export interface SearchTemplate {
  category: SearchCategory;
  name: string;
  description: string;
  keywords: string;
  exclusionKeywords: string[];
  exclusionAccounts: string[];
  exclusionDomains: string[];
  platforms: string[];
  languages: string[];
  confidenceThreshold: number;
}

export const SEARCH_TEMPLATES: Record<SearchCategory, SearchTemplate> = {
  defamation: {
    category: "defamation",
    name: "Defamation — name plus damaging claim",
    description: "Posts, videos and comments that name the target alongside a damaging claim.",
    keywords: '("target name" OR "target nickname") AND (fake OR fraud OR scam OR cheat OR abusive)',
    exclusionKeywords: ["parody", "satire", "stand-up", "comedy"],
    exclusionAccounts: [],
    exclusionDomains: ["wikipedia.org", "linkedin.com"],
    platforms: ["youtube", "instagram", "facebook"],
    languages: ["en", "hi"],
    confidenceThreshold: 0.55,
  },
  piracy: {
    category: "piracy",
    name: "Piracy — re-upload or copy",
    description: "Re-uploads or copies of the client's media across platforms.",
    keywords: '("content title" OR "content title full") AND (download OR watch online OR full video OR hd)',
    exclusionKeywords: ["review", "reaction", "trailer", "behind the scenes"],
    exclusionAccounts: [],
    exclusionDomains: [],
    platforms: ["youtube", "instagram", "facebook"],
    languages: ["en", "hi"],
    confidenceThreshold: 0.6,
  },
  impersonation: {
    category: "impersonation",
    name: "Impersonation — fake account",
    description: "Accounts, pages or channels posing as the person or brand.",
    keywords: '("protected name") AND (official OR real OR original OR verified)',
    exclusionKeywords: ["parody", "fan page", "fan club", "tribute"],
    exclusionAccounts: [],
    exclusionDomains: [],
    platforms: ["youtube", "instagram", "facebook"],
    languages: ["en", "hi"],
    confidenceThreshold: 0.5,
  },
};

export function getSearchTemplate(category: SearchCategory): SearchTemplate {
  return SEARCH_TEMPLATES[category];
}

export function listSearchTemplates(): SearchTemplate[] {
  return SEARCH_CATEGORIES.map((category) => SEARCH_TEMPLATES[category]);
}
