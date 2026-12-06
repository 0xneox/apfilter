import type { ProviderHealth } from "@/modules/providers/types";

export interface VisionFrameInput {
  timestampMs: number;
  storageBucket: string;
  storagePath: string;
  mimeType: string;
}

export interface VisionAnalysisRequest {
  videoId: string;
  title: string;
  frames: VisionFrameInput[];
  promptContext?: string;
}

export interface VisionFrameFinding {
  timestampMs: number;
  visualDescription: string;
  onScreenText: string[];
  containsManipulatedOrMemeContext: boolean;
  syntheticMediaSuspected: boolean;
  syntheticMediaSignals: string[];
}

export interface VisionAnalysisResult {
  provider: string;
  modelName: string;
  overallVisualSummary: string;
  frameFindings: VisionFrameFinding[];
}

export interface VisionProvider {
  readonly name: string;
  healthCheck(): Promise<ProviderHealth>;
  analyzeFrames(request: VisionAnalysisRequest): Promise<VisionAnalysisResult>;
}

