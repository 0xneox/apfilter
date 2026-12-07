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

const logger = createLogger("facebook-discovery");

interface MetaOEmbedResponse {
  title?: string;
  provider_name?: string;
  provider_url?: string;
  error?: { message?: string };
}

/**
 * Permitted Facebook discovery. Facebook exposes no public keyword search API, so
 * automated scans are unsupported; this provider exists for direct video URL intake
 * via Meta's Graph oEmbed endpoint (the same permitted-API pattern as Instagram).
 * Never scrapes Facebook.
 */
export class FacebookDiscoveryProvider implements DiscoveryProvider {
  public readonly name = "meta-graph-facebook";
  public readonly platform = "facebook" as const;

  async healthCheck(): Promise<ProviderHealth> {
    const env = getServerEnv();
    const configured = Boolean(env.META_ACCESS_TOKEN);
    return {
      providerName: this.name,
      configured,
      ready: configured,
      details: configured
        ? "META_ACCESS_TOKEN is configured for permitted Facebook oEmbed intake."
        : "Missing META_ACCESS_TOKEN (direct manual URL intake still works, without metadata enrichment).",
    };
  }

  async searchVideos(_request: DiscoverySearchRequest): Promise<DiscoverySearchResult> {
    throw new AppError(
      "Facebook does not expose a public keyword search API; submit specific Facebook video URLs for intake instead.",
      { code: "PLATFORM_SEARCH_UNSUPPORTED", statusCode: 400 },
    );
  }

  async getVideoByUrl(url: string): Promise<DiscoveredVideoCandidate> {
    const parsed = parseVideoUrl(url);
    if (parsed.platform !== "facebook") {
      throw new AppError("URL is not a Facebook video URL.", {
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

    const oembedUrl = new URL("https://graph.facebook.com/v21.0/oembed_video");
    oembedUrl.searchParams.set("url", parsed.canonicalUrl);
    oembedUrl.searchParams.set("access_token", token);

    const response = await fetch(oembedUrl.toString(), { cache: "no-store" });
    const json = (await response.json()) as MetaOEmbedResponse;

    if (!response.ok || json.error) {
      throw new AppError(
        json.error?.message ?? `Facebook oEmbed returned HTTP ${response.status}`,
        { code: "META_API_ERROR", statusCode: response.status },
      );
    }

    logger.info("Facebook oEmbed intake completed", {
      videoId: parsed.platformVideoId,
    });

    return {
      platform: "facebook",
      platformVideoId: parsed.platformVideoId,
      canonicalUrl: parsed.canonicalUrl,
      normalizedUrl: parsed.normalizedUrl,
      accessMethod: "meta_permitted_api",
      title: json.title ?? `Facebook ${parsed.platformVideoId}`,
      description: "",
      channelId: null,
      channelName: null,
      publishedAt: null,
      durationSeconds: null,
      isShort: parsed.isShort,
      language: null,
      rawMetadata: {
        providerName: json.provider_name ?? "Facebook",
        providerUrl: json.provider_url ?? null,
      },
    };
  }
}
