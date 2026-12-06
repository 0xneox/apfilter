import fs from "node:fs";
import path from "node:path";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import {
  detectTrackerFormat,
  importTrackerFile,
} from "@/modules/import/tracker-import";

const logger = createLogger("import-tracker-script");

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

async function main(): Promise<void> {
  loadEnvFiles();
  const args = process.argv.slice(2);

  const filePath = readFlag(args, "file");
  if (!filePath) {
    throw new Error("Missing required --file <path-to-csv-or-xlsx> argument.");
  }

  const absolutePath = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Tracker file not found: ${absolutePath}`);
  }

  const targetId = await resolveTargetId(readFlag(args, "target"));
  const format = detectTrackerFormat(absolutePath);
  const buffer = fs.readFileSync(absolutePath);

  const summary = await importTrackerFile({ targetId, buffer, format });
  console.log(JSON.stringify(summary, null, 2));
}

void main().catch((error) => {
  logger.error("Tracker import failed", {
    error: error instanceof Error ? error.message : "unknown",
  });
  process.exitCode = 1;
});
