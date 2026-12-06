import type { ContentCategory, TargetStance } from "@/modules/providers/types";

const MOCKERY_CATEGORIES = new Set<ContentCategory>(["MEME", "TROLL"]);

export interface StanceHarmGateResult {
  category: ContentCategory;
  applied: boolean;
  reason: string | null;
}

/**
 * Enforces the prompt's hard rule at the code level: MEME and TROLL only count
 * as adverse when the model judged the target stance ADVERSARIAL. A model that
 * returns a mockery category with a NEUTRAL/SUPPORTIVE stance is contradicting
 * itself, so we resolve toward the non-adverse reading — harmless meme-format
 * or fan edits must not be surfaced as defamation.
 */
export function applyStanceHarmGate(input: {
  category: ContentCategory;
  targetStance: TargetStance;
}): StanceHarmGateResult {
  if (!MOCKERY_CATEGORIES.has(input.category) || input.targetStance === "ADVERSARIAL") {
    return { category: input.category, applied: false, reason: null };
  }

  const category: ContentCategory =
    input.targetStance === "SUPPORTIVE" ? "POSITIVE" : "NEUTRAL";
  return {
    category,
    applied: true,
    reason: `Model returned ${input.category} with targetStance=${input.targetStance}; MEME/TROLL require ADVERSARIAL intent, reclassified to ${category}.`,
  };
}
