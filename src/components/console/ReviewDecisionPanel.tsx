"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckSquare, Loader2 } from "lucide-react";
import { DISMISS_REASONS, labelsForCategory } from "@/modules/review/taxonomy";

interface ReviewDecisionPanelProps {
  matchId: string;
  category: string;
  currentStatus: string;
  currentLabels: string[];
}

type Decision = "confirmed" | "dismissed" | "escalated" | "reopened";

/**
 * Screen D — confirm / dismiss-with-reason / escalate (RV-4) and category
 * labels on confirm (RV-5). Every decision is appended to the audit trail by
 * the API, so the panel just collects the input and refreshes.
 */
export function ReviewDecisionPanel({
  matchId,
  category,
  currentStatus,
  currentLabels,
}: ReviewDecisionPanelProps) {
  const router = useRouter();
  const [decision, setDecision] = useState<Decision>("confirmed");
  const [reasonCode, setReasonCode] = useState(DISMISS_REASONS[0]!.code);
  const [reason, setReason] = useState("");
  const [labels, setLabels] = useState<string[]>(currentLabels);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const categoryLabels = labelsForCategory(category);

  function toggleLabel(code: string) {
    setLabels((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const response = await fetch(`/api/matches/${matchId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          reasonCode: decision === "dismissed" ? reasonCode : null,
          reason: decision === "dismissed" ? reason : "",
          labels: decision === "confirmed" ? labels : [],
        }),
      });
      const payload = (await response.json()) as {
        error?: string;
        suggestedExclusion?: unknown;
        evidenceJobId?: number | null;
      };
      if (!response.ok) {
        setError(payload.error ?? "Failed to record decision.");
      } else {
        const messages = ["Decision recorded."];
        if (payload.suggestedExclusion) {
          messages.push("A suggested exclusion was raised for the search owner.");
        }
        if (payload.evidenceJobId) {
          messages.push("A write-once evidence capture was queued.");
        }
        setFeedback(messages.join(" "));
        setReason("");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Decision failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <CheckSquare className="h-4 w-4 text-sky-400" />
        Decision
        <span className="ml-auto rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
          {currentStatus}
        </span>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {feedback && (
        <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          {(["confirmed", "dismissed", "escalated", "reopened"] as Decision[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={decision === option}
              onClick={() => setDecision(option)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium capitalize transition ${
                decision === option
                  ? "border-sky-500 bg-sky-500/15 text-sky-200"
                  : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {option === "reopened" ? "Reopen" : option}
            </button>
          ))}
        </div>

        {decision === "confirmed" && categoryLabels.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-300">
              Category labels ({category})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {categoryLabels.map((label) => (
                <button
                  key={label.code}
                  type="button"
                  aria-pressed={labels.includes(label.code)}
                  onClick={() => toggleLabel(label.code)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                    labels.includes(label.code)
                      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                      : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  {label.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {decision === "dismissed" && (
          <div className="space-y-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Reason</label>
              <select
                value={reasonCode}
                onChange={(event) => setReasonCode(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              >
                {DISMISS_REASONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Note (optional)</label>
              <textarea
                rows={2}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Why is this a false positive?"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={submit}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Record decision
        </button>
      </div>
    </section>
  );
}
