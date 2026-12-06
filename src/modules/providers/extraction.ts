import type {
  AccessMethod,
  ProviderHealth,
  SourcePlatform,
} from "@/modules/providers/types";

export interface ExtractionSourceDescriptor {
  videoId: string;
  platform: SourcePlatform;
  platformVideoId: string;
  canonicalUrl: string;
  accessMethod: AccessMethod;
}

export interface ExtractedFrameArtifact {
  timestampMs: number;
  storageBucket: string;
  storagePath: string;
  mimeType: string;
  byteSize: number;
  sha256Hash: string;
  perceptualHash: string | null;
  sceneChangeDetected: boolean;
}

export interface ExtractedAudioArtifact {
  storageBucket: string;
  storagePath: string;
  mimeType: string;
  byteSize: number;
  sha256Hash: string;
  durationSeconds: number | null;
}

export interface OcrFrameObservation {
  timestampMs: number;
  text: string;
  confidence: number | null;
}

export interface ExtractionBundle {
  audio: ExtractedAudioArtifact | null;
  frames: ExtractedFrameArtifact[];
  ocrObservations: OcrFrameObservation[];
  metadataSnapshot: Record<string, unknown>;
}

export interface MediaExtractionProvider {
  readonly name: string;
  healthCheck(): Promise<ProviderHealth>;
  extractContent(
    source: ExtractionSourceDescriptor,
    options?: {
      frameIntervalSeconds?: number;
      includeSceneChanges?: boolean;
      runOcr?: boolean;
    },
  ): Promise<ExtractionBundle>;
}

