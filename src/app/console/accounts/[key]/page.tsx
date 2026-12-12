import Link from "next/link";
import { ArrowLeft, Users } from "lucide-react";
import { ReviewQueueTable, type ReviewQueueRow } from "@/components/console/ReviewQueueTable";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { accountKeyFor, listAccountMatches } from "@/modules/review/service";

export const dynamic = "force-dynamic";

export default async function AccountRollupPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const accountKey = decodeURIComponent(key);
  const supabase = await createServerSupabaseClient();

  const { accountName, items } = await listAccountMatches(supabase, accountKey);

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

  const confirmed = rows.filter((row) => row.status === "confirmed").length;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <Link
          href="/console/review"
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to review queue
        </Link>
        <h1 className="mt-2 flex items-center gap-2 text-2xl font-semibold text-white">
          <Users className="h-5 w-5 text-sky-400" />
          {accountName ?? accountKey}
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          All matches from this account in one place — {rows.length} match(es), {confirmed} confirmed.
          Useful for repeat offenders.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-xs text-slate-400">
          No matches found for this account.
        </div>
      ) : (
        <ReviewQueueTable rows={rows} />
      )}
    </div>
  );
}
