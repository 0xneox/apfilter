"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckSquare, ExternalLink, Loader2 } from "lucide-react";
import { DISMISS_REASONS } from "@/modules/review/taxonomy";

export interface ReviewQueueRow {
  id: string;
  title: string;
  platform: string;
  accountName: string;
  accountKey: string | null;
  language: string | null;
  date: string | null;
  /** 0..1 */
  confidence: number;
  status: string;
  whyMatched: string;
  signalTypes: string[];
  searchName: string;
  category: string;
  url: string;
}

function confidenceBadge(confidence: number): string {
  if (confidence >= 0.7) return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  if (confidence >= 0.4) return "border-amber-500/40 bg-amber-500/15 text-amber-200";
  return "border-slate-700 bg-slate-800 text-slate-300";
}

const STATUS_STYLES: Record<string, string> = {
  new: "border-sky-500/40 bg-sky-500/15 text-sky-200",
  confirmed: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  dismissed: "border-slate-700 bg-slate-800 text-slate-400",
  escalated: "border-amber-500/40 bg-amber-500/15 text-amber-200",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString();
}

/**
 * Screen C — the review queue table with row selection and a bulk-decision bar
 * (RV-6). The server page owns the filtering; this component owns selection and
 * submits the same decision to every selected match.
 */
export function ReviewQueueTable({ rows }: { rows: ReviewQueueRow[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [decision, setDecision] = useState<"confirmed" | "dismissed" | "escalated">("confirmed");
  const [reasonCode, setReasonCode] = useState(DISMISS_REASONS[0]!.code);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const allSelected = rows.length > 0 && selected.size === rows.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((row) => row.id)));
  }

  async function applyBulk() {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const response = await fetch("/api/matches/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matchIds: [...selected],
          decision,
          reasonCode: decision === "dismissed" ? reasonCode : null,
          reason: decision === "dismissed" ? reason : "",
        }),
      });
      const payload = (await response.json()) as {
        updated?: number;
        failed?: number;
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "Bulk action failed.");
      } else {
        setFeedback(`Applied "${decision}" to ${payload.updated ?? 0} match(es).`);
        setSelected(new Set());
        setReason("");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
          <span className="text-xs font-medium text-sky-200">
            {selected.size} selected
          </span>
          <select
            value={decision}
            onChange={(event) => setDecision(event.target.value as typeof decision)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="confirmed">Confirm</option>
            <option value="dismissed">Dismiss</option>
            <option value="escalated">Escalate</option>
          </select>
          {decision === "dismissed" && (
            <>
              <select
                value={reasonCode}
                onChange={(event) => setReasonCode(event.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
              >
                {DISMISS_REASONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Note (optional)"
                className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={applyBulk}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckSquare className="h-3.5 w-3.5" />}
            Apply to selected
          </button>
        </div>
      )}

      {(error || feedback) && (
        <div
          className={`rounded-lg border p-3 text-xs ${
            error
              ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {error ?? feedback}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  className="rounded border-slate-600 bg-slate-900"
                  aria-label="Select all"
                />
              </th>
              <th className="px-3 py-3 font-medium">Confidence</th>
              <th className="px-3 py-3 font-medium">Match</th>
              <th className="px-3 py-3 font-medium">Account</th>
              <th className="px-3 py-3 font-medium">Signals</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-3 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {rows.map((row) => (
              <tr key={row.id} className="align-top">
                <td className="px-3 py-3">
                  <input
                    type="checkbox"
                    checked={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                    className="rounded border-slate-600 bg-slate-900"
                    aria-label={`Select ${row.title}`}
                  />
                </td>
                <td className="px-3 py-3">
                  <span
                    className={`inline-block rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${confidenceBadge(
                      row.confidence,
                    )}`}
                  >
                    {Math.round(row.confidence * 100)}%
                  </span>
                </td>
                <td className="max-w-md px-3 py-3">
                  <Link
                    href={`/console/review/${row.id}`}
                    className="font-medium text-white hover:text-sky-300"
                  >
                    {row.title || "(untitled)"}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span className="font-mono">{row.platform}</span>
                    {row.language && <span>· {row.language}</span>}
                    <span>· {formatDate(row.date)}</span>
                    <span>· {row.searchName}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">{row.whyMatched}</p>
                </td>
                <td className="px-3 py-3 text-slate-300">
                  {row.accountKey ? (
                    <Link
                      href={`/console/accounts/${encodeURIComponent(row.accountKey)}`}
                      className="text-sky-400 hover:text-sky-300"
                    >
                      {row.accountName}
                    </Link>
                  ) : (
                    row.accountName
                  )}
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-1">
                    {row.signalTypes.map((signal) => (
                      <span
                        key={signal}
                        className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono text-slate-300"
                      >
                        {signal}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-3">
                  <span
                    className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      STATUS_STYLES[row.status] ?? STATUS_STYLES.new
                    }`}
                  >
                    {row.status}
                  </span>
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-col gap-1.5">
                    <Link href={`/console/review/${row.id}`} className="text-sky-400 hover:text-sky-300">
                      Review →
                    </Link>
                    <a
                      href={row.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200"
                    >
                      Source
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
