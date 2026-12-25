import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { runDiscoveryScan } from "@/modules/discovery/service";
import { runDetection } from "@/modules/detection/service";
import {
  extractMediaForDetection,
  transcribeForDetection,
} from "@/modules/pipeline/enrichment";
import { SourcePlatformSchema } from "@/modules/providers/types";
import { captureEvidenceForMatch } from "@/modules/evidence/capture";
import { generatePeriodReport } from "@/modules/export/report";
import type { JobRow } from "@/modules/queue/service";

export interface JobHandlerContext {
  supabase: SupabaseClient<Database>;
  job: JobRow;
}

export interface JobHandlerResult {
  note?: string;
}

export type JobHandler = (ctx: JobHandlerContext) => Promise<JobHandlerResult | void>;

function readString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Real discovery pipeline (SN-1/2/3/4): read the enqueued scan request, run the
 * platform connector through the shared pipeline, and report a short note. The
 * pipeline itself handles de-duplication, metrics and connector pausing.
 */
const discoveryScanHandler: JobHandler = async ({ job }) => {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const targetId = readString(payload, "targetId");
  if (!targetId) {
    throw new Error("discovery.scan payload is missing targetId.");
  }

  const platform = SourcePlatformSchema.catch("youtube").parse(payload.platform);
  const maxResultsPerQuery = Number(payload.maxResultsPerQuery) || 10;

  const summary = await runDiscoveryScan({
    targetId,
    platform,
    maxResultsPerQuery,
    triggeredBy: readString(payload, "triggeredBy"),
    triggerType: "manual",
    searchId: readString(payload, "searchId"),
    scanRunId: readString(payload, "scanRunId"),
  });

  return {
    note:
      `discovery.scan ${summary.status}: ${summary.videosDiscovered} new videos, ` +
      `${summary.queriesExecuted}/${summary.queriesAttempted} queries succeeded, ` +
      `${summary.errors.length} query error(s), ${summary.costUnits} quota units` +
      (summary.errors[0] ? `; first error: ${summary.errors[0].message}` : ""),
  };
};

/**
 * Real detection pipeline (Sprint 4): run the detection chain over one content
 * item against the search that found it, scoring and persisting an explainable
 * Match (or a logged ExclusionEvent when stage 5 drops the candidate).
 */
const detectAnalyzeHandler: JobHandler = async ({ supabase, job }) => {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const contentItemId = readString(payload, "contentItemId");
  const searchId = readString(payload, "searchId");
  if (!contentItemId) {
    throw new Error("detect.analyze payload is missing contentItemId.");
  }
  if (!searchId) {
    throw new Error("detect.analyze payload is missing searchId.");
  }

  const { error: startError } = await supabase
    .from("discovered_videos")
    .update({ ingestion_status: "analyzing", last_error: null })
    .eq("id", contentItemId);
  if (startError) throw new Error(`Failed to mark content as analyzing: ${startError.message}`);

  let result: Awaited<ReturnType<typeof runDetection>>;
  try {
    result = await runDetection({
      supabase,
      contentItemId,
      searchId,
      scanRunId: readString(payload, "scanRunId"),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Detection failed.";
    const { error: failureStatusError } = await supabase
      .from("discovered_videos")
      .update({ ingestion_status: "failed", last_error: message })
      .eq("id", contentItemId);
    if (failureStatusError) {
      throw new Error(`${message}; failed to persist detection failure status: ${failureStatusError.message}`);
    }
    throw error;
  }
  const { error: statusError } = await supabase
    .from("discovered_videos")
    .update({ ingestion_status: "analyzed", last_error: null })
    .eq("id", contentItemId);
  if (statusError) throw new Error(`Failed to mark content as analyzed: ${statusError.message}`);

  switch (result.outcome) {
    case "match":
      return { note: `detect.analyze match ${result.matchId}: confidence ${result.confidence}` };
    case "excluded":
      return { note: `detect.analyze excluded: ${result.reason}` };
    default:
      return { note: `detect.analyze skipped: ${result.reason}` };
  }
};

function readEnrichmentContext(job: JobRow): {
  contentItemId: string;
  searchId: string;
  clientId: string | null;
  scanRunId: string | null;
} {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const contentItemId = readString(payload, "contentItemId");
  const searchId = readString(payload, "searchId");
  if (!contentItemId) throw new Error(`${job.job_type} payload is missing contentItemId.`);
  if (!searchId) throw new Error(`${job.job_type} payload is missing searchId.`);
  return {
    contentItemId,
    searchId,
    clientId: job.client_id,
    scanRunId: readString(payload, "scanRunId"),
  };
}

const extractMediaHandler: JobHandler = async ({ supabase, job }) => {
  const result = await extractMediaForDetection(supabase, readEnrichmentContext(job));
  return {
    note: `extract.media ${result.assetCount} assets, transcript=${result.transcriptReady}, OCR=${result.ocrCount}${
      result.warnings.length ? `; warnings: ${result.warnings.join(" | ")}` : ""
    }`,
  };
};

const transcribeAudioHandler: JobHandler = async ({ supabase, job }) => {
  const result = await transcribeForDetection(supabase, readEnrichmentContext(job));
  return {
    note: `transcribe.audio ${result.note}`,
  };
};

/**
 * Evidence capture (Sprint 6, EV-1…EV-5): build a write-once evidence pack for
 * a confirmed match. Runs in the worker so heavy capture never blocks a web
 * request. The payload carries the match id and the user who confirmed it.
 */
const evidenceCaptureHandler: JobHandler = async ({ supabase, job }) => {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const matchId = readString(payload, "matchId");
  if (!matchId) {
    throw new Error("evidence.capture payload is missing matchId.");
  }
  const capturedBy = readString(payload, "capturedBy");

  const result = await captureEvidenceForMatch(supabase, {
    matchId,
    capturedBy,
  });

  return {
    note: `evidence.capture v${result.version}: ${result.fileCount} files, ${result.byteSize} bytes, sha256 ${result.sha256}`,
  };
};

const exportReportHandler: JobHandler = async ({ supabase, job }) => {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const reportId = readString(payload, "reportId");
  if (!reportId) {
    throw new Error("export.report payload is missing reportId.");
  }

  const result = await generatePeriodReport(supabase, reportId);
  return {
    note: `export.report ${result.rowCount} rows, ${result.byteSize} bytes, sha256 ${result.sha256}`,
  };
};

/** Job-type → handler registry for the implemented Phase-1 queue stages. */
export const JOB_HANDLERS: Record<string, JobHandler> = {
  "discovery.scan": discoveryScanHandler,
  "extract.media": extractMediaHandler,
  "transcribe.audio": transcribeAudioHandler,
  "detect.analyze": detectAnalyzeHandler,
  "evidence.capture": evidenceCaptureHandler,
  "export.report": exportReportHandler,
};

export function resolveHandler(jobType: string): JobHandler | null {
  return JOB_HANDLERS[jobType] ?? null;
}
