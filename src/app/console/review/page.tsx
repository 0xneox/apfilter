import Link from "next/link";
import { Filter, Inbox, Search } from "lucide-react";
import { ReviewQueueTable, type ReviewQueueRow } from "@/components/console/ReviewQueueTable";
import { canManagePrimaryWorkspace, getApiActor } from "@/lib/api/guard";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { MatchStatus, SignalType } from "@/lib/supabase/types";
import {
  accountKeyFor,
  getStatusCounts,
  listMatches,
  type ReviewStatusFilter,
} from "@/modules/review/service";

export const dynamic = "force-dynamic";

const LANGUAGES = ["en", "hi", "te", "ta", "bn", "mr", "gu", "kn", "ml", "pa", "ur"];
const SIGNAL_TYPES: SignalType[] = ["keyword", "fuzzy", "transcript", "ocr", "llm"];
const STATUS_TABS: Array<{ key: ReviewStatusFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "confirmed", label: "Confirmed" },
  { key: "dismissed", label: "Dismissed" },
  { key: "escalated", label: "Escalated" },
];

interface PageParams {
  searchId?: string;
  platform?: string;
  language?: string;
  account?: string;
  signal?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  sort?: string;
  page?: string;
}

function buildQuery(params: PageParams, override: Partial<PageParams>): string {
  const merged: PageParams = { ...params, ...override };
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value && value !== "all") search.set(key, value);
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export default async function ReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<PageParams>;
}) {
  const params = await searchParams;
  const actor = await getApiActor();
  const canManageWorkspace = actor
    ? await canManagePrimaryWorkspace(actor)
    : false;
  const supabase = actor?.supabase ?? (await createServerSupabaseClient());

  const status: ReviewStatusFilter =
    params.status && ["new", "confirmed", "dismissed", "escalated"].includes(params.status)
      ? (params.status as MatchStatus)
      : "all";
  const signalType: SignalType | "all" =
    params.signal && (SIGNAL_TYPES as string[]).includes(params.signal)
      ? (params.signal as SignalType)
      : "all";
  const sort = params.sort === "recency" ? "recency" : "confidence";
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const pageSize = 50;

  const [{ items, error, hasMore, total }, statusCounts, searchesRes] = await Promise.all([
    listMatches(supabase, {
      searchId: params.searchId,
      platform: params.platform,
      language: params.language,
      account: params.account,
      signalType,
      status,
      dateFrom: params.dateFrom ? `${params.dateFrom}T00:00:00.000Z` : undefined,
      dateTo: params.dateTo ? `${params.dateTo}T23:59:59.999Z` : undefined,
      sort,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }),
    getStatusCounts(supabase),
    supabase.from("search").select("id, name, category").order("name", { ascending: true }),
  ]);

  const searches = searchesRes.data ?? [];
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
      <div className="border-b border-slate-800 pb-5">
        <p className="text-xs font-medium uppercase tracking-wider text-sky-400">Review queue</p>
        <h1 className="mt-1 text-2xl font-semibold text-white">Matches to triage</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every scored finding, sorted by confidence then recency. Confirm, dismiss with a reason or
          escalate — each decision is audited and changeable.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {STATUS_TABS.map((tab) => {
          const count = tab.key === "all" ? undefined : statusCounts[tab.key as MatchStatus];
          const active = status === tab.key;
          return (
            <Link
              key={tab.key}
              href={`/console/review${buildQuery(params, {
                status: tab.key === "all" ? undefined : tab.key,
                page: undefined,
              })}`}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "border-sky-500 bg-sky-500/15 text-sky-200"
                  : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {tab.label}
              {count !== undefined && <span className="ml-1.5 text-slate-500">{count}</span>}
            </Link>
          );
        })}
      </div>

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        <div className="min-w-[180px] flex-1">
          <label className="mb-1 block text-[11px] font-medium text-slate-400">Search</label>
          <select
            name="searchId"
            defaultValue={params.searchId ?? "all"}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">All searches</option>
            {searches.map((search) => (
              <option key={search.id} value={search.id}>
                {search.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">Platform</label>
          <select
            name="platform"
            defaultValue={params.platform ?? "all"}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">All platforms</option>
            <option value="youtube">YouTube</option>
            <option value="instagram">Instagram</option>
            <option value="facebook">Facebook</option>
            <option value="manual">Manual</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">Language</label>
          <select
            name="language"
            defaultValue={params.language ?? "all"}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">All languages</option>
            {LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">Signal</label>
          <select
            name="signal"
            defaultValue={signalType}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="all">Any signal</option>
            {SIGNAL_TYPES.map((signal) => (
              <option key={signal} value={signal}>
                {signal}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[160px]">
          <label className="mb-1 block text-[11px] font-medium text-slate-400">Account</label>
          <input
            type="text"
            name="account"
            defaultValue={params.account ?? ""}
            placeholder="channel name"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">From</label>
          <input
            type="date"
            name="dateFrom"
            defaultValue={params.dateFrom ?? ""}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">To</label>
          <input
            type="date"
            name="dateTo"
            defaultValue={params.dateTo ?? ""}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-400">Sort</label>
          <select
            name="sort"
            defaultValue={sort}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="confidence">Confidence, then recency</option>
            <option value="recency">Recency, then confidence</option>
          </select>
        </div>

        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-700"
        >
          <Filter className="h-3.5 w-3.5" />
          Apply filters
        </button>
        <Link
          href="/console/review"
          className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
        >
          Reset
        </Link>
      </form>

      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          Unable to query matches: {error}
        </div>
      )}

      {!error && rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <Inbox className="mx-auto h-8 w-8 text-slate-500" />
          <h2 className="mt-3 text-sm font-semibold text-white">No matches in this view</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            Run a scan so the detection chain can produce scored matches, or relax the filters.
          </p>
          {page > 1 && (
            <Link
              href={`/console/review${buildQuery(params, { page: String(page - 1) })}`}
              className="mt-4 inline-flex rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Previous page
            </Link>
          )}
          <Link
            href={canManageWorkspace ? "/console/scans/new" : "/console/alerts"}
            className="mt-4 ml-2 inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Search className="h-3.5 w-3.5" />
            {canManageWorkspace ? "New scan" : "Open alerts"}
          </Link>
        </div>
      ) : (
        <>
          <ReviewQueueTable rows={rows} />
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <span>
              Showing {total === 0 ? 0 : (page - 1) * pageSize + 1}–
              {Math.min(page * pageSize, total)} of {total} matches
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link
                  href={`/console/review${buildQuery(params, { page: String(page - 1) })}`}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                >
                  Previous
                </Link>
              )}
              {hasMore && (
                <Link
                  href={`/console/review${buildQuery(params, { page: String(page + 1) })}`}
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
