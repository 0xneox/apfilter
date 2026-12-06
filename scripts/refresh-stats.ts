import fs from "node:fs";
import path from "node:path";
import { createLogger } from "@/lib/logger";
import { refreshVideoStats } from "@/modules/stats/refresh";

const logger = createLogger("refresh-stats-script");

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

async function main(): Promise<void> {
  loadEnvFiles();
  const args = process.argv.slice(2);

  const summary = await refreshVideoStats({
    targetId: readFlag(args, "target"),
    limit: readNumberFlag(args, "limit"),
    // `--force` forces a refresh regardless of the staleness window.
    staleAfterMinutes: args.includes("--force")
      ? 0
      : readNumberFlag(args, "stale-minutes"),
  });

  console.log(JSON.stringify(summary, null, 2));
}

void main().catch((error) => {
  logger.error("Stats refresh failed", {
    error: error instanceof Error ? error.message : "unknown",
  });
  process.exitCode = 1;
});
