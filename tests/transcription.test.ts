import { describe, expect, it, vi } from "vitest";
import {
  normalizeSarvamKeyterms,
  requiresSarvamBatchApi,
  transcribeWithSarvamBatch,
} from "@/modules/transcription/sarvam-stt";

describe("Sarvam transcription helpers", () => {
  it("normalizes STT keyterms to Sarvam limits", () => {
    const terms = normalizeSarvamKeyterms([
      " Baba Ramdev ",
      "Baba Ramdev",
      "x".repeat(70),
      ...Array.from({ length: 60 }, (_, index) => `term-${index}`),
    ]);

    expect(terms).toHaveLength(50);
    expect(terms[0]).toBe("Baba Ramdev");
    expect(terms[1]).toHaveLength(64);
  });

  it("detects the synchronous endpoint's 30-second limit response", () => {
    expect(
      requiresSarvamBatchApi(
        "Audio duration exceeds the maximum limit of 30 seconds. Please use the batch API.",
      ),
    ).toBe(true);
    expect(requiresSarvamBatchApi("Request failed after 30 seconds.")).toBe(false);
  });

  it("uploads, polls, and downloads a long-audio transcript through Sarvam Batch", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(async (input, init) => {
      const url = String(input);
      requests.push({ url, init });

      if (url.endsWith("/speech-to-text/job/v1")) {
        return Response.json({
          job_id: "job-1",
          storage_container_type: "Azure_V1",
        }, { status: 202 });
      }
      if (url.endsWith("/speech-to-text/job/v1/upload-files")) {
        return Response.json({
          upload_urls: { "video-1.mp3": { file_url: "https://storage.example/upload" } },
        });
      }
      if (url === "https://storage.example/upload") {
        return new Response(null, { status: 201 });
      }
      if (url.endsWith("/job-1/start")) {
        return Response.json({ job_id: "job-1", job_state: "Running" });
      }
      if (url.endsWith("/job-1/status")) {
        return Response.json({
          job_id: "job-1",
          job_state: "Completed",
          job_details: [{
            state: "Success",
            outputs: [{ file_name: "0.json" }],
          }],
        });
      }
      if (url.endsWith("/download-files")) {
        return Response.json({
          download_urls: { "0.json": { file_url: "https://storage.example/result" } },
        });
      }
      if (url === "https://storage.example/result") {
        return Response.json({
          transcript: "Baba Ramdev ka transcript",
          language_code: "hi-IN",
          segments: [{ text: "Baba Ramdev ka transcript", start: 0, end: 4.5 }],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const result = await transcribeWithSarvamBatch(
      "test-sarvam-key",
      new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" }),
      {
        videoId: "video-1",
        audioStorageBucket: "video-artifacts",
        audioStoragePath: "video-1/audio.mp3",
        languageHint: "hi",
        keyterms: ["Baba Ramdev"],
      },
      { fetcher, pollIntervalMs: 0, timeoutMs: 1_000, sleep: async () => undefined },
    );

    expect(result.fullText).toBe("Baba Ramdev ka transcript");
    expect(result.language).toBe("hi-IN");
    expect(result.segments).toEqual([{
      startMs: 0,
      endMs: 4500,
      text: "Baba Ramdev ka transcript",
      confidence: null,
    }]);
    expect(requests[0]?.init?.headers).toMatchObject({
      "api-subscription-key": "test-sarvam-key",
    });
    expect(requests[2]?.init?.headers).toMatchObject({
      "x-ms-blob-type": "BlockBlob",
    });
    expect(requests[2]?.init?.headers).not.toHaveProperty("api-subscription-key");
  });
});
