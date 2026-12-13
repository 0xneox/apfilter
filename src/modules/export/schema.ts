import { z } from "zod";
import { ContentCategorySchema, SourcePlatformSchema } from "@/modules/providers/types";

export const EXPORT_COLUMN_KEYS = [
  "videoId",
  "platform",
  "platformVideoId",
  "category",
  "severityTier",
  "isAboutTarget",
  "identityConfidence",
  "categoryConfidence",
  "title",
  "channelName",
  "originalUrl",
  "accessMethod",
  "ingestionStatus",
  "liveStatus",
  "publishedAt",
  "views",
  "comments",
  "channelCountry",
  "discoveredAt",
  "matchConfidence",
  "aiSummary",
  "reasoning",
  "evidenceSummary",
  "claimsSummary",
  "latestReviewDecision",
  "decisionMaker",
  "decisionAt",
  "accountLink",
  "evidencePackLink",
  "screenshotStatus",
  "evidenceHashes",
  "aiDetection",
] as const;

export const ExportColumnSchema = z.enum(EXPORT_COLUMN_KEYS);

export const ExportFiltersSchema = z.object({
  searchId: z.string().uuid().nullable().optional(),
  platform: SourcePlatformSchema.optional(),
  category: ContentCategorySchema.or(z.literal("UNANALYZED")).optional(),
  minConfidence: z.number().min(0).max(1).optional(),
  maxConfidence: z.number().min(0).max(1).optional(),
}).strict().superRefine((filters, context) => {
  if (
    filters.minConfidence !== undefined
    && filters.maxConfidence !== undefined
    && filters.minConfidence > filters.maxConfidence
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["maxConfidence"],
      message: "maxConfidence must be greater than or equal to minConfidence",
    });
  }
});

export type ExportFilters = z.infer<typeof ExportFiltersSchema>;
