import fs from "node:fs";
import path from "node:path";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { runDiscoveryScan } from "@/modules/discovery/service";
import { analyzePendingVideosForTarget } from "@/modules/pipeline/analyze-video";
import type { SourcePlatform } from "@/modules/providers/types";

const logger = createLogger("harvest-script");

function loadEnvFiles(): void {
  for (const filename of [".env.local", ".env"]) {
    const fullPath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(fullPath)) continue;
    if (typeof process.loadEnvFile === "function") {
      process.loadEnvFile(fullPath);
    }
  }
}

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return args[index + 1];
}

function readNumberFlag(args: string[], name: string): number | undefined {
  const raw = readFlag(args, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

async function resolveTargetId(explicit?: string): Promise<string> {
  if (explicit) return explicit;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("targets")
    .select("id")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "No active target found. Pass --target <id>.");
  }
  return data.id;
}

// Deep historical backfill. Unlike the incremental scheduled cycle (which only
// sees videos published after the last run), this scans relevance-ordered,
// multi-page, across every enabled query with no per-cycle cap.
async function main(): Promise<void> {
  loadEnvFiles();
  const args = process.argv.slice(2);

  const targetId = await resolveTargetId(readFlag(args, "target"));
  const platform = (readFlag(args, "platform") as SourcePlatform | undefined) ?? "youtube";
  const order = (readFlag(args, "order") as "date" | "relevance" | undefined) ?? "relevance";

  const scan = await runDiscoveryScan({
    targetId,
    platform,
    maxResultsPerQuery: readNumberFlag(args, "max-results") ?? 50,
    maxPages: readNumberFlag(args, "pages") ?? 3,
    maxQueriesPerRun: readNumberFlag(args, "queries"),
    order,
    incremental: false,
    triggerType: "manual",
    triggeredBy: null,
  });

  const result: Record<string, unknown> = { scan };

  // Optional: classify the freshly harvested backlog so it shows up in the queue.
  if (args.includes("--analyze")) {
    const analysis = await analyzePendingVideosForTarget({
      targetId,
      limit: readNumberFlag(args, "analyze-limit") ?? 100,
    });
    result.analysis = {
      processed: analysis.processed,
      succeeded: analysis.succeeded,
      skippedDuplicates: analysis.skippedDuplicates,
      newlyFlaggedAdverseCount: analysis.newlyFlaggedAdverse.length,
      failedCount: analysis.failed.length,
    };
  }

  console.log(JSON.stringify(result, null, 2));
}

void main().catch((error) => {
  logger.error("Harvest failed", {
    error: error instanceof Error ? error.message : "unknown",
  });
  process.exitCode = 1;
});
