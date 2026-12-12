"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Brain, FileSpreadsheet, Link2, Play, RefreshCw, Sparkles } from "lucide-react";

interface ScanAndIntakePanelProps {
  targetId: string;
  targetName: string;
  youtubeReady: boolean;
  metaReady: boolean;
  aiClassifierReady: boolean;
}

export function ScanAndIntakePanel({
  targetId,
  targetName,
  youtubeReady,
  metaReady,
  aiClassifierReady,
}: ScanAndIntakePanelProps) {
  const router = useRouter();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [manualUrl, setManualUrl] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const [manualNotes, setManualNotes] = useState("");

  async function handleRunScan(platform: "youtube" | "instagram") {
    setBusyAction(`scan-${platform}`);
    setFeedback(null);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/scans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetId,
          platform,
          maxResultsPerQuery: 10,
        }),
      });

      const payload = (await response.json()) as {
        scan?: {
          status: string;
          queriesExecuted: number;
          videosDiscovered: number;
          duplicatesSkipped: number;
          errors: Array<{ query: string; message: string }>;
        };
        error?: string;
      };

      if (!response.ok || !payload.scan) {
        setErrorMessage(payload.error ?? `Failed to run ${platform} scan.`);
      } else {
        const s = payload.scan;
        if (s.status === "queued") {
          setFeedback(
            `${platform} scan queued — it will run in the background. Refresh in a moment to see new matches.`,
          );
        } else {
          setFeedback(
            `${platform} scan ${s.status}: ${s.videosDiscovered} new video(s) discovered, ${s.duplicatesSkipped} duplicate(s) skipped across ${s.queriesExecuted} query/queries.${
              s.errors.length > 0 ? ` Errors: ${s.errors.map((e) => e.message).join("; ")}` : ""
            }`,
          );
        }
        router.refresh();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Scan request failed.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAnalyzePending(reverifyOutdatedTrolls = false) {
    setBusyAction(reverifyOutdatedTrolls ? "reverify-trolls" : "analyze-pending");
    setFeedback(null);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/videos/analyze-pending", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetId,
          limit: reverifyOutdatedTrolls ? 25 : 50,
          reverifyOutdatedTrolls,
        }),
      });

      const payload = (await response.json()) as {
        processed?: number;
        succeeded?: number;
        failed?: Array<{ videoId: string; error: string }>;
        error?: string;
      };

      if (!response.ok) {
        setErrorMessage(payload.error ?? "Failed to analyze videos.");
      } else {
        setFeedback(
          `${reverifyOutdatedTrolls ? "Re-verified" : "Analyzed"} ${payload.succeeded ?? 0}/${payload.processed ?? 0} video(s).${
            payload.failed && payload.failed.length > 0
              ? ` Failures: ${payload.failed.map((f) => f.error).join("; ")}`
              : ""
          }`,
        );
        router.refresh();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Batch analysis failed.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGoogleSync() {
    setBusyAction("google-sync");
    setFeedback(null);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/export/google-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId }),
      });

      const payload = (await response.json()) as {
        report?: {
          synced: boolean;
          message: string;
          spreadsheetUrl: string | null;
          driveFileUrl: string | null;
        };
        error?: string;
      };

      if (!response.ok || !payload.report) {
        setErrorMessage(payload.error ?? "Google Drive / Sheets sync failed.");
      } else if (!payload.report.synced) {
        setErrorMessage(payload.report.message);
      } else {
        const links = [
          payload.report.spreadsheetUrl
            ? `Sheet: ${payload.report.spreadsheetUrl}`
            : null,
          payload.report.driveFileUrl
            ? `Drive XLSX: ${payload.report.driveFileUrl}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
        setFeedback(`${payload.report.message}${links ? ` (${links})` : ""}`);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Google sync request failed.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunMonitoringCycle() {
    setBusyAction("monitoring-cycle");
    setFeedback(null);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/monitoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId }),
      });

      const payload = (await response.json()) as {
        report?: {
          scans: Array<{
            platform: string;
            videosDiscovered: number;
            duplicatesSkipped: number;
          }>;
          analysis: {
            succeeded: number;
            newlyFlaggedAdverseCount: number;
            skippedReason?: string;
          };
          exportSnapshot: {
            adverseCount: number;
            csvStoragePath: string | null;
            xlsxStoragePath: string | null;
          };
        };
        error?: string;
      };

      if (!response.ok || !payload.report) {
        setErrorMessage(payload.error ?? "Failed to run monitoring cycle.");
      } else {
        const r = payload.report;
        const discovered = r.scans.reduce((acc, s) => acc + s.videosDiscovered, 0);
        setFeedback(
          `Monitoring cycle finished: ${discovered} new video(s) discovered, ${r.analysis.succeeded} analyzed (${r.analysis.newlyFlaggedAdverseCount} newly flagged), ${r.exportSnapshot.adverseCount} total flagged in CSV/XLSX snapshot.${
            r.analysis.skippedReason ? ` Note: ${r.analysis.skippedReason}` : ""
          }`,
        );
        router.refresh();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Monitoring cycle request failed.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleManualIntake(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manualUrl.trim()) return;

    setBusyAction("manual-intake");
    setFeedback(null);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/videos/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetId,
          url: manualUrl.trim(),
          title: manualTitle.trim() || undefined,
          notes: manualNotes.trim() || undefined,
        }),
      });

      const payload = (await response.json()) as {
        inserted?: boolean;
        candidate?: { platform: string; canonicalUrl: string };
        error?: string;
      };

      if (!response.ok) {
        setErrorMessage(payload.error ?? "Failed to submit video URL.");
      } else {
        setFeedback(
          payload.inserted
            ? `Added ${payload.candidate?.platform ?? "video"} URL for ${targetName}.`
            : "This video URL is already persisted (duplicate prevented).",
        );
        setManualUrl("");
        setManualTitle("");
        setManualNotes("");
        router.refresh();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "URL submission failed.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 text-sky-400" />
          Discovery & AI Classification Controls
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Run discovery scans for <strong className="text-slate-200">{targetName}</strong> and classify unanalyzed videos into Troll, Meme, Personal Attack, Criticism, or Allegation categories.
        </p>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleRunScan("youtube")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5" />
            {busyAction === "scan-youtube"
              ? "Scanning YouTube..."
              : "Run YouTube Scan"}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleRunScan("instagram")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:bg-slate-700 disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5" />
            {busyAction === "scan-instagram"
              ? "Scanning Instagram..."
              : "Run Instagram Scan"}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleAnalyzePending(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-60"
          >
            <Brain className="h-3.5 w-3.5" />
            {busyAction === "analyze-pending"
              ? "Analyzing up to 50..."
              : "Analyze Pending (up to 50)"}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleAnalyzePending(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {busyAction === "reverify-trolls"
              ? "Re-verifying Trolls..."
              : "Re-verify Flagged Trolls"}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleRunMonitoringCycle}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3.5 py-2 text-xs font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {busyAction === "monitoring-cycle"
              ? "Running Full Cycle..."
              : "Run Full 24/7 Cycle Now"}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleGoogleSync}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-slate-800 px-3.5 py-2 text-xs font-medium text-emerald-200 transition hover:bg-slate-700 disabled:opacity-60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {busyAction === "google-sync"
              ? "Syncing to Google..."
              : "Sync ORM Tracker to Google"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-400">
          <span>YouTube API: {youtubeReady ? "Ready" : "Key missing"}</span>
          <span>·</span>
          <span>Meta Graph API: {metaReady ? "Token set" : "Token missing"}</span>
          <span>·</span>
          <span>AI Classifier: {aiClassifierReady ? "Ready" : "Key missing"}</span>
        </div>

        {errorMessage && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {errorMessage}
          </div>
        )}
        {feedback && (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            {feedback}
          </div>
        )}
      </div>

      <form
        onSubmit={handleManualIntake}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Link2 className="h-4 w-4 text-sky-400" />
          Direct Reel / YouTube URL Intake
        </div>
        <p className="text-xs text-slate-400">
          Submit any Instagram Reel (<code className="font-mono">/reel/...</code>), YouTube Short, or YouTube video URL directly for deduplication and analysis.
        </p>

        <input
          type="url"
          required
          value={manualUrl}
          onChange={(event) => setManualUrl(event.target.value)}
          placeholder="https://www.instagram.com/reel/... or https://youtube.com/shorts/..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />

        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={manualTitle}
            onChange={(event) => setManualTitle(event.target.value)}
            placeholder="Optional title / label"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={manualNotes}
            onChange={(event) => setManualNotes(event.target.value)}
            placeholder="Optional context / caption notes"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={busyAction !== null}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-60"
        >
          {busyAction === "manual-intake" ? "Submitting..." : "Submit Video URL"}
        </button>
      </form>
    </div>
  );
}

