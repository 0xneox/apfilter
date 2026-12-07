import { getEnvironmentStatus } from "@/lib/env";
import { ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { applyLowEvidenceGate } from "@/modules/classification/evidence-gate";
import { GeminiClassificationProvider } from "@/modules/classification/gemini-classifier";
import { applyStanceHarmGate } from "@/modules/classification/harm-gate";
import { OpenAIClassificationProvider } from "@/modules/classification/openai-classifier";
import {
  ADVERSE_CATEGORIES,
  CLASSIFICATION_PROMPT_VERSION,
} from "@/modules/classification/prompts";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import { findPerceptualDuplicateVideo } from "@/modules/dedup/phash";
import { FfmpegMediaExtractionProvider } from "@/modules/extraction/ffmpeg-extractor";
import { fetchYouTubeCaptions } from "@/modules/extraction/youtube-captions";
import {
  ensureRemoteThumbnailAsset,
  ensureYouTubeThumbnailAsset,
} from "@/modules/extraction/youtube-thumbnails";
import type {
  ClassificationProvider,
  ClassificationRequest,
  ClassificationResult,
} from "@/modules/providers/classification";
import type { TranscriptSegment } from "@/modules/providers/transcription";
import type { VisionProvider } from "@/modules/providers/vision";
import { OpenAIWhisperTranscriptionProvider } from "@/modules/transcription/openai-whisper";
import { SarvamTranscriptionProvider } from "@/modules/transcription/sarvam-stt";
import { matchOfficialChannel } from "@/modules/targets/official-channels";
import { GeminiVisionProvider } from "@/modules/vision/gemini-vision";
import { OpenAIVisionProvider } from "@/modules/vision/openai-vision";

const logger = createLogger("analysis-pipeline");

export interface VideoAnalysisExecutionResult {
  videoId: string;
  analysisId: string;
  isAboutTarget: boolean;
  category: string;
  categoryConfidence: number;
  claimsCreated: number;
  evidenceCreated: number;
}

function resolveConfiguredClassifiers(): ClassificationProvider[] {
  const envStatus = getEnvironmentStatus();
  const providers: ClassificationProvider[] = [];
  if (envStatus.sarvamConfigured) {
    providers.push(new SarvamClassificationProvider());
  }
  if (envStatus.openaiConfigured) {
    providers.push(new OpenAIClassificationProvider());
  }
  if (envStatus.geminiConfigured) {
    providers.push(new GeminiClassificationProvider());
  }
  if (providers.length === 0) {
    throw new ProviderNotConfiguredError("classification", [
      "SARVAM_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY",
    ]);
  }
  return providers;
}

function resolveConfiguredVisionProvider(): VisionProvider | null {
  const envStatus = getEnvironmentStatus();
  if (envStatus.openaiConfigured) {
    return new OpenAIVisionProvider();
  }
  if (envStatus.geminiConfigured) {
    return new GeminiVisionProvider();
  }
  return null;
}

function resolveEmbeddingProvider(): ClassificationProvider | null {
  const envStatus = getEnvironmentStatus();
  if (envStatus.openaiConfigured) {
    return new OpenAIClassificationProvider();
  }
  if (envStatus.geminiConfigured) {
    return new GeminiClassificationProvider();
  }
  return null;
}

async function classifyWithFallback(
  request: ClassificationRequest,
): Promise<ClassificationResult> {
  const providers = resolveConfiguredClassifiers();
  let lastError: unknown = null;

  for (const provider of providers) {
    try {
      return await provider.classifyVideoContext(request);
    } catch (error) {
      lastError = error;
      logger.warn("Classifier attempt failed; trying next provider if available", {
        provider: provider.name,
        videoId: request.videoId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  throw lastError instanceof Error ? lastError : new Error("All classifiers failed");
}

export async function analyzeDiscoveredVideo(
  videoId: string,
): Promise<VideoAnalysisExecutionResult> {
  const admin = createAdminSupabaseClient();

  const { data: video, error: videoError } = await admin
    .from("discovered_videos")
    .select("*")
    .eq("id", videoId)
    .single();

  if (videoError || !video) {
    throw new Error(videoError?.message ?? `Video ${videoId} not found.`);
  }

  const { data: target, error: targetError } = await admin
    .from("targets")
    .select("*")
    .eq("id", video.target_id)
    .single();

  if (targetError || !target) {
    throw new Error(targetError?.message ?? `Target ${video.target_id} not found.`);
  }

  await admin
    .from("discovered_videos")
    .update({ ingestion_status: "extracting" })
    .eq("id", video.id);

  try {
    const envStatus = getEnvironmentStatus();

    // 1. Load existing assets and run permitted FFmpeg extraction on worker if frames/audio are missing
    const { data: initialAssets } = await admin
      .from("video_assets")
      .select("*")
      .eq("video_id", video.id)
      .order("timestamp_ms", { ascending: true });

    let assets = initialAssets ?? [];
    const hasExtractedMedia = assets.some(
      (a) => a.asset_type === "frame" || a.asset_type === "audio",
    );

    if (!hasExtractedMedia) {
      try {
        const extractor = new FfmpegMediaExtractionProvider();
        const bundle = await extractor.extractContent(
          {
            videoId: video.id,
            platform: video.platform,
            platformVideoId: video.platform_video_id,
            canonicalUrl: video.canonical_url,
            accessMethod: video.access_method,
          },
          { frameIntervalSeconds: 3, includeSceneChanges: true },
        );

        const assetRowsToInsert: Array<{
          video_id: string;
          asset_type: "audio" | "frame";
          storage_bucket: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          sha256_hash: string;
          perceptual_hash: string | null;
          timestamp_ms: number | null;
          metadata: Json;
        }> = [];

        if (bundle.audio) {
          assetRowsToInsert.push({
            video_id: video.id,
            asset_type: "audio",
            storage_bucket: bundle.audio.storageBucket,
            storage_path: bundle.audio.storagePath,
            mime_type: bundle.audio.mimeType,
            byte_size: bundle.audio.byteSize,
            sha256_hash: bundle.audio.sha256Hash,
            perceptual_hash: null,
            timestamp_ms: null,
            metadata: bundle.metadataSnapshot as Json,
          });
        }

        for (const frame of bundle.frames) {
          assetRowsToInsert.push({
            video_id: video.id,
            asset_type: "frame",
            storage_bucket: frame.storageBucket,
            storage_path: frame.storagePath,
            mime_type: frame.mimeType,
            byte_size: frame.byteSize,
            sha256_hash: frame.sha256Hash,
            perceptual_hash: frame.perceptualHash,
            timestamp_ms: frame.timestampMs,
            metadata: {
              sceneChangeDetected: frame.sceneChangeDetected,
            } as Json,
          });
        }

        if (assetRowsToInsert.length > 0) {
          const { data: insertedAssets } = await admin
            .from("video_assets")
            .insert(assetRowsToInsert)
            .select("*");
          if (insertedAssets) {
            assets = [...assets, ...insertedAssets];
          }
        }

        // Check perceptual frame hashes against previously discovered videos for near-duplicate reposts
        const candidateHashes = bundle.frames
          .map((f) => f.perceptualHash)
          .filter((h): h is string => Boolean(h));

        if (!video.duplicate_of_video_id && candidateHashes.length > 0) {
          const dupMatch = await findPerceptualDuplicateVideo({
            videoId: video.id,
            targetId: target.id,
            candidateHashes,
          });
          if (dupMatch) {
            await admin
              .from("discovered_videos")
              .update({ duplicate_of_video_id: dupMatch.duplicateOfVideoId })
              .eq("id", video.id);
            logger.info("Perceptual frame duplicate detected", {
              videoId: video.id,
              duplicateOfVideoId: dupMatch.duplicateOfVideoId,
              matchedFrames: dupMatch.matchedFrames,
              bestDistance: dupMatch.bestDistance,
            });
          }
        }
      } catch (extractErr) {
        logger.debug("Permitted FFmpeg extraction skipped", {
          videoId: video.id,
          reason: extractErr instanceof Error ? extractErr.message : "unavailable",
        });
      }
    }

    // 2. Load or extract transcript (YouTube captions first, then Whisper on extracted audio)
    const { data: existingTranscript } = await admin
      .from("transcripts")
      .select("*")
      .eq("video_id", video.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let transcriptText = existingTranscript?.full_text ?? "";
    let transcriptSegments: TranscriptSegment[] = Array.isArray(
      existingTranscript?.segments,
    )
      ? (existingTranscript.segments as unknown as TranscriptSegment[])
      : [];

    if (!existingTranscript && video.platform === "youtube") {
      const captions = await fetchYouTubeCaptions(video.platform_video_id);
      if (captions) {
        const { error: transcriptErr } = await admin.from("transcripts").insert({
          video_id: video.id,
          provider: captions.provider,
          model_name: captions.modelName,
          language: captions.language,
          full_text: captions.fullText,
          segments: captions.segments as unknown as Json,
          confidence: captions.confidence,
        });
        if (transcriptErr) {
          logger.warn("Failed to persist extracted transcript", {
            videoId: video.id,
            error: transcriptErr.message,
          });
        }
        transcriptText = captions.fullText;
        transcriptSegments = captions.segments;
      }
    }

    const audioAsset = assets.find((a) => a.asset_type === "audio");
    if (!transcriptText && audioAsset && (envStatus.sarvamConfigured || envStatus.openaiConfigured)) {
      const transcribers = [
        ...(envStatus.sarvamConfigured ? [new SarvamTranscriptionProvider()] : []),
        ...(envStatus.openaiConfigured ? [new OpenAIWhisperTranscriptionProvider()] : []),
      ];

      for (const transcriber of transcribers) {
        try {
          const sttResult = await transcriber.transcribeAudio({
            videoId: video.id,
            audioStorageBucket: audioAsset.storage_bucket,
            audioStoragePath: audioAsset.storage_path,
            languageHint: video.language ?? undefined,
          });

          if (sttResult.fullText) {
            const { error: sttErr } = await admin.from("transcripts").insert({
              video_id: video.id,
              provider: sttResult.provider,
              model_name: sttResult.modelName,
              language: sttResult.language,
              full_text: sttResult.fullText,
              segments: sttResult.segments as unknown as Json,
              confidence: sttResult.confidence,
            });
            if (sttErr) {
              logger.warn("Failed to persist extracted audio transcript", {
                videoId: video.id,
                provider: sttResult.provider,
                error: sttErr.message,
              });
            }
            transcriptText = sttResult.fullText;
            transcriptSegments = sttResult.segments;
            break;
          }
        } catch (sttError) {
          logger.warn("Audio transcription provider failed; trying fallback if available", {
            videoId: video.id,
            provider: transcriber.name,
            error: sttError instanceof Error ? sttError.message : "unknown",
          });
        }
      }
    }

    // 3. Visual & OCR analysis (extracted frames, or official YouTube / Meta oEmbed thumbnail fallback)
    let visualAssets = assets.filter((a) => a.asset_type === "frame");
    if (visualAssets.length === 0) {
      const hasThumb = assets.some((a) => a.asset_type === "thumbnail");
      if (!hasThumb) {
        if (video.platform === "youtube") {
          await ensureYouTubeThumbnailAsset({
            videoId: video.id,
            platformVideoId: video.platform_video_id,
            rawMetadata: video.raw_metadata,
          });
        } else {
          const thumbMeta =
            video.raw_metadata && typeof video.raw_metadata === "object"
              ? (video.raw_metadata as { thumbnailUrl?: unknown })
              : null;
          if (typeof thumbMeta?.thumbnailUrl === "string" && thumbMeta.thumbnailUrl) {
            await ensureRemoteThumbnailAsset({
              videoId: video.id,
              thumbnailUrl: thumbMeta.thumbnailUrl,
            });
          }
        }
        const { data: refreshedAssets } = await admin
          .from("video_assets")
          .select("*")
          .eq("video_id", video.id)
          .order("timestamp_ms", { ascending: true });
        assets = refreshedAssets ?? assets;
      }
      visualAssets = assets.filter((a) => a.asset_type === "thumbnail");
    }

    const ocrEntries = assets
      .filter((a) => Boolean(a.ocr_text))
      .map((a) => ({
        timestampMs: a.timestamp_ms ?? 0,
        text: a.ocr_text ?? "",
      }));

    let visualSummary = "";
    let visionFindings: Array<{
      timestampMs: number;
      visualDescription: string;
      onScreenText: string[];
      containsManipulatedOrMemeContext: boolean;
      syntheticMediaSuspected: boolean;
      syntheticMediaSignals: string[];
    }> = [];

    const visionProvider = resolveConfiguredVisionProvider();
    if (visualAssets.length > 0 && visionProvider) {
      const visionResult = await visionProvider.analyzeFrames({
        videoId: video.id,
        title: video.title,
        frames: visualAssets.map((f) => ({
          timestampMs: f.timestamp_ms ?? 0,
          storageBucket: f.storage_bucket,
          storagePath: f.storage_path,
          mimeType: f.mime_type ?? "image/jpeg",
        })),
      });
      visualSummary = visionResult.overallVisualSummary;
      visionFindings = visionResult.frameFindings;

      // Persist newly discovered on-screen OCR text back onto video_assets rows
      for (const finding of visionFindings) {
        const joinedOcr = finding.onScreenText
          .map((t) => t.trim())
          .filter(Boolean)
          .join(" | ");
        if (!joinedOcr) continue;

        const matchingAsset = visualAssets.find(
          (a) => (a.timestamp_ms ?? 0) === finding.timestampMs,
        );
        if (matchingAsset && !matchingAsset.ocr_text) {
          await admin
            .from("video_assets")
            .update({ ocr_text: joinedOcr })
            .eq("id", matchingAsset.id);
        }
        ocrEntries.push({
          timestampMs: finding.timestampMs,
          text: joinedOcr,
        });
      }
    }

    await admin
      .from("discovered_videos")
      .update({ ingestion_status: "extracted" })
      .eq("id", video.id);

    await admin
      .from("discovered_videos")
      .update({ ingestion_status: "analyzing" })
      .eq("id", video.id);

    const rawMetaObj =
      video.raw_metadata && typeof video.raw_metadata === "object"
        ? (video.raw_metadata as { channelHandle?: string | null })
        : null;
    const officialMatch = matchOfficialChannel({
      channelId: video.channel_id,
      channelName: video.channel_name,
      channelHandle: rawMetaObj?.channelHandle ?? null,
    });
    const descriptionForClassifier = officialMatch
      ? `[VERIFIED OFFICIAL TARGET CHANNEL: ${officialMatch.channelCode} (${officialMatch.channelType}, ${officialMatch.language})]\n${video.description}`
      : video.description;

    // 3. Classify and resolve target identity (Sarvam -> OpenAI -> Gemini fallback)
    const classification = await classifyWithFallback({
      videoId: video.id,
      canonicalUrl: video.canonical_url,
      title: video.title,
      description: descriptionForClassifier,
      channelName: video.channel_name,
      transcriptText,
      transcriptSegments,
      ocrTextEntries: ocrEntries,
      visualSummary,
      visionFindings,
      target: {
        id: target.id,
        slug: target.slug,
        primaryName: target.primary_name,
        aliases: target.aliases,
        contextKeywords: target.context_keywords,
        exclusionKeywords: target.exclusion_keywords,
        disambiguationNotes: target.disambiguation_notes,
      },
    });

    // Guardrail: verified official Acharya Prashant channels cannot be third-party trolls/attacks
    const adverseSet = new Set<string>(ADVERSE_CATEGORIES);
    if (officialMatch && adverseSet.has(classification.output.category)) {
      classification.output.isAboutTarget = true;
      classification.output.category = "POSITIVE";
      classification.output.categoryConfidence = Math.max(
        classification.output.categoryConfidence,
        0.92,
      );
      classification.output.reasoning = `${classification.output.reasoning} [Verified official channel (${officialMatch.channelCode}) override: not adverse third-party content.]`;
    }

    // Guardrail: MEME/TROLL require adversarial intent. A model that returns a
    // mockery category with a NEUTRAL/SUPPORTIVE stance is contradicting itself;
    // resolve toward the non-adverse reading so harmless meme-format or fan
    // edits are not surfaced as defamation.
    const harmGate = applyStanceHarmGate({
      category: classification.output.category,
      targetStance: classification.output.targetStance,
    });
    if (harmGate.applied) {
      classification.output.category = harmGate.category;
      classification.output.reasoning = `${classification.output.reasoning} [${harmGate.reason}]`;
    }

    // Guardrail: metadata-only evidence. When neither a speech transcript nor any
    // extracted video frames exist, we never saw the actual content, so an adverse
    // label would rest on the title/description/thumbnail alone (e.g. clickbait over
    // unrelated footage). Downgrade to UNCERTAIN so a human reviews it.
    const lowEvidenceGate = applyLowEvidenceGate({
      category: classification.output.category,
      hasTranscript: transcriptText.trim().length > 0,
      hasFrames: assets.some((a) => a.asset_type === "frame"),
    });
    if (lowEvidenceGate.applied) {
      classification.output.category = lowEvidenceGate.category;
      classification.output.categoryConfidence = Math.min(
        classification.output.categoryConfidence,
        0.5,
      );
      classification.output.reasoning = `${classification.output.reasoning} [${lowEvidenceGate.reason}]`;
    }

    // 4. Generate semantic embedding if supported
    let embeddingLiteral: string | null = null;
    try {
      const embeddingProvider = resolveEmbeddingProvider();
      const embeddingText = [
        video.title,
        classification.output.summary,
        visualSummary,
        ocrEntries.map((o) => o.text).join(" "),
        transcriptText.slice(0, 2000),
      ]
        .filter(Boolean)
        .join("\n\n");

      if (embeddingText && embeddingProvider) {
        const embedding = await embeddingProvider.generateEmbedding(embeddingText);
        if (embedding.vector.length === 1536) {
          embeddingLiteral = `[${embedding.vector.join(",")}]`;
        }
      }
    } catch (embedErr) {
      logger.warn("Embedding generation skipped", {
        videoId: video.id,
        error: embedErr instanceof Error ? embedErr.message : "unknown",
      });
    }

    // 5. Persist analysis, claims, and evidence
    const { data: analysisRow, error: analysisError } = await admin
      .from("analyses")
      .insert({
        video_id: video.id,
        target_id: target.id,
        is_about_target: classification.output.isAboutTarget,
        identity_confidence: classification.output.identityConfidence,
        identity_signals: classification.output.identitySignals as unknown as Json,
        category: classification.output.category,
        category_confidence: classification.output.categoryConfidence,
        summary: classification.output.summary,
        reasoning: classification.output.reasoning,
        is_ai_generated: classification.output.isAiGenerated,
        ai_likelihood: classification.output.aiLikelihood,
        manipulation_type: classification.output.manipulationType,
        manipulation_evidence: classification.output.manipulationEvidence as unknown as Json,
        model_provider: classification.provider,
        model_name: classification.modelName,
        prompt_version: classification.promptVersion,
        raw_output: classification.rawOutput as Json,
        embedding: embeddingLiteral,
      })
      .select("id")
      .single();

    if (analysisError || !analysisRow) {
      throw new Error(analysisError?.message ?? "Failed to persist analysis row.");
    }

    // Persist claims & evidence as one logical bundle. Supabase JS cannot wrap
    // these in a single transaction, so we compensate at the app level: if any
    // child insert fails we delete the parent analysis row (its claims/evidence
    // cascade) and surface the failure instead of leaving partial records.
    let claimsCreated = 0;
    let evidenceCreated = 0;
    let persistError: string | null = null;

    for (const claim of classification.output.claims) {
      const { error: claimErr } = await admin.from("claims").insert({
        analysis_id: analysisRow.id,
        video_id: video.id,
        target_id: target.id,
        claim_text: claim.claimText,
        verification_status: claim.verificationStatus,
        supporting_evidence: claim.supportingEvidence,
        contradicting_evidence: claim.contradictingEvidence,
        unknowns: claim.unknowns,
        confidence: claim.confidence,
      });
      if (claimErr) {
        persistError = `Failed to persist claim: ${claimErr.message}`;
        break;
      }
      claimsCreated += 1;
    }

    if (!persistError) {
      for (const ev of classification.output.evidence) {
        const { error: evErr } = await admin.from("evidence").insert({
          analysis_id: analysisRow.id,
          video_id: video.id,
          evidence_type: ev.evidenceType,
          excerpt: ev.excerpt,
          timestamp_start_ms: ev.timestampStartMs,
          timestamp_end_ms: ev.timestampEndMs,
          source_url: ev.sourceUrl ?? video.canonical_url,
          confidence: ev.confidence,
        });
        if (evErr) {
          persistError = `Failed to persist evidence: ${evErr.message}`;
          break;
        }
        evidenceCreated += 1;
      }
    }

    if (persistError) {
      const { error: rollbackError } = await admin
        .from("analyses")
        .delete()
        .eq("id", analysisRow.id);
      logger.warn("Rolled back partial analysis bundle", {
        videoId: video.id,
        analysisId: analysisRow.id,
        rollbackFailed: Boolean(rollbackError),
      });
      throw new Error(persistError);
    }

    await admin
      .from("discovered_videos")
      .update({ ingestion_status: "analyzed", last_error: null })
      .eq("id", video.id);

    logger.info("Video analysis completed", {
      videoId: video.id,
      analysisId: analysisRow.id,
      isAboutTarget: classification.output.isAboutTarget,
      category: classification.output.category,
    });

    return {
      videoId: video.id,
      analysisId: analysisRow.id,
      isAboutTarget: classification.output.isAboutTarget,
      category: classification.output.category,
      categoryConfidence: classification.output.categoryConfidence,
      claimsCreated,
      evidenceCreated,
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Analysis failed";
    await admin
      .from("discovered_videos")
      .update({
        ingestion_status: "failed",
        retry_count: (video.retry_count ?? 0) + 1,
        last_error: errorMessage,
      })
      .eq("id", video.id);
    throw error;
  }
}

export async function recoverStaleAnalysisJobs(
  targetId: string,
  staleAfterMinutes = 15,
  maxRetries = 3,
): Promise<number> {
  const admin = createAdminSupabaseClient();
  const cutoffIso = new Date(
    Date.now() - Math.max(staleAfterMinutes, 5) * 60 * 1000,
  ).toISOString();

  const { data: staleRows, error } = await admin
    .from("discovered_videos")
    .select("id, retry_count")
    .eq("target_id", targetId)
    .in("ingestion_status", ["extracting", "analyzing"])
    .lt("updated_at", cutoffIso);

  if (error || !staleRows || staleRows.length === 0) {
    return 0;
  }

  let recovered = 0;
  for (const row of staleRows) {
    const nextRetry = (row.retry_count ?? 0) + 1;
    const message =
      nextRetry >= maxRetries
        ? "Max retries exceeded after stale in-progress job recovery."
        : "Recovered stale in-progress analysis job for retry.";

    const { error: updateError } = await admin
      .from("discovered_videos")
      .update({
        ingestion_status: "failed",
        retry_count: nextRetry,
        last_error: message,
      })
      .eq("id", row.id);

    if (!updateError) {
      recovered += 1;
    }
  }

  if (recovered > 0) {
    logger.warn("Recovered stale in-progress analysis jobs", {
      targetId,
      recovered,
      staleAfterMinutes,
    });
  }

  return recovered;
}

export async function analyzePendingVideosForTarget(options: {
  targetId: string;
  limit?: number;
  maxRetries?: number;
  staleAfterMinutes?: number;
  reverifyOutdatedTrolls?: boolean;
}): Promise<{
  processed: number;
  succeeded: number;
  skippedDuplicates: number;
  recoveredStale: number;
  newlyFlaggedAdverse: Array<{
    videoId: string;
    category: string;
    title: string;
    canonicalUrl: string;
    summary: string;
  }>;
  failed: Array<{ videoId: string; error: string }>;
}> {
  const admin = createAdminSupabaseClient();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const maxRetries = Math.min(Math.max(options.maxRetries ?? 3, 1), 10);

  const recoveredStale = await recoverStaleAnalysisJobs(
    options.targetId,
    options.staleAfterMinutes ?? 15,
    maxRetries,
  );

  let pending: Array<{
    id: string;
    title: string;
    canonical_url: string;
    duplicate_of_video_id: string | null;
    channel_id: string | null;
    channel_name: string | null;
    raw_metadata: Json;
  }> = [];

  if (options.reverifyOutdatedTrolls) {
    const { data: trollAnalyses, error: trollErr } = await admin
      .from("analyses")
      .select("video_id, category, prompt_version, created_at")
      .eq("target_id", options.targetId)
      .order("created_at", { ascending: false })
      .limit(500);

    if (trollErr) {
      throw new Error(trollErr.message);
    }

    const latestByVideo = new Map<
      string,
      { category: string; prompt_version: string }
    >();
    for (const row of trollAnalyses ?? []) {
      if (!latestByVideo.has(row.video_id)) {
        latestByVideo.set(row.video_id, {
          category: row.category,
          prompt_version: row.prompt_version,
        });
      }
    }

    const outdatedTrollIds = Array.from(latestByVideo.entries())
      .filter(
        ([, val]) =>
          val.category === "TROLL" &&
          val.prompt_version !== CLASSIFICATION_PROMPT_VERSION,
      )
      .map(([videoId]) => videoId)
      .slice(0, limit);

    if (outdatedTrollIds.length > 0) {
      const { data: videoRows, error: vidErr } = await admin
        .from("discovered_videos")
        .select(
          "id, title, canonical_url, duplicate_of_video_id, channel_id, channel_name, raw_metadata",
        )
        .in("id", outdatedTrollIds);
      if (vidErr) {
        throw new Error(vidErr.message);
      }
      pending = videoRows ?? [];
    }
  } else {
    const { data, error } = await admin
      .from("discovered_videos")
      .select(
        "id, title, canonical_url, duplicate_of_video_id, channel_id, channel_name, raw_metadata",
      )
      .eq("target_id", options.targetId)
      .in("ingestion_status", ["discovered", "failed"])
      .lt("retry_count", maxRetries)
      .order("discovered_at", { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(error.message);
    }
    pending = data ?? [];
  }

  let succeeded = 0;
  let skippedDuplicates = 0;
  const newlyFlaggedAdverse: Array<{
    videoId: string;
    category: string;
    title: string;
    canonicalUrl: string;
    summary: string;
  }> = [];
  const failed: Array<{ videoId: string; error: string }> = [];

  const adverseCategories = new Set([
    "MEME",
    "TROLL",
    "PERSONAL_ATTACK",
    "NEGATIVE_COMMENTARY",
    "ALLEGATION",
    "MISLEADING_CONTEXT",
  ]);

  for (const row of pending ?? []) {
    const rawMeta =
      row.raw_metadata && typeof row.raw_metadata === "object"
        ? (row.raw_metadata as { channelHandle?: string | null })
        : null;
    const isOfficial = matchOfficialChannel({
      channelId: row.channel_id,
      channelName: row.channel_name,
      channelHandle: rawMeta?.channelHandle ?? null,
    });

    if (row.duplicate_of_video_id || isOfficial) {
      await admin
        .from("discovered_videos")
        .update({ ingestion_status: "skipped", last_error: null })
        .eq("id", row.id);
      skippedDuplicates += 1;
      continue;
    }

    try {
      const result = await analyzeDiscoveredVideo(row.id);
      succeeded += 1;

      if (result.isAboutTarget && adverseCategories.has(result.category)) {
        const { data: analysisRow } = await admin
          .from("analyses")
          .select("summary")
          .eq("id", result.analysisId)
          .maybeSingle();

        newlyFlaggedAdverse.push({
          videoId: row.id,
          category: result.category,
          title: row.title,
          canonicalUrl: row.canonical_url,
          summary: analysisRow?.summary ?? "",
        });
      }
    } catch (err) {
      failed.push({
        videoId: row.id,
        error: err instanceof Error ? err.message : "Analysis failed",
      });
    }
  }

  return {
    processed: (pending ?? []).length,
    succeeded,
    skippedDuplicates,
    recoveredStale,
    newlyFlaggedAdverse,
    failed,
  };
}

