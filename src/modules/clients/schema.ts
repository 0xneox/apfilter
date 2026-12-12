import { z } from "zod";
import { SEARCH_CATEGORIES } from "@/modules/search/schema";

/** Categories a client can be scanned for (CS-1) — same taxonomy as searches. */
export const CLIENT_CATEGORIES = SEARCH_CATEGORIES;
export type ClientCategory = (typeof CLIENT_CATEGORIES)[number];

/** Platforms a client can enable for scanning (CS-1). */
export const CLIENT_PLATFORMS = ["youtube", "instagram", "facebook"] as const;
export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number];

export const CLIENT_STATUSES = ["active", "paused", "archived"] as const;
export type ClientStatusValue = (typeof CLIENT_STATUSES)[number];

/** A protected entity is a person or a brand (CS-4). */
export const ENTITY_TYPES = ["person", "brand"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

const slug = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes");

/** platform -> list of handles/accounts (CS-4). */
const platformMap = z.record(z.array(z.string().trim().min(1))).default({});

/** CS-1: admin creates a client with categories, platforms, languages and
 *  retention; CS-3: per-client quotas. */
export const createClientSchema = z.object({
  name: z.string().trim().min(1, "Name the client").max(200),
  slug: slug.optional(),
  categories: z.array(z.enum(CLIENT_CATEGORIES)).min(1, "Enable at least one category").default(["defamation"]),
  platforms: z
    .array(z.enum(CLIENT_PLATFORMS))
    .min(1, "Enable at least one platform")
    .default(["youtube", "instagram", "facebook"]),
  languages: z.array(z.string().trim().min(1)).min(1, "Enable at least one language").default(["en"]),
  retentionDays: z.number().int().positive().nullable().default(null),
  maxSearches: z.number().int().positive().nullable().default(null),
  maxScansPerDay: z.number().int().positive().nullable().default(null),
  monthlySpendCapCents: z.number().int().nonnegative().nullable().default(null),
});

export type CreateClientInput = z.infer<typeof createClientSchema>;

/** CS-1/CS-3: partial client update, including status changes. */
export const updateClientSchema = createClientSchema
  .partial()
  .extend({ status: z.enum(CLIENT_STATUSES).optional() });

export type UpdateClientInput = z.infer<typeof updateClientSchema>;

/** CS-2: assign an analyst (staff user) to a client. */
export const assignAnalystSchema = z.object({
  clientId: z.string().uuid(),
  userId: z.string().uuid(),
});

export type AssignAnalystInput = z.infer<typeof assignAnalystSchema>;

/** CS-4: a protected person/brand with official handles, accounts and logo. */
export const createProtectedEntitySchema = z.object({
  clientId: z.string().uuid(),
  name: z.string().trim().min(1, "Name the protected entity").max(200),
  entityType: z.enum(ENTITY_TYPES).default("person"),
  aliases: z.array(z.string().trim().min(1)).default([]),
  handles: platformMap,
  officialAccounts: platformMap,
  logoUrl: z.string().url().nullable().default(null),
  avatarUrl: z.string().url().nullable().default(null),
  isPrimary: z.boolean().default(false),
});

export type CreateProtectedEntityInput = z.infer<typeof createProtectedEntitySchema>;

export const updateProtectedEntitySchema = createProtectedEntitySchema
  .omit({ clientId: true })
  .partial();

export type UpdateProtectedEntityInput = z.infer<typeof updateProtectedEntitySchema>;
