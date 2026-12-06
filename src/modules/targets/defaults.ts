import type { SearchQueryConfig, TargetProfile } from "@/modules/targets/types";

export const INITIAL_TARGET_SLUG = "acharya-prashant";

export const INITIAL_TARGET_PROFILE_TEMPLATE: Omit<TargetProfile, "id"> = {
  slug: INITIAL_TARGET_SLUG,
  primaryName: "Acharya Prashant",
  aliases: [
    "Acharya Prashant",
    "आचार्य प्रशान्त",
    "आचार्य प्रशांत",
    "Advait_Prashant",
    "@Advait_Prashant",
    "acharyaprashant.org",
    "Prashant Tripathi",
    "PrashantAdvait",
  ],
  contextKeywords: [
    "acharyaprashant.org",
    "PrashantAdvait Foundation",
    "Advait_Prashant",
    "Vedanta",
    "Gita",
    "Upanishad",
  ],
  exclusionKeywords: [],
  disambiguationNotes:
    "Primary target profile: Acharya Prashant (acharyaprashant.org, आचार्य प्रशान्त - Acharya Prashant, @Advait_Prashant on X). Do not identify solely via facial resemblance; require speech, on-screen text (English or Devanagari), title/caption, handle/domain, or explicit contextual evidence.",
  isActive: true,
};

export const RECOMMENDED_ADVERSE_QUERIES: Array<
  Pick<SearchQueryConfig, "platform" | "queryText" | "includeShorts" | "isEnabled" | "priority">
> = [
  {
    platform: "youtube",
    queryText: '"Acharya Prashant" roast OR troll OR meme',
    includeShorts: true,
    isEnabled: true,
    priority: 5,
  },
  {
    platform: "youtube",
    queryText: '"Acharya Prashant" exposed OR controversy OR "dark side"',
    includeShorts: true,
    isEnabled: true,
    priority: 8,
  },
  {
    platform: "youtube",
    queryText: '"Acharya Prashant" reply OR critique OR fake OR scam',
    includeShorts: true,
    isEnabled: true,
    priority: 12,
  },
  {
    platform: "youtube",
    queryText: '"Acharya Prashant" debate OR "copyright strike" OR boycott',
    includeShorts: true,
    isEnabled: true,
    priority: 15,
  },
  {
    platform: "youtube",
    queryText: '"आचार्य प्रशांत" रोस्ट OR विवाद OR पाखंड',
    includeShorts: true,
    isEnabled: true,
    priority: 18,
  },
];

export const INITIAL_SEARCH_QUERIES_TEMPLATE: Array<
  Pick<SearchQueryConfig, "platform" | "queryText" | "includeShorts" | "isEnabled" | "priority">
> = [
  ...RECOMMENDED_ADVERSE_QUERIES,
  {
    platform: "youtube",
    queryText: '"Acharya Prashant"',
    includeShorts: true,
    isEnabled: true,
    priority: 25,
  },
  {
    platform: "youtube",
    queryText: "Acharya Prashant troll OR meme OR roast",
    includeShorts: true,
    isEnabled: true,
    priority: 20,
  },
  {
    platform: "youtube",
    queryText: "आचार्य प्रशान्त",
    includeShorts: true,
    isEnabled: true,
    priority: 30,
  },
  {
    platform: "youtube",
    queryText: "Advait_Prashant",
    includeShorts: true,
    isEnabled: true,
    priority: 40,
  },
  {
    platform: "youtube",
    queryText: "acharyaprashant.org",
    includeShorts: true,
    isEnabled: true,
    priority: 50,
  },
  {
    platform: "instagram",
    queryText: "Acharya Prashant",
    includeShorts: true,
    isEnabled: true,
    priority: 60,
  },
  {
    platform: "instagram",
    queryText: "Advait_Prashant",
    includeShorts: true,
    isEnabled: true,
    priority: 70,
  },
];

export function normalizeStringList(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }

  return result;
}

export function buildTargetSearchTerms(
  target: Pick<TargetProfile, "primaryName" | "aliases" | "contextKeywords">,
): string[] {
  const candidates: string[] = [
    `"${target.primaryName.trim()}"`,
    target.primaryName.trim(),
    ...target.aliases.map((alias) => alias.trim()),
  ];

  for (const keyword of target.contextKeywords) {
    const trimmedKeyword = keyword.trim();
    if (!trimmedKeyword) continue;
    if (trimmedKeyword.toLowerCase().includes(target.primaryName.trim().toLowerCase())) {
      candidates.push(trimmedKeyword);
    } else {
      candidates.push(`${target.primaryName.trim()} ${trimmedKeyword}`);
    }
  }

  return normalizeStringList(candidates);
}
