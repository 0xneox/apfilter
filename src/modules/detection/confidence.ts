/**
 * Detection confidence — the combined score (PRD).
 *
 *   confidence = 1 - Π (1 - wᵢ · sᵢ)
 *
 * Several weak signals add up; one strong signal is enough. Each signal keeps
 * its own contribution (wᵢ·sᵢ) so the reviewer sees the breakdown, not just the
 * total.
 */

import type {
  ConfidenceBreakdown,
  DetectionSignal,
  DetectionSignalType,
  ScoredSignal,
} from "@/modules/detection/types";

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Score signals against a category weight table and combine them. */
export function buildConfidenceBreakdown(
  signals: DetectionSignal[],
  weights: Record<DetectionSignalType, number>,
): ConfidenceBreakdown {
  const scored: ScoredSignal[] = signals.map((signal) => {
    const weight = clamp01(weights[signal.type] ?? 0);
    const strength = clamp01(signal.strength);
    return { ...signal, weight, strength, contribution: weight * strength };
  });

  const confidence = combineConfidence(scored);
  return { confidence, signals: scored };
}

/** 1 - Π(1 - wᵢ·sᵢ), clamped to 0..1. */
export function combineConfidence(signals: ScoredSignal[]): number {
  const product = signals.reduce(
    (acc, signal) => acc * (1 - clamp01(signal.contribution)),
    1,
  );
  return clamp01(1 - product);
}

/** Round to the numeric(4,3) precision the DB stores. */
export function roundTo3(value: number): number {
  return Math.round(clamp01(value) * 1000) / 1000;
}
