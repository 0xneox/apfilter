import { z } from "zod";
import { SourcePlatformSchema } from "@/modules/providers/types";

export const TargetProfileSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1).max(100),
  primaryName: z.string().min(1).max(200),
  aliases: z.array(z.string().min(1)).default([]),
  contextKeywords: z.array(z.string().min(1)).default([]),
  exclusionKeywords: z.array(z.string().min(1)).default([]),
  disambiguationNotes: z.string().default(""),
  isActive: z.boolean().default(true),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type TargetProfile = z.infer<typeof TargetProfileSchema>;

export const UpdateTargetProfileSchema = z.object({
  primaryName: z.string().trim().min(2, "Primary name must be at least 2 characters").max(200),
  aliases: z.array(z.string().trim().min(1)).max(30),
  contextKeywords: z.array(z.string().trim().min(1)).max(50),
  exclusionKeywords: z.array(z.string().trim().min(1)).max(50),
  disambiguationNotes: z.string().trim().max(2000),
  isActive: z.boolean().optional(),
});
export type UpdateTargetProfileInput = z.infer<typeof UpdateTargetProfileSchema>;

export const SearchQueryConfigSchema = z.object({
  id: z.string().uuid(),
  targetId: z.string().uuid(),
  platform: SourcePlatformSchema,
  queryText: z.string().min(1).max(300),
  includeShorts: z.boolean().default(true),
  isEnabled: z.boolean().default(true),
  priority: z.number().int().min(1).max(10000).default(100),
  lastRunAt: z.string().nullable().default(null),
});
export type SearchQueryConfig = z.infer<typeof SearchQueryConfigSchema>;

export const CreateSearchQuerySchema = z.object({
  targetId: z.string().uuid(),
  platform: SourcePlatformSchema.default("youtube"),
  queryText: z.string().trim().min(2, "Query text is required").max(300),
  includeShorts: z.boolean().default(true),
  isEnabled: z.boolean().default(true),
  priority: z.number().int().min(1).max(10000).default(50),
});
export type CreateSearchQueryInput = z.infer<typeof CreateSearchQuerySchema>;

export const ToggleSearchQuerySchema = z.object({
  isEnabled: z.boolean(),
});

