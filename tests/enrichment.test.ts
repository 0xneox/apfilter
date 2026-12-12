import { describe, expect, it } from "vitest";
import { shouldExtractPermittedMedia } from "@/modules/pipeline/enrichment";

describe("media enrichment source guard", () => {
  it("only extracts media from an operator-uploaded clip or permitted Meta media URL", () => {
    expect(shouldExtractPermittedMedia({
      accessMethod: "youtube_data_api",
      rawMetadata: {},
      assetTypes: [],
    })).toBe(false);

    expect(shouldExtractPermittedMedia({
      accessMethod: "manual_url_submission",
      rawMetadata: { mediaUrl: "https://example.test/video.mp4" },
      assetTypes: [],
    })).toBe(false);

    expect(shouldExtractPermittedMedia({
      accessMethod: "meta_permitted_api",
      rawMetadata: { mediaUrl: "https://example.test/video.mp4" },
      assetTypes: [],
    })).toBe(true);

    expect(shouldExtractPermittedMedia({
      accessMethod: "youtube_data_api",
      rawMetadata: {},
      assetTypes: ["video_clip"],
    })).toBe(true);
  });
});
