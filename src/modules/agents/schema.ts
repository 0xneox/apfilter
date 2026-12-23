import { z } from "zod";
import { parseBooleanQuery } from "@/modules/search/boolean-query";
import {
  SEARCH_CATEGORIES,
  SEARCH_SCHEDULES,
  SEARCH_STATUSES,
} from "@/modules/search/schema";

export const AGENT_PLATFORMS = ["youtube", "instagram"] as const;

const nameItemSchema = z
  .string()
  .trim()
  .min(1, "Name cannot be empty")
  .max(120, "Name is too long");

export const CreateAgentSchema = z.object({
  clientId: z.string().uuid().optional(),
  name: z.string().trim().max(200).optional(),
  monitoredNames: z
    .array(nameItemSchema)
    .min(1, "Add at least one person or brand name to monitor")
    .max(25, "Too many names in one agent"),
  category: z.enum(SEARCH_CATEGORIES).default("defamation"),
  additionalKeywords: z.string().trim().max(500).optional().default(""),
  contextNotes: z.string().trim().max(500).optional().default(""),
  exclusionKeywords: z.array(z.string().trim().min(1).max(120)).max(25).optional().default([]),
  approvedVariants: z.record(z.array(z.string().trim().min(1))).optional(),
  platforms: z
    .array(z.enum(AGENT_PLATFORMS))
    .min(1, "Select at least one platform")
    .default(["youtube"]),
  languages: z.array(z.string().trim().min(1)).min(1).default(["en", "hi"]),
  schedule: z.enum(SEARCH_SCHEDULES).default("daily"),
  intervalHours: z.number().int().min(1).max(24 * 30).nullable().optional(),
  activate: z.boolean().default(true),
  confidenceThreshold: z.number().min(0).max(1).default(0.5),
});

export type CreateAgentInput = z.infer<typeof CreateAgentSchema>;

export const UpdateAgentSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  monitoredNames: z.array(nameItemSchema).min(1).max(25).optional(),
  category: z.enum(SEARCH_CATEGORIES).optional(),
  additionalKeywords: z.string().trim().max(500).optional(),
  contextNotes: z.string().trim().max(500).optional(),
  exclusionKeywords: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
  approvedVariants: z.record(z.array(z.string().trim().min(1))).optional(),
  platforms: z.array(z.enum(AGENT_PLATFORMS)).min(1).optional(),
  languages: z.array(z.string().trim().min(1)).min(1).optional(),
  schedule: z.enum(SEARCH_SCHEDULES).optional(),
  intervalHours: z.number().int().min(1).max(24 * 30).nullable().optional(),
  status: z.enum(SEARCH_STATUSES).optional(),
});

export type UpdateAgentInput = z.infer<typeof UpdateAgentSchema>;

export function normalizeMonitoredNames(names: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const cleaned = raw.replace(/"/g, "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

export function buildAgentBooleanQuery(
  names: string[],
  additionalKeywords?: string,
): string {
  const normalized = normalizeMonitoredNames(names);
  if (normalized.length === 0) {
    throw new Error("At least one monitored name is required.");
  }

  const nameParts = normalized.map((n) => `"${n}"`);
  const namesExpr =
    nameParts.length === 1 ? nameParts[0]! : `(${nameParts.join(" OR ")})`;

  const extra = additionalKeywords?.trim();
  if (!extra) return namesExpr;

  const extraParsed = parseBooleanQuery(extra);
  if (extraParsed.ok) {
    const combined = `${namesExpr} AND (${extra})`;
    if (parseBooleanQuery(combined).ok) return combined;
  }

  const fallbackTerms = extra
    .split(/[\s,]+/)
    .map((t) => t.replace(/"/g, "").trim())
    .filter(Boolean);
  if (fallbackTerms.length === 0) return namesExpr;

  const extraExpr =
    fallbackTerms.length === 1
      ? `"${fallbackTerms[0]}"`
      : `(${fallbackTerms.map((t) => `"${t}"`).join(" OR ")})`;
  return `${namesExpr} AND ${extraExpr}`;
}

export function resolveIntervalHours(
  schedule: "manual" | "daily" | "weekly",
  requestedHours: number | null | undefined,
): number | null {
  if (schedule === "manual") return null;
  if (typeof requestedHours === "number" && requestedHours > 0) return requestedHours;
  return schedule === "weekly" ? 168 : 24;
}

export function computeNextRunAt(
  schedule: "manual" | "daily" | "weekly",
  intervalHours: number | null,
  status: "draft" | "active" | "paused" | "archived",
  from: Date = new Date(),
): string | null {
  if (status !== "active" || schedule === "manual") return null;
  const hours = resolveIntervalHours(schedule, intervalHours) ?? 24;
  return new Date(from.getTime() + hours * 60 * 60 * 1000).toISOString();
}
