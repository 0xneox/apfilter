import ExcelJS from "exceljs";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
  type SeverityTier,
} from "@/modules/classification/severity";
import type { ContentCategory } from "@/modules/providers/types";
import type { Database } from "@/lib/supabase/types";

type AnalysisRow = Database["public"]["Tables"]["analyses"]["Row"];

export function buildAccountLink(video: {
  platform: string;
  channel_id: string | null;
  channel_name: string | null;
}): string {
  if (video.platform === "youtube" && video.channel_id) {
    return `https://www.youtube.com/channel/${encodeURIComponent(video.channel_id)}`;
  }
  if (video.platform === "instagram" && video.channel_name) {
    const username = video.channel_name.replace(/^@/, "").trim();
    if (/^[A-Za-z0-9._]{1,30}$/.test(username)) {
      return `https://www.instagram.com/${username}/`;
    }
  }
  return "";
}

const AI_LIKELIHOOD_LABELS: Record<string, string> = {
  possible: "Possible AI",
  likely: "Likely AI",
  confirmed: "Confirmed AI",
};

const MANIPULATION_TYPE_LABELS: Record<string, string> = {
  deepfake_face_swap: "Deepfake (face-swap)",
  ai_voiceover: "AI voiceover",
  voice_clone: "Voice clone",
  ai_generated_scene: "AI-generated scene",
  spliced_edit: "Deceptive spliced edit",
  caption_meme_edit: "Caption / meme edit",
};

export function formatAiDetectionLabel(
  analysis: Pick<
    AnalysisRow,
    "is_ai_generated" | "ai_likelihood" | "manipulation_type"
  > | null,
): string {
  if (!analysis) return "";
  const parts: string[] = [];
  const likelihood = analysis.ai_likelihood ?? "none";
  if (analysis.is_ai_generated || likelihood !== "none") {
    const label = AI_LIKELIHOOD_LABELS[likelihood];
    if (label) parts.push(label);
  }
  const manipulationLabel =
    MANIPULATION_TYPE_LABELS[analysis.manipulation_type ?? "none"];
  if (manipulationLabel) parts.push(manipulationLabel);
  return parts.join(" — ");
}

export interface ExportIntelligenceRow {
  videoId: string;
  platform: string;
  platformVideoId: string;
  title: string;
  channelName: string;
  originalUrl: string;
  accessMethod: string;
  ingestionStatus: string;
  liveStatus: string;
  publishedAt: string;
  discoveredAt: string;
  views: number | null;
  comments: number | null;
  channelCountry: string;
  matchConfidence: number | null;
  isAboutTarget: boolean | null;
  identityConfidence: number | null;
  category: ContentCategory | "UNANALYZED";
  severityTier?: SeverityTier;
  categoryConfidence: number | null;
  aiSummary: string;
  reasoning: string;
  evidenceSummary: string;
  claimsSummary: string;
  latestReviewDecision: string;
  decisionMaker: string;
  decisionAt: string;
  accountLink: string;
  evidencePackLink: string;
  screenshotStatus: string;
  evidenceHashes: string;
  aiDetection: string;
}

export const EXPORT_COLUMNS = [
  { key: "videoId", header: "Video ID", width: 38 },
  { key: "platform", header: "Platform", width: 12 },
  { key: "platformVideoId", header: "Platform Video ID", width: 22 },
  { key: "category", header: "Category", width: 22 },
  { key: "severityTier", header: "Severity Tier", width: 34 },
  { key: "isAboutTarget", header: "Is About Target", width: 16 },
  { key: "identityConfidence", header: "Identity Confidence", width: 18 },
  { key: "categoryConfidence", header: "Category Confidence", width: 18 },
  { key: "title", header: "Title", width: 40 },
  { key: "channelName", header: "Channel", width: 24 },
  { key: "originalUrl", header: "Original URL", width: 42 },
  { key: "accessMethod", header: "Access Method", width: 22 },
  { key: "ingestionStatus", header: "Ingestion Status", width: 20 },
  { key: "liveStatus", header: "Live Status", width: 14 },
  { key: "publishedAt", header: "Date Uploaded", width: 22 },
  { key: "views", header: "Views", width: 14 },
  { key: "comments", header: "Comments", width: 14 },
  { key: "channelCountry", header: "Channel Country", width: 20 },
  { key: "discoveredAt", header: "Discovered At", width: 22 },
  { key: "matchConfidence", header: "Match Confidence", width: 18 },
  { key: "aiSummary", header: "AI Summary", width: 48 },
  { key: "reasoning", header: "Reasoning", width: 48 },
  { key: "evidenceSummary", header: "Evidence & Timestamps", width: 46 },
  { key: "claimsSummary", header: "Extracted Claims", width: 40 },
  { key: "latestReviewDecision", header: "Latest Review Decision", width: 22 },
  { key: "decisionMaker", header: "Decision Maker", width: 28 },
  { key: "decisionAt", header: "Decision Time", width: 22 },
  { key: "accountLink", header: "Account Link", width: 42 },
  { key: "evidencePackLink", header: "Evidence Pack Link", width: 54 },
  { key: "screenshotStatus", header: "Evidence Screenshot", width: 28 },
  { key: "evidenceHashes", header: "Evidence SHA-256", width: 72 },
  { key: "aiDetection", header: "AI Detection", width: 30 },
] as const satisfies readonly {
  key: keyof ExportIntelligenceRow;
  header: string;
  width: number;
}[];

const DEFAULT_XLSX_COLUMNS: readonly string[] = [
  "platform", "category", "isAboutTarget", "identityConfidence",
  "categoryConfidence", "title", "channelName", "originalUrl", "aiSummary",
  "evidenceSummary", "claimsSummary", "latestReviewDecision", "accessMethod",
  "publishedAt", "views", "comments", "channelCountry", "discoveredAt",
  "matchConfidence", "liveStatus", "severityTier", "aiDetection",
  "decisionMaker", "decisionAt", "evidencePackLink", "screenshotStatus",
  "evidenceHashes", "accountLink",
];

export interface ExportScreenshotAttachment {
  videoId: string;
  title: string;
  publishedAt: string;
  buffer: Buffer;
  extension: "jpeg" | "png";
}

export function validExportColumns(columns: readonly string[]): string[] {
  const allowed = new Set<string>(EXPORT_COLUMNS.map(({ key }) => key));
  return [...new Set(columns)].filter((column) => allowed.has(column));
}

function selectedExportColumns(columns: readonly string[]) {
  const selected = validExportColumns(columns);
  return selected.length
    ? selected.map((key) => EXPORT_COLUMNS.find((column) => column.key === key)!)
    : EXPORT_COLUMNS;
}

function exportValue(row: ExportIntelligenceRow, key: keyof ExportIntelligenceRow): string | number | boolean {
  if (key === "severityTier") {
    return formatSeverityTierLabel(row.severityTier ?? computeSeverityTier(row.category));
  }
  if (key === "isAboutTarget") {
    return row.isAboutTarget === null ? "Unanalyzed" : row.isAboutTarget ? "Yes" : "No";
  }
  return row[key] ?? "";
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function buildCsvString(rows: ExportIntelligenceRow[], selectedColumns: readonly string[] = []): string {
  const columns = selectedExportColumns(selectedColumns);
  const lines = [columns.map(({ header }) => escapeCsvCell(header)).join(",")];
  for (const row of rows) {
    lines.push(columns.map(({ key }) => escapeCsvCell(
      key === "isAboutTarget"
        ? row.isAboutTarget === null ? "" : row.isAboutTarget ? "TRUE" : "FALSE"
        : exportValue(row, key),
    )).join(","));
  }

  // Include UTF-8 BOM so Devanagari/Hindi characters open cleanly in Microsoft Excel.
  return `\uFEFF${lines.join("\r\n")}`;
}

export async function buildXlsxBuffer(
  rows: ExportIntelligenceRow[],
  selectedColumns: readonly string[] = [],
  screenshots: ExportScreenshotAttachment[] = [],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Reputation Intelligence Engine";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Reputation Intelligence", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  const columns = selectedColumns.length
    ? selectedExportColumns(selectedColumns)
    : EXPORT_COLUMNS.filter(({ key }) => DEFAULT_XLSX_COLUMNS.includes(key));
  sheet.columns = columns.map(({ header, key, width }) => ({ header, key, width }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F172A" },
  };

  for (const item of rows) {
    const row = sheet.addRow(Object.fromEntries(
      columns.map(({ key }) => [key, exportValue(item, key)]),
    ));

    for (const key of ["originalUrl", "accountLink", "evidencePackLink"] as const) {
      const urlColumn = columns.findIndex(({ key: columnKey }) => columnKey === key);
      const url = item[key];
      const urlCell = urlColumn >= 0 ? row.getCell(urlColumn + 1) : null;
      if (urlCell && url) {
        urlCell.value = { text: url, hyperlink: url };
        urlCell.font = { color: { argb: "FF0284C7" }, underline: true };
      }
    }
  }

  if (screenshots.length > 0) {
    const evidenceSheet = workbook.addWorksheet("Evidence Screenshots", {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    evidenceSheet.columns = [
      { header: "Video ID", key: "videoId", width: 38 },
      { header: "Title", key: "title", width: 42 },
      { header: "Date Uploaded", key: "publishedAt", width: 24 },
      { header: "Screenshot", key: "screenshot", width: 42 },
    ];
    evidenceSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    evidenceSheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0F172A" },
    };
    for (const screenshot of screenshots) {
      const row = evidenceSheet.addRow({
        videoId: screenshot.videoId,
        title: screenshot.title,
        publishedAt: screenshot.publishedAt,
      });
      row.height = 100;
      const imageId = workbook.addImage({
        base64: screenshot.buffer.toString("base64"),
        extension: screenshot.extension,
      });
      evidenceSheet.addImage(imageId, {
        tl: { col: 3, row: row.number - 1 },
        ext: { width: 280, height: 90 },
        editAs: "oneCell",
      });
    }
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

