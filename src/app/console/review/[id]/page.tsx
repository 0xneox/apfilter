import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, Gauge, Users } from "lucide-react";
import { MatchComments } from "@/components/console/MatchComments";
import { ReviewDecisionPanel } from "@/components/console/ReviewDecisionPanel";
import { SuggestedExclusionsPanel } from "@/components/console/SuggestedExclusionsPanel";
import { EvidencePacksPanel } from "@/components/console/EvidencePacksPanel";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Json, SignalType } from "@/lib/supabase/types";
import { accountKeyFor, getMatchDetail } from "@/modules/review/service";
import { dismissReasonByCode, labelByCode } from "@/modules/review/taxonomy";
import { listEvidencePacks } from "@/modules/evidence/service";

export const dynamic = "force-dynamic";

const SIGNAL_LABELS: Record<SignalType, string> = {
  keyword: "Keyword",
  fuzzy: "Fuzzy",
  transcript: "Transcript",
  ocr: "On-screen text",
  llm: "LLM",
};

interface SignalDetail {
  field?: string;
  matchedText?: string;
  matchedTerms?: string[];
  timestampMs?: number | null;
  reason?: string;
}

function asSignalDetail(detail: Json): SignalDetail {
  return detail && typeof detail === "object" && !Array.isArray(detail)
    ? (detail as SignalDetail)
    : {};
}

function formatTimestamp(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || ms < 0) return null;
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function extractThumbnail(raw: Json): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const meta = raw as Record<string, unknown>;
  for (const key of ["thumbnailUrl", "thumbnail_url"]) {
    if (typeof meta[key] === "string") return meta[key] as string;
  }
  const thumbs = meta.thumbnails;
  if (thumbs && typeof thumbs === "object" && !Array.isArray(thumbs)) {
    const map = thumbs as Record<string, { url?: string }>;
    for (const size of ["high", "medium", "standard", "default"]) {
      const url = map[size]?.url;
      if (typeof url === "string") return url;
    }
  }
  return null;
}

function pct(value: number | string): number {
  return Math.round(Number(value) * 100);
}

export default async function MatchDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();

  const detail = await getMatchDetail(supabase, id);
  if (!detail) notFound();
  const evidenceResult = await listEvidencePacks(supabase, id);

  const { match, video, search, signals, decisions, comments, suggestedExclusions } = detail;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("app_users").select("role").eq("id", user.id).maybeSingle()
    : { data: null };
  const canApply = profile?.role === "admin";

  const thumbnail = extractThumbnail(video.raw_metadata);
  const accountKey = accountKeyFor(video);
  const confidence = Number(match.confidence);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <Link
            href="/console/review"
            className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to review queue
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-white">{video.title || "(untitled)"}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <span className="font-mono">{video.platform}</span>
            <span>·</span>
            <span>{video.channel_name ?? "Unknown account"}</span>
            {video.language && (
              <>
                <span>·</span>
                <span>{video.language}</span>
              </>
            )}
            <span>·</span>
            <span>{new Date(video.published_at ?? match.created_at).toLocaleString()}</span>
            <span>·</span>
            <span className="font-mono">{search.name}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold ${
              confidence >= 0.7
                ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                : confidence >= 0.4
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                  : "border-slate-700 bg-slate-800 text-slate-300"
            }`}
          >
            <Gauge className="h-4 w-4" />
            {pct(confidence)}% confidence
          </span>
          <a
            href={video.canonical_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            Open original
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-2">
          <h2 className="text-sm font-semibold text-white">Post</h2>
          <div className="mt-4 flex gap-4">
            {thumbnail && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={thumbnail}
                alt="post thumbnail"
                className="h-28 w-48 shrink-0 rounded-lg border border-slate-800 object-cover"
              />
            )}
            <div className="min-w-0 space-y-3 text-xs">
              <div>
                <div className="font-medium text-slate-300">Description / caption</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-300">
                  {video.description || "—"}
                </p>
              </div>
              <div>
                <div className="font-medium text-slate-300">Why it matched</div>
                <p className="mt-1 text-slate-300">{match.why_matched}</p>
              </div>
              {match.labels.length > 0 && (
                <div>
                  <div className="font-medium text-slate-300">Labels</div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {match.labels.map((code) => (
                      <span
                        key={code}
                        className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] text-emerald-200"
                      >
                        {labelByCode(code)?.label ?? code}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Users className="h-4 w-4 text-sky-400" />
            Account
          </div>
          <div className="mt-3 space-y-2 text-xs">
            <div className="text-slate-200">{video.channel_name ?? "Unknown"}</div>
            <div className="font-mono text-slate-500">{video.channel_id ?? "—"}</div>
            <div className="text-slate-400">
              {detail.accountMatchCount} match(es) from this account
            </div>
            {accountKey && (
              <Link
                href={`/console/accounts/${encodeURIComponent(accountKey)}`}
                className="inline-block text-sky-400 hover:text-sky-300"
              >
                View account roll-up →
              </Link>
            )}
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-sm font-semibold text-white">
          Why it matched — confidence breakdown ({pct(confidence)}%)
        </h2>
        <p className="mt-1 text-[11px] text-slate-500">
          confidence = 1 − ∏ (1 − weight · strength); each row shows a signal&apos;s contribution.
        </p>
        {signals.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500">No signal detail was persisted for this match.</p>
        ) : (
          <div className="mt-4 space-y-2">
            {signals.map((signal) => {
              const detail2 = asSignalDetail(signal.detail);
              const timestamp = formatTimestamp(detail2.timestampMs);
              return (
                <div
                  key={signal.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                      {SIGNAL_LABELS[signal.signal_type]}
                    </span>
                    {detail2.field && (
                      <span className="font-mono text-[10px] text-slate-400">{detail2.field}</span>
                    )}
                    {timestamp && (
                      <span className="font-mono text-[10px] text-amber-300">@ {timestamp}</span>
                    )}
                    <span className="ml-auto font-mono text-[10px] text-slate-400">
                      strength {Number(signal.strength).toFixed(2)} · weight{" "}
                      {Number(signal.weight).toFixed(2)} · contribution{" "}
                      <span className="text-sky-300">
                        {Number(signal.contribution).toFixed(2)}
                      </span>
                    </span>
                  </div>
                  {detail2.reason && (
                    <p className="mt-1.5 text-slate-300">{detail2.reason}</p>
                  )}
                  {detail2.matchedTerms && detail2.matchedTerms.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {detail2.matchedTerms.map((term) => (
                        <span
                          key={term}
                          className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200"
                        >
                          {term}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ReviewDecisionPanel
        matchId={match.id}
        category={search.category}
        currentStatus={match.status}
        currentLabels={match.labels}
      />

      <EvidencePacksPanel
        matchId={match.id}
        initialPacks={evidenceResult.packs.map((pack) => ({
          id: pack.id,
          match_id: pack.match_id,
          version: pack.version,
          captured_at: pack.captured_at,
          captured_by: pack.captured_by,
          tool_version: pack.tool_version,
          byte_size: pack.byte_size,
          storage_path: pack.storage_path,
        }))}
      />

      <SuggestedExclusionsPanel
        canApply={canApply}
        suggestions={suggestedExclusions.map((suggestion) => ({
          id: suggestion.id,
          ruleType: suggestion.rule_type,
          ruleValue: suggestion.rule_value,
          reason: suggestion.reason,
          status: suggestion.status,
        }))}
      />

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-sm font-semibold text-white">
          Decision history ({decisions.length})
        </h2>
        {decisions.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No decisions recorded yet.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-xs">
            {decisions.map((entry) => (
              <li
                key={entry.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-emerald-300">
                    {entry.decision}
                    {entry.reason_code
                      ? ` · ${dismissReasonByCode(entry.reason_code)?.label ?? entry.reason_code}`
                      : ""}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {entry.actor_id?.slice(0, 8) ?? "system"} ·{" "}
                    {new Date(entry.created_at).toLocaleString()}
                  </span>
                </div>
                {entry.reason && <p className="mt-1 text-slate-300">{entry.reason}</p>}
                {entry.labels.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {entry.labels.map((code) => (
                      <span
                        key={code}
                        className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-200"
                      >
                        {labelByCode(code)?.label ?? code}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <MatchComments
        matchId={match.id}
        comments={comments.map((comment) => ({
          id: comment.id,
          body: comment.body,
          authorId: comment.author_id,
          createdAt: comment.created_at,
        }))}
      />
    </div>
  );
}
