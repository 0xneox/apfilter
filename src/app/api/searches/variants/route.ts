import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { buildVariantPreview } from "@/modules/search/service";

const logger = createLogger("api-search-variants");

const previewSchema = z.object({
  keywords: z.string().trim().min(1),
  approvedVariants: z.record(z.array(z.string().trim().min(1))).optional(),
});

/** SC-3: suggest keyword variants for review before saving a search. */
export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = previewSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid preview payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const variants = buildVariantPreview(parsed.data.keywords, parsed.data.approvedVariants ?? {});
    return NextResponse.json({ variants }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to build variant preview";
    logger.error("POST /api/searches/variants failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
