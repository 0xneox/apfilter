import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { parseJsonObjectFromModelText } from "@/modules/classification/prompts";
import type { ProviderHealth } from "@/modules/providers/types";
import type {
  VisionAnalysisRequest,
  VisionAnalysisResult,
  VisionProvider,
} from "@/modules/providers/vision";
import { buildVisionPrompt, VisionResponseSchema } from "@/modules/vision/schema";

export class GeminiVisionProvider implements VisionProvider {
  public readonly name = "gemini-multimodal-vision";
  private readonly modelName = "gemini-2.0-flash";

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

  async analyzeFrames(request: VisionAnalysisRequest): Promise<VisionAnalysisResult> {
    const apiKey = this.getApiKey();
    if (request.frames.length === 0) {
      return {
        provider: this.name,
        modelName: this.modelName,
        overallVisualSummary: "No extracted frames supplied for visual analysis.",
        frameFindings: [],
      };
    }

    const admin = createAdminSupabaseClient();
    const selectedFrames = request.frames.slice(0, 8);
    const parts: Array<Record<string, unknown>> = [
      {
        text: buildVisionPrompt(request),
      },
    ];

    for (const frame of selectedFrames) {
      const { data, error } = await admin.storage
        .from(frame.storageBucket)
        .download(frame.storagePath);

      if (error || !data) continue;
      const base64 = Buffer.from(await data.arrayBuffer()).toString("base64");
      parts.push({
        text: `Frame at timestampMs=${frame.timestampMs}:`,
      });
      parts.push({
        inlineData: {
          mimeType: frame.mimeType,
          data: base64,
        },
      });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        }),
      },
    );

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };

    if (!response.ok || payload.error) {
      throw new AppError(
        payload.error?.message ?? `Gemini vision API returned HTTP ${response.status}`,
        { code: "GEMINI_API_ERROR", statusCode: response.status },
      );
    }

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new AppError("Gemini vision returned an empty response.", {
        code: "GEMINI_EMPTY_RESPONSE",
        statusCode: 502,
      });
    }

    const parsed = VisionResponseSchema.parse(parseJsonObjectFromModelText(rawText));

    return {
      provider: this.name,
      modelName: this.modelName,
      overallVisualSummary: parsed.overallVisualSummary,
      frameFindings: parsed.frameFindings,
    };
  }
}

