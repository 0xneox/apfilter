import { NextResponse } from "next/server";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  SeverityTierValues,
  type SeverityFilter,
} from "@/modules/classification/severity";
import {
  mapToExportRows,
  queryFilteredDiscoveries,
} from "@/modules/discovery/queries";
import { buildCsvString, buildXlsxBuffer } from "@/modules/export/formatter";
import { buildOrmTrackerXlsxBuffer } from "@/modules/export/orm-tracker";
import { refreshVideoStats } from "@/modules/stats/refresh";
import {
  ContentCategorySchema,
  SourcePlatformSchema,
} from "@/modules/providers/types";

const logger = createLogger("api-export");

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
    const rawFormat = searchParams.get("format");
    const template = searchParams.get("template");
    const format =
      rawFormat === "orm" || (rawFormat === "xlsx" && template === "orm")
        ? "orm"
        : rawFormat === "xlsx"
          ? "xlsx"
          : "csv";
    const rawPlatform = searchParams.get("platform") ?? "all";
    const rawCategory = searchParams.get("category") ?? "all";
    const rawSeverity = searchParams.get("severity") ?? "all";
    const adverseOnly = searchParams.get("adverseOnly") === "true";
    const includeDismissed = searchParams.get("includeDismissed") === "true";
    const aboutTargetOnly =
      searchParams.get("aboutTargetOnly") === "true" || adverseOnly;
    const query = searchParams.get("q") ?? undefined;
    // Sprint 3: scope a mid-scan first report to the items a search has found.
    const searchId = searchParams.get("searchId") ?? undefined;

    const validSeverities = new Set<string>([
      "all",
      "high_and_teasing",
      "high_risk_and_criticism",
      ...SeverityTierValues,
    ]);
    const severity: SeverityFilter = validSeverities.has(rawSeverity)
      ? (rawSeverity as SeverityFilter)
      : "all";

    const platform =
      rawPlatform === "all"
        ? "all"
        : SourcePlatformSchema.safeParse(rawPlatform).success
          ? (rawPlatform as "youtube" | "instagram" | "facebook" | "manual")
          : "all";

    const category =
      rawCategory === "all"
        ? "all"
        : ContentCategorySchema.safeParse(rawCategory).success
          ? ContentCategorySchema.parse(rawCategory)
          : "all";

    const dateStamp = new Date().toISOString().slice(0, 10);

    if (format === "orm") {
      // Best-effort: refresh live view/like statistics before building the ORM
      // tracker so the export cites current numbers. Failure is non-fatal — the
      // export still renders using whatever stats are already stored.
      // Pass ?refreshStats=false to skip, e.g. for very large or repeated exports.
      if (
        getEnvironmentStatus().youtubeConfigured &&
        searchParams.get("refreshStats") !== "false"
      ) {
        try {
          await refreshVideoStats({});
        } catch (refreshError) {
          logger.warn("Best-effort stats refresh before ORM export failed", {
            error: refreshError instanceof Error ? refreshError.message : "unknown",
          });
        }
      }

      const { items: ormItems, error: ormError } = await queryFilteredDiscoveries({
        platform,
        query,
        searchId,
        limit: 5000,
      });
      if (ormError) {
        return NextResponse.json({ error: ormError }, { status: 500 });
      }
      const buffer = await buildOrmTrackerXlsxBuffer(ormItems);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="orm-tracker-${dateStamp}.xlsx"`,
        },
      });
    }

    const { items, error } = await queryFilteredDiscoveries({
      platform,
      category,
      severity,
      adverseOnly,
      aboutTargetOnly,
      excludeDismissed: adverseOnly && !includeDismissed,
      query,
      searchId,
      limit: 5000,
    });

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    const rows = mapToExportRows(items);

    if (format === "xlsx") {
      const buffer = await buildXlsxBuffer(rows);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="reputation-intelligence-${dateStamp}.xlsx"`,
        },
      });
    }

    const csv = buildCsvString(rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="reputation-intelligence-${dateStamp}.csv"`,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Export failed";
    logger.error("GET /api/export failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

