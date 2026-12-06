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

export class OpenAIVisionProvider implements VisionProvider {
  public readonly name = "openai-multimodal-vision";
  private readonly modelName = "gpt-4o-mini";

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
        ? `OPENAI_API_KEY configured (${this.modelName} vision).`
        : "Missing OPENAI_API_KEY.",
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
    const contentParts: Array<Record<string, unknown>> = [
      {
        type: "text",
        text: buildVisionPrompt(request),
      },
    ];

    let attachedFrames = 0;
    for (const frame of selectedFrames) {
      const { data, error } = await admin.storage
        .from(frame.storageBucket)
        .download(frame.storagePath);

      if (error || !data) continue;
      const base64 = Buffer.from(await data.arrayBuffer()).toString("base64");
      attachedFrames += 1;
      contentParts.push({
        type: "text",
        text: `Frame at timestampMs=${frame.timestampMs}:`,
      });
      contentParts.push({
        type: "image_url",
        image_url: {
          url: `data:${frame.mimeType};base64,${base64}`,
          detail: "high",
        },
      });
    }

    if (attachedFrames === 0) {
      return {
        provider: this.name,
        modelName: this.modelName,
        overallVisualSummary: "Unable to download stored frames for visual analysis.",
        frameFindings: [],
      };
    }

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
              "You extract verbatim OCR text and detect meme/roast/satire visual cues from video frames and thumbnails. Return strict JSON only.",
          },
          {
            role: "user",
            content: contentParts,
          },
        ],
      }),
    });

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };

    if (!response.ok || payload.error) {
      throw new AppError(
        payload.error?.message ?? `OpenAI vision API returned HTTP ${response.status}`,
        { code: "OPENAI_API_ERROR", statusCode: response.status },
      );
    }

    const rawText = payload.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new AppError("OpenAI vision returned an empty response.", {
        code: "OPENAI_EMPTY_RESPONSE",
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
