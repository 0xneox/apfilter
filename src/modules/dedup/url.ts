import crypto from "node:crypto";
import { ValidationError } from "@/lib/errors";
import type { SourcePlatform } from "@/modules/providers/types";

export interface ParsedVideoUrl {
  platform: SourcePlatform;
  platformVideoId: string;
  canonicalUrl: string;
  normalizedUrl: string;
  isShort: boolean;
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

const INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);

const FACEBOOK_HOSTS = new Set([
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "fb.watch",
  "www.fb.watch",
]);

const TRACKING_QUERY_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "igshid",
  "igsh",
  "si",
  "feature",
  "pp",
]);

export function parseIsoDurationToSeconds(isoDuration: string | null | undefined): number | null {
  if (!isoDuration) return null;
  const match = isoDuration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return hours * 3600 + minutes * 60 + seconds;
}

export function normalizeGenericUrl(rawUrl: string): string {
  const url = new URL(rawUrl.trim());
  url.hash = "";

  const keysToDelete: string[] = [];
  url.searchParams.forEach((_value, key) => {
    if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
      keysToDelete.push(key);
    }
  });
  for (const key of keysToDelete) {
    url.searchParams.delete(key);
  }

  url.searchParams.sort();
  return url.toString();
}

export function parseVideoUrl(rawUrl: string): ParsedVideoUrl {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError("Invalid video URL provided.", { rawUrl });
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ValidationError("Video URL must use http or https.", { rawUrl });
  }

  const host = url.hostname.toLowerCase();

  if (YOUTUBE_HOSTS.has(host)) {
    let videoId: string | null = null;
    let isShort = false;

    if (host === "youtu.be" || host === "www.youtu.be") {
      videoId = url.pathname.split("/").filter(Boolean)[0] ?? null;
    } else if (url.pathname.startsWith("/shorts/")) {
      videoId = url.pathname.split("/").filter(Boolean)[1] ?? null;
      isShort = true;
    } else if (url.pathname.startsWith("/embed/") || url.pathname.startsWith("/live/")) {
      videoId = url.pathname.split("/").filter(Boolean)[1] ?? null;
    } else if (url.pathname === "/watch" || url.searchParams.has("v")) {
      videoId = url.searchParams.get("v");
    }

    if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
      throw new ValidationError("Could not extract a valid YouTube video ID from URL.", {
        rawUrl,
      });
    }

    const normalizedUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const canonicalUrl = isShort
      ? `https://www.youtube.com/shorts/${videoId}`
      : normalizedUrl;

    return {
      platform: "youtube",
      platformVideoId: videoId,
      canonicalUrl,
      normalizedUrl,
      isShort,
    };
  }

  if (INSTAGRAM_HOSTS.has(host)) {
    const parts = url.pathname.split("/").filter(Boolean);
    const kind = parts[0]?.toLowerCase();
    const shortcode = parts[1];

    if (!kind || !shortcode || !["reel", "reels", "p", "tv"].includes(kind)) {
      throw new ValidationError(
        "Instagram URL must point to a Reel (/reel/...) or Post (/p/...).",
        { rawUrl },
      );
    }

    const canonicalKind = kind === "reels" ? "reel" : kind;
    const normalizedUrl = `https://www.instagram.com/${canonicalKind}/${shortcode}/`;

    return {
      platform: "instagram",
      platformVideoId: shortcode,
      canonicalUrl: normalizedUrl,
      normalizedUrl,
      isShort: canonicalKind === "reel",
    };
  }

  if (FACEBOOK_HOSTS.has(host)) {
    const segments = url.pathname.split("/").filter(Boolean);
    const isShort =
      /(^|\/)reels?(\/|$)/i.test(url.pathname) || /\/share\/r\//i.test(url.pathname);

    const queryId = url.searchParams.get("v");
    let videoId: string | null = null;
    if (queryId) {
      videoId = queryId;
    } else if (host === "fb.watch" || host === "www.fb.watch") {
      videoId = segments[0] ?? null;
    } else {
      videoId = [...segments].reverse().find((segment) => /^\d{6,}$/.test(segment)) ?? null;
    }

    if (!videoId || !/^[A-Za-z0-9_-]{6,}$/.test(videoId)) {
      throw new ValidationError(
        "Could not extract a valid Facebook video ID from URL.",
        { rawUrl },
      );
    }

    const normalizedUrl = `https://www.facebook.com/watch/?v=${videoId}`;
    const canonicalUrl = isShort
      ? `https://www.facebook.com/reel/${videoId}`
      : normalizedUrl;

    return {
      platform: "facebook",
      platformVideoId: videoId,
      canonicalUrl,
      normalizedUrl,
      isShort,
    };
  }

  const normalizedUrl = normalizeGenericUrl(rawUrl);
  const digest = crypto.createHash("sha256").update(normalizedUrl).digest("hex").slice(0, 24);

  return {
    platform: "manual",
    platformVideoId: `url_${digest}`,
    canonicalUrl: normalizedUrl,
    normalizedUrl,
    isShort: false,
  };
}

export function hammingDistanceHex(hexA: string, hexB: string): number {
  if (hexA.length !== hexB.length) {
    throw new ValidationError("Hex hashes must have equal length for comparison.");
  }

  let distance = 0;
  for (let i = 0; i < hexA.length; i += 1) {
    const xor = Number.parseInt(hexA[i]!, 16) ^ Number.parseInt(hexB[i]!, 16);
    distance += xor.toString(2).split("1").length - 1;
  }
  return distance;
}

