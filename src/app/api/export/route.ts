import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import {
  assertFeatureAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import {
  SeverityTierValues,
  type SeverityFilter,
} from "@/modules/classification/severity";
import {
  mapToExportRows,
  type EnrichedDiscoveryItem,
  queryFilteredDiscoveries,
} from "@/modules/discovery/queries";
import { buildCsvString, buildXlsxBuffer } from "@/modules/export/formatter";
import {
  buildOrmTrackerDatasets,
  buildOrmTrackerXlsxBuffer,
} from "@/modules/export/orm-tracker";
import type { ExportScreenshotAttachment } from "@/modules/export/formatter";
import { refreshVideoStats } from "@/modules/stats/refresh";
import {
  ContentCategorySchema,
  SourcePlatformSchema,
} from "@/modules/providers/types";

const logger = createLogger("api-export");
type ScreenshotAsset = Pick<
  Database["public"]["Tables"]["video_assets"]["Row"],
  "video_id" | "asset_type" | "storage_bucket" | "storage_path" | "mime_type" | "timestamp_ms"
>;

async function loadReportScreenshots(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  items: EnrichedDiscoveryItem[],
): Promise<ExportScreenshotAttachment[]> {
  if (items.length === 0) return [];

  const screenshotAssets: ScreenshotAsset[] = [];
  const videoIds = items.map((item) => item.video.id);
  for (let start = 0; start < videoIds.length; start += 200) {
    const { data, error } = await supabase
      .from("video_assets")
      .select("video_id,asset_type,storage_bucket,storage_path,mime_type,timestamp_ms")
      .in("video_id", videoIds.slice(start, start + 200))
      .in("asset_type", ["frame", "thumbnail"])
      .order("timestamp_ms", { ascending: true });
    if (error) throw new Error(error.message);
    screenshotAssets.push(...(data ?? []));
  }

  const assetByVideoId = new Map<string, ScreenshotAsset>();
  for (const asset of screenshotAssets) {
    const current = assetByVideoId.get(asset.video_id);
    if (!current || (current.asset_type !== "frame" && asset.asset_type === "frame")) {
      assetByVideoId.set(asset.video_id, asset);
    }
  }

  const screenshots: ExportScreenshotAttachment[] = [];
  for (const item of items) {
    const asset = assetByVideoId.get(item.video.id);
    let screenshotBuffer: Buffer | null = null;
    let mimeType = asset?.mime_type ?? "";
    if (asset) {
      const { data: blob, error } = await supabase.storage
        .from(asset.storage_bucket)
        .download(asset.storage_path);
      if (error || !blob) {
        logger.warn("Could not load report screenshot from storage", {
          videoId: item.video.id,
          error: error?.message ?? "file not found",
        });
      } else {
        screenshotBuffer = Buffer.from(await blob.arrayBuffer());
      }
    }

    const normalizedMimeType = mimeType.toLowerCase();
    if (
      screenshotBuffer &&
      !normalizedMimeType.includes("png") &&
      !normalizedMimeType.includes("jpeg") &&
      !normalizedMimeType.includes("jpg")
    ) {
      screenshotBuffer = null;
    }

    if (!screenshotBuffer && item.video.platform === "youtube") {
      try {
        const response = await fetch(
          `https://i.ytimg.com/vi/${encodeURIComponent(item.video.platform_video_id)}/hqdefault.jpg`,
          { cache: "no-store", signal: AbortSignal.timeout(10_000) },
        );
        if (response.ok && response.headers.get("content-type")?.startsWith("image/")) {
          screenshotBuffer = Buffer.from(await response.arrayBuffer());
          mimeType = response.headers.get("content-type") ?? "image/jpeg";
        }
      } catch (error) {
        logger.warn("Could not load YouTube thumbnail for report screenshot", {
          videoId: item.video.id,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }

    if (!screenshotBuffer) continue;
    const finalMimeType = mimeType.toLowerCase();
    const extension = finalMimeType.includes("png")
      ? "png"
      : finalMimeType.includes("jpeg") || finalMimeType.includes("jpg")
        ? "jpeg"
        : null;
    if (!extension) {
      logger.warn("Skipping report screenshot with unsupported image format", {
        videoId: item.video.id,
        mimeType,
      });
      continue;
    }
    screenshots.push({
      videoId: item.video.id,
      title: item.video.title,
      publishedAt: item.video.published_at ?? "",
      buffer: screenshotBuffer,
      extension,
    });
  }
  return screenshots;
}

export async function GET(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const supabase = actor.supabase;

    if (
      actor.primaryClientId &&
      (await isBilledUserWorkspace(supabase, actor.primaryClientId))
    ) {
      const entitlements = await getWorkspaceEntitlements(supabase, actor.primaryClientId);
      try {
        assertFeatureAllowed(entitlements, "exports", "exports");
      } catch (err) {
        if (err instanceof AppError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: err.statusCode },
          );
        }
        throw err;
      }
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
      let targetSlug: string | undefined;
      const targetIds = new Set(ormItems.map((item) => item.video.target_id));
      const targetId = targetIds.size === 1 ? targetIds.values().next().value : undefined;
      if (targetId) {
        const { data: target, error: targetError } = await supabase
          .from("targets")
          .select("slug")
          .eq("id", targetId)
          .maybeSingle();
        if (targetError) {
          return NextResponse.json({ error: targetError.message }, { status: 500 });
        }
        targetSlug = target?.slug;
      }
      const ormData = buildOrmTrackerDatasets(ormItems, targetSlug);
      const screenshotUrls = new Set([
        ...ormData.overallReport.map((row) => row.link),
        ...ormData.pafSubmission.map((row) => row.link),
      ]);
      const screenshotItems = ormItems.filter((item) =>
        screenshotUrls.has(item.video.canonical_url),
      );
      const screenshots = await loadReportScreenshots(supabase, screenshotItems);

      const buffer = await buildOrmTrackerXlsxBuffer(ormItems, screenshots, targetSlug);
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
      const screenshots = await loadReportScreenshots(supabase, items);
      const screenshotIds = new Set(screenshots.map((screenshot) => screenshot.videoId));
      const rowsWithScreenshotStatus = rows.map((row) => ({
        ...row,
        screenshotStatus: screenshotIds.has(row.videoId)
          ? "Attached to Evidence Screenshots sheet"
          : "No screenshot captured",
      }));
      const buffer = await buildXlsxBuffer(rowsWithScreenshotStatus, [], screenshots);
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

