"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, MessageSquare } from "lucide-react";

export interface MatchCommentView {
  id: string;
  body: string;
  authorId: string | null;
  createdAt: string;
}

/** RV-9 — internal comments on a match, kept with its audit record. */
export function MatchComments({
  matchId,
  comments,
}: {
  matchId: string;
  comments: MatchCommentView[];
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/matches/${matchId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Failed to add comment.");
      } else {
        setBody("");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add comment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <MessageSquare className="h-4 w-4 text-sky-400" />
        Internal comments ({comments.length})
      </div>

      <ul className="mt-4 space-y-2">
        {comments.length === 0 ? (
          <li className="text-xs text-slate-500">No comments yet.</li>
        ) : (
          comments.map((comment) => (
            <li
              key={comment.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-mono">{comment.authorId?.slice(0, 8) ?? "system"}</span>
                <span>{new Date(comment.createdAt).toLocaleString()}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-slate-200">{comment.body}</p>
            </li>
          ))
        )}
      </ul>

      {error && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <form onSubmit={submit} className="mt-3 space-y-2">
        <textarea
          rows={3}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="Add an internal note for the team..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !body.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-slate-700 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Add comment
        </button>
      </form>
    </section>
  );
}
