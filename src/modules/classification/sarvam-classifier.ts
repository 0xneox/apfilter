import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { OpenAIClassificationProvider } from "@/modules/classification/openai-classifier";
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

export class SarvamClassificationProvider implements ClassificationProvider {
  public readonly name = "sarvam-105b";
  private readonly modelName = "sarvam-105b-conversations";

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
        ? `SARVAM_API_KEY configured (${this.modelName} for Hindi/Indic & Hinglish classification).`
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
        max_tokens: 2048,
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
      choices?: Array<{ message?: { content?: string } }>;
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

    const rawText = json.choices?.[0]?.message?.content;
    if (!rawText) {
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
    };
  }

  async generateEmbedding(text: string): Promise<EmbeddingResult> {
    const env = getServerEnv();
    if (env.OPENAI_API_KEY) {
      return new OpenAIClassificationProvider().generateEmbedding(text);
    }
    throw new ProviderNotConfiguredError(`${this.name}:embedding`, ["OPENAI_API_KEY"]);
  }
}
