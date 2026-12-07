import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import type { ContentCategory } from "@/modules/providers/types";

const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

export interface LowEvidenceGateInput {
  category: ContentCategory;
  hasTranscript: boolean;
  hasFrames: boolean;
}

export interface LowEvidenceGateResult {
  category: ContentCategory;
  applied: boolean;
  reason: string | null;
}

/**
 * Guardrail against metadata-only accusations. When a video has neither a speech
 * transcript nor any extracted video frames, the classifier only saw metadata
 * (title, description, thumbnail) — a clickbait title or sensational thumbnail
 * over unrelated footage can otherwise be labeled adverse. Downgrade such adverse
 * categories to UNCERTAIN so a human reviews them instead of shipping metadata-only
 * claims as defamation. Non-adverse categories are left untouched.
 */
export function applyLowEvidenceGate(
  input: LowEvidenceGateInput,
): LowEvidenceGateResult {
  const hasContentEvidence = input.hasTranscript || input.hasFrames;
  if (hasContentEvidence || !ADVERSE_SET.has(input.category)) {
    return { category: input.category, applied: false, reason: null };
  }

  return {
    category: "UNCERTAIN",
    applied: true,
    reason: `Low-evidence gate: classified ${input.category} from metadata only (no transcript and no extracted frames); downgraded to UNCERTAIN pending human review.`,
  };
}
