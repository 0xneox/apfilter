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

const MAX_VISION_FRAMES = 8;
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_FRAME_BYTES = 8 * 1024 * 1024;
const SUPPORTED_FRAME_MIME_TYPES = new Set(["image/png", "image/jpeg"]);

export class SarvamVisionProvider implements VisionProvider {
  public readonly name = "sarvam-vision";
  private readonly modelName = "glm5.3-flash";

  private getApiKey(): string {
    const env = getServerEnv();
    if (!env.SARVAM_API_KEY) {
      throw new ProviderNotConfiguredError(this.name, ["SARVAM_API_KEY"]);
    }
    return env.SARVAM_API_KEY;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const configured = Boolean(getServerEnv().SARVAM_API_KEY);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? `SARVAM_API_KEY configured (${this.modelName} image analysis).`
        : "Missing SARVAM_API_KEY.",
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
    const contentParts: Array<Record<string, unknown>> = [
      { type: "text", text: buildVisionPrompt(request) },
    ];
    let attachedFrames = 0;
    let totalFrameBytes = 0;
    for (const frame of request.frames.slice(0, MAX_VISION_FRAMES)) {
      const mimeType = frame.mimeType.toLowerCase();
      if (!SUPPORTED_FRAME_MIME_TYPES.has(mimeType)) continue;
      const { data, error } = await admin.storage
        .from(frame.storageBucket)
        .download(frame.storagePath);
      if (error || !data) continue;
      if (data.size > MAX_FRAME_BYTES || totalFrameBytes + data.size > MAX_TOTAL_FRAME_BYTES) {
        continue;
      }
      totalFrameBytes += data.size;

      const base64 = Buffer.from(await data.arrayBuffer()).toString("base64");
      attachedFrames += 1;
      contentParts.push({
        type: "text",
        text: `Frame at timestampMs=${frame.timestampMs}:`,
      });
      contentParts.push({
        type: "image_url",
        image_url: { url: `data:${frame.mimeType};base64,${base64}` },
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

    const response = await fetch("https://api.sarvam.ai/v2/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-subscription-key": apiKey,
      },
      body: JSON.stringify({
        model: this.modelName,
        temperature: 0.1,
        reasoning_effort: "low",
        max_tokens: 4096,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Extract verbatim OCR text and detect meme, roast, or satire visual cues from video frames and thumbnails. Return strict JSON only.",
          },
          { role: "user", content: contentParts },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    });

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
      message?: string;
    };
    if (!response.ok || payload.error) {
      throw new AppError(
        payload.error?.message ??
          payload.message ??
          `Sarvam vision API returned HTTP ${response.status}`,
        { code: "SARVAM_VISION_ERROR", statusCode: response.status },
      );
    }

    const rawText = payload.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new AppError("Sarvam vision returned an empty response.", {
        code: "SARVAM_VISION_EMPTY_RESPONSE",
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
