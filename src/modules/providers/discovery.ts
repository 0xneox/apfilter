import type {
  AccessMethod,
  ProviderHealth,
  SourcePlatform,
} from "@/modules/providers/types";

export interface DiscoverySearchRequest {
  query: string;
  platform: SourcePlatform;
  includeShorts?: boolean;
  maxResults?: number;
  maxPages?: number;
  order?: "date" | "relevance";
  pageToken?: string;
  publishedAfter?: string;
}

export interface DiscoveredVideoCandidate {
  platform: SourcePlatform;
  platformVideoId: string;
  canonicalUrl: string;
  normalizedUrl: string;
  accessMethod: AccessMethod;
  title: string;
  description: string;
  channelId: string | null;
  channelName: string | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  isShort: boolean;
  language: string | null;
  rawMetadata: Record<string, unknown>;
}

export interface DiscoverySearchResult {
  candidates: DiscoveredVideoCandidate[];
  nextPageToken: string | null;
  quotaUnitsUsed: number;
}

export interface DiscoveryProvider {
  readonly name: string;
  readonly platform: SourcePlatform;
  healthCheck(): Promise<ProviderHealth>;
  searchVideos(request: DiscoverySearchRequest): Promise<DiscoverySearchResult>;
  getVideoByUrl(url: string): Promise<DiscoveredVideoCandidate>;
}

