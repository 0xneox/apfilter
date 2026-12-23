import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { suggestAgentConfigWithSarvam } from "@/modules/search/sarvam-planner";
import { SEARCH_CATEGORIES } from "@/modules/search/schema";

const logger = createLogger("api-agents-suggest");

const SuggestSchema = z.object({
  monitoredNames: z.array(z.string().trim().min(1).max(120)).min(1).max(10),
  category: z.enum(SEARCH_CATEGORIES).default("defamation"),
  contextNotes: z.string().trim().max(500).optional(),
  languages: z.array(z.string().trim().min(1)).optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = SuggestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid suggestion input", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const suggestion = await suggestAgentConfigWithSarvam(parsed.data);
    return NextResponse.json(suggestion, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to generate suggestions";
    logger.error("POST /api/agents/suggest failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
