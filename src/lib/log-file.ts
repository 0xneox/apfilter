import fs from "node:fs";
import path from "node:path";

interface FileSinkConfig {
  filePath: string;
  maxBytes: number;
  maxFiles: number;
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_FILES = 5;

let config: FileSinkConfig | null | undefined;
let bytesWritten = 0;
let writeFailureWarned = false;

function parsePositiveInt(raw: string | undefined, fallback: number, min: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.floor(value);
}

function resolveConfig(): FileSinkConfig | null {
  if (config !== undefined) return config;

  const filePath = process.env.LOG_FILE_PATH?.trim();
  if (!filePath) {
    config = null;
    return config;
  }

  const resolvedPath = path.resolve(filePath);
  const maxBytes = parsePositiveInt(process.env.LOG_FILE_MAX_BYTES, DEFAULT_MAX_BYTES, 1024);
  const maxFiles = parsePositiveInt(process.env.LOG_FILE_MAX_FILES, DEFAULT_MAX_FILES, 0);

  try {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    bytesWritten = fs.existsSync(resolvedPath) ? fs.statSync(resolvedPath).size : 0;
  } catch {
    // Directory creation failed; keep config but writes will be no-ops.
  }

  config = { filePath: resolvedPath, maxBytes, maxFiles };
  return config;
}

function rotate(cfg: FileSinkConfig): void {
  try {
    if (cfg.maxFiles <= 0) {
      fs.rmSync(cfg.filePath, { force: true });
      return;
    }
    fs.rmSync(`${cfg.filePath}.${cfg.maxFiles}`, { force: true });
    for (let i = cfg.maxFiles - 1; i >= 1; i -= 1) {
      const from = `${cfg.filePath}.${i}`;
      if (fs.existsSync(from)) {
        fs.renameSync(from, `${cfg.filePath}.${i + 1}`);
      }
    }
    if (fs.existsSync(cfg.filePath)) {
      fs.renameSync(cfg.filePath, `${cfg.filePath}.1`);
    }
  } catch {
    // Best-effort rotation; never throw from the logging path.
  }
}

/**
 * Appends a single already-serialized log line to the configured JSONL log
 * file, rotating by size. Disabled (no-op) unless LOG_FILE_PATH is set, so it
 * stays inert on serverless platforms without a writable filesystem.
 */
export function writeLogLine(line: string): void {
  const cfg = resolveConfig();
  if (!cfg) return;

  const payload = `${line}\n`;
  const size = Buffer.byteLength(payload);

  try {
    if (bytesWritten + size > cfg.maxBytes) {
      rotate(cfg);
      bytesWritten = 0;
    }
    fs.appendFileSync(cfg.filePath, payload);
    bytesWritten += size;
  } catch (error) {
    if (!writeFailureWarned) {
      writeFailureWarned = true;
      console.warn(
        JSON.stringify({
          level: "warn",
          module: "log-file",
          message: "Failed to write to log file; continuing with stdout only",
          data: { filePath: cfg.filePath, error: error instanceof Error ? error.message : "unknown" },
        }),
      );
    }
  }
}

/**
 * Test-only helper: clears the resolved config so env changes are re-read.
 */
export function resetLogFileStateForTests(): void {
  config = undefined;
  bytesWritten = 0;
  writeFailureWarned = false;
}
