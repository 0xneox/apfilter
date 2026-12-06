import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import type {
  ContentCategory,
  ManipulationType,
} from "@/modules/providers/types";

export interface LabelledEvalExample {
  id: string;
  labelGroup: "positive" | "negative" | "neutral" | "sarcastic" | "ambiguous";
  title: string;
  description: string;
  channelName: string;
  transcriptText: string;
  ocrText: string[];
  expectedIsAboutTarget: boolean;
  expectedCategory: ContentCategory;
  expectedIsAdverse: boolean;
  expectedIsAiGenerated?: boolean;
  expectedManipulationType?: ManipulationType;
}

export interface EvalPrediction {
  id: string;
  predictedIsAboutTarget: boolean;
  predictedCategory: ContentCategory;
  predictedIsAiGenerated?: boolean;
  predictedManipulationType?: ManipulationType;
}

export interface ClassificationEvalMetrics {
  total: number;
  targetIdentityPrecision: number;
  targetIdentityRecall: number;
  targetIdentityF1: number;
  categoryExactAccuracy: number;
  adverseAlertPrecision: number;
  adverseAlertRecall: number;
  aiLabeledCount: number;
  aiDetectionPrecision: number;
  aiDetectionRecall: number;
  aiDetectionF1: number;
  manipulationTypeExactAccuracy: number;
  mismatches: Array<{
    id: string;
    expectedIsAboutTarget: boolean;
    predictedIsAboutTarget: boolean;
    expectedCategory: ContentCategory;
    predictedCategory: ContentCategory;
  }>;
  aiMismatches: Array<{
    id: string;
    expectedIsAiGenerated: boolean;
    predictedIsAiGenerated: boolean;
    expectedManipulationType: ManipulationType;
    predictedManipulationType: ManipulationType;
  }>;
}

const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

function safeDivide(numerator: number, denominator: number): number {
  if (denominator === 0) return 1;
  return Number((numerator / denominator).toFixed(4));
}

export function evaluateClassificationPredictions(
  dataset: LabelledEvalExample[],
  predictions: EvalPrediction[],
): ClassificationEvalMetrics {
  const predMap = new Map(predictions.map((p) => [p.id, p]));

  let targetTp = 0;
  let targetFp = 0;
  let targetFn = 0;
  let categoryMatches = 0;
  let adverseTp = 0;
  let adverseFp = 0;
  let adverseFn = 0;
  let aiTp = 0;
  let aiFp = 0;
  let aiFn = 0;
  let aiLabeledCount = 0;
  let manipulationMatches = 0;
  let manipulationLabeled = 0;
  const mismatches: ClassificationEvalMetrics["mismatches"] = [];
  const aiMismatches: ClassificationEvalMetrics["aiMismatches"] = [];

  for (const example of dataset) {
    const pred = predMap.get(example.id);
    if (!pred) {
      throw new Error(`Missing prediction for labelled example "${example.id}".`);
    }

    if (pred.predictedIsAboutTarget && example.expectedIsAboutTarget) {
      targetTp += 1;
    } else if (pred.predictedIsAboutTarget && !example.expectedIsAboutTarget) {
      targetFp += 1;
    } else if (!pred.predictedIsAboutTarget && example.expectedIsAboutTarget) {
      targetFn += 1;
    }

    if (pred.predictedCategory === example.expectedCategory) {
      categoryMatches += 1;
    }

    const predictedAdverse =
      pred.predictedIsAboutTarget && ADVERSE_SET.has(pred.predictedCategory);

    if (predictedAdverse && example.expectedIsAdverse) {
      adverseTp += 1;
    } else if (predictedAdverse && !example.expectedIsAdverse) {
      adverseFp += 1;
    } else if (!predictedAdverse && example.expectedIsAdverse) {
      adverseFn += 1;
    }

    if (
      pred.predictedIsAboutTarget !== example.expectedIsAboutTarget ||
      pred.predictedCategory !== example.expectedCategory
    ) {
      mismatches.push({
        id: example.id,
        expectedIsAboutTarget: example.expectedIsAboutTarget,
        predictedIsAboutTarget: pred.predictedIsAboutTarget,
        expectedCategory: example.expectedCategory,
        predictedCategory: pred.predictedCategory,
      });
    }

    // AI-generated media detection is evaluated only for examples that carry AI ground truth.
    if (example.expectedIsAiGenerated !== undefined) {
      aiLabeledCount += 1;
      const expectedAi = example.expectedIsAiGenerated;
      const predictedAi = pred.predictedIsAiGenerated ?? false;

      if (predictedAi && expectedAi) {
        aiTp += 1;
      } else if (predictedAi && !expectedAi) {
        aiFp += 1;
      } else if (!predictedAi && expectedAi) {
        aiFn += 1;
      }

      const expectedManipulation = example.expectedManipulationType ?? "none";
      const predictedManipulation = pred.predictedManipulationType ?? "none";

      if (expectedAi) {
        manipulationLabeled += 1;
        if (predictedManipulation === expectedManipulation) {
          manipulationMatches += 1;
        }
      }

      if (
        predictedAi !== expectedAi ||
        (expectedAi && predictedManipulation !== expectedManipulation)
      ) {
        aiMismatches.push({
          id: example.id,
          expectedIsAiGenerated: expectedAi,
          predictedIsAiGenerated: predictedAi,
          expectedManipulationType: expectedManipulation,
          predictedManipulationType: predictedManipulation,
        });
      }
    }
  }

  const targetIdentityPrecision = safeDivide(targetTp, targetTp + targetFp);
  const targetIdentityRecall = safeDivide(targetTp, targetTp + targetFn);
  const targetIdentityF1 =
    targetIdentityPrecision + targetIdentityRecall === 0
      ? 0
      : Number(
          (
            (2 * targetIdentityPrecision * targetIdentityRecall) /
            (targetIdentityPrecision + targetIdentityRecall)
          ).toFixed(4),
        );

  const aiDetectionPrecision = safeDivide(aiTp, aiTp + aiFp);
  const aiDetectionRecall = safeDivide(aiTp, aiTp + aiFn);
  const aiDetectionF1 =
    aiDetectionPrecision + aiDetectionRecall === 0
      ? 0
      : Number(
          (
            (2 * aiDetectionPrecision * aiDetectionRecall) /
            (aiDetectionPrecision + aiDetectionRecall)
          ).toFixed(4),
        );

  return {
    total: dataset.length,
    targetIdentityPrecision,
    targetIdentityRecall,
    targetIdentityF1,
    categoryExactAccuracy: safeDivide(categoryMatches, dataset.length),
    adverseAlertPrecision: safeDivide(adverseTp, adverseTp + adverseFp),
    adverseAlertRecall: safeDivide(adverseTp, adverseTp + adverseFn),
    aiLabeledCount,
    aiDetectionPrecision,
    aiDetectionRecall,
    aiDetectionF1,
    manipulationTypeExactAccuracy: safeDivide(manipulationMatches, manipulationLabeled),
    mismatches,
    aiMismatches,
  };
}

