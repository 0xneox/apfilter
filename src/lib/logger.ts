import { writeLogLine } from "@/lib/log-file";
import { captureLogRecord } from "@/lib/telemetry";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LOG_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|api_?key|service_?role|authorization|cookie|credential)/i;

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5) {
    return "[TRUNCATED]";
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }

  if (value !== null && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = "[REDACTED]";
      } else {
        output[key] = redactValue(nested, depth + 1);
      }
    }
    return output;
  }

  return value;
}

export interface LogRecord {
  timestamp: string;
  level: LogLevel;
  module: string;
  message: string;
  correlationId?: string;
  data?: Record<string, unknown>;
}

export type LogSink = (record: LogRecord) => void;

function defaultSink(record: LogRecord): void {
  const line = JSON.stringify(record);
  if (record.level === "error") {
    console.error(line);
  } else if (record.level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
  writeLogLine(line);
}

export class StructuredLogger {
  private readonly moduleName: string;
  private readonly minLevel: LogLevel;
  private readonly correlationId?: string;
  private readonly baseFields?: Record<string, unknown>;
  private readonly sink: LogSink;

  constructor(options: {
    module: string;
    minLevel?: LogLevel;
    correlationId?: string;
    baseFields?: Record<string, unknown>;
    sink?: LogSink;
  }) {
    this.moduleName = options.module;
    this.minLevel = options.minLevel ?? StructuredLogger.resolveEnvLogLevel();
    this.correlationId = options.correlationId;
    this.baseFields = options.baseFields;
    this.sink = options.sink ?? defaultSink;
  }

  private static resolveEnvLogLevel(): LogLevel {
    const raw = process.env.LOG_LEVEL;
    if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
      return raw;
    }
    return "info";
  }

  child(options: {
    module?: string;
    correlationId?: string;
    baseFields?: Record<string, unknown>;
  }): StructuredLogger {
    return new StructuredLogger({
      module: options.module ?? this.moduleName,
      minLevel: this.minLevel,
      correlationId: options.correlationId ?? this.correlationId,
      baseFields: {
        ...this.baseFields,
        ...options.baseFields,
      },
      sink: this.sink,
    });
  }

  debug(message: string, data?: Record<string, unknown>): void {
    this.log("debug", message, data);
  }

  info(message: string, data?: Record<string, unknown>): void {
    this.log("info", message, data);
  }

  warn(message: string, data?: Record<string, unknown>): void {
    this.log("warn", message, data);
  }

  error(message: string, data?: Record<string, unknown>): void {
    this.log("error", message, data);
  }

  private log(level: LogLevel, message: string, data?: Record<string, unknown>): void {
    if (LOG_PRIORITY[level] < LOG_PRIORITY[this.minLevel]) {
      return;
    }

    const mergedData =
      this.baseFields || data
        ? (redactValue({
            ...this.baseFields,
            ...data,
          }) as Record<string, unknown>)
        : undefined;

    const record: LogRecord = {
      timestamp: new Date().toISOString(),
      level,
      module: this.moduleName,
      message,
      ...(this.correlationId ? { correlationId: this.correlationId } : {}),
      ...(mergedData && Object.keys(mergedData).length > 0 ? { data: mergedData } : {}),
    };

    this.sink(record);

    if (record.level === "error") {
      captureLogRecord(record);
    }
  }
}

export function createLogger(
  module: string,
  options?: {
    correlationId?: string;
    minLevel?: LogLevel;
    baseFields?: Record<string, unknown>;
    sink?: LogSink;
  },
): StructuredLogger {
  return new StructuredLogger({
    module,
    ...options,
  });
}

