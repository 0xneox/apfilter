"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Brain } from "lucide-react";

export function AnalysisQueuePanel({ videoId }: { videoId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function queueAnalysis() {
    setBusy(true);
    setFeedback(null);
    setError(null);
    try {
      const response = await fetch(`/api/videos/${videoId}/analyze`, { method: "POST" });
      const payload = (await response.json()) as {
        queued?: boolean;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.queued) {
        setError(payload.error ?? "Failed to queue analysis.");
      } else {
        setFeedback(payload.message ?? "Analysis queued. The worker will process it shortly.");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Content analysis</h2>
          <p className="mt-1 text-xs text-slate-400">
            Review decisions are recorded against scored matches in the Review queue.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void queueAnalysis()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-60"
        >
          <Brain className="h-3.5 w-3.5" />
          {busy ? "Queuing..." : "Queue / Re-run AI Analysis"}
        </button>
      </div>
      {error && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </p>
      )}
      {feedback && (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          {feedback}
        </p>
      )}
    </section>
  );
}
