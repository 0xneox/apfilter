"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Lightbulb, Loader2 } from "lucide-react";

export interface SuggestedExclusionView {
  id: string;
  ruleType: string;
  ruleValue: string;
  reason: string;
  status: string;
}

/**
 * RV-8 — dismissal-derived exclusions fed back to the search owner. Applying a
 * suggestion changes the search's exclusion lists, which is admin-only; the
 * `canApply` flag reflects the viewer's role.
 */
export function SuggestedExclusionsPanel({
  suggestions,
  canApply,
}: {
  suggestions: SuggestedExclusionView[];
  canApply: boolean;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (suggestions.length === 0) return null;

  async function resolve(id: string, action: "accept" | "reject") {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/suggested-exclusions/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Failed to resolve suggestion.");
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resolve suggestion.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <Lightbulb className="h-4 w-4 text-amber-400" />
        Suggested exclusions from dismissals
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <ul className="mt-4 space-y-2">
        {suggestions.map((suggestion) => (
          <li
            key={suggestion.id}
            className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-mono text-amber-200">
                {suggestion.ruleType}
              </span>
              <span className="font-mono text-slate-200">{suggestion.ruleValue}</span>
              <span
                className={`ml-auto rounded-full border px-2 py-0.5 text-[10px] ${
                  suggestion.status === "pending"
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-200"
                    : "border-slate-700 bg-slate-800 text-slate-400"
                }`}
              >
                {suggestion.status}
              </span>
            </div>
            {suggestion.reason && (
              <p className="mt-1.5 text-[11px] text-slate-400">{suggestion.reason}</p>
            )}
            {suggestion.status === "pending" && (
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={busyId === suggestion.id || !canApply}
                  title={canApply ? undefined : "Admin role required to change search exclusions"}
                  onClick={() => resolve(suggestion.id, "accept")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  {busyId === suggestion.id && <Loader2 className="h-3 w-3 animate-spin" />}
                  Apply to search
                </button>
                <button
                  type="button"
                  disabled={busyId === suggestion.id}
                  onClick={() => resolve(suggestion.id, "reject")}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-700 disabled:opacity-50"
                >
                  Reject
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
