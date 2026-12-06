import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetLogFileStateForTests, writeLogLine } from "@/lib/log-file";
import { createLogger } from "@/lib/logger";
import { captureException, initTelemetry, isTelemetryEnabled } from "@/lib/telemetry";

describe("file log sink", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rie-log-"));
    delete process.env.LOG_FILE_PATH;
    delete process.env.LOG_FILE_MAX_BYTES;
    delete process.env.LOG_FILE_MAX_FILES;
    resetLogFileStateForTests();
  });

  afterEach(() => {
    delete process.env.LOG_FILE_PATH;
    delete process.env.LOG_FILE_MAX_BYTES;
    delete process.env.LOG_FILE_MAX_FILES;
    resetLogFileStateForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("appends JSONL records emitted through the logger to the configured file", () => {
    process.env.LOG_FILE_PATH = path.join(dir, "worker.log");
    const logger = createLogger("log-file-test");
    logger.info("hello world", { answer: 42 });

    const contents = fs.readFileSync(path.join(dir, "worker.log"), "utf8");
    expect(contents).toContain('"message":"hello world"');
    expect(contents).toContain('"answer":42');
  });

  it("rotates the file once it exceeds the size cap", () => {
    process.env.LOG_FILE_PATH = path.join(dir, "worker.log");
    process.env.LOG_FILE_MAX_BYTES = "1024";
    process.env.LOG_FILE_MAX_FILES = "2";

    const bigLine = JSON.stringify({ message: "x".repeat(700) });
    writeLogLine(bigLine);
    writeLogLine(bigLine);
    writeLogLine(bigLine);

    expect(fs.existsSync(path.join(dir, "worker.log"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "worker.log.1"))).toBe(true);
  });

  it("is a no-op when LOG_FILE_PATH is not set", () => {
    expect(() => writeLogLine('{"message":"ignored"}')).not.toThrow();
    expect(fs.existsSync(path.join(dir, "worker.log"))).toBe(false);
  });
});

describe("telemetry", () => {
  afterEach(() => {
    delete process.env.SENTRY_DSN;
  });

  it("stays disabled and non-throwing when SENTRY_DSN is unset", () => {
    delete process.env.SENTRY_DSN;
    expect(initTelemetry()).toBe(false);
    expect(isTelemetryEnabled()).toBe(false);
    expect(() => captureException(new Error("boom"), { phase: "test" })).not.toThrow();
  });
});
