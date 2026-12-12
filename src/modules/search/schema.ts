import { z } from "zod";
import { parseBooleanQuery } from "@/modules/search/boolean-query";

/** The three Phase-1 categories a search can belong to (SC-1). */
export const SEARCH_CATEGORIES = ["defamation", "piracy", "impersonation"] as const;
export type SearchCategory = (typeof SEARCH_CATEGORIES)[number];

/** Schedule options: manual, or a fixed interval (SC-6). */
export const SEARCH_SCHEDULES = ["manual", "daily", "weekly"] as const;
export type SearchSchedule = (typeof SEARCH_SCHEDULES)[number];

export const SEARCH_STATUSES = ["draft", "active", "paused", "archived"] as const;
export type SearchStatus = (typeof SEARCH_STATUSES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** Keywords must be a well-formed boolean expression (SC-2). */
export const keywordsSchema = z
  .string()
  .trim()
  .min(1, "Add at least one keyword")
  .refine((value) => parseBooleanQuery(value).ok, {
    message: "Invalid keyword expression",
  });

const stringList = z.array(z.string().trim().min(1));

export const createSearchSchema = z
  .object({
    clientId: z.string().uuid(),
    ownerId: z.string().uuid().nullable().default(null),
    category: z.enum(SEARCH_CATEGORIES),
    name: z.string().trim().min(1, "Name the search").max(200),
    keywords: keywordsSchema,
    approvedVariants: z.record(z.array(z.string().trim().min(1))).default({}),
    exclusionKeywords: stringList.default([]),
    exclusionAccounts: stringList.default([]),
    exclusionDomains: stringList.default([]),
    platforms: stringList.min(1, "Choose at least one platform"),
    languages: stringList.min(1, "Choose at least one language"),
    schedule: z.enum(SEARCH_SCHEDULES).default("manual"),
    intervalHours: z.number().int().positive().max(24 * 30).nullable().default(null),
    backSearchFrom: isoDate.nullable().default(null),
    backSearchTo: isoDate.nullable().default(null),
    confidenceThreshold: z.number().min(0).max(1).default(0.5),
    linkedEntityIds: z.array(z.string().uuid()).default([]),
  })
  .superRefine((value, ctx) => {
    if (value.schedule !== "manual" && (value.intervalHours ?? 0) <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["intervalHours"],
        message: "A scheduled search needs an interval in hours",
      });
    }
    if (value.backSearchFrom && value.backSearchTo && value.backSearchFrom > value.backSearchTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["backSearchTo"],
        message: "Back-search end must be on or after the start",
      });
    }
  });

export type CreateSearchInput = z.infer<typeof createSearchSchema>;

export const updateSearchSchema = z.object({
  ownerId: z.string().uuid().nullable().optional(),
  category: z.enum(SEARCH_CATEGORIES).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  keywords: keywordsSchema.optional(),
  approvedVariants: z.record(z.array(z.string().trim().min(1))).optional(),
  exclusionKeywords: stringList.optional(),
  exclusionAccounts: stringList.optional(),
  exclusionDomains: stringList.optional(),
  platforms: stringList.min(1).optional(),
  languages: stringList.min(1).optional(),
  schedule: z.enum(SEARCH_SCHEDULES).optional(),
  intervalHours: z.number().int().positive().max(24 * 30).nullable().optional(),
  backSearchFrom: isoDate.nullable().optional(),
  backSearchTo: isoDate.nullable().optional(),
  confidenceThreshold: z.number().min(0).max(1).optional(),
  linkedEntityIds: z.array(z.string().uuid()).optional(),
  status: z.enum(SEARCH_STATUSES).optional(),
});

export type UpdateSearchInput = z.infer<typeof updateSearchSchema>;
