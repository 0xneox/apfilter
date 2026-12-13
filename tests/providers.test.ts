import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderNotImplementedError } from "@/lib/errors";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import {
  createProviderRegistry,
  StructuredClassificationOutputSchema,
  type DiscoveryProvider,
} from "@/modules/providers";

describe("provider registry and contracts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("throws ProviderNotImplementedError instead of mocking unconfigured capabilities", () => {
    const registry = createProviderRegistry();

    expect(() => registry.getDiscovery("youtube")).toThrowError(
      ProviderNotImplementedError,
    );
    expect(() => registry.getExtraction()).toThrowError(
      ProviderNotImplementedError,
    );
    expect(() => registry.getTranscription()).toThrowError(
      ProviderNotImplementedError,
    );
    expect(() => registry.getVision()).toThrowError(
      ProviderNotImplementedError,
    );
    expect(() => registry.getClassification()).toThrowError(
      ProviderNotImplementedError,
    );
  });

  it("allows registering replaceable provider implementations", async () => {
    const registry = createProviderRegistry();

    const stubProvider: DiscoveryProvider = {
      name: "youtube-test-adapter",
      platform: "youtube",
      async healthCheck() {
        return {
          providerName: "youtube-test-adapter",
          configured: false,
          ready: false,
          details: "API key missing",
        };
      },
      async searchVideos() {
        throw new Error("Not configured");
      },
      async getVideoByUrl() {
        throw new Error("Not configured");
      },
    };

    registry.registerDiscovery(stubProvider);
    const resolved = registry.getDiscovery("youtube");
    expect(resolved.name).toBe("youtube-test-adapter");

    const health = await registry.checkAllHealth();
    expect(health.discovery).toHaveLength(1);
    expect(health.discovery[0]?.ready).toBe(false);
  });

  it("validates structured classification output schema", () => {
    const parsed = StructuredClassificationOutputSchema.parse({
      isAboutTarget: true,
      identityConfidence: 0.92,
      identitySignals: [
        {
          signalType: "speech_mention",
          excerpt: "Acharya Prashant stated during the session",
          timestampMs: 12400,
          confidence: 0.95,
        },
      ],
      category: "NEGATIVE_COMMENTARY",
      categoryConfidence: 0.84,
      summary: "Commentary criticizing remarks attributed to Acharya Prashant.",
      reasoning: "Spoken mention and title directly identify Acharya Prashant.",
      claims: [
        {
          claimText: "Target made a controversial remark in the clip.",
          verificationStatus: "UNVERIFIED",
          confidence: 0.72,
        },
      ],
      evidence: [
        {
          evidenceType: "TRANSCRIPT_EXCERPT",
          excerpt: "Acharya Prashant stated during the session",
          timestampStartMs: 12400,
          timestampEndMs: 15800,
          confidence: 0.95,
        },
      ],
    });

    expect(parsed.category).toBe("NEGATIVE_COMMENTARY");
    expect(parsed.claims).toHaveLength(1);
  });

  it("defaults AI synthetic-media fields when the model omits them", () => {
    const parsed = StructuredClassificationOutputSchema.parse({
      isAboutTarget: true,
      identityConfidence: 0.9,
      category: "TROLL",
      categoryConfidence: 0.8,
      summary: "Troll clip.",
      reasoning: "Mocking content.",
    });

    expect(parsed.isAiGenerated).toBe(false);
    expect(parsed.aiLikelihood).toBe("none");
    expect(parsed.manipulationType).toBe("none");
    expect(parsed.manipulationEvidence).toEqual([]);
  });

  it("normalizes model enum aliases for AI likelihood, manipulation type, and signals", () => {
    const parsed = StructuredClassificationOutputSchema.parse({
      isAboutTarget: true,
      identityConfidence: 0.93,
      category: "MISLEADING_CONTEXT",
      categoryConfidence: 0.87,
      summary: "Deepfaked video of the target.",
      reasoning: "Visual and audio artifacts indicate synthesis.",
      isAiGenerated: "yes",
      aiLikelihood: "PROBABLE",
      manipulationType: "deepfake",
      manipulationEvidence: [
        { signalType: "AUDIO_MISMATCH", excerpt: "Voice pitch drifts", confidence: 0.7 },
        { signalType: "lipsync", excerpt: "Lip movement desync", confidence: 0.6 },
      ],
    });

    expect(parsed.isAiGenerated).toBe(true);
    expect(parsed.aiLikelihood).toBe("likely");
    expect(parsed.manipulationType).toBe("deepfake_face_swap");
    expect(parsed.manipulationEvidence.map((e) => e.signalType)).toEqual([
      "voice_mismatch",
      "lip_sync_mismatch",
    ]);
  });

  it("coerces boolean-like values and clamps unknown AI tokens to safe defaults", () => {
    const parsed = StructuredClassificationOutputSchema.parse({
      isAboutTarget: true,
      identityConfidence: 0.9,
      category: "MEME",
      categoryConfidence: 0.8,
      summary: "Meme edit.",
      reasoning: "Caption overlaid on clip.",
      isAiGenerated: 1,
      aiLikelihood: "certain",
      manipulationType: "text_overlay_edit",
      manipulationEvidence: [],
    });

    expect(parsed.isAiGenerated).toBe(true);
    expect(parsed.aiLikelihood).toBe("confirmed");
    expect(parsed.manipulationType).toBe("caption_meme_edit");
  });

  it("generates 768-dimensional embeddings through Sarvam only", async () => {
    const previousKey = process.env.SARVAM_API_KEY;
    process.env.SARVAM_API_KEY = "test-sarvam-key";
    const fetchMock = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(async () => new Response(JSON.stringify({
      data: [{ embedding: Array.from({ length: 768 }, () => 0.1) }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await new SarvamClassificationProvider().generateEmbedding(
        "title: test | text: test",
      );
      expect(result.provider).toBe("sarvam-indus");
      expect(result.modelName).toBe("embeddinggemma-2");
      expect(result.dimensions).toBe(768);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
        "https://api.sarvam.ai/v2/embeddings",
      );
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        headers: { "api-subscription-key": "test-sarvam-key" },
      });
    } finally {
      if (previousKey === undefined) {
        delete process.env.SARVAM_API_KEY;
      } else {
        process.env.SARVAM_API_KEY = previousKey;
      }
    }
  });

  it("requests structured JSON and leaves Sarvam enough completion budget for classification", async () => {
    const previousKey = process.env.SARVAM_API_KEY;
    process.env.SARVAM_API_KEY = "test-sarvam-key";
    const fetchMock = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(async () => new Response(JSON.stringify({
      choices: [{
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            isAboutTarget: true,
            identityConfidence: 0.9,
            category: "NEUTRAL",
            categoryConfidence: 0.9,
            summary: "Informational discussion.",
            reasoning: "The video discusses the target without an adverse stance.",
          }),
        },
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      await new SarvamClassificationProvider().classifyVideoContext({
        videoId: "video-1",
        canonicalUrl: "https://example.test/video",
        title: "Baba Ramdev discusses health",
        description: "",
        channelName: "News",
        transcriptText: "",
        transcriptSegments: [],
        ocrTextEntries: [],
        visualSummary: "",
        visionFindings: [],
        target: {
          id: "search-1",
          slug: "search-1",
          primaryName: "Baba Ramdev",
          aliases: [],
          officialAccounts: [],
          contextKeywords: [],
          exclusionKeywords: [],
          disambiguationNotes: "",
        },
      });

      const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
        max_tokens: number;
        reasoning_effort: string;
        response_format: { type: string };
      };
      expect(requestBody.max_tokens).toBeGreaterThanOrEqual(4096);
      expect(requestBody.reasoning_effort).toBe("medium");
      expect(requestBody.response_format).toEqual({ type: "json_object" });
    } finally {
      if (previousKey === undefined) {
        delete process.env.SARVAM_API_KEY;
      } else {
        process.env.SARVAM_API_KEY = previousKey;
      }
    }
  });
});

