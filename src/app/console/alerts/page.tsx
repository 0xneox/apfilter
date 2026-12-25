import Link from "next/link";
import { Bell, CheckCircle2 } from "lucide-react";
import { ReviewQueueTable, type ReviewQueueRow } from "@/components/console/ReviewQueueTable";
import { canManagePrimaryWorkspace, getApiActor } from "@/lib/api/guard";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  accountKeyFor,
  listMatches,
} from "@/modules/review/service";

export const dynamic = "force-dynamic";

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const pageSize = 50;
  const actor = await getApiActor();
  const canManageWorkspace = actor
    ? await canManagePrimaryWorkspace(actor)
    : false;
  const supabase = actor?.supabase ?? (await createServerSupabaseClient());
  const { items, error, hasMore, total } = await listMatches(supabase, {
    status: "new",
    sort: "recency",
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const rows: ReviewQueueRow[] = items.map((item) => ({
    id: item.match.id,
    title: item.video.title,
    platform: item.video.platform,
    accountName: item.video.channel_name ?? "Unknown account",
    accountKey: accountKeyFor(item.video),
    language: item.video.language,
    date: item.video.published_at ?? item.match.created_at,
    confidence: Number(item.match.confidence),
    status: item.match.status,
    whyMatched: item.match.why_matched,
    signalTypes: item.signalTypes,
    searchName: item.search.name,
    category: item.search.category,
    url: item.video.canonical_url,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-800 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-amber-300">Monitoring alerts</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold text-white">
            <Bell className="h-5 w-5 text-amber-300" />
            New findings to review
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            New matches from one-off and recurring scans stay here until they are confirmed, dismissed, or escalated.
          </p>
        </div>
        <Link href="/console/scans" className="text-xs font-medium text-sky-400 hover:text-sky-300">
          View scan history →
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          Could not load alerts: {error}
        </div>
      )}

      {!error && rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
          <h2 className="mt-3 text-sm font-semibold text-white">You’re all caught up</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            Newly detected matches will appear here automatically. Reviewing a finding updates its status and clears it from this inbox.
          </p>
          {page > 1 && (
            <Link
              href={`/console/alerts?page=${page - 1}`}
              className="mt-4 inline-flex rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Previous page
            </Link>
          )}
          <Link
            href={canManageWorkspace ? "/console/agents" : "/console/review"}
            className="mt-4 ml-2 inline-flex rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            {canManageWorkspace ? "Manage monitoring agents" : "Open review queue"}
          </Link>
        </div>
      ) : (
        <>
          <ReviewQueueTable rows={rows} />
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <span>
              Showing {total === 0 ? 0 : (page - 1) * pageSize + 1}–
              {Math.min(page * pageSize, total)} of {total} new matches
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link
                  href={`/console/alerts?page=${page - 1}`}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                >
                  Previous
                </Link>
              )}
              {hasMore && (
                <Link
                  href={`/console/alerts?page=${page + 1}`}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                >
                  Next
                </Link>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
