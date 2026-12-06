"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Brain, CheckSquare } from "lucide-react";
import { ContentCategorySchema } from "@/modules/providers/types";

interface ReviewActionFormProps {
  videoId: string;
  analysisId: string | null;
}

export function ReviewActionForm({ videoId, analysisId }: ReviewActionFormProps) {
  const router = useRouter();
  const [decision, setDecision] = useState<
    "CONFIRMED" | "DISMISSED" | "RECLASSIFIED" | "NEEDS_FOLLOWUP" | "ESCALATED"
  >("CONFIRMED");
  const [overrideCategory, setOverrideCategory] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<"review" | "analyze" | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRunAnalysis() {
    setBusy("analyze");
    setFeedback(null);
    setError(null);
    try {
      const response = await fetch(`/api/videos/${videoId}/analyze`, {
        method: "POST",
      });
      const payload = (await response.json()) as {
        queued?: boolean;
        videoId?: string;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.queued) {
        setError(payload.error ?? "Failed to queue analysis.");
      } else {
        setFeedback(
          payload.message ??
            "Analysis queued. The background worker will process it shortly.",
        );
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis request failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("review");
    setFeedback(null);
    setError(null);

    try {
      const response = await fetch(`/api/videos/${videoId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          analysisId,
          decision,
          overrideCategory: overrideCategory || null,
          notes,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Failed to record review decision.");
      } else {
        setFeedback("Review decision recorded.");
        setNotes("");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review submission failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <CheckSquare className="h-4 w-4 text-sky-400" />
          Verification & Human Review
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={handleRunAnalysis}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-60"
        >
          <Brain className="h-3.5 w-3.5" />
          {busy === "analyze" ? "Queuing..." : "Queue / Re-run AI Analysis"}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      <form onSubmit={handleSubmitReview} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Decision
            </label>
            <select
              value={decision}
              onChange={(event) =>
                setDecision(event.target.value as typeof decision)
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
            >
              <option value="CONFIRMED">CONFIRMED</option>
              <option value="DISMISSED">DISMISSED (False Positive / Unrelated)</option>
              <option value="RECLASSIFIED">RECLASSIFIED</option>
              <option value="NEEDS_FOLLOWUP">NEEDS_FOLLOWUP</option>
              <option value="ESCALATED">ESCALATED</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Override Category (optional)
            </label>
            <select
              value={overrideCategory}
              onChange={(event) => setOverrideCategory(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
            >
              <option value="">Keep AI Category</option>
              {ContentCategorySchema.options.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            Reviewer Notes
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Verification notes or timestamp references..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={busy !== null}
          className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
        >
          {busy === "review" ? "Saving..." : "Record Review Decision"}
        </button>
      </form>
    </div>
  );
}

