import ExcelJS from "exceljs";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { parseVideoUrl } from "@/modules/dedup/url";
import type { SourcePlatform } from "@/modules/providers/types";

const logger = createLogger("tracker-import");

/**
 * A single spreadsheet row expressed as header -> cell value. Sheets are read
 * generically: any "links" column is located by header name rather than a fixed
 * schema, so historic trackers of varying layouts can be ingested.
 */
export type TrackerRow = Record<string, string>;

export interface InvalidTrackerLink {
  value: string;
  reason: string;
}

export interface PlannedImportEntry {
  platform: SourcePlatform;
  platformVideoId: string;
  canonicalUrl: string;
  normalizedUrl: string;
  isShort: boolean;
  title: string;
  channelName: string | null;
  tracker: TrackerRow;
}

export interface TrackerImportPlan {
  rowsScanned: number;
  linksFound: number;
  entries: PlannedImportEntry[];
  duplicates: number;
  invalid: InvalidTrackerLink[];
  ignored: InvalidTrackerLink[];
}

export interface TrackerImportSummary {
  rowsScanned: number;
  linksFound: number;
  inserted: number;
  updated: number;
  duplicates: number;
  invalid: InvalidTrackerLink[];
  ignored: InvalidTrackerLink[];
  errors: Array<{ value: string; message: string }>;
}

const ABSOLUTE_URL_PATTERN = /https?:\/\/[^\s"'<>|]+/gi;
const BARE_DOMAIN_PATTERN =
  /(?:^|[\s,;])((?:www\.|m\.)?(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.watch)\/[^\s"'<>|,;]+)/gi;

// A column is treated as a link column when its header looks link-ish but not
// like an incidental title/metric/lifecycle column.
const LINK_COLUMN_PATTERN = /(link|url|video|reel|post|shorts?)/i;
const NON_LINK_COLUMN_PATTERN =
  /(date|count|views?|likes?|comments?|status|report|remov|strike|screenshot|\bss\b|bill|note|amount|followers?|subscriber|title|caption|name|channel|handle|account|descr)/i;
const TITLE_COLUMN_PATTERN = /(title|caption)/i;
const CHANNEL_COLUMN_PATTERN = /(channel|account|handle|uploader|creator)/i;

function cleanUrl(raw: string): string {
  return raw.trim().replace(/[).,;]+$/, "");
}

/**
 * Extract every http(s) video URL from a cell, including scheme-less
 * "youtube.com/..." / "youtu.be/..." links that spreadsheets commonly store.
 */
export function extractUrlsFromCell(cell: string): string[] {
  if (!cell) return [];
  const found = new Set<string>();

  for (const match of cell.match(ABSOLUTE_URL_PATTERN) ?? []) {
    const cleaned = cleanUrl(match);
    if (cleaned) found.add(cleaned);
  }

  for (const match of cell.matchAll(BARE_DOMAIN_PATTERN)) {
    const candidate = cleanUrl(match[1] ?? "");
    if (candidate) found.add(`https://${candidate}`);
  }

  return Array.from(found);
}

export function findLinkColumnKeys(keys: string[]): string[] {
  return keys.filter((key) => {
    const trimmed = key.trim();
    if (!trimmed) return false;
    if (NON_LINK_COLUMN_PATTERN.test(trimmed)) return false;
    return LINK_COLUMN_PATTERN.test(trimmed);
  });
}

function findFirstMatchingKey(keys: string[], pattern: RegExp): string | null {
  return keys.find((key) => pattern.test(key.trim())) ?? null;
}

function splitCsvRecords(csv: string): string[][] {
  const text = csv.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      record.push(field);
      field = "";
    } else if (ch === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  return records;
}

/** Parse a CSV string (RFC 4180 quoted fields) into header-keyed rows. */
export function parseCsvToRows(csv: string): TrackerRow[] {
  const records = splitCsvRecords(csv);
  if (records.length === 0) return [];

  const header = (records[0] ?? []).map((h) => h.trim());

  const rows: TrackerRow[] = [];
  for (let i = 1; i < records.length; i += 1) {
    const record = records[i] ?? [];
    if (record.every((value) => value.trim() === "")) continue;
    const row: TrackerRow = {};
    header.forEach((key, idx) => {
      if (!key) return;
      row[key] = (record[idx] ?? "").trim();
    });
    rows.push(row);
  }

  return rows;
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();

  if (typeof value === "object") {
    const record = value as unknown as Record<string, unknown>;
    if (typeof record.hyperlink === "string" && record.hyperlink) return record.hyperlink;
    if (Array.isArray(record.richText)) {
      return (record.richText as Array<{ text?: string }>)
        .map((part) => part.text ?? "")
        .join("");
    }
    if (typeof record.text === "string") return record.text;
    if (record.result !== undefined && record.result !== null) return String(record.result);
  }

  return String(value);
}

/** Read every sheet of an XLSX workbook into header-keyed rows. */
export async function parseXlsxToRows(
  buffer: Buffer | ArrayBuffer | Uint8Array,
): Promise<TrackerRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as ArrayBuffer);

  const rows: TrackerRow[] = [];

  workbook.eachSheet((sheet) => {
    let header: string[] | null = null;

    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values: string[] = [];
      for (let col = 1; col <= row.cellCount; col += 1) {
        values.push(cellToString(row.getCell(col).value).trim());
      }

      if (values.every((value) => value === "")) return;

      if (!header) {
        header = values;
        return;
      }

      const parsed: TrackerRow = {};
      header.forEach((key, idx) => {
        if (!key) return;
        parsed[key] = values[idx] ?? "";
      });
      parsed.__sheet = sheet.name;
      rows.push(parsed);
    });
  });

  return rows;
}

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Turn parsed rows into a de-duplicated plan of importable video entries.
 * Pure: performs URL parsing/canonicalization and in-file de-duplication only.
 */
export function planTrackerImport(rows: TrackerRow[]): TrackerImportPlan {
  const plan: TrackerImportPlan = {
    rowsScanned: rows.length,
    linksFound: 0,
    entries: [],
    duplicates: 0,
    invalid: [],
    ignored: [],
  };
  if (rows.length === 0) return plan;

  const keySet = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) keySet.add(key);
  }
  const keys = Array.from(keySet);
  const linkKeys = findLinkColumnKeys(keys);
  const titleKey = findFirstMatchingKey(keys, TITLE_COLUMN_PATTERN);
  const channelKey = findFirstMatchingKey(keys, CHANNEL_COLUMN_PATTERN);

  if (linkKeys.length === 0) {
    logger.warn("No link column detected in tracker sheet; nothing to import", { keys });
    return plan;
  }

  const seen = new Set<string>();

  for (const row of rows) {
    for (const linkKey of linkKeys) {
      const cell = row[linkKey];
      if (!cell) continue;

      for (const rawUrl of extractUrlsFromCell(cell)) {
        plan.linksFound += 1;

        let parsed: ReturnType<typeof parseVideoUrl>;
        try {
          parsed = parseVideoUrl(rawUrl);
        } catch (error) {
          plan.invalid.push({
            value: rawUrl,
            reason: error instanceof Error ? error.message : "Unparseable URL",
          });
          continue;
        }

        if (parsed.platform === "manual") {
          plan.ignored.push({ value: rawUrl, reason: "Unsupported platform for import" });
          continue;
        }

        const dedupeKey = `${parsed.platform}:${parsed.platformVideoId}`;
        if (seen.has(dedupeKey)) {
          plan.duplicates += 1;
          continue;
        }
        seen.add(dedupeKey);

        plan.entries.push({
          platform: parsed.platform,
          platformVideoId: parsed.platformVideoId,
          canonicalUrl: parsed.canonicalUrl,
          normalizedUrl: parsed.normalizedUrl,
          isShort: parsed.isShort,
          title:
            (titleKey ? row[titleKey]?.trim() : "") ||
            `${parsed.platform} (${parsed.platformVideoId})`,
          channelName: channelKey ? row[channelKey]?.trim() || null : null,
          tracker: row,
        });
      }
    }
  }

  return plan;
}

export interface TrackerImportCounts {
  inserted: number;
  updated: number;
  failed: number;
  errors: Array<{ value: string; message: string }>;
}

export interface ImportTrackerEntriesOptions {
  targetId: string;
  entries: PlannedImportEntry[];
  importedAt?: string;
}

/**
 * Persist planned entries into `discovered_videos`, idempotent by platform video
 * ID and canonical URL. Repeated imports update the tracked lifecycle metadata
 * in place instead of creating duplicates.
 */
export async function importTrackerEntries(
  options: ImportTrackerEntriesOptions,
): Promise<TrackerImportCounts> {
  const admin = createAdminSupabaseClient();
  const importedAt = options.importedAt ?? new Date().toISOString();
  const counts: TrackerImportCounts = { inserted: 0, updated: 0, failed: 0, errors: [] };

  for (const entry of options.entries) {
    const trackerImport = {
      source: "tracker_import" as const,
      importedAt,
      row: entry.tracker,
    };

    const { data: existingByPlatformId } = await admin
      .from("discovered_videos")
      .select("id, raw_metadata")
      .eq("platform", entry.platform)
      .eq("platform_video_id", entry.platformVideoId)
      .maybeSingle();

    if (existingByPlatformId) {
      const base = asRecord(existingByPlatformId.raw_metadata);
      const merged = {
        ...base,
        trackerImport: { ...asRecord(base.trackerImport as Json), ...trackerImport },
      } as Json;

      const { error } = await admin
        .from("discovered_videos")
        .update({ raw_metadata: merged })
        .eq("id", existingByPlatformId.id);

      if (error) {
        counts.failed += 1;
        counts.errors.push({ value: entry.canonicalUrl, message: error.message });
      } else {
        counts.updated += 1;
      }
      continue;
    }

    const { data: existingByUrl } = await admin
      .from("discovered_videos")
      .select("id")
      .eq("normalized_url", entry.normalizedUrl)
      .limit(1)
      .maybeSingle();

    const { error: insertError } = await admin.from("discovered_videos").insert({
      target_id: options.targetId,
      scan_run_id: null,
      platform: entry.platform,
      platform_video_id: entry.platformVideoId,
      canonical_url: entry.canonicalUrl,
      normalized_url: entry.normalizedUrl,
      access_method: "tracker_import",
      title: entry.title,
      description: "",
      channel_id: null,
      channel_name: entry.channelName,
      published_at: null,
      duration_seconds: null,
      is_short: entry.isShort,
      language: null,
      ingestion_status: "discovered",
      duplicate_of_video_id: existingByUrl?.id ?? null,
      raw_metadata: { trackerImport } as Json,
    });

    if (insertError) {
      counts.failed += 1;
      counts.errors.push({ value: entry.canonicalUrl, message: insertError.message });
      continue;
    }

    counts.inserted += 1;
  }

  return counts;
}

export interface ImportTrackerFileOptions {
  targetId: string;
  buffer: Buffer | ArrayBuffer | Uint8Array;
  format: "csv" | "xlsx";
  importedAt?: string;
}

export function detectTrackerFormat(filename: string): "csv" | "xlsx" {
  return filename.toLowerCase().endsWith(".csv") ? "csv" : "xlsx";
}

/** Parse a tracker file (CSV or XLSX) and import its video links. */
export async function importTrackerFile(
  options: ImportTrackerFileOptions,
): Promise<TrackerImportSummary> {
  const rows =
    options.format === "csv"
      ? parseCsvToRows(Buffer.from(options.buffer as ArrayBuffer).toString("utf8"))
      : await parseXlsxToRows(options.buffer);

  const plan = planTrackerImport(rows);
  const counts = await importTrackerEntries({
    targetId: options.targetId,
    entries: plan.entries,
    importedAt: options.importedAt,
  });

  const summary: TrackerImportSummary = {
    rowsScanned: plan.rowsScanned,
    linksFound: plan.linksFound,
    inserted: counts.inserted,
    updated: counts.updated,
    duplicates: plan.duplicates,
    invalid: plan.invalid,
    ignored: plan.ignored,
    errors: counts.errors,
  };

  logger.info("Tracker import completed", {
    rowsScanned: summary.rowsScanned,
    linksFound: summary.linksFound,
    inserted: summary.inserted,
    updated: summary.updated,
    duplicates: summary.duplicates,
    invalid: summary.invalid.length,
    ignored: summary.ignored.length,
  });

  return summary;
}
