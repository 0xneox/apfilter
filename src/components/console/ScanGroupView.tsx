"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
} from "lucide-react";

export interface ScanLaunchFailure {
  platform: string;
  error: string;
}

interface ScanState {
  id: string;
  status: string;
  platform: string;
  searchId: string | null;
  queriesAttempted: number;
  queriesExecuted: number;
  itemsFetched: number;
  newMatches: number;
  videosDiscovered: number;
  pendingAnalysisCount: number;
  pipelineStatus: string;
  costUnits: number;
  errorMessage: string | null;
  isRunning: boolean;
}

interface ScanItem {
  id: string;
  matchId: string | null;
  platform: string;
  language: string | null;
  title: string | null;
  url: string;
  channelName: string | null;
  discoveredAt: string;
  riskLabel: string;
  summary: string | null;
}

interface ScanGroupViewProps {
  scanIds: string[];
  failures: ScanLaunchFailure[];
}

interface ScanResponse {
  scan?: ScanState;
  items?: ScanItem[];
  error?: string;
}

const PLATFORM_LABELS: Record<string, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  facebook: "Facebook",
  manual: "Manual URL",
};

function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] ?? platform;
}

export function ScanGroupView({ scanIds, failures }: ScanGroupViewProps) {
  const [scans, setScans] = useState<ScanState[]>([]);
  const [itemsByRun, setItemsByRun] = useState<Record<string, ScanItem[]>>({});
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const outcomes = await Promise.all(
        scanIds.map(async (id) => {
          try {
            const response = await fetch(`/api/scans/${id}`, { cache: "no-store" });
            const payload = (await response.json()) as ScanResponse;
            if (!response.ok || !payload.scan) {
              return { id, error: payload.error ?? "Could not load this scan." };
            }
            return { id, scan: payload.scan, items: payload.items ?? [] };
          } catch (error) {
            return {
              id,
              error: error instanceof Error ? error.message : "Could not load this scan.",
            };
          }
        }),
      );

      const successful = outcomes.filter(
        (outcome): outcome is { id: string; scan: ScanState; items: ScanItem[] } =>
          "scan" in outcome,
      );
      const errors = outcomes.reduce<Record<string, string>>((result, outcome) => {
        if ("error" in outcome && typeof outcome.error === "string") {
          result[outcome.id] = outcome.error;
        }
        return result;
      }, {});

      setScans((previous) => {
        const current = new Map(previous.map((scan) => [scan.id, scan]));
        for (const outcome of successful) current.set(outcome.id, outcome.scan);
        return scanIds.flatMap((id) => {
          const scan = current.get(id);
          return scan ? [scan] : [];
        });
      });
      setItemsByRun((previous) => ({
        ...previous,
        ...Object.fromEntries(successful.map(({ id, items }) => [id, items])),
      }));
      setLoadErrors(errors);
    } finally {
      setRefreshing(false);
    }
  }, [scanIds]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const shouldPoll =
    scans.length < scanIds.length || scans.some((scan) => scan.isRunning);

  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, [refresh, shouldPoll]);

  const scanById = new Map(scans.map((scan) => [scan.id, scan]));
  const allItems = scanIds.flatMap((id) =>
    (itemsByRun[id] ?? []).map((item) => ({ ...item, scanId: id })),
  );
  const totals = scans.reduce(
    (sum, scan) => ({
      newMatches: sum.newMatches + scan.newMatches,
      videosDiscovered: sum.videosDiscovered + scan.videosDiscovered,
      itemsFetched: sum.itemsFetched + scan.itemsFetched,
      queriesAttempted: sum.queriesAttempted + scan.queriesAttempted,
      queriesExecuted: sum.queriesExecuted + scan.queriesExecuted,
      costUnits: sum.costUnits + scan.costUnits,
    }),
    {
      newMatches: 0,
      videosDiscovered: 0,
      itemsFetched: 0,
      queriesAttempted: 0,
      queriesExecuted: 0,
      costUnits: 0,
    },
  );
  const searchIds = [...new Set(scans.flatMap((scan) => (scan.searchId ? [scan.searchId] : [])))];
  const exportSearchId = searchIds.length === 1 ? searchIds[0] : null;
  const exportScope = exportSearchId ? `&searchId=${exportSearchId}` : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-end">
        <div>
          <Link
            href="/console/scans"
            className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to scan history
          </Link>
          <h1 className="mt-2 text-2xl font-semibold text-white">Combined scan results</h1>
          <p className="mt-1 text-sm text-slate-400">
            Platform runs and discoveries for this search, together in one view.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Refresh
          </button>
          {exportSearchId && (
            <>
              <a
                href={`/api/export?format=xlsx${exportScope}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200"
              >
                <Download className="h-3.5 w-3.5" />
                Excel
              </a>
              <a
                href={`/api/export?format=csv${exportScope}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </a>
            </>
          )}
        </div>
      </div>

      {failures.length > 0 && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <h2 className="text-sm font-semibold text-amber-100">
            {failures.length === 1 ? "A platform scan did not start" : "Some platform scans did not start"}
          </h2>
          <ul className="mt-2 space-y-1 text-xs text-amber-200">
            {failures.map((failure, index) => (
              <li key={`${failure.platform}-${index}`}>
                <strong>{platformLabel(failure.platform)}:</strong> {failure.error}
              </li>
            ))}
          </ul>
        </section>
      )}

      {Object.entries(loadErrors).length > 0 && (
        <section className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4" />
            Some scan statuses could not be refreshed
          </div>
          <ul className="mt-2 space-y-1">
            {Object.entries(loadErrors).map(([id, error]) => (
              <li key={id}>{error}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Matches created", value: totals.newMatches },
          { label: "New videos", value: totals.videosDiscovered },
          { label: "Items fetched", value: totals.itemsFetched },
          { label: "Queries attempted", value: totals.queriesAttempted },
          { label: "Queries succeeded", value: totals.queriesExecuted },
          { label: "Cost units", value: totals.costUnits },
        ].map((metric) => (
          <div key={metric.label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="text-[11px] uppercase tracking-wide text-slate-400">{metric.label}</div>
            <div className="mt-1 text-2xl font-semibold text-white">{metric.value}</div>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-semibold text-white">Platform runs</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {scanIds.map((id) => {
            const scan = scanById.get(id);
            return (
              <article key={id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-semibold text-white">
                    {scan ? platformLabel(scan.platform) : "Loading scan"}
                  </h3>
                  <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] capitalize text-slate-300">
                    {scan?.pipelineStatus ?? scan?.status ?? (loadErrors[id] ? "unavailable" : "loading")}
                  </span>
                </div>
                {scan?.errorMessage && (
                  <p className="mt-2 text-xs text-rose-300">{scan.errorMessage}</p>
                )}
                <p className="mt-2 text-[11px] text-slate-400">
                  {scan
                    ? `${scan.newMatches} matches · ${scan.videosDiscovered} new videos · ${scan.queriesExecuted}/${scan.queriesAttempted} queries succeeded · ${itemsByRun[id]?.length ?? 0} shown`
                    : loadErrors[id] ?? "Loading status…"}
                </p>
                <Link
                  href={`/console/scans/${id}`}
                  className="mt-3 inline-block text-[11px] font-medium text-sky-400 hover:text-sky-300"
                >
                  Open platform details →
                </Link>
              </article>
            );
          })}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-5 py-4">
          <h2 className="text-sm font-semibold text-white">Combined discoveries</h2>
          <p className="mt-1 text-[11px] text-slate-400">
            Up to 100 latest items per platform run.
          </p>
        </div>
        {allItems.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-400">
            {scans.some((scan) => scan.isRunning)
              ? "Waiting for discoveries from the running scans…"
              : scans.length === scanIds.length
                ? "No discoveries were returned by these scans."
                : "Loading scan results…"}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Discovery</th>
                  <th className="px-4 py-3 font-medium">Platform</th>
                  <th className="px-4 py-3 font-medium">Language</th>
                  <th className="px-4 py-3 font-medium">Classification</th>
                  <th className="px-4 py-3 font-medium">Found</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {allItems.map((item) => (
                  <tr key={`${item.scanId}-${item.id}`} className="align-top">
                    <td className="max-w-lg px-4 py-3">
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
                        <div className="mt-1 text-[10px] text-slate-500">{item.channelName}</div>
                      )}
                      {item.summary && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">{item.summary}</p>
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
                    <td className="px-4 py-3 text-slate-300">{platformLabel(item.platform)}</td>
                    <td className="px-4 py-3 text-slate-300">{item.language ?? "Auto"}</td>
                    <td className="px-4 py-3 text-slate-300">{item.riskLabel}</td>
                    <td className="px-4 py-3 text-slate-400">
                      {new Date(item.discoveredAt).toLocaleString()}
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
