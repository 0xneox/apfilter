import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import {
  EVIDENCE_PACK_BUCKET,
  generateEvidencePack,
} from "@/modules/cases/evidence-pack";
import { getCaseById } from "@/modules/cases/service";

const logger = createLogger("api-case-evidence-pack");

const SIGNED_URL_TTL_SECONDS = 300;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const pack = await generateEvidencePack(id, { generatedBy: user.id });

    return NextResponse.json(
      {
        pack: {
          caseId: pack.caseId,
          storageBucket: pack.storageBucket,
          storagePath: pack.storagePath,
          byteSize: pack.byteSize,
          frameCount: pack.frameCount,
          evidenceCount: pack.evidenceCount,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message =
      error instanceof Error ? error.message : "Failed to generate evidence pack";
    logger.error("POST /api/cases/[id]/evidence-pack failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const { removalCase, error } = await getCaseById(id);
    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }
    if (!removalCase) {
      return NextResponse.json({ error: "Removal case not found" }, { status: 404 });
    }
    if (!removalCase.evidencePackPath) {
      return NextResponse.json(
        { error: "No evidence pack has been generated for this case yet." },
        { status: 404 },
      );
    }

    const admin = createAdminSupabaseClient();
    const { data, error: signError } = await admin.storage
      .from(EVIDENCE_PACK_BUCKET)
      .createSignedUrl(removalCase.evidencePackPath, SIGNED_URL_TTL_SECONDS);

    if (signError || !data?.signedUrl) {
      return NextResponse.json(
        { error: signError?.message ?? "Failed to sign evidence pack URL." },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        url: data.signedUrl,
        storagePath: removalCase.evidencePackPath,
        expiresInSeconds: SIGNED_URL_TTL_SECONDS,
      },
      { status: 200 },
    );
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message =
      error instanceof Error ? error.message : "Failed to sign evidence pack URL";
    logger.error("GET /api/cases/[id]/evidence-pack failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
