import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { parseVideoUrl } from "@/modules/dedup/url";
import type {
  DiscoveredVideoCandidate,
  DiscoveryProvider,
  DiscoverySearchRequest,
  DiscoverySearchResult,
} from "@/modules/providers/discovery";
import type { ProviderHealth } from "@/modules/providers/types";

const logger = createLogger("instagram-discovery");

interface MetaOEmbedResponse {
  author_name?: string;
  title?: string;
  thumbnail_url?: string;
  provider_name?: string;
  error?: { message?: string };
}

interface MetaMediaItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  permalink?: string;
  timestamp?: string;
  username?: string;
}

interface MetaMediaListResponse {
  data?: MetaMediaItem[];
  paging?: { cursors?: { after?: string } };
  error?: { message?: string };
}

interface MetaHashtagSearchResponse {
  data?: Array<{ id: string }>;
  error?: { message?: string; code?: number };
}

/**
 * Permitted Instagram discovery via Meta Graph API (Business/Creator account media,
 * permitted hashtag search when META_IG_USER_ID is provided, and official oEmbed for
 * direct Reel URL intake). Never scrapes restricted Instagram endpoints.
 */
export class InstagramDiscoveryProvider implements DiscoveryProvider {
  public readonly name = "meta-graph-instagram";
  public readonly platform = "instagram" as const;

  private getAccessToken(): string {
    const env = getServerEnv();
    if (!env.META_ACCESS_TOKEN) {
      throw new ProviderNotConfiguredError(this.name, ["META_ACCESS_TOKEN"]);
    }
    return env.META_ACCESS_TOKEN;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const env = getServerEnv();
    const configured = Boolean(env.META_ACCESS_TOKEN);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? "META_ACCESS_TOKEN is configured for permitted Meta Graph / oEmbed calls."
        : "Missing META_ACCESS_TOKEN (direct manual Reel URL intake still works).",
    };
  }

  async searchVideos(request: DiscoverySearchRequest): Promise<DiscoverySearchResult> {
    const accessToken = this.getAccessToken();
    const igUserId = process.env.META_IG_USER_ID?.trim();

    if (!igUserId) {
      throw new ProviderNotConfiguredError(this.name, ["META_IG_USER_ID"]);
    }

    const sanitizedTag = request.query
      .replaceAll(/[^a-zA-Z0-9_\u0900-\u097F]/g, "")
      .toLowerCase();

    if (!sanitizedTag) {
      return { candidates: [], nextPageToken: null, quotaUnitsUsed: 0 };
    }

    const hashtagSearchUrl = new URL("https://graph.facebook.com/v21.0/ig_hashtag_search");
    hashtagSearchUrl.searchParams.set("user_id", igUserId);
    hashtagSearchUrl.searchParams.set("q", sanitizedTag);
    hashtagSearchUrl.searchParams.set("access_token", accessToken);

    const tagRes = await fetch(hashtagSearchUrl.toString(), { cache: "no-store" });
    const tagJson = (await tagRes.json()) as MetaHashtagSearchResponse;

    if (tagJson.error) {
      // Meta returns code 24 ("The requested resource does not exist") when the
      // sanitized hashtag has no data. A multi-word query such as "Acharya
      // Prashant scam" collapses to #acharyaprashantscam, which simply does not
      // exist — that is a "no results" outcome, not an infrastructure failure.
      // Returning empty keeps the rest of the scan from being marked failed.
      if (
        tagJson.error.code === 24 ||
        /does not exist/i.test(tagJson.error.message ?? "")
      ) {
        logger.debug("Instagram hashtag does not exist; skipping", {
          hashtag: sanitizedTag,
        });
        return { candidates: [], nextPageToken: null, quotaUnitsUsed: 1 };
      }
      throw new AppError(
        tagJson.error.message ?? `Meta hashtag search returned HTTP ${tagRes.status}`,
        { code: "META_API_ERROR", statusCode: tagRes.status },
      );
    }

    if (!tagRes.ok) {
      throw new AppError(`Meta hashtag search returned HTTP ${tagRes.status}`, {
        code: "META_API_ERROR",
        statusCode: tagRes.status,
      });
    }

    const hashtagId = tagJson.data?.[0]?.id;
    if (!hashtagId) {
      return { candidates: [], nextPageToken: null, quotaUnitsUsed: 1 };
    }

    const mediaUrl = new URL(`https://graph.facebook.com/v21.0/${hashtagId}/recent_media`);
    mediaUrl.searchParams.set("user_id", igUserId);
    mediaUrl.searchParams.set(
      "fields",
      "id,caption,media_type,permalink,timestamp,media_url",
    );
    mediaUrl.searchParams.set("limit", String(Math.min(request.maxResults ?? 20, 50)));
    mediaUrl.searchParams.set("access_token", accessToken);

    const mediaRes = await fetch(mediaUrl.toString(), { cache: "no-store" });
    const mediaJson = (await mediaRes.json()) as MetaMediaListResponse;

    if (!mediaRes.ok || mediaJson.error) {
      throw new AppError(
        mediaJson.error?.message ?? `Meta media fetch returned HTTP ${mediaRes.status}`,
        { code: "META_API_ERROR", statusCode: mediaRes.status },
      );
    }

    const candidates: DiscoveredVideoCandidate[] = [];
    for (const item of mediaJson.data ?? []) {
      if (!item.permalink) continue;
      if (item.media_type && item.media_type !== "VIDEO" && item.media_type !== "REELS") {
        continue;
      }

      const parsed = parseVideoUrl(item.permalink);
      candidates.push({
        platform: "instagram",
        platformVideoId: parsed.platformVideoId,
        canonicalUrl: parsed.canonicalUrl,
        normalizedUrl: parsed.normalizedUrl,
        accessMethod: "meta_permitted_api",
        title: (item.caption ?? "").slice(0, 140),
        description: item.caption ?? "",
        channelId: null,
        channelName: item.username ?? null,
        publishedAt: item.timestamp ?? null,
        durationSeconds: null,
        isShort: parsed.isShort || item.media_type === "REELS",
        language: null,
        rawMetadata: {
          metaMediaId: item.id,
          mediaType: item.media_type ?? null,
          mediaUrl: item.media_url ?? null,
        },
      });
    }

    logger.info("Instagram permitted hashtag discovery completed", {
      hashtag: sanitizedTag,
      returnedCount: candidates.length,
    });

    return {
      candidates,
      nextPageToken: mediaJson.paging?.cursors?.after ?? null,
      quotaUnitsUsed: 2,
    };
  }

  async getVideoByUrl(url: string): Promise<DiscoveredVideoCandidate> {
    const parsed = parseVideoUrl(url);
    if (parsed.platform !== "instagram") {
      throw new AppError("URL is not an Instagram Reel or Post URL.", {
        code: "VALIDATION_ERROR",
        statusCode: 400,
      });
    }

    const env = getServerEnv();
    const token =
      env.META_ACCESS_TOKEN ??
      (env.META_APP_ID && env.META_APP_SECRET
        ? `${env.META_APP_ID}|${env.META_APP_SECRET}`
        : null);

    if (!token) {
      throw new ProviderNotConfiguredError(this.name, [
        "META_ACCESS_TOKEN",
        "META_APP_ID",
        "META_APP_SECRET",
      ]);
    }

    const oembedUrl = new URL("https://graph.facebook.com/v21.0/instagram_oembed");
    oembedUrl.searchParams.set("url", parsed.canonicalUrl);
    oembedUrl.searchParams.set("access_token", token);

    const response = await fetch(oembedUrl.toString(), { cache: "no-store" });
    const json = (await response.json()) as MetaOEmbedResponse;

    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ?? `Instagram oEmbed returned HTTP ${response.status}`,
        { code: "META_API_ERROR", statusCode: response.status },
      );
    }

    return {
      platform: "instagram",
      platformVideoId: parsed.platformVideoId,
      canonicalUrl: parsed.canonicalUrl,
      normalizedUrl: parsed.normalizedUrl,
      accessMethod: "meta_permitted_api",
      title: json.title ?? `Instagram ${parsed.platformVideoId}`,
      description: json.title ?? "",
      channelId: null,
      channelName: json.author_name ?? null,
      publishedAt: null,
      durationSeconds: null,
      isShort: parsed.isShort,
      language: null,
      rawMetadata: {
        thumbnailUrl: json.thumbnail_url ?? null,
        providerName: json.provider_name ?? "Instagram",
      },
    };
  }
}

