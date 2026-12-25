import Link from "next/link";
import { AlertTriangle, Clock3 } from "lucide-react";
import { canManagePrimaryWorkspace, getApiActor } from "@/lib/api/guard";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  readDiagnosticNumber,
  readQueryAttemptCount,
} from "@/modules/discovery/diagnostics";

export const dynamic = "force-dynamic";

const STATUS_STYLES: Record<string, string> = {
  queued: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  running: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  completed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  partial_failure: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  failed: "border-rose-500/40 bg-rose-500/10 text-rose-200",
  cancelled: "border-slate-700 bg-slate-800 text-slate-300",
};

export default async function ScanHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const actor = await getApiActor();
  const canManageWorkspace = actor
    ? await canManagePrimaryWorkspace(actor)
    : false;
  const supabase = actor?.supabase ?? (await createServerSupabaseClient());
  const { data: scanPage, error, count } = await supabase
    .from("scan_runs")
    .select(
      "id, status, platform, search_id, created_at, completed_at, items_fetched, videos_discovered, queries_executed, diagnostics, error_message",
      { count: "exact" },
    )
    .order("created_at", { ascending: false })
    .range(offset, offset + pageSize);
  const scans = (scanPage ?? []).slice(0, pageSize);
  const hasMore = (scanPage?.length ?? 0) > pageSize;
  const matchCountResults = await Promise.all(
    scans.map(async (scan) => {
      const { count, error } = await supabase
        .from("match")
        .select("id", { count: "exact", head: true })
        .eq("scan_run_id", scan.id);
      return { scanId: scan.id, count: error ? null : count ?? 0, error };
    }),
  );
  const matchCounts = new Map(
    matchCountResults.map((result) => [result.scanId, result.count]),
  );
  const matchCountError = matchCountResults.find((result) => result.error)?.error?.message ?? null;

  const searchIds = [...new Set((scans ?? []).flatMap((scan) => scan.search_id ? [scan.search_id] : []))];
  const { data: searches, error: searchesError } = searchIds.length
    ? await supabase.from("search").select("id, name").in("id", searchIds)
    : { data: [], error: null };
  const searchNames = new Map((searches ?? []).map((search) => [search.id, search.name]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-800 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-sky-400">Monitoring</p>
          <h1 className="mt-1 text-2xl font-semibold text-white">Scan history</h1>
          <p className="mt-1 text-sm text-slate-400">
            One-off and scheduled platform runs, with direct links to results and review work.
          </p>
        </div>
        {canManageWorkspace && (
          <Link
            href="/console/scans/new"
            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            New scan
          </Link>
        )}
      </div>

      {(error || searchesError || matchCountError) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Could not load scan history: {error?.message ?? searchesError?.message ?? matchCountError}
          </span>
        </div>
      )}

      {!error && (scans?.length ?? 0) === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <Clock3 className="mx-auto h-8 w-8 text-slate-500" />
          <h2 className="mt-3 text-sm font-semibold text-white">
            {page > 1 ? "No scans on this page" : "No scans yet"}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {page > 1
              ? "The requested history page is empty."
              : "Started scans will appear here so you can return to them later."}
          </p>
          {page > 1 && (
            <Link
              href={`/console/scans?page=${page - 1}`}
              className="mt-4 inline-flex rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Previous page
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Search</th>
                <th className="px-4 py-3 font-medium">Platform</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Started</th>
                <th className="px-4 py-3 font-medium">Items</th>
                <th className="px-4 py-3 font-medium">New videos</th>
                <th className="px-4 py-3 font-medium">Matches created</th>
                <th className="px-4 py-3 font-medium">Queries succeeded / attempted</th>
                <th className="px-4 py-3 font-medium">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(scans ?? []).map((scan) => (
                <tr key={scan.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-200">
                      {scan.search_id ? searchNames.get(scan.search_id) ?? "Search" : "Monitoring run"}
                    </div>
                    {scan.error_message && (
                      <p className="mt-1 max-w-xs text-[10px] text-rose-300">{scan.error_message}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 capitalize text-slate-300">{scan.platform}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full border px-2 py-0.5 capitalize ${STATUS_STYLES[scan.status] ?? STATUS_STYLES.cancelled}`}>
                      {scan.status}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-400">
                    {new Date(scan.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{scan.items_fetched}</td>
                  <td className="px-4 py-3 text-slate-300">{scan.videos_discovered}</td>
                  <td className="px-4 py-3 text-slate-300">
                    {matchCounts.get(scan.id) ?? "Unavailable"}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {scan.queries_executed} /{" "}
                    {readQueryAttemptCount(scan.diagnostics, scan.queries_executed)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-1.5">
                      <Link href={`/console/scans/${scan.id}`} className="text-sky-400 hover:text-sky-300">
                        Results →
                      </Link>
                      {scan.search_id && (matchCounts.get(scan.id) ?? 0) > 0 && (
                        <Link
                          href={`/console/review?searchId=${encodeURIComponent(scan.search_id)}&status=new`}
                          className="text-slate-300 hover:text-white"
                        >
                          Review matches →
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-4 py-3 text-[10px] text-slate-500">
            <span>
              Showing {count === 0 ? 0 : offset + 1}–{Math.min(offset + scans.length, count ?? 0)} of {count ?? 0} runs
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link
                  href={`/console/scans?page=${page - 1}`}
                  className="rounded border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
                >
                  Previous
                </Link>
              )}
              {hasMore && (
                <Link
                  href={`/console/scans?page=${page + 1}`}
                  className="rounded border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
                >
                  Next
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
