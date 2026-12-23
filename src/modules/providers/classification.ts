import type {
  ProviderHealth,
  StructuredClassificationOutput,
  TargetContextInput,
} from "@/modules/providers/types";
import type { TranscriptSegment } from "@/modules/providers/transcription";
import type { VisionFrameFinding } from "@/modules/providers/vision";

export interface ClassificationRequest {
  videoId: string;
  canonicalUrl: string;
  title: string;
  description: string;
  channelName: string | null;
  transcriptText: string;
  transcriptSegments: TranscriptSegment[];
  ocrTextEntries: Array<{ timestampMs: number; text: string }>;
  visualSummary: string;
  visionFindings: VisionFrameFinding[];
  target: TargetContextInput;
}

export interface ClassificationResult {
  provider: string;
  modelName: string;
  promptVersion: string;
  output: StructuredClassificationOutput;
  rawOutput: Record<string, unknown>;
  usage?: {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
}

export interface EmbeddingResult {
  provider: string;
  modelName: string;
  dimensions: number;
  vector: number[];
}

export interface ClassificationProvider {
  readonly name: string;
  healthCheck(): Promise<ProviderHealth>;
  classifyVideoContext(
    request: ClassificationRequest,
  ): Promise<ClassificationResult>;
  generateEmbedding(text: string): Promise<EmbeddingResult>;
}

