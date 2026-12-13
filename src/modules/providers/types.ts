import { z } from "zod";

export const SourcePlatformSchema = z.enum(["youtube", "instagram", "facebook", "manual"]);
export type SourcePlatform = z.infer<typeof SourcePlatformSchema>;

export const AccessMethodSchema = z.enum([
  "youtube_data_api",
  "meta_permitted_api",
  "manual_url_submission",
  "tracker_import",
]);
export type AccessMethod = z.infer<typeof AccessMethodSchema>;

export const ContentCategorySchema = z.enum([
  "MEME",
  "TROLL",
  "PERSONAL_ATTACK",
  "NEGATIVE_COMMENTARY",
  "ALLEGATION",
  "MISLEADING_CONTEXT",
  "NEUTRAL",
  "POSITIVE",
  "UNCERTAIN",
]);
export type ContentCategory = z.infer<typeof ContentCategorySchema>;

export const TargetStanceSchema = z.enum([
  "ADVERSARIAL",
  "CRITICAL",
  "NEUTRAL",
  "SUPPORTIVE",
]);
export type TargetStance = z.infer<typeof TargetStanceSchema>;

export const ClaimVerificationStatusSchema = z.enum([
  "UNVERIFIED",
  "SUPPORTED",
  "CONTRADICTED",
  "MIXED",
  "INSUFFICIENT_EVIDENCE",
]);
export type ClaimVerificationStatus = z.infer<typeof ClaimVerificationStatusSchema>;

export const EvidenceTypeSchema = z.enum([
  "TRANSCRIPT_EXCERPT",
  "OCR_TEXT",
  "FRAME_CAPTURE",
  "METADATA_MATCH",
  "CAPTION_EXCERPT",
]);
export type EvidenceType = z.infer<typeof EvidenceTypeSchema>;

export interface ProviderHealth {
  providerName: string;
  configured: boolean;
  ready: boolean;
  details?: string;
}

export interface TargetContextInput {
  id: string;
  slug: string;
  primaryName: string;
  aliases: string[];
  officialAccounts?: string[];
  contextKeywords: string[];
  exclusionKeywords: string[];
  disambiguationNotes: string;
}

function normalizeUpperToken(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toUpperCase().replaceAll(/[\s-]+/g, "_")
    : "";
}

function normalizeEvidenceType(value: unknown): unknown {
  const token = normalizeUpperToken(value);
  if (!token) return value;

  switch (token) {
    case "TRANSCRIPT_EXCERPT":
    case "TRANSCRIPT":
    case "SPEECH":
    case "SPEECH_EXCERPT":
    case "SPEECH_MENTION":
    case "AUDIO_TRANSCRIPT":
      return "TRANSCRIPT_EXCERPT";
    case "OCR_TEXT":
    case "OCR":
    case "ON_SCREEN_TEXT":
    case "ONSCREEN_TEXT":
    case "SCREEN_TEXT":
    case "TEXT_OVERLAY":
      return "OCR_TEXT";
    case "FRAME_CAPTURE":
    case "FRAME":
    case "VIDEO_FRAME":
    case "VISUAL_FRAME":
    case "SCREENSHOT":
    case "THUMBNAIL":
      return "FRAME_CAPTURE";
    case "METADATA_MATCH":
    case "METADATA":
    case "TITLE":
    case "TITLE_MATCH":
    case "CHANNEL_NAME":
    case "ALIAS_MATCH":
    case "URL_MATCH":
      return "METADATA_MATCH";
    case "CAPTION_EXCERPT":
    case "CAPTION":
    case "TITLE_OR_CAPTION":
    case "DESCRIPTION":
    case "DESCRIPTION_EXCERPT":
    case "CONTEXTUAL_REFERENCE":
      return "CAPTION_EXCERPT";
    default:
      return "METADATA_MATCH";
  }
}

function normalizeSignalType(value: unknown): unknown {
  const token = normalizeUpperToken(value).toLowerCase();
  if (!token) return value;

  switch (token) {
    case "speech_mention":
    case "speech":
    case "transcript":
    case "transcript_excerpt":
    case "audio_transcript":
      return "speech_mention";
    case "on_screen_text":
    case "onscreen_text":
    case "ocr":
    case "ocr_text":
    case "frame_capture":
    case "visual_frame":
    case "screen_text":
      return "on_screen_text";
    case "title_or_caption":
    case "title":
    case "caption":
    case "caption_excerpt":
    case "description":
    case "description_excerpt":
    case "metadata_match":
    case "metadata":
    case "channel_name":
      return "title_or_caption";
    case "contextual_reference":
    case "context":
      return "contextual_reference";
    case "alias_match":
    case "alias":
    case "handle":
    case "domain":
      return "alias_match";
    default:
      return "contextual_reference";
  }
}

function normalizeTargetStance(value: unknown): unknown {
  const token = normalizeUpperToken(value);
  switch (token) {
    case "ADVERSARIAL":
    case "ADVERSARIAL_ATTACK":
    case "ATTACK":
    case "ATTACKING":
    case "MOCKING":
    case "MOCKERY":
    case "HOSTILE":
    case "DEFAMATORY":
    case "DERISIVE":
      return "ADVERSARIAL";
    case "CRITICAL":
    case "CRITICISM":
    case "OPPOSED":
    case "SKEPTICAL":
      return "CRITICAL";
    case "SUPPORTIVE":
    case "POSITIVE":
    case "APPRECIATIVE":
    case "ENDORSING":
      return "SUPPORTIVE";
    case "NEUTRAL":
    case "INFORMATIONAL":
    case "UNRELATED":
    default:
      return "NEUTRAL";
  }
}

function normalizeVerificationStatus(value: unknown): unknown {
  const token = normalizeUpperToken(value);
  if (!token) return "UNVERIFIED";
  return token;
}

function normalizeNullableTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function normalizeConfidence(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0.5;
  return Math.min(1, Math.max(0, num));
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const token = value.trim().toLowerCase();
    if (["true", "yes", "y", "1"].includes(token)) return true;
  }
  return false;
}

function normalizeAiLikelihood(value: unknown): unknown {
  const token = normalizeUpperToken(value).toLowerCase();
  switch (token) {
    case "":
    case "none":
    case "no":
    case "false":
    case "unlikely":
    case "not_ai":
      return "none";
    case "possible":
    case "maybe":
    case "suspect":
    case "suspected":
    case "unclear":
      return "possible";
    case "likely":
    case "probable":
    case "probably":
    case "high":
      return "likely";
    case "confirmed":
    case "certain":
    case "definite":
    case "definitely":
      return "confirmed";
    default:
      return "none";
  }
}

function normalizeManipulationType(value: unknown): unknown {
  const token = normalizeUpperToken(value).toLowerCase();
  switch (token) {
    case "deepfake_face_swap":
    case "deepfake":
    case "face_swap":
    case "faceswap":
      return "deepfake_face_swap";
    case "ai_voiceover":
    case "ai_voice_over":
    case "ai_voice":
    case "tts_voiceover":
    case "synthetic_voiceover":
    case "synthetic_voice":
      return "ai_voiceover";
    case "voice_clone":
    case "voice_cloning":
    case "cloned_voice":
      return "voice_clone";
    case "ai_generated_scene":
    case "ai_scene":
    case "ai_generated_video":
    case "text_to_video":
    case "generated_scene":
      return "ai_generated_scene";
    case "spliced_edit":
    case "splice":
    case "spliced":
    case "out_of_context_edit":
    case "deceptive_edit":
      return "spliced_edit";
    case "caption_meme_edit":
    case "caption_edit":
    case "meme_edit":
    case "text_overlay_edit":
      return "caption_meme_edit";
    case "":
    case "none":
    case "no":
    case "false":
    case "not_applicable":
    case "na":
      return "none";
    default:
      return "none";
  }
}

function normalizeManipulationSignal(value: unknown): unknown {
  const token = normalizeUpperToken(value).toLowerCase();
  switch (token) {
    case "voice_mismatch":
    case "audio_mismatch":
    case "voice":
    case "audio":
      return "voice_mismatch";
    case "lip_sync":
    case "lipsync":
    case "lip_sync_mismatch":
      return "lip_sync_mismatch";
    case "metadata":
    case "metadata_signal":
    case "upload_metadata":
      return "metadata";
    case "render_artifact":
    case "ai_artifact":
    case "generation_artifact":
      return "render_artifact";
    case "visual_artifact":
    case "visual":
    case "frame_artifact":
    default:
      return "visual_artifact";
  }
}

export const IdentitySignalSchema = z.object({
  signalType: z.preprocess(
    normalizeSignalType,
    z.enum([
      "speech_mention",
      "on_screen_text",
      "title_or_caption",
      "contextual_reference",
      "alias_match",
    ]),
  ),
  excerpt: z.string().min(1),
  timestampMs: z.preprocess(
    normalizeNullableTimestampMs,
    z.number().int().nonnegative().nullable().default(null),
  ),
  confidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
});
export type IdentitySignal = z.infer<typeof IdentitySignalSchema>;

export const ExtractedClaimSchema = z.object({
  claimText: z.string().min(1),
  verificationStatus: z.preprocess(
    normalizeVerificationStatus,
    ClaimVerificationStatusSchema.default("UNVERIFIED"),
  ),
  supportingEvidence: z.string().default(""),
  contradictingEvidence: z.string().default(""),
  unknowns: z.string().default(""),
  confidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
});
export type ExtractedClaim = z.infer<typeof ExtractedClaimSchema>;

export const EvidenceReferenceSchema = z.object({
  evidenceType: z.preprocess(normalizeEvidenceType, EvidenceTypeSchema),
  excerpt: z.string().min(1),
  timestampStartMs: z.preprocess(
    normalizeNullableTimestampMs,
    z.number().int().nonnegative().nullable().default(null),
  ),
  timestampEndMs: z.preprocess(
    normalizeNullableTimestampMs,
    z.number().int().nonnegative().nullable().default(null),
  ),
  sourceUrl: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().url().nullable().optional(),
  ),
  confidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
});
export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const AiLikelihoodSchema = z.enum(["none", "possible", "likely", "confirmed"]);
export type AiLikelihood = z.infer<typeof AiLikelihoodSchema>;

export const ManipulationTypeSchema = z.enum([
  "deepfake_face_swap",
  "ai_voiceover",
  "voice_clone",
  "ai_generated_scene",
  "spliced_edit",
  "caption_meme_edit",
  "none",
]);
export type ManipulationType = z.infer<typeof ManipulationTypeSchema>;

export const ManipulationSignalTypeSchema = z.enum([
  "visual_artifact",
  "voice_mismatch",
  "lip_sync_mismatch",
  "metadata",
  "render_artifact",
]);
export type ManipulationSignalType = z.infer<typeof ManipulationSignalTypeSchema>;

export const ManipulationEvidenceSchema = z.object({
  signalType: z.preprocess(normalizeManipulationSignal, ManipulationSignalTypeSchema),
  excerpt: z.string().default(""),
  confidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
});
export type ManipulationEvidence = z.infer<typeof ManipulationEvidenceSchema>;

export const StructuredClassificationOutputSchema = z.object({
  isAboutTarget: z.boolean(),
  identityConfidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
  identitySignals: z.array(IdentitySignalSchema).default([]),
  category: z.preprocess(normalizeUpperToken, ContentCategorySchema),
  categoryConfidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
  targetStance: z.preprocess(
    normalizeTargetStance,
    TargetStanceSchema.default("NEUTRAL"),
  ),
  summary: z.string().min(1),
  reasoning: z.string().min(1),
  isAiGenerated: z.preprocess(normalizeBoolean, z.boolean().default(false)),
  aiLikelihood: z.preprocess(normalizeAiLikelihood, AiLikelihoodSchema.default("none")),
  manipulationType: z.preprocess(
    normalizeManipulationType,
    ManipulationTypeSchema.default("none"),
  ),
  manipulationEvidence: z.array(ManipulationEvidenceSchema).default([]),
  claims: z.array(ExtractedClaimSchema).default([]),
  evidence: z.array(EvidenceReferenceSchema).default([]),
});
export type StructuredClassificationOutput = z.infer<
  typeof StructuredClassificationOutputSchema
>;

