import type { Json } from "@/lib/supabase/types";

export const TOKEN_COSTS = {
  SCAN_QUERY_TOKENS: 5,
  SCAN_QUERY_UNITS: 1,
  AI_CLASSIFY_TOKENS: 15,
  AI_VISION_TOKENS: 10,
  AI_STT_TOKENS: 10,
  AI_EMBEDDING_TOKENS: 2,
} as const;

export interface PlanFeatures {
  autoAgents: boolean;
  multiNameAgents: boolean;
  manualScans: boolean;
  aiClassification: boolean;
  exports: boolean;
  evidencePacks: boolean;
  reviewQueue: boolean;
}

export interface PlanDefinition {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  billingInterval: string;
  monthlyTokens: number;
  monthlyQueries: number;
  maxActiveAgents: number;
  maxNamesPerAgent: number;
  allowedPlatforms: string[];
  allowedSchedules: string[];
  minIntervalHours: number;
  features: PlanFeatures;
}

export const FREE_PLAN: PlanDefinition = {
  id: "free",
  name: "Free Preview",
  description:
    "Explore your workspace and save draft agents. Subscribe to Pro Monitor to activate auto-running agents and scans.",
  priceCents: 0,
  currency: "USD",
  billingInterval: "month",
  monthlyTokens: 0,
  monthlyQueries: 0,
  maxActiveAgents: 0,
  maxNamesPerAgent: 1,
  allowedPlatforms: ["youtube"],
  allowedSchedules: ["manual"],
  minIntervalHours: 24,
  features: {
    autoAgents: false,
    multiNameAgents: false,
    manualScans: false,
    aiClassification: false,
    exports: false,
    evidencePacks: false,
    reviewQueue: true,
  },
};

export const PRO_15_PLAN: PlanDefinition = {
  id: "pro_15",
  name: "Pro Monitor",
  description:
    "Automated single-name and multi-name monitoring agents with monthly tokens, search queries, AI analysis, and exports.",
  priceCents: 1500,
  currency: "USD",
  billingInterval: "month",
  monthlyTokens: 1000,
  monthlyQueries: 300,
  maxActiveAgents: 5,
  maxNamesPerAgent: 10,
  allowedPlatforms: ["youtube", "instagram"],
  allowedSchedules: ["manual", "daily", "weekly"],
  minIntervalHours: 24,
  features: {
    autoAgents: true,
    multiNameAgents: true,
    manualScans: true,
    aiClassification: true,
    exports: true,
    evidencePacks: true,
    reviewQueue: true,
  },
};

export const DEFAULT_PLANS: PlanDefinition[] = [FREE_PLAN, PRO_15_PLAN];

export function parsePlanFeatures(raw: Json | null | undefined, fallback: PlanFeatures): PlanFeatures {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fallback;
  }
  const record = raw as Record<string, unknown>;
  return {
    autoAgents: typeof record.autoAgents === "boolean" ? record.autoAgents : fallback.autoAgents,
    multiNameAgents:
      typeof record.multiNameAgents === "boolean"
        ? record.multiNameAgents
        : fallback.multiNameAgents,
    manualScans:
      typeof record.manualScans === "boolean" ? record.manualScans : fallback.manualScans,
    aiClassification:
      typeof record.aiClassification === "boolean"
        ? record.aiClassification
        : fallback.aiClassification,
    exports: typeof record.exports === "boolean" ? record.exports : fallback.exports,
    evidencePacks:
      typeof record.evidencePacks === "boolean" ? record.evidencePacks : fallback.evidencePacks,
    reviewQueue:
      typeof record.reviewQueue === "boolean" ? record.reviewQueue : fallback.reviewQueue,
  };
}

export function formatPriceUsd(priceCents: number): string {
  const dollars = priceCents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}
