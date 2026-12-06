import { NextResponse } from "next/server";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { createDefaultProviderRegistry } from "@/modules/providers";

const logger = createLogger("api-health");

export async function GET() {
  const envStatus = getEnvironmentStatus();
  const registry = createDefaultProviderRegistry();
  const providers = registry.snapshot();
  const providerHealth = await registry.checkAllHealth();

  let databaseReachable = false;
  let databaseError: string | null = null;

  if (envStatus.supabaseAdminConfigured) {
    try {
      const admin = createAdminSupabaseClient();
      const { error } = await admin.from("targets").select("id").limit(1);
      if (error) {
        databaseError = error.message;
      } else {
        databaseReachable = true;
      }
    } catch (error) {
      databaseError = error instanceof Error ? error.message : "Database check failed";
      logger.warn("Database health check failed", { error: databaseError });
    }
  } else {
    databaseError = "Supabase service credentials are not configured.";
  }

  const healthy = envStatus.supabasePublicConfigured && databaseReachable;

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      environment: {
        supabasePublicConfigured: envStatus.supabasePublicConfigured,
        supabaseAdminConfigured: envStatus.supabaseAdminConfigured,
        youtubeConfigured: envStatus.youtubeConfigured,
        geminiConfigured: envStatus.geminiConfigured,
        openaiConfigured: envStatus.openaiConfigured,
        sarvamConfigured: envStatus.sarvamConfigured,
        metaConfigured: envStatus.metaConfigured,
        googleSyncConfigured: envStatus.googleSyncConfigured,
        sentryConfigured: envStatus.sentryConfigured,
        missingCoreVars: envStatus.missingCoreVars,
        missingPipelineVars: envStatus.missingPipelineVars,
      },
      database: {
        reachable: databaseReachable,
        error: databaseError,
      },
      providers,
      providerHealth,
    },
    { status: 200 },
  );
}

