import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { parseIsoDurationToSeconds, parseVideoUrl } from "@/modules/dedup/url";
import type {
  DiscoveredVideoCandidate,
  DiscoveryProvider,
  DiscoverySearchRequest,
  DiscoverySearchResult,
} from "@/modules/providers/discovery";
import type { ProviderHealth } from "@/modules/providers/types";

const logger = createLogger("youtube-discovery");

interface YouTubeSearchResponse {
  nextPageToken?: string;
  items?: Array<{
    id?: { videoId?: string };
  }>;
  error?: YouTubeApiError;
}

interface YouTubeVideosResponse {
  items?: Array<{
    id: string;
    snippet?: {
      title?: string;
      description?: string;
      channelId?: string;
      channelTitle?: string;
      publishedAt?: string;
      defaultAudioLanguage?: string;
      defaultLanguage?: string;
      thumbnails?: Record<string, { url?: string; width?: number; height?: number }>;
    };
    contentDetails?: {
      duration?: string;
    };
    statistics?: {
      viewCount?: string;
      likeCount?: string;
      commentCount?: string;
    };
  }>;
  error?: YouTubeApiError;
}

interface YouTubeApiError {
  message?: string;
  code?: number;
  errors?: Array<{ reason?: string }>;
}

interface YouTubeChannelsResponse {
  items?: Array<{
    id: string;
    snippet?: {
      customUrl?: string;
      country?: string;
    };
    statistics?: {
      subscriberCount?: string;
      viewCount?: string;
    };
  }>;
}

function apiErrorMessage(
  operation: string,
  status: number,
  error?: YouTubeApiError,
): string {
  const reason = error?.errors?.[0]?.reason;
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
    return `YouTube ${operation} quota is exhausted: ${error?.message ?? "daily API quota exceeded."}`;
  }
  if (reason === "accessNotConfigured") {
    return `YouTube ${operation} is not enabled for this Google Cloud project. Enable YouTube Data API v3 and try again.`;
  }
  if (status === 403) {
    return `YouTube ${operation} was denied (HTTP 403): ${error?.message ?? "permission denied."} Check that YouTube Data API v3 is enabled and the API key restrictions allow this server.`;
  }
  return error?.message ?? `YouTube ${operation} returned HTTP ${status}`;
}

export class YouTubeDiscoveryProvider implements DiscoveryProvider {
  public readonly name = "youtube-data-api-v3";
  public readonly platform = "youtube" as const;

  private getApiKey(): string {
    const env = getServerEnv();
    if (!env.YOUTUBE_DATA_API_KEY) {
      throw new ProviderNotConfiguredError(this.name, ["YOUTUBE_DATA_API_KEY"]);
    }
    return env.YOUTUBE_DATA_API_KEY;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const env = getServerEnv();
    const configured = Boolean(env.YOUTUBE_DATA_API_KEY);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? "API key is present; live YouTube API permission is verified only by a successful scan."
        : "Missing YOUTUBE_DATA_API_KEY.",
    };
  }

  async searchVideos(request: DiscoverySearchRequest): Promise<DiscoverySearchResult> {
    const apiKey = this.getApiKey();
    const maxResults = Math.min(Math.max(request.maxResults ?? 15, 1), 50);
    const maxPages = Math.min(Math.max(request.maxPages ?? 1, 1), 3);
    const order = request.order ?? "relevance";

    const allCandidates: DiscoveredVideoCandidate[] = [];
    const seenVideoIds = new Set<string>();
    let currentPageToken = request.pageToken;
    let nextPageToken: string | null = null;
    let quotaUnitsUsed = 0;

    for (let page = 0; page < maxPages; page += 1) {
      const searchParams = new URLSearchParams({
        key: apiKey,
        part: "snippet",
        type: "video",
        q: request.query,
        maxResults: String(maxResults),
        order,
      });

      if (currentPageToken) {
        searchParams.set("pageToken", currentPageToken);
      }
      if (request.publishedAfter) {
        searchParams.set("publishedAfter", request.publishedAfter);
      }

      const searchUrl = `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`;
      const searchResponse = await fetch(searchUrl, { cache: "no-store" });
      const searchJson = (await searchResponse.json()) as YouTubeSearchResponse;

      if (!searchResponse.ok || searchJson.error) {
        throw new AppError(
          apiErrorMessage("Search API", searchResponse.status, searchJson.error),
          {
            code: "YOUTUBE_API_ERROR",
            statusCode: searchResponse.status,
          },
        );
      }

      quotaUnitsUsed += 100;
      nextPageToken = searchJson.nextPageToken ?? null;

      const videoIds = (searchJson.items ?? [])
        .map((item) => item.id?.videoId)
        .filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && !seenVideoIds.has(id),
        );

      for (const id of videoIds) {
        seenVideoIds.add(id);
      }

      if (videoIds.length > 0) {
        const candidates = await this.fetchVideosByIds(videoIds, apiKey);
        quotaUnitsUsed += 1;
        const filtered =
          request.includeShorts === false
            ? candidates.filter((candidate) => !candidate.isShort)
            : candidates;
        allCandidates.push(...filtered);
      }

      if (!nextPageToken) {
        break;
      }
      currentPageToken = nextPageToken;
    }

    await this.enrichCandidatesWithChannelMeta(allCandidates, apiKey);

    logger.info("YouTube discovery search completed", {
      query: request.query,
      order,
      returnedCount: allCandidates.length,
      quotaUnitsUsed,
    });

    return {
      candidates: allCandidates,
      nextPageToken,
      quotaUnitsUsed,
    };
  }

  async getVideoByUrl(url: string): Promise<DiscoveredVideoCandidate> {
    const apiKey = this.getApiKey();
    const parsed = parseVideoUrl(url);

    if (parsed.platform !== "youtube") {
      throw new AppError("URL is not a YouTube video URL.", {
        code: "VALIDATION_ERROR",
        statusCode: 400,
      });
    }

    const items = await this.fetchVideosByIds([parsed.platformVideoId], apiKey);
    await this.enrichCandidatesWithChannelMeta(items, apiKey);
    const match = items[0];
    if (!match) {
      throw new AppError(`YouTube video "${parsed.platformVideoId}" was not found or is private.`, {
        code: "NOT_FOUND",
        statusCode: 404,
      });
    }

    return match;
  }

  private async enrichCandidatesWithChannelMeta(
    candidates: DiscoveredVideoCandidate[],
    apiKey: string,
  ): Promise<void> {
    const uniqueIds = Array.from(
      new Set(
        candidates
          .map((c) => c.channelId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (uniqueIds.length === 0) return;

    const map = new Map<
      string,
      { customUrl: string | null; subscriberCount: string | null; country: string | null }
    >();

    try {
      for (let i = 0; i < uniqueIds.length; i += 50) {
        const chunk = uniqueIds.slice(i, i + 50);
        const params = new URLSearchParams({
          key: apiKey,
          part: "snippet,statistics",
          id: chunk.join(","),
        });
        const response = await fetch(
          `https://www.googleapis.com/youtube/v3/channels?${params.toString()}`,
          { cache: "no-store" },
        );
        if (!response.ok) continue;
        const json = (await response.json()) as YouTubeChannelsResponse;
        for (const ch of json.items ?? []) {
          map.set(ch.id, {
            customUrl: ch.snippet?.customUrl ?? null,
            subscriberCount: ch.statistics?.subscriberCount ?? null,
            country: ch.snippet?.country ?? null,
          });
        }
      }
    } catch {
      // Best-effort channel follower/handle enrichment
      return;
    }

    for (const candidate of candidates) {
      if (!candidate.channelId) continue;
      const info = map.get(candidate.channelId);
      if (!info) continue;
      candidate.rawMetadata = {
        ...candidate.rawMetadata,
        channelHandle: info.customUrl,
        channelCountry: info.country,
        channelStatistics: {
          subscriberCount: info.subscriberCount,
        },
      };
    }
  }

  private async fetchVideosByIds(
    videoIds: string[],
    apiKey: string,
  ): Promise<DiscoveredVideoCandidate[]> {
    const params = new URLSearchParams({
      key: apiKey,
      part: "snippet,contentDetails,statistics",
      id: videoIds.join(","),
    });

    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?${params.toString()}`,
      { cache: "no-store" },
    );
    const json = (await response.json()) as YouTubeVideosResponse;

    if (!response.ok || json.error) {
      throw new AppError(
        apiErrorMessage("Videos API", response.status, json.error),
        {
          code: "YOUTUBE_API_ERROR",
          statusCode: response.status,
        },
      );
    }

    return (json.items ?? []).map((item) => {
      const durationSeconds = parseIsoDurationToSeconds(item.contentDetails?.duration);
      const isShort = durationSeconds !== null && durationSeconds <= 60;
      const normalizedUrl = `https://www.youtube.com/watch?v=${item.id}`;
      const canonicalUrl = isShort
        ? `https://www.youtube.com/shorts/${item.id}`
        : normalizedUrl;

      return {
        platform: "youtube",
        platformVideoId: item.id,
        canonicalUrl,
        normalizedUrl,
        accessMethod: "youtube_data_api",
        title: item.snippet?.title ?? "",
        description: item.snippet?.description ?? "",
        channelId: item.snippet?.channelId ?? null,
        channelName: item.snippet?.channelTitle ?? null,
        publishedAt: item.snippet?.publishedAt ?? null,
        durationSeconds,
        isShort,
        language:
          item.snippet?.defaultAudioLanguage ??
          item.snippet?.defaultLanguage ??
          null,
        rawMetadata: {
          statistics: item.statistics ?? {},
          durationIso: item.contentDetails?.duration ?? null,
          thumbnails: item.snippet?.thumbnails ?? {},
        },
      };
    });
  }
}

