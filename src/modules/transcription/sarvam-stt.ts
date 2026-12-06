import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type {
  TranscriptionProvider,
  TranscriptionRequest,
  TranscriptionResult,
} from "@/modules/providers/transcription";
import type { ProviderHealth } from "@/modules/providers/types";

interface SarvamSttResponse {
  transcript?: string;
  language_code?: string;
  timestamps?: {
    words?: string[];
    start_time_seconds?: number[];
    end_time_seconds?: number[];
  };
  error?: { message?: string };
  message?: string;
}

export class SarvamTranscriptionProvider implements TranscriptionProvider {
  public readonly name = "sarvam-saaras-v4";
  private readonly modelName = "saaras:v4";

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
        ? `SARVAM_API_KEY configured (${this.modelName} Indic/Hinglish STT).`
        : "Missing SARVAM_API_KEY.",
    };
  }

  async transcribeAudio(request: TranscriptionRequest): Promise<TranscriptionResult> {
    const apiKey = this.getApiKey();
    const admin = createAdminSupabaseClient();

    const { data: blob, error } = await admin.storage
      .from(request.audioStorageBucket)
      .download(request.audioStoragePath);

    if (error || !blob) {
      throw new AppError(
        error?.message ?? `Failed to download audio artifact ${request.audioStoragePath}`,
        { code: "STORAGE_DOWNLOAD_ERROR", statusCode: 404 },
      );
    }

    const formData = new FormData();
    formData.append("file", blob, "audio.mp3");
    formData.append("model", this.modelName);
    formData.append("mode", "codemix");
    if (request.languageHint) {
      const normalized = request.languageHint.includes("-")
        ? request.languageHint
        : request.languageHint === "hi"
          ? "hi-IN"
          : request.languageHint === "en"
            ? "en-IN"
            : request.languageHint;
      formData.append("language_code", normalized);
    }
    formData.append(
      "keyterms",
      JSON.stringify(["Acharya Prashant", "PrashantAdvait", "Advait_Prashant"]),
    );

    const response = await fetch("https://api.sarvam.ai/speech-to-text", {
      method: "POST",
      headers: {
        "api-subscription-key": apiKey,
      },
      body: formData,
    });

    const json = (await response.json()) as SarvamSttResponse;
    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ??
          json.message ??
          `Sarvam STT API returned HTTP ${response.status}`,
        { code: "TRANSCRIPTION_API_ERROR", statusCode: response.status },
      );
    }

    const fullText = (json.transcript ?? "").trim();
    const segments =
      fullText.length > 0
        ? [{ startMs: 0, endMs: 30_000, text: fullText, confidence: null }]
        : [];

    return {
      provider: this.name,
      modelName: this.modelName,
      language: json.language_code ?? null,
      fullText,
      segments,
      confidence: null,
    };
  }
}
