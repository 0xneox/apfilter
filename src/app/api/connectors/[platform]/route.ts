import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdmin, getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { getConnectorConfig, updateConnectorConfig } from "@/modules/connectors/config";

const logger = createLogger("api-connector-config");

const CONNECTOR_PLATFORMS = new Set(["youtube", "instagram", "facebook"]);

const ConnectorPatchSchema = z.object({
  enabled: z.boolean().optional(),
  rateLimitPerMinute: z.number().int().min(1).max(10_000).optional(),
  dailyQuotaUnits: z.number().int().min(1).nullable().optional(),
});

/** Pause/resume a connector or tune its rate/quota limits (SN-2, SN-7). Admin only. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Administrator role required" }, { status: 403 });
    }

    const { platform } = await params;
    if (!CONNECTOR_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: `Unknown connector "${platform}"` }, { status: 404 });
    }

    const body = await request.json();
    const parsed = ConnectorPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid connector update", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const config = await updateConnectorConfig(actor.supabase, platform, parsed.data);

    await recordAuditEvent(actor.supabase, {
      action: "connector.updated",
      actorId: actor.userId,
      entityType: "connector",
      entityId: platform,
      detail: parsed.data,
    });

    return NextResponse.json({ connector: config }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update connector";
    logger.error("PATCH /api/connectors/[platform] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Read one connector's config. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { platform } = await params;
    if (!CONNECTOR_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: `Unknown connector "${platform}"` }, { status: 404 });
    }
    const config = await getConnectorConfig(actor.supabase, platform);
    return NextResponse.json({ connector: config }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load connector";
    logger.error("GET /api/connectors/[platform] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
