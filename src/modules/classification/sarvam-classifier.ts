import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import {
  buildClassificationPrompt,
  CLASSIFICATION_PROMPT_VERSION,
  parseJsonObjectFromModelText,
} from "@/modules/classification/prompts";
import type {
  ClassificationProvider,
  ClassificationRequest,
  ClassificationResult,
  EmbeddingResult,
} from "@/modules/providers/classification";
import {
  StructuredClassificationOutputSchema,
  type ProviderHealth,
} from "@/modules/providers/types";

const logger = createLogger("sarvam-classification");

export class SarvamClassificationProvider implements ClassificationProvider {
  public readonly name = "sarvam-indus";
  private readonly modelName = "sarvam-105b";

  private getApiKey(): string {
    const env = getServerEnv();
    if (!env.SARVAM_API_KEY) {
      throw new ProviderNotConfiguredError(this.name, ["SARVAM_API_KEY"]);
    }
    return env.SARVAM_API_KEY;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const env = getServerEnv();
    const configured = Boolean(env.SARVAM_API_KEY);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? `SARVAM_API_KEY configured (${this.modelName} classification and embeddings).`
        : "Missing SARVAM_API_KEY.",
    };
  }

  async classifyVideoContext(
    request: ClassificationRequest,
  ): Promise<ClassificationResult> {
    const apiKey = this.getApiKey();
    const prompt = buildClassificationPrompt(request);

    const response = await fetch("https://api.sarvam.ai/v2/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-subscription-key": apiKey,
      },
      body: JSON.stringify({
        model: this.modelName,
        temperature: 0.1,
        reasoning_effort: "medium",
        max_tokens: 4096,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are an objective Reputation Intelligence analyst specializing in English, Hindi, Hinglish, and regional Indian media. Output strict JSON ONLY with no markdown prose.",
          },
          { role: "user", content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    const json = (await response.json()) as {
      id?: string;
      choices?: Array<{
        finish_reason?: string | null;
        message?: { content?: string | null; reasoning_content?: string | null };
      }>;
      usage?: {
        completion_tokens?: number;
        prompt_tokens?: number;
        total_tokens?: number;
      };
      error?: { message?: string };
      message?: string;
    };

    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ??
          json.message ??
          `Sarvam API returned HTTP ${response.status}`,
        { code: "SARVAM_API_ERROR", statusCode: response.status },
      );
    }

    const choice = json.choices?.[0];
    const rawText = choice?.message?.content?.trim();
    if (!rawText) {
      logger.error("Sarvam returned an empty classification response", {
        responseId: json.id ?? null,
        choiceCount: json.choices?.length ?? 0,
        finishReason: choice?.finish_reason ?? null,
        reasoningContentLength: choice?.message?.reasoning_content?.length ?? 0,
        promptTokens: json.usage?.prompt_tokens ?? null,
        completionTokens: json.usage?.completion_tokens ?? null,
        totalTokens: json.usage?.total_tokens ?? null,
      });
      throw new AppError("Sarvam classification returned empty content.", {
        code: "SARVAM_EMPTY_RESPONSE",
        statusCode: 502,
      });
    }

    const rawParsed = parseJsonObjectFromModelText(rawText);
    const output = StructuredClassificationOutputSchema.parse(rawParsed);

    return {
      provider: this.name,
      modelName: this.modelName,
      promptVersion: CLASSIFICATION_PROMPT_VERSION,
      output,
      rawOutput: rawParsed,
      usage: json.usage
        ? {
            promptTokens: json.usage.prompt_tokens ?? null,
            completionTokens: json.usage.completion_tokens ?? null,
            totalTokens: json.usage.total_tokens ?? null,
          }
        : undefined,
    };
  }

  async generateEmbedding(text: string): Promise<EmbeddingResult> {
    if (!text.trim()) {
      throw new AppError("Cannot generate an embedding for empty text.", {
        code: "EMBEDDING_EMPTY_INPUT",
        statusCode: 400,
      });
    }
    const apiKey = this.getApiKey();
    const modelName = "embeddinggemma-2";
    const response = await fetch("https://api.sarvam.ai/v2/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-subscription-key": apiKey,
      },
      body: JSON.stringify({
        model: modelName,
        input: text,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await response.json()) as {
      data?: Array<{ embedding?: number[] }>;
      error?: { message?: string };
      message?: string;
    };

    const vector = json.data?.[0]?.embedding;
    if (!response.ok || json.error || !vector) {
      throw new AppError(
        json.error?.message ??
          json.message ??
          `Sarvam embeddings API returned HTTP ${response.status}`,
        { code: "SARVAM_EMBEDDING_ERROR", statusCode: response.status },
      );
    }
    if (vector.length !== 768 || vector.some((value) => !Number.isFinite(value))) {
      throw new AppError("Sarvam returned an invalid embedding vector.", {
        code: "SARVAM_EMBEDDING_INVALID_RESPONSE",
        statusCode: 502,
      });
    }

    return {
      provider: this.name,
      modelName,
      dimensions: vector.length,
      vector,
    };
  }
}
