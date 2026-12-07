import { ProviderNotImplementedError } from "@/lib/errors";
import { GeminiClassificationProvider } from "@/modules/classification/gemini-classifier";
import { OpenAIClassificationProvider } from "@/modules/classification/openai-classifier";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import { FacebookDiscoveryProvider } from "@/modules/discovery/facebook";
import { InstagramDiscoveryProvider } from "@/modules/discovery/instagram";
import { YouTubeDiscoveryProvider } from "@/modules/discovery/youtube";
import { FfmpegMediaExtractionProvider } from "@/modules/extraction/ffmpeg-extractor";
import type { ClassificationProvider } from "@/modules/providers/classification";
import type { DiscoveryProvider } from "@/modules/providers/discovery";
import type { MediaExtractionProvider } from "@/modules/providers/extraction";
import type { TranscriptionProvider } from "@/modules/providers/transcription";
import type { ProviderHealth, SourcePlatform } from "@/modules/providers/types";
import type { VisionProvider } from "@/modules/providers/vision";
import { OpenAIWhisperTranscriptionProvider } from "@/modules/transcription/openai-whisper";
import { SarvamTranscriptionProvider } from "@/modules/transcription/sarvam-stt";
import { GeminiVisionProvider } from "@/modules/vision/gemini-vision";
import { OpenAIVisionProvider } from "@/modules/vision/openai-vision";

export type ProviderCapability =
  | "discovery"
  | "extraction"
  | "transcription"
  | "vision"
  | "classification";

export interface RegisteredProvidersSnapshot {
  discovery: Array<{ platform: SourcePlatform; name: string }>;
  extraction: string[];
  transcription: string[];
  vision: string[];
  classification: string[];
}

export class ProviderRegistry {
  private readonly discoveryProviders = new Map<SourcePlatform, DiscoveryProvider>();
  private readonly extractionProviders = new Map<string, MediaExtractionProvider>();
  private readonly transcriptionProviders = new Map<string, TranscriptionProvider>();
  private readonly visionProviders = new Map<string, VisionProvider>();
  private readonly classificationProviders = new Map<string, ClassificationProvider>();

  private defaultExtractionName?: string;
  private defaultTranscriptionName?: string;
  private defaultVisionName?: string;
  private defaultClassificationName?: string;

  registerDiscovery(provider: DiscoveryProvider): this {
    this.discoveryProviders.set(provider.platform, provider);
    return this;
  }

  registerExtraction(provider: MediaExtractionProvider, isDefault = true): this {
    this.extractionProviders.set(provider.name, provider);
    if (isDefault || !this.defaultExtractionName) {
      this.defaultExtractionName = provider.name;
    }
    return this;
  }

  registerTranscription(provider: TranscriptionProvider, isDefault = true): this {
    this.transcriptionProviders.set(provider.name, provider);
    if (isDefault || !this.defaultTranscriptionName) {
      this.defaultTranscriptionName = provider.name;
    }
    return this;
  }

  registerVision(provider: VisionProvider, isDefault = true): this {
    this.visionProviders.set(provider.name, provider);
    if (isDefault || !this.defaultVisionName) {
      this.defaultVisionName = provider.name;
    }
    return this;
  }

  registerClassification(provider: ClassificationProvider, isDefault = true): this {
    this.classificationProviders.set(provider.name, provider);
    if (isDefault || !this.defaultClassificationName) {
      this.defaultClassificationName = provider.name;
    }
    return this;
  }

  getDiscovery(platform: SourcePlatform): DiscoveryProvider {
    const provider = this.discoveryProviders.get(platform);
    if (!provider) {
      throw new ProviderNotImplementedError("discovery", platform);
    }
    return provider;
  }

  getExtraction(name?: string): MediaExtractionProvider {
    const targetName = name ?? this.defaultExtractionName;
    const provider = targetName ? this.extractionProviders.get(targetName) : undefined;
    if (!provider) {
      throw new ProviderNotImplementedError("extraction", targetName);
    }
    return provider;
  }

  getTranscription(name?: string): TranscriptionProvider {
    const targetName = name ?? this.defaultTranscriptionName;
    const provider = targetName ? this.transcriptionProviders.get(targetName) : undefined;
    if (!provider) {
      throw new ProviderNotImplementedError("transcription", targetName);
    }
    return provider;
  }

  getVision(name?: string): VisionProvider {
    const targetName = name ?? this.defaultVisionName;
    const provider = targetName ? this.visionProviders.get(targetName) : undefined;
    if (!provider) {
      throw new ProviderNotImplementedError("vision", targetName);
    }
    return provider;
  }

  getClassification(name?: string): ClassificationProvider {
    const targetName = name ?? this.defaultClassificationName;
    const provider = targetName ? this.classificationProviders.get(targetName) : undefined;
    if (!provider) {
      throw new ProviderNotImplementedError("classification", targetName);
    }
    return provider;
  }

  snapshot(): RegisteredProvidersSnapshot {
    return {
      discovery: Array.from(this.discoveryProviders.entries()).map(([platform, p]) => ({
        platform,
        name: p.name,
      })),
      extraction: Array.from(this.extractionProviders.keys()),
      transcription: Array.from(this.transcriptionProviders.keys()),
      vision: Array.from(this.visionProviders.keys()),
      classification: Array.from(this.classificationProviders.keys()),
    };
  }

  async checkAllHealth(): Promise<Record<ProviderCapability, ProviderHealth[]>> {
    const [discovery, extraction, transcription, vision, classification] = await Promise.all([
      Promise.all(Array.from(this.discoveryProviders.values()).map((p) => p.healthCheck())),
      Promise.all(Array.from(this.extractionProviders.values()).map((p) => p.healthCheck())),
      Promise.all(Array.from(this.transcriptionProviders.values()).map((p) => p.healthCheck())),
      Promise.all(Array.from(this.visionProviders.values()).map((p) => p.healthCheck())),
      Promise.all(Array.from(this.classificationProviders.values()).map((p) => p.healthCheck())),
    ]);

    return {
      discovery,
      extraction,
      transcription,
      vision,
      classification,
    };
  }
}

export function createProviderRegistry(): ProviderRegistry {
  return new ProviderRegistry();
}

export function createDefaultProviderRegistry(): ProviderRegistry {
  return new ProviderRegistry()
    .registerDiscovery(new YouTubeDiscoveryProvider())
    .registerDiscovery(new InstagramDiscoveryProvider())
    .registerDiscovery(new FacebookDiscoveryProvider())
    .registerExtraction(new FfmpegMediaExtractionProvider(), true)
    .registerTranscription(new SarvamTranscriptionProvider(), true)
    .registerTranscription(new OpenAIWhisperTranscriptionProvider(), false)
    .registerVision(new OpenAIVisionProvider(), true)
    .registerVision(new GeminiVisionProvider(), false)
    .registerClassification(new SarvamClassificationProvider(), true)
    .registerClassification(new OpenAIClassificationProvider(), false)
    .registerClassification(new GeminiClassificationProvider(), false);
}

