/** Shared classification provider resolution for both analysis pipelines. */

import { getEnvironmentStatus } from "@/lib/env";
import { ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import type {
  ClassificationProvider,
  ClassificationRequest,
  ClassificationResult,
} from "@/modules/providers/classification";

const logger = createLogger("classification");

/** Return the configured Sarvam classifier, failing explicitly when unavailable. */
function resolveSarvamClassifier(): ClassificationProvider {
  const envStatus = getEnvironmentStatus();
  if (!envStatus.sarvamConfigured) {
    throw new ProviderNotConfiguredError("classification", [
      "SARVAM_API_KEY",
    ]);
  }
  return new SarvamClassificationProvider();
}

/** Classify with Sarvam and surface provider errors without switching vendors. */
export async function classifyWithSarvam(
  request: ClassificationRequest,
): Promise<ClassificationResult> {
  const provider = resolveSarvamClassifier();
  try {
    return await provider.classifyVideoContext(request);
  } catch (error) {
    logger.error("Sarvam classification failed", {
      provider: provider.name,
      videoId: request.videoId,
      error: error instanceof Error ? error.message : "unknown",
    });
    throw error;
  }
}
