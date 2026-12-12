import { z } from "zod";
import { ConfigurationError } from "@/lib/errors";

const nonEmptyOptionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

const optionalUrlString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
);

const appUrlSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().default("http://localhost:3000"),
);

export const PublicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: optionalUrlString,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: nonEmptyOptionalString,
  NEXT_PUBLIC_APP_URL: appUrlSchema,
});

export const ServerEnvSchema = PublicEnvSchema.extend({
  SUPABASE_SERVICE_ROLE_KEY: nonEmptyOptionalString,
  YOUTUBE_DATA_API_KEY: nonEmptyOptionalString,
  GEMINI_API_KEY: nonEmptyOptionalString,
  OPENAI_API_KEY: nonEmptyOptionalString,
  SARVAM_API_KEY: nonEmptyOptionalString,
  META_APP_ID: nonEmptyOptionalString,
  META_APP_SECRET: nonEmptyOptionalString,
  META_ACCESS_TOKEN: nonEmptyOptionalString,
  SENTRY_DSN: optionalUrlString,
  SENTRY_RELEASE: nonEmptyOptionalString,
  CRON_SECRET: nonEmptyOptionalString,
  ALERT_WEBHOOK_URL: optionalUrlString,
  GOOGLE_SERVICE_ACCOUNT_JSON: nonEmptyOptionalString,
  GOOGLE_SPREADSHEET_ID: nonEmptyOptionalString,
  GOOGLE_DRIVE_FOLDER_ID: nonEmptyOptionalString,
  GOOGLE_SHEETS_WEBHOOK_URL: optionalUrlString,
  RESEND_API_KEY: nonEmptyOptionalString,
  REPORT_FROM_EMAIL: nonEmptyOptionalString,
  TWILIO_ACCOUNT_SID: nonEmptyOptionalString,
  TWILIO_AUTH_TOKEN: nonEmptyOptionalString,
  TWILIO_FROM_NUMBER: nonEmptyOptionalString,
  SCAN_INTERVAL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  MAX_ANALYSIS_RETRIES: z.coerce.number().int().min(1).max(10).default(3),
  YOUTUBE_MAX_QUERIES_PER_CYCLE: z.coerce.number().int().min(1).max(25).default(3),
  STALE_JOB_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(240).default(15),
  EXPORT_OUTPUT_DIR: nonEmptyOptionalString,
  PAF_PLATFORM_NAME: nonEmptyOptionalString,
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  LOG_FILE_PATH: nonEmptyOptionalString,
  LOG_FILE_MAX_BYTES: z.coerce.number().int().min(1024).default(10 * 1024 * 1024),
  LOG_FILE_MAX_FILES: z.coerce.number().int().min(0).max(50).default(5),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type PublicEnv = z.infer<typeof PublicEnvSchema>;
export type ServerEnv = z.infer<typeof ServerEnvSchema>;

export interface EnvironmentStatus {
  supabasePublicConfigured: boolean;
  supabaseAdminConfigured: boolean;
  youtubeConfigured: boolean;
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  sarvamConfigured: boolean;
  metaConfigured: boolean;
  googleSyncConfigured: boolean;
  sentryConfigured: boolean;
  cronSecretConfigured: boolean;
  missingCoreVars: string[];
  missingPipelineVars: string[];
}

export function parsePublicEnv(source: Record<string, string | undefined> = process.env): PublicEnv {
  const parsed = PublicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: source.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: source.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: source.NEXT_PUBLIC_APP_URL,
  });

  if (!parsed.success) {
    throw new ConfigurationError("Invalid public environment configuration.", {
      issues: parsed.error.flatten().fieldErrors,
    });
  }

  return parsed.data;
}

export function parseServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  if (typeof window !== "undefined") {
    throw new ConfigurationError("Server environment variables cannot be accessed in the browser.");
  }

  const parsed = ServerEnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigurationError("Invalid server environment configuration.", {
      issues: parsed.error.flatten().fieldErrors,
    });
  }

  return parsed.data;
}

export function getPublicEnv(): PublicEnv {
  return parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  });
}

export function getServerEnv(): ServerEnv {
  return parseServerEnv(process.env);
}

export function requireSupabasePublicEnv(
  source: Record<string, string | undefined> = process.env,
): { url: string; anonKey: string } {
  const env = parsePublicEnv(source);
  const missing: string[] = [];

  if (!env.NEXT_PUBLIC_SUPABASE_URL) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");

  if (missing.length > 0) {
    throw new ConfigurationError(
      `Supabase public environment variables are missing: ${missing.join(", ")}.`,
      { missing },
    );
  }

  return {
    url: env.NEXT_PUBLIC_SUPABASE_URL!,
    anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  };
}

export function getEnvironmentStatus(
  source: Record<string, string | undefined> = process.env,
): EnvironmentStatus {
  const env = parseServerEnv(source);

  const missingCoreVars: string[] = [];
  if (!env.NEXT_PUBLIC_SUPABASE_URL) missingCoreVars.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY) missingCoreVars.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missingCoreVars.push("SUPABASE_SERVICE_ROLE_KEY");

  const missingPipelineVars: string[] = [];
  if (!env.YOUTUBE_DATA_API_KEY) missingPipelineVars.push("YOUTUBE_DATA_API_KEY");
  if (!env.GEMINI_API_KEY) missingPipelineVars.push("GEMINI_API_KEY");
  if (!env.OPENAI_API_KEY) missingPipelineVars.push("OPENAI_API_KEY");
  if (!env.META_APP_ID) missingPipelineVars.push("META_APP_ID");
  if (!env.META_APP_SECRET) missingPipelineVars.push("META_APP_SECRET");
  if (!env.META_ACCESS_TOKEN) missingPipelineVars.push("META_ACCESS_TOKEN");

  return {
    supabasePublicConfigured: Boolean(
      env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
    supabaseAdminConfigured: Boolean(
      env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY,
    ),
    youtubeConfigured: Boolean(env.YOUTUBE_DATA_API_KEY),
    geminiConfigured: Boolean(env.GEMINI_API_KEY),
    openaiConfigured: Boolean(env.OPENAI_API_KEY),
    sarvamConfigured: Boolean(env.SARVAM_API_KEY),
    metaConfigured: Boolean(
      env.META_APP_ID && env.META_APP_SECRET && env.META_ACCESS_TOKEN,
    ),
    googleSyncConfigured: Boolean(
      env.GOOGLE_SHEETS_WEBHOOK_URL ||
        (env.GOOGLE_SERVICE_ACCOUNT_JSON &&
          (env.GOOGLE_SPREADSHEET_ID || env.GOOGLE_DRIVE_FOLDER_ID)),
    ),
    sentryConfigured: Boolean(env.SENTRY_DSN),
    cronSecretConfigured: Boolean(env.CRON_SECRET),
    missingCoreVars,
    missingPipelineVars,
  };
}

