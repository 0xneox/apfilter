import { describe, expect, it } from "vitest";
import { createLogger, type LogRecord } from "@/lib/logger";

describe("structured logger", () => {
  it("emits structured JSON records and respects log level", () => {
    const records: LogRecord[] = [];
    const logger = createLogger("test-module", {
      minLevel: "warn",
      correlationId: "req-123",
      sink: (record) => records.push(record),
    });

    logger.debug("ignored debug");
    logger.info("ignored info");
    logger.warn("warn message", { attempt: 1 });
    logger.error("error message", { code: "E_FAIL" });

    expect(records).toHaveLength(2);
    expect(records[0]?.level).toBe("warn");
    expect(records[0]?.module).toBe("test-module");
    expect(records[0]?.correlationId).toBe("req-123");
    expect(records[0]?.data).toEqual({ attempt: 1 });
    expect(records[1]?.level).toBe("error");
  });

  it("redacts sensitive keys recursively", () => {
    const records: LogRecord[] = [];
    const logger = createLogger("auth", {
      minLevel: "info",
      sink: (record) => records.push(record),
    });

    logger.info("configured client", {
      apiKey: "super-secret-key",
      nested: {
        service_role_key: "role-secret",
        metaAccessToken: "meta-token",
        safeField: "visible",
      },
    });

    expect(records).toHaveLength(1);
    expect(records[0]?.data).toEqual({
      apiKey: "[REDACTED]",
      nested: {
        service_role_key: "[REDACTED]",
        metaAccessToken: "[REDACTED]",
        safeField: "visible",
      },
    });
  });
});

