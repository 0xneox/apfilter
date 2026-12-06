import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createCase, listCases } from "@/modules/cases/service";
import { RemovalCaseStatusSchema } from "@/modules/cases/types";

const logger = createLogger("api-cases");

const CreateCaseSchema = z.object({
  videoId: z.string().uuid(),
  analysisId: z.string().uuid().nullable().optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  notes: z.string().max(5000).optional(),
});

export async function GET(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawStatus = searchParams.get("status");
    const videoId = searchParams.get("videoId") ?? undefined;
    const rawLimit = searchParams.get("limit");
    const limit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;

    let status: z.infer<typeof RemovalCaseStatusSchema> | undefined;
    if (rawStatus) {
      const parsed = RemovalCaseStatusSchema.safeParse(rawStatus);
      if (!parsed.success) {
        return NextResponse.json(
          { error: `Invalid status filter: ${rawStatus}` },
          { status: 400 },
        );
      }
      status = parsed.data;
    }

    const { cases, error } = await listCases({
      status,
      videoId,
      limit: Number.isFinite(limit) ? limit : undefined,
    });

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    return NextResponse.json({ cases }, { status: 200 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "Failed to list cases";
    logger.error("GET /api/cases failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = CreateCaseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid case payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const removalCase = await createCase({
      videoId: parsed.data.videoId,
      analysisId: parsed.data.analysisId ?? null,
      assignedTo: parsed.data.assignedTo ?? null,
      notes: parsed.data.notes ?? "",
    });

    return NextResponse.json({ case: removalCase }, { status: 201 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "Failed to create case";
    logger.error("POST /api/cases failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
