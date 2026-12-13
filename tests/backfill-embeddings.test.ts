import { describe, expect, it } from "vitest";
import {
  buildBackfillEmbeddingInput,
  selectLatestAnalysesPerVideo,
  type BackfillAnalysisRow,
} from "../scripts/backfill-sarvam-embeddings";

function analysis(id: string, videoId: string, createdAt: string): BackfillAnalysisRow {
  return { id, video_id: videoId, summary: "summary", created_at: createdAt };
}

describe("selectLatestAnalysesPerVideo", () => {
  it("keeps only the first (newest) analysis per video", () => {
    const rows = [
      analysis("a1", "v1", "2026-01-02"),
      analysis("a2", "v1", "2026-01-01"),
      analysis("a3", "v2", "2026-01-03"),
      analysis("a4", "v2", "2026-01-01"),
    ];
    expect(selectLatestAnalysesPerVideo(rows).map((r) => r.id)).toEqual([
      "a1",
      "a3",
    ]);
  });

  it("returns an empty list for no input", () => {
    expect(selectLatestAnalysesPerVideo([])).toEqual([]);
  });
});

describe("buildBackfillEmbeddingInput", () => {
  it("builds the pipeline-style title-prefixed input", () => {
    const input = buildBackfillEmbeddingInput({
      title: "Acharya Prashant clip",
      summary: "AI-generated meme",
      ocrTexts: ["OCR one", "  ", "OCR two"],
      transcriptText: "spoken words",
    });
    expect(input).toBe(
      "title: Acharya Prashant clip | text: AI-generated meme\n\nOCR one | OCR two\n\nspoken words",
    );
  });

  it("truncates transcripts to 2000 characters", () => {
    const input = buildBackfillEmbeddingInput({
      title: "t",
      summary: "s",
      ocrTexts: [],
      transcriptText: "x".repeat(3000),
    });
    expect(input).toContain("x".repeat(2000));
    expect(input).not.toContain("x".repeat(2001));
  });

  it("returns null when there is no body text or title", () => {
    expect(
      buildBackfillEmbeddingInput({
        title: "t",
        summary: "",
        ocrTexts: [],
        transcriptText: "",
      }),
    ).toBeNull();
    expect(
      buildBackfillEmbeddingInput({
        title: null,
        summary: "s",
        ocrTexts: [],
        transcriptText: "t",
      }),
    ).toBeNull();
  });
});
