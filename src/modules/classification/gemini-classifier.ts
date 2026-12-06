import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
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

export class GeminiClassificationProvider implements ClassificationProvider {
  public readonly name = "gemini-classifier";
  private readonly modelName = "gemini-2.0-flash";
  private readonly embeddingModel = "gemini-embedding-001";

  private getApiKey(): string {
    const env = getServerEnv();
    if (!env.GEMINI_API_KEY) {
      throw new ProviderNotConfiguredError(this.name, ["GEMINI_API_KEY"]);
    }
    return env.GEMINI_API_KEY;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const env = getServerEnv();
    const configured = Boolean(env.GEMINI_API_KEY);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? `GEMINI_API_KEY configured (${this.modelName}).`
        : "Missing GEMINI_API_KEY.",
    };
  }

  async classifyVideoContext(
    request: ClassificationRequest,
  ): Promise<ClassificationResult> {
    const apiKey = this.getApiKey();
    const prompt = buildClassificationPrompt(request);

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        }),
      },
    );

    const json = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };

    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ?? `Gemini API returned HTTP ${response.status}`,
        { code: "GEMINI_API_ERROR", statusCode: response.status },
      );
    }

    const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new AppError("Gemini classification returned empty text.", {
        code: "GEMINI_EMPTY_RESPONSE",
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
    };
  }

  async generateEmbedding(text: string): Promise<EmbeddingResult> {
    const apiKey = this.getApiKey();
    const trimmed = text.trim();
    if (!trimmed) {
      throw new AppError("Cannot generate embedding for empty text.", {
        code: "VALIDATION_ERROR",
        statusCode: 400,
      });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.embeddingModel}:embedContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          model: `models/${this.embeddingModel}`,
          content: { parts: [{ text: trimmed.slice(0, 8000) }] },
          outputDimensionality: 1536,
        }),
      },
    );

    const json = (await response.json()) as {
      embedding?: { values?: number[] };
      error?: { message?: string };
    };

    if (!response.ok || json.error || !json.embedding?.values) {
      throw new AppError(
        json.error?.message ?? `Gemini embedding API returned HTTP ${response.status}`,
        { code: "GEMINI_EMBEDDING_ERROR", statusCode: response.status },
      );
    }

    return {
      provider: this.name,
      modelName: this.embeddingModel,
      dimensions: json.embedding.values.length,
      vector: json.embedding.values,
    };
  }
}

