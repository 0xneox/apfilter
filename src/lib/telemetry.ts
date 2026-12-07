import * as Sentry from "@sentry/node";

let initialized = false;
let enabled = false;

function isServerRuntime(): boolean {
  return typeof window === "undefined";
}

/**
 * Initializes Sentry error tracking from SENTRY_DSN. Safe to call multiple
 * times and a no-op when the DSN is unset (local dev, tests, Vercel without a
 * DSN). Tracing is disabled on purpose — this is error/crash reporting only.
 */
export function initTelemetry(): boolean {
  if (initialized) return enabled;
  initialized = true;

  if (!isServerRuntime()) {
    return false;
  }

  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    enabled = false;
    return false;
  }

  try {
    Sentry.init({
      dsn,
      environment: process.env.NODE_ENV ?? "development",
      release: process.env.SENTRY_RELEASE?.trim() || undefined,
      tracesSampleRate: 0,
    });
    enabled = true;
  } catch {
    enabled = false;
  }

  return enabled;
}

export function isTelemetryEnabled(): boolean {
  return enabled;
}

export function captureException(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  initTelemetry();
  if (!enabled) return;
  try {
    Sentry.withScope((scope) => {
      if (context && Object.keys(context).length > 0) {
        scope.setExtras(context);
      }
      if (error instanceof Error) {
        Sentry.captureException(error);
      } else {
        Sentry.captureMessage(String(error));
      }
    });
  } catch {
    // Never let telemetry failures break the caller.
  }
}

export interface TelemetryLogRecord {
  level: string;
  module: string;
  message: string;
  data?: Record<string, unknown>;
}

/**
 * Forwards an error-level structured log record to Sentry as a message event,
 * tagged with the originating module. Non-error levels are ignored.
 */
export function captureLogRecord(record: TelemetryLogRecord): void {
  if (record.level !== "error") return;
  initTelemetry();
  if (!enabled) return;
  try {
    Sentry.withScope((scope) => {
      scope.setLevel("error");
      scope.setTag("module", record.module);
      if (record.data && Object.keys(record.data).length > 0) {
        scope.setContext("data", record.data);
      }
      Sentry.captureMessage(record.message);
    });
  } catch {
    // Ignore telemetry failures.
  }
}
