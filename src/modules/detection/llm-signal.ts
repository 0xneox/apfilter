/**
 * Detection stage 10 — LLM classification (PRD).
 *
 * Runs only on candidates that already cleared the cheap keyword/transcript
 * gate (stage 3/6), and its output is a SIGNAL, never a verdict: it adds a
 * strength to the confidence formula but never by itself turns a candidate into
 * a finding.
 *
 * The classifier guardrails are applied before scoring so a label cannot
 * inflate the score in a way a reviewer would have to undo:
 *   * the low-evidence gate suppresses an adverse label that rested on metadata
 *     alone (no transcript, no frames), which is why such a label contributes
 *     nothing here, and
 *   * a non-adverse or not-about-target label contributes nothing at all.
 */

import { applyLowEvidenceGate } from "@/modules/classification/evidence-gate";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import { roundTo3 } from "@/modules/detection/confidence";
import type { DetectionSignal } from "@/modules/detection/types";
import type { ClassificationResult } from "@/modules/providers/classification";

const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

export interface LlmSignalInput {
  classification: ClassificationResult;
  hasTranscript: boolean;
  hasFrames: boolean;
}

/**
 * Strength of the stage-10 signal. Zero when the model does not tie the content
 * to the target, does not judge it adverse, or the low-evidence gate downgraded
 * it — a negative classification simply contributes nothing.
 */
export function llmSignalStrength(input: LlmSignalInput): number {
  const { output } = input.classification;
  if (!output.isAboutTarget) return 0;

  const gate = applyLowEvidenceGate({
    category: output.category,
    hasTranscript: input.hasTranscript,
    hasFrames: input.hasFrames,
  });
  if (!ADVERSE_SET.has(gate.category)) return 0;

  return roundTo3((output.identityConfidence ?? 0) * (output.categoryConfidence ?? 0));
}

/** Build the stage-10 signal, or null when the model contributed nothing. */
export function buildLlmSignal(input: LlmSignalInput): DetectionSignal | null {
  const strength = llmSignalStrength(input);
  if (strength <= 0) return null;

  const { output } = input.classification;
  const gate = applyLowEvidenceGate({
    category: output.category,
    hasTranscript: input.hasTranscript,
    hasFrames: input.hasFrames,
  });

  return {
    type: "llm",
    strength,
    detail: {
      reason: `LLM classified ${gate.category} (about target, stance ${output.targetStance})`,
      category: gate.category,
      targetStance: output.targetStance,
      isAboutTarget: output.isAboutTarget,
      identityConfidence: output.identityConfidence,
      categoryConfidence: output.categoryConfidence,
      provider: input.classification.provider,
      modelName: input.classification.modelName,
      promptVersion: input.classification.promptVersion,
      summary: output.summary,
    },
  };
}
