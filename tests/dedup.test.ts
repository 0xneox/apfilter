import { describe, expect, it } from "vitest";
import {
  hammingDistanceHex,
  parseIsoDurationToSeconds,
  parseVideoUrl,
} from "@/modules/dedup/url";

describe("URL parsing and deduplication", () => {
  it("normalizes YouTube watch, short, and youtu.be URLs to the same normalized URL", () => {
    const watch = parseVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc123");
    const short = parseVideoUrl("https://youtube.com/shorts/dQw4w9WgXcQ?feature=share");
    const share = parseVideoUrl("https://youtu.be/dQw4w9WgXcQ?t=12");

    expect(watch.platform).toBe("youtube");
    expect(watch.platformVideoId).toBe("dQw4w9WgXcQ");
    expect(watch.isShort).toBe(false);

    expect(short.platform).toBe("youtube");
    expect(short.platformVideoId).toBe("dQw4w9WgXcQ");
    expect(short.isShort).toBe(true);
    expect(short.canonicalUrl).toBe("https://www.youtube.com/shorts/dQw4w9WgXcQ");
    expect(short.normalizedUrl).toBe(watch.normalizedUrl);

    expect(share.normalizedUrl).toBe(watch.normalizedUrl);
  });

  it("parses Instagram Reel and Post URLs into canonical format", () => {
    const reel = parseVideoUrl(
      "https://www.instagram.com/reels/C8xYzAbCdEf/?igsh=NTc4MTIwNjQ2YQ==",
    );
    expect(reel.platform).toBe("instagram");
    expect(reel.platformVideoId).toBe("C8xYzAbCdEf");
    expect(reel.isShort).toBe(true);
    expect(reel.canonicalUrl).toBe("https://www.instagram.com/reel/C8xYzAbCdEf/");

    const post = parseVideoUrl("https://instagram.com/p/AbCdEf12345/");
    expect(post.platform).toBe("instagram");
    expect(post.isShort).toBe(false);
    expect(post.canonicalUrl).toBe("https://www.instagram.com/p/AbCdEf12345/");
  });

  it("parses Facebook watch, page video, reel, and fb.watch URLs", () => {
    const watch = parseVideoUrl("https://www.facebook.com/watch/?v=123456789012345");
    expect(watch.platform).toBe("facebook");
    expect(watch.platformVideoId).toBe("123456789012345");
    expect(watch.isShort).toBe(false);
    expect(watch.normalizedUrl).toBe("https://www.facebook.com/watch/?v=123456789012345");

    const pageVideo = parseVideoUrl("https://m.facebook.com/somepage/videos/987654321098765/");
    expect(pageVideo.platform).toBe("facebook");
    expect(pageVideo.platformVideoId).toBe("987654321098765");

    const reel = parseVideoUrl("https://www.facebook.com/reel/456789123456789/");
    expect(reel.platform).toBe("facebook");
    expect(reel.isShort).toBe(true);
    expect(reel.canonicalUrl).toBe("https://www.facebook.com/reel/456789123456789");
    expect(reel.normalizedUrl).toBe("https://www.facebook.com/watch/?v=456789123456789");

    const short = parseVideoUrl("https://fb.watch/AbCdEf123/");
    expect(short.platform).toBe("facebook");
    expect(short.platformVideoId).toBe("AbCdEf123");
  });

  it("parses ISO-8601 YouTube durations and computes perceptual hash hamming distance", () => {
    expect(parseIsoDurationToSeconds("PT45S")).toBe(45);
    expect(parseIsoDurationToSeconds("PT2M10S")).toBe(130);
    expect(parseIsoDurationToSeconds("PT1H2M3S")).toBe(3723);
    expect(parseIsoDurationToSeconds("invalid")).toBeNull();

    expect(hammingDistanceHex("ff00", "ff00")).toBe(0);
    expect(hammingDistanceHex("ff00", "fe00")).toBe(1);
  });
});

