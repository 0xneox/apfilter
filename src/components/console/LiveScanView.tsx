"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  ExternalLink,
  Loader2,
  Radio,
  RefreshCw,
} from "lucide-react";

interface ScanItem {
  id: string;
  matchId: string | null;
  platform: string;
  language: string | null;
  title: string | null;
  url: string;
  channelName: string | null;
  isShort: boolean;
  discoveredAt: string;
  ingestionStatus: string;
  analysisError: string | null;
  riskTier: string;
  riskLabel: string;
  category?: string | null;
  isAboutTarget?: boolean | null;
  summary?: string | null;
  isFilteredOut?: boolean;
}

interface ScanState {
  id: string;
  status: string;
  platform: string;
  searchId: string | null;
  clientId: string | null;
  queriesAttempted: number;
  queriesExecuted: number;
  itemsFetched: number;
  newMatches: number;
  videosDiscovered: number;
  costUnits: number;
  preScreenedOutCount?: number;
  pendingAnalysisCount: number;
  pipelineStatus: string;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  isRunning: boolean;
}

interface LiveScanViewProps {
  scanId: string;
  initialStatus: string;
  initialPlatform: string;
}

const POLL_INTERVAL_MS = 4000;

function riskBadgeStyle(tier: string): string {
  switch (tier) {
    case "HIGH_RISK_DEFAMATION":
      return "border-rose-500/40 bg-rose-500/15 text-rose-200";
    case "TEASING_HARASSMENT":
      return "border-amber-500/40 bg-amber-500/15 text-amber-200";
    case "CRITICAL_OPINION":
      return "border-sky-500/40 bg-sky-500/15 text-sky-200";
    default:
      return "border-slate-700 bg-slate-800 text-slate-400";
  }
}

function statusBadgeStyle(status: string): string {
  switch (status) {
    case "processing":
    case "running":
      return "border-sky-500/40 bg-sky-500/15 text-sky-200";
    case "partial_failure":
      return "border-amber-500/40 bg-amber-500/15 text-amber-200";
    case "completed":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    case "cancelled":
      return "border-slate-700 bg-slate-800 text-slate-300";
    case "failed":
      return "border-rose-500/40 bg-rose-500/15 text-rose-200";
    default:
      return "border-slate-700 bg-slate-800 text-slate-300";
  }
}

function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 0) return "just now";
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function LiveScanView({
  scanId,
  initialStatus,
  initialPlatform,
}: LiveScanViewProps) {
  const [scan, setScan] = useState<ScanState | null>(null);
  const [items, setItems] = useState<ScanItem[]>([]);
  const [showFiltered, setShowFiltered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    setPolling(true);
    try {
      const response = await fetch(`/api/scans/${scanId}`, { cache: "no-store" });
      const payload = (await response.json()) as {
        scan?: ScanState;
        items?: ScanItem[];
        error?: string;
      };
      if (!response.ok || !payload.scan) {
        setError(payload.error ?? "Could not load the scan.");
        return;
      }
      setError(null);
      setScan(payload.scan);
      setItems(payload.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the scan.");
    } finally {
      setPolling(false);
    }
  }, [scanId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll while the scan runs so results appear as the worker stores them; stop
  // as soon as the run finishes.
  useEffect(() => {
    if (!scan?.isRunning) {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }
    pollRef.current = setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [scan?.isRunning, refresh]);

  const status = scan?.status ?? initialStatus;
  const pipelineStatus = scan?.pipelineStatus ?? status;
  const isRunning = scan?.isRunning ?? (status === "queued" || status === "running");
  const isQueued = status === "queued";
  const isProcessing = pipelineStatus === "processing";
  const queuedMs = scan ? Date.now() - new Date(scan.createdAt).getTime() : 0;
  // A scan that has sat queued for a while usually means nothing is draining the
  // queue — no `npm run worker` locally, or no queue cron in production.
  const queuedLooksStuck = (isQueued || isProcessing) && queuedMs > 90_000;
  const searchId = scan?.searchId ?? null;

  const exportBase = "/api/export";
  const scoped = searchId ? `&searchId=${searchId}` : "";
  const filteredItems = items.filter((item) => item.isFilteredOut);
  const relevantItems = items.filter((item) => !item.isFilteredOut);
  const visibleItems = showFiltered ? items : relevantItems;
  const totalFilteredOut = (scan?.preScreenedOutCount ?? 0) + filteredItems.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-end">
        <div>
          <Link
            href="/console"
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
          >
            <ArrowLeft className="h-3 w-3" />
            Back to dashboard
          </Link>
          <div className="mt-3 flex items-center gap-3">
            <h1 className="text-2xl font-semibold text-white">Live scan</h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${statusBadgeStyle(
                pipelineStatus,
              )}`}
            >
              {isRunning ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
              )}
              {pipelineStatus}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            {status === "failed"
              ? "The scan failed before returning usable results. See the error details below."
              : status === "partial_failure"
                ? "Some provider queries failed. Successful results and errors are shown below."
                : isProcessing
                  ? `Search finished; analyzing ${scan?.pendingAnalysisCount ?? 0} discovered video(s).`
                  : isQueued
              ? "Queued — waiting for the background worker to pick this up."
              : isRunning
                ? "Running in the background — results arrive newest-first."
                : status === "cancelled"
                  ? "This scan was cancelled."
                  : "Search and analysis are complete."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={polling}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            {polling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Refresh
          </button>
          <a
            href={`${exportBase}?format=xlsx${scoped}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Excel
          </a>
          <a
            href={`${exportBase}?format=csv${scoped}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </a>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <p>{error}</p>
        </div>
      )}

      {(isQueued || isProcessing) && (
        <div
          className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
            queuedLooksStuck
              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
              : "border-sky-500/30 bg-sky-500/10 text-sky-200"
          }`}
        >
          {queuedLooksStuck ? (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          ) : (
            <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin" />
          )}
          <div>
            <p className="font-medium">
              {queuedLooksStuck
                ? isProcessing
                  ? "Analysis is still pending — the background worker may not be running"
                  : "Still queued — the background worker may not be running"
                : isProcessing
                  ? "Search complete — waiting for analysis jobs to finish"
                  : "Queued — waiting for the background worker"}
            </p>
            <p className="mt-0.5 text-xs opacity-80">
              {queuedLooksStuck
                ? isProcessing
                  ? 'Discovered videos are waiting for downstream analysis. Locally, check "npm run worker"; in production, check that the queue worker is running.'
                  : 'No worker has picked this scan up yet. Locally, run "npm run worker" in a second terminal; in production, make sure the queue cron (/api/cron/queue) is deployed.'
                : isProcessing
                  ? "The worker is extracting and analyzing discovered videos. Results will continue to update here."
                  : "A background worker starts scans a few seconds after they are queued. Results appear here as they arrive."}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Matches created", value: scan?.newMatches ?? 0 },
          { label: "New videos", value: scan?.videosDiscovered ?? 0 },
          { label: "Items fetched", value: scan?.itemsFetched ?? 0 },
          { label: "Queries attempted", value: scan?.queriesAttempted ?? 0 },
          { label: "Queries succeeded", value: scan?.queriesExecuted ?? 0 },
          { label: "Cost units", value: scan?.costUnits ?? 0 },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
          >
            <div className="text-[11px] uppercase tracking-wide text-slate-400">
              {metric.label}
            </div>
            <div className="mt-1 text-2xl font-semibold text-white">{metric.value}</div>
          </div>
        ))}
      </div>

      {scan?.errorMessage && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {scan.errorMessage}
        </div>
      )}

      {totalFilteredOut > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <span>
            Sarvam AI filtered out <strong>{totalFilteredOut}</strong> normal or unrelated video
            {totalFilteredOut === 1 ? "" : "s"} so your feed focuses on relevant risks.
          </span>
          {filteredItems.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFiltered((prev) => !prev)}
              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/25"
            >
              {showFiltered
                ? "Hide filtered items"
                : `Show ${filteredItems.length} post-analysis filtered`}
            </button>
          )}
        </div>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Radio className={`h-4 w-4 ${isRunning ? "text-sky-400" : "text-slate-500"}`} />
            Results {isRunning ? "arriving" : ""}
          </div>
          <span className="text-[11px] text-slate-400">
            {visibleItems.length} shown · {scan?.platform ?? initialPlatform}
          </span>
        </div>

        {visibleItems.length === 0 ? (
          <div className="flex flex-col items-center gap-3 p-10 text-center">
            {isRunning ? (
              <Loader2 className="h-8 w-8 animate-spin text-slate-600" />
            ) : (
              <Radio className="h-8 w-8 text-slate-600" />
            )}
            <p className="text-sm font-medium text-white">
              {isRunning
                ? "Scanning for matches…"
                : status === "failed"
                  ? "Scan failed"
                  : status === "partial_failure"
                    ? "Some scan queries failed"
                : totalFilteredOut > 0
                  ? "No adverse matches found (normal/unrelated videos filtered)"
                  : "No matches found"}
            </p>
            <p className="max-w-md text-xs text-slate-400">
              {isRunning
                ? isProcessing
                  ? "New analysis results will appear here as the background worker completes the pipeline."
                  : "New results will appear here as the background worker stores them."
                : status === "failed"
                  ? scan?.errorMessage ?? "The provider did not return results. Check provider configuration and permissions."
                  : status === "partial_failure"
                    ? scan?.errorMessage ?? "Some provider queries failed; see the error details above."
                : totalFilteredOut > 0
                  ? "Sarvam AI screened the fetched videos and found only normal or unrelated content."
                  : "This search returned nothing. Check the platform strip on the dashboard — a paused source is not the same as \u201cnothing found\u201d."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-medium">Title</th>
                  <th className="px-5 py-3 font-medium">Platform</th>
                  <th className="px-5 py-3 font-medium">Provider language</th>
                  <th className="px-5 py-3 font-medium">Risk</th>
                  <th className="px-5 py-3 font-medium">Found</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {visibleItems.map((item) => (
                  <tr key={item.id} className="align-top">
                    <td className="max-w-md px-5 py-3">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-start gap-1.5 font-medium text-white hover:text-sky-300"
                      >
                        <span className="line-clamp-2">{item.title ?? item.url}</span>
                        <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                      </a>
                      {item.channelName && (
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          {item.channelName}
                        </div>
                      )}
                      {item.analysisError && (
                        <p className="mt-1 text-[10px] text-rose-300">
                          Analysis error: {item.analysisError}
                        </p>
                      )}
                      {item.matchId && (
                        <Link
                          href={`/console/review/${item.matchId}`}
                          className="mt-1 inline-block text-[10px] font-medium text-sky-400 hover:text-sky-300"
                        >
                          Review internally →
                        </Link>
                      )}
                    </td>
                    <td className="px-5 py-3 capitalize text-slate-300">{item.platform}</td>
                    <td className="px-5 py-3 text-slate-300">{item.language ?? "Not provided"}</td>
                    <td className="px-5 py-3">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${riskBadgeStyle(
                          item.riskTier,
                        )}`}
                      >
                        {item.riskLabel}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-400">
                      {relativeTime(item.discoveredAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
