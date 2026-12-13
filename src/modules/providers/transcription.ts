import type { ProviderHealth } from "@/modules/providers/types";

export interface TranscriptionRequest {
  videoId: string;
  audioStorageBucket: string;
  audioStoragePath: string;
  languageHint?: string;
  keyterms?: string[];
}

export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
  confidence: number | null;
}

export interface TranscriptionResult {
  provider: string;
  modelName: string;
  language: string | null;
  fullText: string;
  segments: TranscriptSegment[];
  confidence: number | null;
}

export interface TranscriptionProvider {
  readonly name: string;
  healthCheck(): Promise<ProviderHealth>;
  transcribeAudio(request: TranscriptionRequest): Promise<TranscriptionResult>;
}

