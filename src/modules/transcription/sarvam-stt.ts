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

interface SarvamSttResponse {
  transcript?: string;
  language_code?: string;
  timestamps?: {
    chunks?: string[];
    start_time_seconds?: number[];
    end_time_seconds?: number[];
  };
  error?: { message?: string };
  message?: string;
}

interface SarvamBatchStatus {
  job_id?: string;
  job_state?: string;
  storage_container_type?: string;
  error_message?: string;
  job_details?: Array<{
    inputs?: Array<{ file_name?: string }>;
    outputs?: Array<{ file_name?: string }>;
    state?: string;
    error_message?: string | null;
  }>;
}

interface SarvamBatchOutput extends SarvamSttResponse {
  segments?: Array<{ text?: string; start?: number; end?: number }>;
}

interface SarvamBatchOptions {
  fetcher?: typeof fetch;
  pollIntervalMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const SARVAM_API_ROOT = "https://api.sarvam.ai";
const BATCH_POLL_INTERVAL_MS = 5_000;
const BATCH_TIMEOUT_MS = 10 * 60_000;
const SUPPORTED_LANGUAGES = new Set([
  "unknown", "hi-IN", "bn-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN",
  "ta-IN", "te-IN", "en-IN", "gu-IN", "as-IN", "ur-IN", "ne-IN", "kok-IN",
  "ks-IN", "sd-IN", "sa-IN", "sat-IN", "mni-IN", "brx-IN", "mai-IN", "doi-IN",
]);

function normalizeLanguageHint(languageHint?: string): string {
  if (!languageHint) return "unknown";
  const normalized = languageHint.trim().toLowerCase();
  const aliases: Record<string, string> = {
    hi: "hi-IN",
    hindi: "hi-IN",
    en: "en-IN",
    english: "en-IN",
    bn: "bn-IN",
    kn: "kn-IN",
    ml: "ml-IN",
    mr: "mr-IN",
    od: "od-IN",
    pa: "pa-IN",
    ta: "ta-IN",
    te: "te-IN",
    gu: "gu-IN",
  };
  const code = aliases[normalized] ?? languageHint.trim();
  return SUPPORTED_LANGUAGES.has(code) ? code : "unknown";
}

export function normalizeSarvamKeyterms(keyterms: string[] = []): string[] {
  const unique = new Set<string>();
  for (const rawTerm of keyterms) {
    const term = rawTerm.trim().slice(0, 64);
    if (term) unique.add(term);
    if (unique.size === 50) break;
  }
  return [...unique];
}

export function requiresSarvamBatchApi(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("30 seconds") &&
    (normalized.includes("exceed") ||
      normalized.includes("maximum limit") ||
      normalized.includes("batch api"))
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function segmentsFromTimestamps(
  chunks: string[] | undefined,
  starts: number[] | undefined,
  ends: number[] | undefined,
): TranscriptSegment[] {
  if (!chunks || !starts || !ends) return [];
  return chunks.flatMap((text, index) => {
    const startSeconds = starts[index];
    const endSeconds = ends[index];
    if (
      !text.trim() ||
      typeof startSeconds !== "number" ||
      typeof endSeconds !== "number" ||
      !Number.isFinite(startSeconds) ||
      !Number.isFinite(endSeconds) ||
      endSeconds < startSeconds
    ) {
      return [];
    }
    return [{
      startMs: Math.round(startSeconds * 1000),
      endMs: Math.round(endSeconds * 1000),
      text,
      confidence: null,
    }];
  });
}

function createTranscriptionResult(
  provider: string,
  modelName: string,
  response: SarvamSttResponse,
): TranscriptionResult {
  const fullText = (response.transcript ?? "").trim();
  const timestampSegments = segmentsFromTimestamps(
    response.timestamps?.chunks,
    response.timestamps?.start_time_seconds,
    response.timestamps?.end_time_seconds,
  );
  return {
    provider,
    modelName,
    language: response.language_code ?? null,
    fullText,
    segments:
      timestampSegments.length > 0
        ? timestampSegments
        : fullText
          ? [{ startMs: 0, endMs: 30_000, text: fullText, confidence: null }]
          : [],
    confidence: null,
  };
}

async function readJsonResponse<T>(
  response: Response,
  label: string,
): Promise<T> {
  const body = await response.text();
  let parsed: unknown;
  try {
    parsed = body ? JSON.parse(body) : {};
  } catch {
    throw new AppError(`${label} returned an invalid JSON response.`, {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError(`${label} returned an invalid response shape.`, {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  const result = parsed as {
    error?: { message?: string };
    message?: string;
  };
  if (!response.ok || result.error) {
    throw new AppError(
      result.error?.message ?? result.message ?? `${label} returned HTTP ${response.status}`,
      { code: "TRANSCRIPTION_API_ERROR", statusCode: response.status },
    );
  }
  return parsed as T;
}

async function apiRequest<T>(
  fetcher: typeof fetch,
  apiKey: string,
  url: string,
  init: RequestInit,
  label: string,
): Promise<T> {
  const response = await fetcher(url, {
    ...init,
    headers: {
      "api-subscription-key": apiKey,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
  return readJsonResponse<T>(response, label);
}

function batchOutputSegments(output: SarvamBatchOutput): TranscriptSegment[] {
  if (output.segments?.length) {
    return output.segments.flatMap((segment) => {
      if (
        !segment.text?.trim() ||
        typeof segment.start !== "number" ||
        typeof segment.end !== "number" ||
        !Number.isFinite(segment.start) ||
        !Number.isFinite(segment.end) ||
        segment.end < segment.start
      ) {
        return [];
      }
      return [{
        startMs: Math.round(segment.start * 1000),
        endMs: Math.round(segment.end * 1000),
        text: segment.text,
        confidence: null,
      }];
    });
  }
  return segmentsFromTimestamps(
    output.timestamps?.chunks,
    output.timestamps?.start_time_seconds,
    output.timestamps?.end_time_seconds,
  );
}

export async function transcribeWithSarvamBatch(
  apiKey: string,
  audio: Blob,
  request: TranscriptionRequest,
  options: SarvamBatchOptions = {},
): Promise<TranscriptionResult> {
  const fetcher = options.fetcher ?? fetch;
  const wait = options.sleep ?? delay;
  const fileName = `${request.videoId.replace(/[^a-zA-Z0-9._-]/g, "_")}.mp3`;
  const keyterms = normalizeSarvamKeyterms(request.keyterms);
  const job = await apiRequest<Pick<SarvamBatchStatus, "job_id" | "storage_container_type">>(
    fetcher,
    apiKey,
    `${SARVAM_API_ROOT}/speech-to-text/job/v1`,
    {
      method: "POST",
      body: JSON.stringify({
        job_parameters: {
          model: "saaras:v4",
          mode: "codemix",
          language_code: normalizeLanguageHint(request.languageHint),
          timestamp_granularity: "segment",
          ...(keyterms.length > 0 ? { keyterms } : {}),
        },
      }),
    },
    "Sarvam batch job initiation",
  );
  if (!job.job_id) {
    throw new AppError("Sarvam batch job initiation returned no job ID.", {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  const upload = await apiRequest<{
    upload_urls?: Record<string, { file_url?: string }>;
  }>(
    fetcher,
    apiKey,
    `${SARVAM_API_ROOT}/speech-to-text/job/v1/upload-files`,
    {
      method: "POST",
      body: JSON.stringify({ job_id: job.job_id, files: [fileName] }),
    },
    "Sarvam batch upload URL request",
  );
  const uploadUrl = upload.upload_urls?.[fileName]?.file_url;
  if (!uploadUrl) {
    throw new AppError("Sarvam batch upload response did not include a file URL.", {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  const uploadHeaders: Record<string, string> = {
    "Content-Type": audio.type || "audio/mpeg",
  };
  if (job.storage_container_type?.startsWith("Azure")) {
    uploadHeaders["x-ms-blob-type"] = "BlockBlob";
  }
  const uploadResponse = await fetcher(uploadUrl, {
    method: "PUT",
    headers: uploadHeaders,
    body: new Uint8Array(await audio.arrayBuffer()),
    signal: AbortSignal.timeout(120_000),
  });
  if (!uploadResponse.ok) {
    throw new AppError(`Sarvam batch audio upload returned HTTP ${uploadResponse.status}.`, {
      code: "TRANSCRIPTION_API_ERROR",
      statusCode: uploadResponse.status,
    });
  }

  let status = await apiRequest<SarvamBatchStatus>(
    fetcher,
    apiKey,
    `${SARVAM_API_ROOT}/speech-to-text/job/v1/${encodeURIComponent(job.job_id)}/start`,
    { method: "POST" },
    "Sarvam batch job start",
  );

  const deadline = Date.now() + (options.timeoutMs ?? BATCH_TIMEOUT_MS);
  while (true) {
    if (status.job_state === "Completed" || status.job_state === "PartiallyCompleted") break;
    if (status.job_state === "Failed") {
      throw new AppError(status.error_message || "Sarvam batch transcription failed.", {
        code: "TRANSCRIPTION_API_ERROR",
        statusCode: 502,
      });
    }
    if (!["Accepted", "Pending", "Running"].includes(status.job_state ?? "")) {
      throw new AppError("Sarvam batch status returned an unknown job state.", {
        code: "TRANSCRIPTION_API_INVALID_RESPONSE",
        statusCode: 502,
      });
    }
    if (Date.now() >= deadline) {
      throw new AppError("Sarvam batch transcription timed out before completion.", {
        code: "TRANSCRIPTION_API_TIMEOUT",
        statusCode: 504,
      });
    }
    await wait(options.pollIntervalMs ?? BATCH_POLL_INTERVAL_MS);
    status = await apiRequest<SarvamBatchStatus>(
      fetcher,
      apiKey,
      `${SARVAM_API_ROOT}/speech-to-text/job/v1/${encodeURIComponent(job.job_id)}/status`,
      { method: "GET" },
      "Sarvam batch job status",
    );
  }

  const successfulFile = status.job_details?.find(
    (detail) => detail.state === "Success" && detail.outputs?.[0]?.file_name,
  );
  const outputFileName = successfulFile?.outputs?.[0]?.file_name;
  if (!outputFileName) {
    const fileError = status.job_details?.find((detail) => detail.error_message)?.error_message;
    throw new AppError(fileError || "Sarvam batch job completed without a transcript file.", {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  const downloadLinks = await apiRequest<{
    download_urls?: Record<string, { file_url?: string }>;
  }>(
    fetcher,
    apiKey,
    `${SARVAM_API_ROOT}/speech-to-text/job/v1/download-files`,
    {
      method: "POST",
      body: JSON.stringify({ job_id: job.job_id, files: [outputFileName] }),
    },
    "Sarvam batch output URL request",
  );
  const downloadUrl = downloadLinks.download_urls?.[outputFileName]?.file_url;
  if (!downloadUrl) {
    throw new AppError("Sarvam batch download response did not include a file URL.", {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  const outputResponse = await fetcher(downloadUrl, {
    signal: AbortSignal.timeout(30_000),
  });
  const output = await readJsonResponse<SarvamBatchOutput>(
    outputResponse,
    "Sarvam batch transcript download",
  );
  const fullText = (output.transcript ?? "").trim();
  if (!fullText) {
    throw new AppError("Sarvam batch output contained no transcript text.", {
      code: "TRANSCRIPTION_API_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  return {
    provider: "sarvam-saaras-v4",
    modelName: "saaras:v4",
    language: output.language_code ?? null,
    fullText,
    segments: batchOutputSegments(output),
    confidence: null,
  };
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
    formData.append("language_code", normalizeLanguageHint(request.languageHint));
    const keyterms = normalizeSarvamKeyterms(request.keyterms);
    if (keyterms.length > 0) formData.append("keyterms", JSON.stringify(keyterms));

    const response = await fetch(`${SARVAM_API_ROOT}/speech-to-text`, {
      method: "POST",
      headers: { "api-subscription-key": apiKey },
      body: formData,
      signal: AbortSignal.timeout(120_000),
    });

    const json = (await response.json()) as SarvamSttResponse;
    if (!response.ok || json.error) {
      const message =
        json.error?.message ??
        json.message ??
        `Sarvam STT API returned HTTP ${response.status}`;
      if (requiresSarvamBatchApi(message)) {
        return transcribeWithSarvamBatch(apiKey, blob, request);
      }
      throw new AppError(message, {
        code: "TRANSCRIPTION_API_ERROR",
        statusCode: response.status,
      });
    }

    return createTranscriptionResult(this.name, this.modelName, json);
  }
}
