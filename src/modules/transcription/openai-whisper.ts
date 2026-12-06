import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type {
  TranscriptionProvider,
  TranscriptionRequest,
  TranscriptionResult,
  TranscriptSegment,
} from "@/modules/providers/transcription";
import type { ProviderHealth } from "@/modules/providers/types";

interface WhisperVerboseResponse {
  text?: string;
  language?: string;
  segments?: Array<{
    start: number;
    end: number;
    text: string;
  }>;
  error?: { message?: string };
}

export class OpenAIWhisperTranscriptionProvider implements TranscriptionProvider {
  public readonly name = "openai-whisper-1";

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
        ? "OPENAI_API_KEY is configured for Whisper transcription."
        : "Missing OPENAI_API_KEY.",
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
    formData.append("model", "whisper-1");
    formData.append("response_format", "verbose_json");
    if (request.languageHint) {
      formData.append("language", request.languageHint);
    }

    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
    });

    const json = (await response.json()) as WhisperVerboseResponse;
    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ?? `Whisper API returned HTTP ${response.status}`,
        { code: "TRANSCRIPTION_API_ERROR", statusCode: response.status },
      );
    }

    const segments: TranscriptSegment[] = (json.segments ?? []).map((seg) => ({
      startMs: Math.round(seg.start * 1000),
      endMs: Math.round(seg.end * 1000),
      text: seg.text.trim(),
      confidence: null,
    }));

    return {
      provider: this.name,
      modelName: "whisper-1",
      language: json.language ?? null,
      fullText: (json.text ?? "").trim(),
      segments,
      confidence: null,
    };
  }
}

