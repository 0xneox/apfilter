import { describe, expect, it } from "vitest";
import {
  computeDHashFrom9x8Grayscale,
  matchPerceptualHashes,
} from "@/modules/dedup/phash";
import { resolveYouTubeThumbnailUrl } from "@/modules/extraction/youtube-thumbnails";

describe("multimodal extraction & perceptual dedup (Batch B)", () => {
  it("computes deterministic 64-bit dHash from 9x8 grayscale buffers", () => {
    // Strictly increasing left-to-right pixels: left > right is always false -> all 0s
    const increasing = new Uint8Array(72);
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 9; col += 1) {
        increasing[row * 9 + col] = col * 20;
      }
    }
    expect(computeDHashFrom9x8Grayscale(increasing)).toBe("0000000000000000");

    // Strictly decreasing left-to-right pixels: left > right is always true -> all Fs
    const decreasing = new Uint8Array(72);
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 9; col += 1) {
        decreasing[row * 9 + col] = 200 - col * 20;
      }
    }
    expect(computeDHashFrom9x8Grayscale(decreasing)).toBe("ffffffffffffffff");

    expect(() => computeDHashFrom9x8Grayscale(new Uint8Array(10))).toThrow();
  });

  it("matches perceptual frame hashes across near-identical reposts and rejects unrelated videos", () => {
    const candidateHashes = ["0f0f0f0f0f0f0f0f", "aaaaaaaaaaaaaaaa"];

    const match = matchPerceptualHashes({
      candidateHashes,
      existingFrameRows: [
        // Unrelated video (very different hashes)
        { video_id: "vid-unrelated", perceptual_hash: "ffffffffffffffff" },
        { video_id: "vid-unrelated", perceptual_hash: "5555555555555555" },
        // Near-identical repost (1 bit flip on frame 1, exact on frame 2)
        { video_id: "vid-repost", perceptual_hash: "0f0f0f0f0f0f0f0e" },
        { video_id: "vid-repost", perceptual_hash: "aaaaaaaaaaaaaaaa" },
      ],
      maxHammingDistance: 6,
    });

    expect(match).toEqual({
      duplicateOfVideoId: "vid-repost",
      matchedFrames: 2,
      bestDistance: 0,
    });

    // Only 1 matching frame out of 2 candidates should not trigger a false duplicate
    const singleHitOnly = matchPerceptualHashes({
      candidateHashes,
      existingFrameRows: [
        { video_id: "vid-partial", perceptual_hash: "0f0f0f0f0f0f0f0f" },
      ],
      maxHammingDistance: 6,
    });
    expect(singleHitOnly).toBeNull();
  });

  it("resolves official YouTube thumbnail URLs with hqdefault fallback", () => {
    expect(
      resolveYouTubeThumbnailUrl("abc123", {
        thumbnails: {
          high: { url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg" },
        },
      }),
    ).toBe("https://i.ytimg.com/vi/abc123/hqdefault.jpg");

    expect(resolveYouTubeThumbnailUrl("xyz999", {})).toBe(
      "https://i.ytimg.com/vi/xyz999/hqdefault.jpg",
    );
  });
});

