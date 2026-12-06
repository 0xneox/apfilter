import { createLogger } from "@/lib/logger";
import type {
  TranscriptionResult,
  TranscriptSegment,
} from "@/modules/providers/transcription";

const logger = createLogger("youtube-captions");

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string;
}

interface Json3TimedText {
  events?: Array<{
    tStartMs?: number;
    dDurationMs?: number;
    segs?: Array<{ utf8?: string }>;
  }>;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("\n", " ");
}

function extractCaptionTracks(watchHtml: string): CaptionTrack[] {
  const match = watchHtml.match(/"captionTracks":(\[[\s\S]*?\])/);
  if (!match?.[1]) return [];

  try {
    const parsed = JSON.parse(match[1]) as CaptionTrack[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function pickPreferredTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  if (tracks.length === 0) return null;

  const manualEn = tracks.find(
    (t) => t.languageCode.startsWith("en") && t.kind !== "asr",
  );
  if (manualEn) return manualEn;

  const manualHi = tracks.find(
    (t) => t.languageCode.startsWith("hi") && t.kind !== "asr",
  );
  if (manualHi) return manualHi;

  const autoEn = tracks.find((t) => t.languageCode.startsWith("en"));
  if (autoEn) return autoEn;

  const autoHi = tracks.find((t) => t.languageCode.startsWith("hi"));
  if (autoHi) return autoHi;

  return tracks[0] ?? null;
}

/**
 * Fetches publicly exposed YouTube timedtext captions for a video when available.
 * Returns null when captions are disabled or inaccessible.
 */
export async function fetchYouTubeCaptions(
  videoId: string,
): Promise<TranscriptionResult | null> {
  try {
    const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
      },
      cache: "no-store",
    });

    if (!watchRes.ok) {
      return null;
    }

    const html = await watchRes.text();
    const tracks = extractCaptionTracks(html);
    const chosen = pickPreferredTrack(tracks);

    if (!chosen?.baseUrl) {
      return null;
    }

    const json3Url = new URL(chosen.baseUrl);
    json3Url.searchParams.set("fmt", "json3");

    const captionRes = await fetch(json3Url.toString(), { cache: "no-store" });
    if (!captionRes.ok) {
      return null;
    }

    const payload = (await captionRes.json()) as Json3TimedText;
    const segments: TranscriptSegment[] = [];

    for (const event of payload.events ?? []) {
      const startMs = event.tStartMs ?? 0;
      const endMs = startMs + (event.dDurationMs ?? 0);
      const rawText = (event.segs ?? [])
        .map((s) => s.utf8 ?? "")
        .join("")
        .trim();
      const cleaned = decodeHtmlEntities(rawText).trim();
      if (!cleaned) continue;

      segments.push({
        startMs,
        endMs,
        text: cleaned,
        confidence: chosen.kind === "asr" ? 0.72 : 0.92,
      });
    }

    if (segments.length === 0) {
      return null;
    }

    const fullText = segments.map((s) => s.text).join(" ");
    logger.info("Extracted YouTube captions", {
      videoId,
      language: chosen.languageCode,
      segmentCount: segments.length,
    });

    return {
      provider: "youtube-timedtext",
      modelName: chosen.kind === "asr" ? "youtube-asr" : "youtube-captions",
      language: chosen.languageCode,
      fullText,
      segments,
      confidence: chosen.kind === "asr" ? 0.72 : 0.92,
    };
  } catch (error) {
    logger.warn("YouTube caption extraction failed", {
      videoId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

