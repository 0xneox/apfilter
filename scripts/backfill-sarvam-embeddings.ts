import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";

const logger = createLogger("backfill-sarvam-embeddings");

const PAGE_SIZE = 500;

export interface BackfillAnalysisRow {
  id: string;
  video_id: string;
  summary: string | null;
  created_at: string;
}

function loadEnvFiles(): void {
  for (const filename of [".env.local", ".env"]) {
    const fullPath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(fullPath)) continue;
    if (typeof process.loadEnvFile === "function") {
      process.loadEnvFile(fullPath);
    }
  }
}

function readNumberFlag(args: string[], name: string): number | undefined {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = Number(args[index + 1]);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Keep only the first row per video_id. Input must already be ordered newest
 * first, matching the RPC's `distinct on (video_id) ... order by created_at desc`.
 */
export function selectLatestAnalysesPerVideo(
  rows: BackfillAnalysisRow[],
): BackfillAnalysisRow[] {
  const seen = new Set<string>();
  const latest: BackfillAnalysisRow[] = [];
  for (const row of rows) {
    if (seen.has(row.video_id)) continue;
    seen.add(row.video_id);
    latest.push(row);
  }
  return latest;
}

/**
 * Rebuild the embedding input used by the analysis pipeline. The original text
 * also included the vision model's visual summary, which is not persisted;
 * backfilled vectors therefore use title + summary + OCR text + transcript.
 * Returns null when there is no body text worth embedding.
 */
export function buildBackfillEmbeddingInput(options: {
  title: string | null | undefined;
  summary: string | null | undefined;
  ocrTexts: string[];
  transcriptText: string | null | undefined;
}): string | null {
  const bodyText = [
    options.summary ?? "",
    options.ocrTexts.filter((text) => text.trim()).join(" | "),
    (options.transcriptText ?? "").slice(0, 2000),
  ]
    .filter(Boolean)
    .join("\n\n");

  if (!bodyText || !options.title?.trim()) return null;
  return `title: ${options.title} | text: ${bodyText}`;
}

/**
 * Re-embed analyses that predate the Sarvam embedding pipeline so they become
 * visible to `search_analyses_semantic_sarvam` again.
 */
async function main(): Promise<void> {
  loadEnvFiles();
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const limit = readNumberFlag(args, "limit");

  const envStatus = getEnvironmentStatus();
  if (!envStatus.sarvamConfigured) {
    console.error("Set SARVAM_API_KEY to run the embedding backfill.");
    process.exitCode = 1;
    return;
  }

  const admin = createAdminSupabaseClient();
  const embedder = new SarvamClassificationProvider();

  // Phase 1: collect analyses missing an embedding, newest first.
  const missing: BackfillAnalysisRow[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await admin
      .from("analyses")
      .select("id, video_id, summary, created_at")
      .is("embedding_sarvam", null)
      .order("created_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    missing.push(...(data as BackfillAnalysisRow[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  // Only the latest analysis per video feeds semantic search.
  const queue = selectLatestAnalysesPerVideo(missing);
  console.log(
    JSON.stringify({ candidates: queue.length, dryRun }, null, 2),
  );
  if (dryRun) return;

  // Phase 2: rebuild the embedding text and write embedding_sarvam per row.
  let embedded = 0;
  let skipped = 0;
  let failed = 0;

  for (const analysis of queue) {
    if (limit !== undefined && embedded >= limit) break;
    try {
      const { data: video } = await admin
        .from("discovered_videos")
        .select("id, title")
        .eq("id", analysis.video_id)
        .maybeSingle();

      const { data: transcript } = await admin
        .from("transcripts")
        .select("full_text")
        .eq("video_id", analysis.video_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const { data: ocrAssets } = await admin
        .from("video_assets")
        .select("ocr_text")
        .eq("video_id", analysis.video_id)
        .not("ocr_text", "is", null);

      const input = buildBackfillEmbeddingInput({
        title: video?.title,
        summary: analysis.summary,
        ocrTexts: (ocrAssets ?? [])
          .map((asset) => asset.ocr_text)
          .filter((text): text is string => Boolean(text)),
        transcriptText: transcript?.full_text,
      });
      if (!input) {
        skipped += 1;
        continue;
      }

      const embedding = await embedder.generateEmbedding(input);
      const { error: updateError } = await admin
        .from("analyses")
        .update({ embedding_sarvam: `[${embedding.vector.join(",")}]` })
        .eq("id", analysis.id);
      if (updateError) throw new Error(updateError.message);

      embedded += 1;
      if (embedded % 25 === 0) {
        logger.info("Embedding backfill progress", {
          embedded,
          skipped,
          failed,
          remaining: queue.length - embedded - skipped - failed,
        });
      }
    } catch (error) {
      failed += 1;
      logger.warn("Failed to backfill analysis embedding", {
        analysisId: analysis.id,
        videoId: analysis.video_id,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  console.log(JSON.stringify({ embedded, skipped, failed }, null, 2));
  if (failed > 0) process.exitCode = 1;
}

const invokedAsScript =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedAsScript) {
  void main().catch((error) => {
    logger.error("Embedding backfill failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    process.exitCode = 1;
  });
}
