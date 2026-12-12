/**
 * Shared classification fallback chain: Sarvam → OpenAI → Gemini.
 *
 * Extracted so both the legacy analysis pipeline and the Sprint 4 detection
 * stage use one definition of "which classifier runs, and in what order".
 */

import { getEnvironmentStatus } from "@/lib/env";
import { ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { GeminiClassificationProvider } from "@/modules/classification/gemini-classifier";
import { OpenAIClassificationProvider } from "@/modules/classification/openai-classifier";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import type {
  ClassificationProvider,
  ClassificationRequest,
  ClassificationResult,
} from "@/modules/providers/classification";

const logger = createLogger("classification");

/** Configured classification providers, in fallback order. */
export function resolveConfiguredClassifiers(): ClassificationProvider[] {
  const envStatus = getEnvironmentStatus();
  const providers: ClassificationProvider[] = [];
  if (envStatus.sarvamConfigured) providers.push(new SarvamClassificationProvider());
  if (envStatus.openaiConfigured) providers.push(new OpenAIClassificationProvider());
  if (envStatus.geminiConfigured) providers.push(new GeminiClassificationProvider());
  if (providers.length === 0) {
    throw new ProviderNotConfiguredError("classification", [
      "SARVAM_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY",
    ]);
  }
  return providers;
}

/** Try each configured classifier in order until one succeeds. */
export async function classifyWithFallback(
  request: ClassificationRequest,
): Promise<ClassificationResult> {
  const providers = resolveConfiguredClassifiers();
  let lastError: unknown = null;

  for (const provider of providers) {
    try {
      return await provider.classifyVideoContext(request);
    } catch (error) {
      lastError = error;
      logger.warn("Classifier attempt failed; trying next provider if available", {
        provider: provider.name,
        videoId: request.videoId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  throw lastError instanceof Error ? lastError : new Error("All classifiers failed");
}
