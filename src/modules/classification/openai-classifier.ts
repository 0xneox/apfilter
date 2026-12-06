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

export class OpenAIClassificationProvider implements ClassificationProvider {
  public readonly name = "openai-classifier";
  private readonly modelName = "gpt-4o-mini";
  private readonly embeddingModel = "text-embedding-3-small";

  private getApiKey(): string {
    const env = getServerEnv();
    if (!env.OPENAI_API_KEY) {
      throw new ProviderNotConfiguredError(this.name, ["OPENAI_API_KEY"]);
    }
    return env.OPENAI_API_KEY;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const env = getServerEnv();
    const configured = Boolean(env.OPENAI_API_KEY);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? `OPENAI_API_KEY configured (${this.modelName}).`
        : "Missing OPENAI_API_KEY.",
    };
  }

  async classifyVideoContext(
    request: ClassificationRequest,
  ): Promise<ClassificationResult> {
    const apiKey = this.getApiKey();
    const prompt = buildClassificationPrompt(request);

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.modelName,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You output strict JSON matching the requested schema for video reputation intelligence.",
          },
          { role: "user", content: prompt },
        ],
      }),
    });

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };

    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ?? `OpenAI API returned HTTP ${response.status}`,
        { code: "OPENAI_API_ERROR", statusCode: response.status },
      );
    }

    const rawText = json.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new AppError("OpenAI classification returned empty content.", {
        code: "OPENAI_EMPTY_RESPONSE",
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

    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.embeddingModel,
        input: trimmed.slice(0, 8000),
      }),
    });

    const json = (await response.json()) as {
      data?: Array<{ embedding?: number[] }>;
      error?: { message?: string };
    };

    const vector = json.data?.[0]?.embedding;
    if (!response.ok || json.error || !vector) {
      throw new AppError(
        json.error?.message ?? `OpenAI embedding API returned HTTP ${response.status}`,
        { code: "OPENAI_EMBEDDING_ERROR", statusCode: response.status },
      );
    }

    return {
      provider: this.name,
      modelName: this.embeddingModel,
      dimensions: vector.length,
      vector,
    };
  }
}

