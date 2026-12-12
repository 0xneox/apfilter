import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { downloadEvidencePack, getEvidencePack } from "@/modules/evidence/service";

const logger = createLogger("api-match-evidence-download");

/**
 * Sprint 6 (EV-4): download a match's evidence pack as a ZIP containing the
 * manifest, the India electronic-records certificate, and every captured file.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; packId: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id, packId } = await context.params;
    const pack = await getEvidencePack(actor.supabase, packId);
    if (!pack) {
      return NextResponse.json({ error: "Evidence pack not found" }, { status: 404 });
    }
    if (pack.match_id !== id) {
      return NextResponse.json({ error: "Evidence pack not found" }, { status: 404 });
    }

    const downloaded = await downloadEvidencePack(actor.supabase, pack);
    if (!downloaded) {
      return NextResponse.json(
        { error: "Evidence pack file is not available yet" },
        { status: 202 },
      );
    }

    return new NextResponse(downloaded.buffer as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${downloaded.fileName}"`,
        "Content-Length": String(downloaded.buffer.byteLength),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to download evidence pack";
    logger.error("GET /api/matches/[id]/evidence/[packId]/download failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
