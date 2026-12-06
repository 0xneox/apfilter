import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCaseById, updateCase } from "@/modules/cases/service";
import { RemovalCaseStatusSchema } from "@/modules/cases/types";

const logger = createLogger("api-case-detail");

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .nullable();
const timestampString = z.string().datetime({ offset: true }).nullable();

const UpdateCaseSchema = z
  .object({
    status: RemovalCaseStatusSchema.optional(),
    noticeSentAt: timestampString.optional(),
    platformResponseAt: timestampString.optional(),
    strikeDate: dateString.optional(),
    removalDate: dateString.optional(),
    reported: z.boolean().optional(),
    removed: z.boolean().optional(),
    screenshotPath: z.string().trim().max(500).nullable().optional(),
    billingTag: z.string().trim().max(200).nullable().optional(),
    platformTicketId: z.string().trim().max(200).nullable().optional(),
    assignedTo: z.string().uuid().nullable().optional(),
    notes: z.string().max(5000).optional(),
  })
  .strict();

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

    return NextResponse.json({ case: removalCase }, { status: 200 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "Failed to load case";
    logger.error("GET /api/cases/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}

export async function PATCH(
  request: Request,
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
    const body = await request.json().catch(() => ({}));
    const parsed = UpdateCaseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid case update payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const removalCase = await updateCase(id, parsed.data);
    return NextResponse.json({ case: removalCase }, { status: 200 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "Failed to update case";
    logger.error("PATCH /api/cases/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
