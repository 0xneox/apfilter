import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SeverityFilter } from "@/modules/classification/severity";
import { searchDiscoveries, type SearchMode } from "@/modules/discovery/search";
import {
  ContentCategorySchema,
  SourcePlatformSchema,
} from "@/modules/providers/types";

const logger = createLogger("api-search");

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
    const rawMode = searchParams.get("mode");
    const mode: SearchMode =
      rawMode === "semantic" || rawMode === "hybrid" ? rawMode : "keyword";

    const rawPlatform = searchParams.get("platform") ?? "all";
    const platform =
      rawPlatform === "all"
        ? "all"
        : SourcePlatformSchema.safeParse(rawPlatform).success
          ? (rawPlatform as "youtube" | "instagram" | "facebook" | "manual")
          : "all";

    const rawCategory = searchParams.get("category") ?? "all";
    const category =
      rawCategory === "all"
        ? "all"
        : ContentCategorySchema.safeParse(rawCategory).success
          ? ContentCategorySchema.parse(rawCategory)
          : "all";

    const severity = (searchParams.get("severity") ?? "all") as SeverityFilter;
    const adverseOnly = searchParams.get("adverseOnly") === "true";
    const includeDismissed = searchParams.get("includeDismissed") === "true";
    const query = searchParams.get("q") ?? undefined;

    const result = await searchDiscoveries(
      {
        mode,
        platform,
        category,
        severity,
        adverseOnly,
        aboutTargetOnly: adverseOnly,
        excludeDismissed: adverseOnly && !includeDismissed,
        query,
        limit: 200,
      },
      supabase,
    );

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json(
      {
        modeUsed: result.modeUsed,
        count: result.items.length,
        items: result.items.map((item) => ({
          videoId: item.video.id,
          platform: item.video.platform,
          title: item.video.title,
          canonicalUrl: item.video.canonical_url,
          category: item.effectiveCategory,
          severityTier: item.severityTier,
          similarityScore: item.similarityScore ?? null,
          summary: item.latestAnalysis?.summary ?? "",
          isAboutTarget: item.latestAnalysis?.is_about_target ?? null,
        })),
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Search failed";
    logger.error("GET /api/search failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

