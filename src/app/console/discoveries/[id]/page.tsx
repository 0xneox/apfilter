import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { AnalysisQueuePanel } from "@/components/console/AnalysisQueuePanel";
import { MediaUploadForm } from "@/components/console/MediaUploadForm";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function formatTimestampMs(ms: number | null): string {
  if (ms === null || ms < 0) return "—";
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export default async function DiscoveryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();

  const { data: video } = await supabase
    .from("discovered_videos")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!video) {
    notFound();
  }

  const [analysesRes, transcriptsRes, evidenceRes, claimsRes, reviewsRes, assetsRes, matchesRes] =
    await Promise.all([
      supabase
        .from("analyses")
        .select("*")
        .eq("video_id", video.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("transcripts")
        .select("*")
        .eq("video_id", video.id)
        .order("created_at", { ascending: false })
        .limit(1),
      supabase
        .from("evidence")
        .select("*")
        .eq("video_id", video.id)
        .order("timestamp_start_ms", { ascending: true }),
      supabase.from("claims").select("*").eq("video_id", video.id),
      supabase
        .from("review_actions")
        .select("*")
        .eq("video_id", video.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("video_assets")
        .select("*")
        .eq("video_id", video.id)
        .order("timestamp_ms", { ascending: true }),
      supabase
        .from("match")
        .select("id, status, search_id, created_at")
        .eq("content_item_id", video.id)
        .order("created_at", { ascending: false }),
    ]);

  const matches = matchesRes.data ?? [];
  const matchIds = matches.map((match) => match.id);
  const matchDecisionsRes = matchIds.length
    ? await supabase
        .from("match_decision")
        .select("id, match_id, decision, reason, created_at")
        .in("match_id", matchIds)
        .order("created_at", { ascending: false })
    : { data: [], error: null };
  const latestAnalysis = analysesRes.data?.[0] ?? null;
  const latestTranscript = transcriptsRes.data?.[0] ?? null;
  const evidenceItems = evidenceRes.data ?? [];
  const claims = claimsRes.data ?? [];
  const reviews = [
    ...(reviewsRes.data ?? []).map((review) => ({
      id: `legacy-${review.id}`,
      decision: review.decision,
      overrideCategory: review.override_category,
      reason: review.notes,
      createdAt: review.created_at,
      matchId: null as string | null,
    })),
    ...(matchDecisionsRes.data ?? []).map((review) => ({
      id: review.id,
      decision: review.decision,
      overrideCategory: null,
      reason: review.reason,
      createdAt: review.created_at,
      matchId: review.match_id,
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const assets = assetsRes.data ?? [];

  const identitySignals = Array.isArray(latestAnalysis?.identity_signals)
    ? (latestAnalysis.identity_signals as Array<{
        signalType?: string;
        excerpt?: string;
        timestampMs?: number | null;
        confidence?: number;
      }>)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <Link
            href="/console/discoveries"
            className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Discoveries
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-white">
            {video.title || video.platform_video_id}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <span className="font-mono">{video.platform}</span>
            <span>·</span>
            <span>{video.channel_name ?? "Unknown channel"}</span>
            <span>·</span>
            <span className="font-mono">{video.access_method}</span>
            <span>·</span>
            <span className="font-mono">{video.ingestion_status}</span>
          </div>
        </div>

        <a
          href={video.canonical_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
        >
          Open Original Video
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <AnalysisQueuePanel videoId={video.id} />

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-semibold text-white">Scored matches ({matches.length})</h2>
        {matchesRes.error ? (
          <p className="mt-2 text-xs text-rose-300">
            Could not load scored matches: {matchesRes.error.message}
          </p>
        ) : matches.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">
            No scored match is linked to this video yet. Once analysis produces a match, make
            decisions from the Review queue so reports and discovery status stay in sync.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {matches.map((match) => (
              <li
                key={match.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
              >
                <span className="text-slate-300">
                  Status: <span className="font-medium capitalize text-white">{match.status}</span>
                </span>
                <Link
                  href={`/console/review/${match.id}`}
                  className="font-medium text-sky-400 hover:text-sky-300"
                >
                  Open match review →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {video.duplicate_of_video_id && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          Duplicate detected (URL or perceptual frame match) — linked to primary video{" "}
          <Link
            href={`/console/discoveries/${video.duplicate_of_video_id}`}
            className="font-mono underline hover:text-white"
          >
            {video.duplicate_of_video_id}
          </Link>
          .
        </div>
      )}

      <MediaUploadForm videoId={video.id} />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-sm font-semibold text-white">
            AI Classification & Target Resolution
          </h2>
          {!latestAnalysis ? (
            <p className="mt-3 text-xs text-slate-400">
              This video has not been analyzed yet. Click &ldquo;Run / Re-run AI Analysis&rdquo; above.
            </p>
          ) : (
            <div className="mt-4 space-y-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-3 py-1 font-medium text-sky-200">
                  {latestAnalysis.category} (
                  {Math.round(latestAnalysis.category_confidence * 100)}%)
                </span>
                <span className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-slate-200">
                  About Target:{" "}
                  {latestAnalysis.is_about_target ? "Yes" : "No"} (
                  {Math.round(latestAnalysis.identity_confidence * 100)}%)
                </span>
              </div>
              <div>
                <div className="font-medium text-slate-300">Summary</div>
                <p className="mt-1 text-slate-300">{latestAnalysis.summary}</p>
              </div>
              <div>
                <div className="font-medium text-slate-300">Reasoning</div>
                <p className="mt-1 text-slate-400">{latestAnalysis.reasoning}</p>
              </div>
              {identitySignals.length > 0 && (
                <div>
                  <div className="font-medium text-slate-300">
                    Identity Signals
                  </div>
                  <ul className="mt-1 space-y-1.5">
                    {identitySignals.map((sig, idx) => (
                      <li
                        key={idx}
                        className="rounded border border-slate-800 bg-slate-950/70 p-2 text-[11px] text-slate-300"
                      >
                        <span className="font-mono text-sky-300">
                          {sig.signalType}
                        </span>{" "}
                        @ {formatTimestampMs(sig.timestampMs ?? null)}:{" "}
                        {sig.excerpt}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-sm font-semibold text-white">
            Evidence References & Claims
          </h2>
          <div className="mt-4 space-y-4 text-xs">
            <div>
              <div className="font-medium text-slate-300">
                Evidence ({evidenceItems.length})
              </div>
              {evidenceItems.length === 0 ? (
                <p className="mt-1 text-slate-500">No evidence excerpts stored.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {evidenceItems.map((ev) => (
                    <li
                      key={ev.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
                    >
                      <div className="flex items-center justify-between text-[11px] text-sky-300">
                        <span className="font-mono">{ev.evidence_type}</span>
                        <span>
                          {formatTimestampMs(ev.timestamp_start_ms)} –{" "}
                          {formatTimestampMs(ev.timestamp_end_ms)}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-200">{ev.excerpt}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="font-medium text-slate-300">
                Extracted Claims ({claims.length})
              </div>
              {claims.length === 0 ? (
                <p className="mt-1 text-slate-500">No factual claims extracted.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {claims.map((claim) => (
                    <li
                      key={claim.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
                    >
                      <div className="font-mono text-[11px] text-amber-300">
                        {claim.verification_status}
                      </div>
                      <p className="mt-1 text-slate-200">{claim.claim_text}</p>
                      {claim.unknowns && (
                        <p className="mt-1 text-[11px] text-slate-400">
                          Unknowns: {claim.unknowns}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-sm font-semibold text-white">
            Transcript & Description
          </h2>
          {video.description && (
            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300 whitespace-pre-wrap">
              {video.description}
            </div>
          )}
          {latestTranscript ? (
            <div className="mt-3 max-h-80 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300 whitespace-pre-wrap">
              {latestTranscript.full_text}
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              No speech transcript stored yet.
            </p>
          )}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-sm font-semibold text-white">
            Review History ({reviews.length})
          </h2>
          {matchDecisionsRes.error && (
            <p className="mt-3 text-xs text-rose-300">
              Could not load match decisions: {matchDecisionsRes.error.message}
            </p>
          )}
          {reviews.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              No review decisions recorded yet.
            </p>
          ) : (
            <ul className="mt-3 space-y-2 text-xs">
              {reviews.map((rev) => (
                <li
                  key={rev.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-emerald-300">
                      {rev.decision}
                      {rev.overrideCategory ? ` -> ${rev.overrideCategory}` : ""}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {new Date(rev.createdAt).toLocaleString()}
                    </span>
                  </div>
                  {rev.matchId && (
                    <Link
                      href={`/console/review/${rev.matchId}`}
                      className="mt-1 inline-block text-[11px] text-sky-400 hover:text-sky-300"
                    >
                      Open match review →
                    </Link>
                  )}
                  {rev.reason && (
                    <p className="mt-1 text-slate-300">{rev.reason}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-sm font-semibold text-white">
          Extracted Media Artifacts, Frames &amp; OCR ({assets.length})
        </h2>
        {assets.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            No frames, thumbnails, or audio artifacts extracted yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-4 font-medium">Type</th>
                  <th className="py-2 pr-4 font-medium">Timestamp</th>
                  <th className="py-2 pr-4 font-medium">Storage Path</th>
                  <th className="py-2 pr-4 font-medium">Perceptual Hash</th>
                  <th className="py-2 font-medium">OCR Text</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {assets.map((asset) => (
                  <tr key={asset.id}>
                    <td className="py-2 pr-4 font-mono text-sky-300">
                      {asset.asset_type}
                    </td>
                    <td className="py-2 pr-4 text-slate-300">
                      {formatTimestampMs(asset.timestamp_ms)}
                    </td>
                    <td className="py-2 pr-4 font-mono text-[11px] text-slate-400">
                      {asset.storage_path}
                    </td>
                    <td className="py-2 pr-4 font-mono text-[11px] text-slate-400">
                      {asset.perceptual_hash ?? "—"}
                    </td>
                    <td className="py-2 text-slate-200">
                      {asset.ocr_text || "—"}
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

