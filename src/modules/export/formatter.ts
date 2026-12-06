import ExcelJS from "exceljs";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
  type SeverityTier,
} from "@/modules/classification/severity";
import type { ContentCategory } from "@/modules/providers/types";
import type { Database } from "@/lib/supabase/types";

type AnalysisRow = Database["public"]["Tables"]["analyses"]["Row"];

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
  publishedAt: string;
  discoveredAt: string;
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
  aiDetection: string;
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function buildCsvString(rows: ExportIntelligenceRow[]): string {
  const headers = [
    "Video ID",
    "Platform",
    "Platform Video ID",
    "Category",
    "Severity Tier",
    "Is About Target",
    "Identity Confidence",
    "Category Confidence",
    "Title",
    "Channel",
    "Original URL",
    "Access Method",
    "Ingestion Status",
    "Published At",
    "Discovered At",
    "AI Summary",
    "Reasoning",
    "Evidence & Timestamps",
    "Extracted Claims",
    "Latest Review Decision",
    "AI Detection",
  ];

  const lines = [headers.map(escapeCsvCell).join(",")];

  for (const row of rows) {
    lines.push(
      [
        row.videoId,
        row.platform,
        row.platformVideoId,
        row.category,
        formatSeverityTierLabel(row.severityTier ?? computeSeverityTier(row.category)),
        row.isAboutTarget === null ? "" : row.isAboutTarget ? "TRUE" : "FALSE",
        row.identityConfidence ?? "",
        row.categoryConfidence ?? "",
        row.title,
        row.channelName,
        row.originalUrl,
        row.accessMethod,
        row.ingestionStatus,
        row.publishedAt,
        row.discoveredAt,
        row.aiSummary,
        row.reasoning,
        row.evidenceSummary,
        row.claimsSummary,
        row.latestReviewDecision,
        row.aiDetection,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  // Include UTF-8 BOM so Devanagari/Hindi characters open cleanly in Microsoft Excel.
  return `\uFEFF${lines.join("\r\n")}`;
}

export async function buildXlsxBuffer(
  rows: ExportIntelligenceRow[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Reputation Intelligence Engine";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Reputation Intelligence", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: "Platform", key: "platform", width: 12 },
    { header: "Category", key: "category", width: 22 },
    { header: "About Target", key: "isAboutTarget", width: 14 },
    { header: "Identity Conf.", key: "identityConfidence", width: 14 },
    { header: "Category Conf.", key: "categoryConfidence", width: 14 },
    { header: "Title", key: "title", width: 40 },
    { header: "Channel", key: "channelName", width: 24 },
    { header: "Original URL", key: "originalUrl", width: 42 },
    { header: "AI Summary", key: "aiSummary", width: 48 },
    { header: "Evidence & Timestamps", key: "evidenceSummary", width: 46 },
    { header: "Extracted Claims", key: "claimsSummary", width: 40 },
    { header: "Review Decision", key: "latestReviewDecision", width: 18 },
    { header: "Access Method", key: "accessMethod", width: 22 },
    { header: "Published At", key: "publishedAt", width: 22 },
    { header: "Discovered At", key: "discoveredAt", width: 22 },
    { header: "Severity Tier", key: "severityTier", width: 34 },
    { header: "AI Detection", key: "aiDetection", width: 30 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F172A" },
  };

  for (const item of rows) {
    const row = sheet.addRow({
      platform: item.platform,
      category: item.category,
      isAboutTarget:
        item.isAboutTarget === null
          ? "Unanalyzed"
          : item.isAboutTarget
            ? "Yes"
            : "No",
      identityConfidence: item.identityConfidence ?? "",
      categoryConfidence: item.categoryConfidence ?? "",
      title: item.title,
      channelName: item.channelName,
      originalUrl: item.originalUrl,
      aiSummary: item.aiSummary,
      evidenceSummary: item.evidenceSummary,
      claimsSummary: item.claimsSummary,
      latestReviewDecision: item.latestReviewDecision,
      accessMethod: item.accessMethod,
      publishedAt: item.publishedAt,
      discoveredAt: item.discoveredAt,
      severityTier: formatSeverityTierLabel(
        item.severityTier ?? computeSeverityTier(item.category),
      ),
      aiDetection: item.aiDetection,
    });

    const urlCell = row.getCell("originalUrl");
    if (item.originalUrl) {
      urlCell.value = {
        text: item.originalUrl,
        hyperlink: item.originalUrl,
      };
      urlCell.font = { color: { argb: "FF0284C7" }, underline: true };
    }
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

