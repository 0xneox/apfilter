import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import {
  verifyGoogleSyncCredentials,
  type GoogleSyncCredentialVerification,
  type GoogleSyncReport,
} from "@/modules/export/google-drive-sync";

const logger = createLogger("google-sync-status");

export const GOOGLE_SYNC_LAST_RESULT_KEY = "googleSyncLastResult";

export type GoogleSyncMode = GoogleSyncReport["mode"];

export interface RecordedGoogleSyncResult extends GoogleSyncReport {
  targetId: string;
  targetSlug: string;
  recordedAt: string;
}

export interface GoogleSyncStatus {
  mode: GoogleSyncMode;
  configured: boolean;
  config: {
    serviceAccountConfigured: boolean;
    spreadsheetIdConfigured: boolean;
    driveFolderConfigured: boolean;
    webhookConfigured: boolean;
  };
  verification: GoogleSyncCredentialVerification | null;
  lastSync: RecordedGoogleSyncResult | null;
}

function metadataRecord(metadata: Json | undefined): Record<string, unknown> {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    return {};
  }
  return { ...(metadata as Record<string, unknown>) };
}

function resolveMode(env: ReturnType<typeof getServerEnv>): GoogleSyncMode {
  if (env.GOOGLE_SHEETS_WEBHOOK_URL && !env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return "apps_script_webhook";
  }
  if (env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return "service_account";
  }
  return "unconfigured";
}

function readLastResult(metadata: Json | undefined): RecordedGoogleSyncResult | null {
  const record = metadataRecord(metadata)[GOOGLE_SYNC_LAST_RESULT_KEY];
  if (typeof record !== "object" || record === null || Array.isArray(record)) {
    return null;
  }
  return record as RecordedGoogleSyncResult;
}

/**
 * Best-effort persistence of the latest Google Drive/Sheets sync outcome so the
 * status endpoint can report the last run. Stored on `targets.metadata` to avoid
 * a dedicated table; a failure here must never abort the sync itself.
 */
export async function recordGoogleSyncResult(input: {
  targetId: string;
  targetSlug: string;
  report: GoogleSyncReport;
}): Promise<void> {
  try {
    const admin = createAdminSupabaseClient();
    const { data: target } = await admin
      .from("targets")
      .select("metadata")
      .eq("id", input.targetId)
      .maybeSingle();

    const record: RecordedGoogleSyncResult = {
      ...input.report,
      targetId: input.targetId,
      targetSlug: input.targetSlug,
      recordedAt: new Date().toISOString(),
    };
    const nextMetadata = {
      ...metadataRecord(target?.metadata),
      [GOOGLE_SYNC_LAST_RESULT_KEY]: record,
    };

    const { error } = await admin
      .from("targets")
      .update({ metadata: nextMetadata as unknown as Json })
      .eq("id", input.targetId);

    if (error) {
      logger.warn("Failed to persist Google sync result", { error: error.message });
    }
  } catch (error) {
    logger.warn("Google sync result persistence threw", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }
}

export async function getGoogleSyncStatus(
  options: { targetId?: string; verify?: boolean } = {},
): Promise<GoogleSyncStatus> {
  const env = getServerEnv();
  const mode = resolveMode(env);
  const verification = options.verify ? await verifyGoogleSyncCredentials() : null;

  let lastSync: RecordedGoogleSyncResult | null = null;
  try {
    const admin = createAdminSupabaseClient();
    const { data } = options.targetId
      ? await admin
          .from("targets")
          .select("metadata")
          .eq("id", options.targetId)
          .maybeSingle()
      : await admin
          .from("targets")
          .select("metadata")
          .eq("is_active", true)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
    lastSync = readLastResult(data?.metadata);
  } catch (error) {
    logger.warn("Failed to read last Google sync result", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  return {
    mode,
    configured: mode !== "unconfigured",
    config: {
      serviceAccountConfigured: Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON),
      spreadsheetIdConfigured: Boolean(env.GOOGLE_SPREADSHEET_ID),
      driveFolderConfigured: Boolean(env.GOOGLE_DRIVE_FOLDER_ID),
      webhookConfigured: Boolean(env.GOOGLE_SHEETS_WEBHOOK_URL),
    },
    verification,
    lastSync,
  };
}
