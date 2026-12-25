import ExcelJS from "exceljs";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
} from "@/modules/classification/severity";
import type { EnrichedDiscoveryItem } from "@/modules/discovery/queries";
import {
  formatAiDetectionLabel,
  type ExportScreenshotAttachment,
} from "@/modules/export/formatter";
import {
  isOfficialChannelForTarget,
  OFFICIAL_CHANNELS,
} from "@/modules/targets/official-channels";
import { INITIAL_TARGET_SLUG } from "@/modules/targets/defaults";

const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

interface VideoRawMetadataShape {
  statistics?: {
    viewCount?: string | number | null;
    likeCount?: string | number | null;
    commentCount?: string | number | null;
  };
  channelHandle?: string | null;
  channelStatistics?: {
    subscriberCount?: string | number | null;
  };
  channelCountry?: string | null;
}

export interface ExtractedVideoStats {
  views: number | null;
  comments: number | null;
  followers: number | null;
  channelHandle: string | null;
  channelCountry: string | null;
}

export function extractVideoStats(
  rawMetadata: unknown,
): ExtractedVideoStats {
  if (!rawMetadata || typeof rawMetadata !== "object") {
    return {
      views: null,
      comments: null,
      followers: null,
      channelHandle: null,
      channelCountry: null,
    };
  }
  const meta = rawMetadata as VideoRawMetadataShape;
  const rawViews = meta.statistics?.viewCount;
  const rawComments = meta.statistics?.commentCount;
  const rawFollowers = meta.channelStatistics?.subscriberCount;
  const views =
    rawViews !== undefined && rawViews !== null && rawViews !== ""
      ? Number(rawViews)
      : null;
  const followers =
    rawFollowers !== undefined && rawFollowers !== null && rawFollowers !== ""
      ? Number(rawFollowers)
      : null;
  const comments =
    rawComments !== undefined && rawComments !== null && rawComments !== ""
      ? Number(rawComments)
      : null;

  return {
    views: Number.isFinite(views) ? views : null,
    comments: Number.isFinite(comments) ? comments : null,
    followers: Number.isFinite(followers) ? followers : null,
    channelHandle:
      typeof meta.channelHandle === "string" && meta.channelHandle.trim()
        ? meta.channelHandle.trim()
        : null,
    channelCountry:
      typeof meta.channelCountry === "string" && meta.channelCountry.trim()
        ? meta.channelCountry.trim()
        : null,
  };
}

function formatPlatformLabel(platform: string): string {
  switch (platform.toLowerCase()) {
    case "youtube":
      return "Youtube";
    case "instagram":
      return "Instagram";
    case "facebook":
      return "Facebook";
    default:
      return "Manual";
  }
}

function formatEvidence(item: EnrichedDiscoveryItem): string {
  return item.evidence
    .map((ev) => {
      const ts =
        ev.timestamp_start_ms !== null && ev.timestamp_start_ms >= 0
          ? `${Math.floor(ev.timestamp_start_ms / 60000)}:${String(
              Math.floor((ev.timestamp_start_ms % 60000) / 1000),
            ).padStart(2, "0")}`
          : "N/A";
      return `[${ev.evidence_type} @ ${ts}] ${ev.excerpt}`;
    })
    .join(" | ");
}

function channelIdentifier(item: EnrichedDiscoveryItem, stats: ExtractedVideoStats): string {
  return stats.channelHandle || item.video.channel_name || "Unknown";
}

function isItemOfficial(
  item: EnrichedDiscoveryItem,
  stats: ExtractedVideoStats,
  targetSlug: string | undefined,
): boolean {
  return (
    targetSlug === INITIAL_TARGET_SLUG &&
    isOfficialChannelForTarget(INITIAL_TARGET_SLUG, {
      channelId: item.video.channel_id,
      channelName: item.video.channel_name,
      channelHandle: stats.channelHandle,
    })
  );
}

export interface OrmTrackerDatasets {
  overallReport: Array<{
    srNo: number;
    link: string;
    platform: string;
    channelName: string;
    followers: number | string;
    views: number | string;
    dateUploaded: string;
    comments: number | string;
    channelCountry: string;
    currentStatus: string;
    strikeDate: string;
    removalDate: string;
    nature: string;
    ss: string;
    category: string;
    severityTier: string;
    aiSummary: string;
    evidence: string;
    comment: string;
    billingComment: string;
    aiDetection: string;
  }>;
  scanning: Array<{
    date: string;
    link: string;
    platform: string;
    id: string;
    followers: number | string;
    views: number | string;
    dateUploaded: string;
    comments: number | string;
    channelCountry: string;
    description: string;
    approvalDate: string;
    approval: string;
    comment: string;
    aiCategory: string;
    severityTier: string;
    aiSummary: string;
    evidence: string;
    aiDetection: string;
  }>;
  pafSubmission: Array<{
    link: string;
    platform: string;
    id: string;
    followers: number | string;
    views: number | string;
    dateUploaded: string;
    comments: number | string;
    channelCountry: string;
    reported: string;
    removed: string;
    ss: string;
    comment: string;
    aiCategory: string;
    aiSummary: string;
  }>;
  scan360: Array<{
    link: string;
    description: string;
    channelName: string;
    platform: string;
    channelType: string;
    aiCategory: string;
    targetMatch: string;
    views: number | string;
    dateUploaded: string;
    comments: number | string;
    channelCountry: string;
    aiDetection: string;
  }>;
  repeatChannels: Array<{
    channelName: string;
    platform: string;
    followers: number | string;
    adverseCount: number;
    totalViews: number;
    categories: string;
    topVideoLink: string;
  }>;
  officialChannels: Array<{
    platform: string;
    channel: string;
    type: string;
    language: string;
    link: string;
  }>;
}

export function buildOrmTrackerDatasets(
  items: EnrichedDiscoveryItem[],
  targetSlug?: string,
): OrmTrackerDatasets {
  const enrichedWithStats = items.map((item) => {
    const stats = extractVideoStats(item.video.raw_metadata);
    const official = isItemOfficial(item, stats, targetSlug);
    return { item, stats, official };
  });

  // 1. Overall Report: confirmed or flagged non-official adverse items, sorted by Views desc
  const overallCandidates = enrichedWithStats
    .filter(({ item, official }) => {
      if (official) return false;
      if (item.latestReview?.decision === "DISMISSED") return false;
      if (!item.latestAnalysis?.is_about_target) return false;
      return ADVERSE_SET.has(item.effectiveCategory);
    })
    .sort((a, b) => (b.stats.views ?? 0) - (a.stats.views ?? 0));

  const overallReport = overallCandidates.map(({ item, stats }, index) => {
    const currentStatus =
      item.latestReview?.decision === "CONFIRMED"
        ? "Action Needed (Confirmed)"
        : "Action Needed";
    const nature =
      item.video.access_method === "manual_url_submission"
        ? "Submission"
        : "Automated Scan";

    return {
      srNo: index + 1,
      link: item.video.canonical_url,
      platform: formatPlatformLabel(item.video.platform),
      channelName: channelIdentifier(item, stats),
      followers: stats.followers ?? "",
      views: stats.views ?? "",
      dateUploaded: item.video.published_at ?? "",
      comments: stats.comments ?? "",
      channelCountry: stats.channelCountry ?? "",
      currentStatus,
      strikeDate: "",
      removalDate: "",
      nature,
      ss: "",
      category: item.effectiveCategory,
      severityTier: formatSeverityTierLabel(item.severityTier),
      aiSummary: item.latestAnalysis?.summary ?? "",
      evidence: formatEvidence(item),
      comment: item.latestReview?.notes ?? "",
      billingComment: "",
      aiDetection: formatAiDetectionLabel(item.latestAnalysis),
    };
  });

  // 2. Scanning: all third-party (non-official) discoveries sorted by Views desc
  const scanning = enrichedWithStats
    .filter(({ official }) => !official)
    .sort((a, b) => (b.stats.views ?? 0) - (a.stats.views ?? 0))
    .map(({ item, stats }) => {
      const isAdverse =
        Boolean(item.latestAnalysis?.is_about_target) &&
        ADVERSE_SET.has(item.effectiveCategory);
      const approval =
        item.latestReview?.decision === "DISMISSED"
          ? "false"
          : item.latestReview?.decision === "CONFIRMED" || isAdverse
            ? "true"
            : item.latestAnalysis
              ? "false"
              : "pending";
      const approvalDate = item.latestReview?.created_at
        ? item.latestReview.created_at.slice(0, 10)
        : item.latestAnalysis?.created_at
          ? item.latestAnalysis.created_at.slice(0, 10)
          : "";
      const comment =
        item.latestReview?.notes ||
        (approval === "false" && item.latestAnalysis ? "No action" : "");

      return {
        date: item.video.discovered_at.slice(0, 10),
        link: item.video.canonical_url,
        platform: formatPlatformLabel(item.video.platform),
        id: channelIdentifier(item, stats),
        followers: stats.followers ?? "",
        views: stats.views ?? "",
        dateUploaded: item.video.published_at ?? "",
        comments: stats.comments ?? "",
        channelCountry: stats.channelCountry ?? "",
        description: item.video.title || item.video.description.slice(0, 200),
        approvalDate,
        approval,
        comment,
        aiCategory: item.effectiveCategory,
        severityTier: formatSeverityTierLabel(
          item.severityTier ?? computeSeverityTier(item.effectiveCategory),
        ),
        aiSummary: item.latestAnalysis?.summary ?? "",
        evidence: formatEvidence(item),
        aiDetection: formatAiDetectionLabel(item.latestAnalysis),
      };
    });

  // 3. Manual submissions: direct URL submissions
  const pafSubmission = enrichedWithStats
    .filter(({ item }) => item.video.access_method === "manual_url_submission")
    .map(({ item, stats }) => ({
      link: item.video.canonical_url,
      platform: formatPlatformLabel(item.video.platform),
      id: channelIdentifier(item, stats),
      followers: stats.followers ?? "",
      views: stats.views ?? "",
      dateUploaded: item.video.published_at ?? "",
      comments: stats.comments ?? "",
      channelCountry: stats.channelCountry ?? "",
      reported: item.latestReview?.decision === "CONFIRMED" ? "true" : "false",
      removed: "false",
      ss: "",
      comment: item.latestReview?.notes ?? "",
      aiCategory: item.effectiveCategory,
      aiSummary: item.latestAnalysis?.summary ?? "",
    }));

  // 4. 360 Scan: complete analyzed ecosystem view
  const scan360 = enrichedWithStats.map(({ item, stats, official }) => ({
    link: item.video.canonical_url,
    description: item.video.title || item.video.description.slice(0, 200),
    channelName: channelIdentifier(item, stats),
    platform: formatPlatformLabel(item.video.platform),
    channelType: official ? "Official" : "Third-Party",
    aiCategory: item.effectiveCategory,
    targetMatch: item.latestAnalysis
      ? item.latestAnalysis.is_about_target
        ? "Yes"
        : "No"
      : "Unanalyzed",
    views: stats.views ?? "",
    dateUploaded: item.video.published_at ?? "",
    comments: stats.comments ?? "",
    channelCountry: stats.channelCountry ?? "",
    aiDetection: formatAiDetectionLabel(item.latestAnalysis),
  }));

  // 5. Repeat Channels: group third-party adverse videos by channel
  const channelGroups = new Map<
    string,
    {
      channelName: string;
      platform: string;
      followers: number | null;
      adverseCount: number;
      totalViews: number;
      categories: Set<string>;
      topVideoViews: number;
      topVideoLink: string;
    }
  >();

  for (const { item, stats } of overallCandidates) {
    const chKey = `${item.video.platform}:${channelIdentifier(item, stats).toLowerCase()}`;
    const existing = channelGroups.get(chKey);
    const views = stats.views ?? 0;
    if (!existing) {
      channelGroups.set(chKey, {
        channelName: channelIdentifier(item, stats),
        platform: formatPlatformLabel(item.video.platform),
        followers: stats.followers,
        adverseCount: 1,
        totalViews: views,
        categories: new Set([item.effectiveCategory]),
        topVideoViews: views,
        topVideoLink: item.video.canonical_url,
      });
    } else {
      existing.adverseCount += 1;
      existing.totalViews += views;
      existing.categories.add(item.effectiveCategory);
      if (stats.followers !== null && (existing.followers ?? 0) < stats.followers) {
        existing.followers = stats.followers;
      }
      if (views >= existing.topVideoViews) {
        existing.topVideoViews = views;
        existing.topVideoLink = item.video.canonical_url;
      }
    }
  }

  const repeatChannels = Array.from(channelGroups.values())
    .sort((a, b) => b.adverseCount - a.adverseCount || b.totalViews - a.totalViews)
    .map((group) => ({
      channelName: group.channelName,
      platform: group.platform,
      followers: group.followers ?? "",
      adverseCount: group.adverseCount,
      totalViews: group.totalViews,
      categories: Array.from(group.categories).join(", "),
      topVideoLink: group.topVideoLink,
    }));

  // 6. Official Channels reference directory
  const officialChannels =
    targetSlug === INITIAL_TARGET_SLUG
      ? OFFICIAL_CHANNELS.map((channel) => ({
          platform: channel.platform,
          channel: channel.channelCode,
          type: channel.channelType,
          language: channel.language,
          link: channel.link,
        }))
      : [];

  return {
    overallReport,
    scanning,
    pafSubmission,
    scan360,
    repeatChannels,
    officialChannels,
  };
}

function styleOrmHeaderRow(sheet: ExcelJS.Worksheet): void {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0000FF" },
  };
  headerRow.alignment = { vertical: "middle" };
}

function applyHyperlink(row: ExcelJS.Row, colKey: string, url: string): void {
  if (!url) return;
  const cell = row.getCell(colKey);
  cell.value = { text: url, hyperlink: url };
  cell.font = { color: { argb: "FF0284C7" }, underline: true };
}

export async function buildOrmTrackerXlsxBuffer(
  items: EnrichedDiscoveryItem[],
  screenshots: ExportScreenshotAttachment[] = [],
  targetSlug?: string,
): Promise<Buffer> {
  const data = buildOrmTrackerDatasets(items, targetSlug);
  const videoById = new Map(items.map((item) => [item.video.id, item.video]));
  const screenshotUrls = new Set(
    screenshots.flatMap((screenshot) => {
      const url = videoById.get(screenshot.videoId)?.canonical_url;
      return url ? [url] : [];
    }),
  );
  for (const row of data.overallReport) {
    row.ss = screenshotUrls.has(row.link)
      ? "Attached - see Evidence Screenshots"
      : "Screenshot not captured";
  }
  for (const row of data.pafSubmission) {
    row.ss = screenshotUrls.has(row.link)
      ? "Attached - see Evidence Screenshots"
      : "Screenshot not captured";
  }
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Reputation Intelligence Engine";
  workbook.created = new Date();

  // Tab 1: Overall Report
  const overallSheet = workbook.addWorksheet("Overall Report", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  overallSheet.columns = [
    { header: "Sr No.", key: "srNo", width: 9 },
    { header: "Links", key: "link", width: 46 },
    { header: "Platform", key: "platform", width: 14 },
    { header: "Channel Name", key: "channelName", width: 28 },
    { header: "Followers", key: "followers", width: 14 },
    { header: "Views", key: "views", width: 14 },
    { header: "Date Uploaded", key: "dateUploaded", width: 24 },
    { header: "Platform Comments", key: "comments", width: 18 },
    { header: "Channel Country", key: "channelCountry", width: 18 },
    { header: "Current Status", key: "currentStatus", width: 24 },
    { header: "Strike Date", key: "strikeDate", width: 14 },
    { header: "Removal Date", key: "removalDate", width: 14 },
    { header: "Nature", key: "nature", width: 18 },
    { header: "Screenshot evidence", key: "ss", width: 38 },
    { header: "Category", key: "category", width: 22 },
    { header: "Severity Tier", key: "severityTier", width: 32 },
    { header: "AI Summary", key: "aiSummary", width: 44 },
    { header: "Evidence & Timestamps", key: "evidence", width: 42 },
    { header: "Comment", key: "comment", width: 28 },
    { header: "Billing Comment", key: "billingComment", width: 20 },
    { header: "AI Detection", key: "aiDetection", width: 30 },
  ];
  styleOrmHeaderRow(overallSheet);
  for (const item of data.overallReport) {
    const row = overallSheet.addRow(item);
    row.getCell("srNo").value = { formula: "ROW()-1", result: item.srNo };
    applyHyperlink(row, "link", item.link);
  }

  // Tab 2: Scanning
  const scanningSheet = workbook.addWorksheet("Scanning", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  scanningSheet.columns = [
    { header: "Date", key: "date", width: 13 },
    { header: "Links", key: "link", width: 46 },
    { header: "Platform", key: "platform", width: 14 },
    { header: "ID", key: "id", width: 28 },
    { header: "Followers", key: "followers", width: 14 },
    { header: "Views", key: "views", width: 14 },
    { header: "Date Uploaded", key: "dateUploaded", width: 24 },
    { header: "Platform Comments", key: "comments", width: 18 },
    { header: "Channel Country", key: "channelCountry", width: 18 },
    { header: "Description", key: "description", width: 44 },
    { header: "Approval Date", key: "approvalDate", width: 15 },
    { header: "Approval", key: "approval", width: 12 },
    { header: "Comment", key: "comment", width: 28 },
    { header: "AI Category", key: "aiCategory", width: 22 },
    { header: "Severity Tier", key: "severityTier", width: 30 },
    { header: "AI Summary", key: "aiSummary", width: 44 },
    { header: "Evidence & Timestamps", key: "evidence", width: 40 },
    { header: "AI Detection", key: "aiDetection", width: 30 },
  ];
  styleOrmHeaderRow(scanningSheet);
  for (const item of data.scanning) {
    const row = scanningSheet.addRow(item);
    applyHyperlink(row, "link", item.link);
  }

  // Tab 3: Manual submissions
  const pafSheet = workbook.addWorksheet("Manual Submissions", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  pafSheet.columns = [
    { header: "Links", key: "link", width: 46 },
    { header: "Platform", key: "platform", width: 14 },
    { header: "ID", key: "id", width: 28 },
    { header: "Followers", key: "followers", width: 14 },
    { header: "Views", key: "views", width: 14 },
    { header: "Date Uploaded", key: "dateUploaded", width: 24 },
    { header: "Platform Comments", key: "comments", width: 18 },
    { header: "Channel Country", key: "channelCountry", width: 18 },
    { header: "Reported", key: "reported", width: 12 },
    { header: "Removed", key: "removed", width: 12 },
    { header: "Screenshot evidence", key: "ss", width: 38 },
    { header: "Comment", key: "comment", width: 32 },
    { header: "AI Category", key: "aiCategory", width: 20 },
    { header: "AI Summary", key: "aiSummary", width: 44 },
  ];
  styleOrmHeaderRow(pafSheet);
  for (const item of data.pafSubmission) {
    const row = pafSheet.addRow(item);
    applyHyperlink(row, "link", item.link);
  }

  // Tab 4: 360 Scan
  const scan360Sheet = workbook.addWorksheet("360 Scan", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  scan360Sheet.columns = [
    { header: "Link", key: "link", width: 46 },
    { header: "Description", key: "description", width: 48 },
    { header: "Channel Name", key: "channelName", width: 28 },
    { header: "Platform", key: "platform", width: 14 },
    { header: "Channel Type", key: "channelType", width: 15 },
    { header: "AI Category", key: "aiCategory", width: 20 },
    { header: "Target Match", key: "targetMatch", width: 14 },
    { header: "Views", key: "views", width: 14 },
    { header: "Date Uploaded", key: "dateUploaded", width: 24 },
    { header: "Platform Comments", key: "comments", width: 18 },
    { header: "Channel Country", key: "channelCountry", width: 18 },
    { header: "AI Detection", key: "aiDetection", width: 30 },
  ];
  styleOrmHeaderRow(scan360Sheet);
  for (const item of data.scan360) {
    const row = scan360Sheet.addRow(item);
    applyHyperlink(row, "link", item.link);
  }

  // Tab 5: Repeat Channels
  const repeatSheet = workbook.addWorksheet("Repeat Channels", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  repeatSheet.columns = [
    { header: "Channel / Handle", key: "channelName", width: 30 },
    { header: "Platform", key: "platform", width: 14 },
    { header: "Followers", key: "followers", width: 14 },
    { header: "Adverse Video Count", key: "adverseCount", width: 20 },
    { header: "Total Views", key: "totalViews", width: 16 },
    { header: "Categories", key: "categories", width: 30 },
    { header: "Top Video Link", key: "topVideoLink", width: 46 },
  ];
  styleOrmHeaderRow(repeatSheet);
  for (const item of data.repeatChannels) {
    const row = repeatSheet.addRow(item);
    applyHyperlink(row, "topVideoLink", item.topVideoLink);
  }

  // Tab 6: Official Channel
  const officialSheet = workbook.addWorksheet("Official Channel", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  officialSheet.columns = [
    { header: "Platform", key: "platform", width: 14 },
    { header: "Channel", key: "channel", width: 22 },
    { header: "Type", key: "type", width: 14 },
    { header: "Language", key: "language", width: 16 },
    { header: "Link", key: "link", width: 52 },
  ];
  styleOrmHeaderRow(officialSheet);
  for (const item of data.officialChannels) {
    const row = officialSheet.addRow(item);
    applyHyperlink(row, "link", item.link);
  }

  if (screenshots.length > 0) {
    const screenshotSheet = workbook.addWorksheet("Evidence Screenshots", {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    screenshotSheet.columns = [
      { header: "Video ID", key: "videoId", width: 38 },
      { header: "Video Link", key: "link", width: 46 },
      { header: "Date Uploaded", key: "dateUploaded", width: 24 },
      { header: "Screenshot", key: "screenshot", width: 42 },
    ];
    styleOrmHeaderRow(screenshotSheet);
    for (const screenshot of screenshots) {
      const video = videoById.get(screenshot.videoId);
      if (!video) continue;
      const row = screenshotSheet.addRow({
        videoId: screenshot.videoId,
        link: video.canonical_url,
        dateUploaded: video.published_at ?? "",
      });
      row.height = 100;
      applyHyperlink(row, "link", video.canonical_url);
      const imageId = workbook.addImage({
        base64: screenshot.buffer.toString("base64"),
        extension: screenshot.extension,
      });
      screenshotSheet.addImage(imageId, {
        tl: { col: 3, row: row.number - 1 },
        ext: { width: 280, height: 90 },
        editAs: "oneCell",
      });
    }
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
