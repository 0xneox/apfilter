import Link from "next/link";
import { ArrowLeft, AlertTriangle } from "lucide-react";
import { NewScanForm } from "@/components/console/NewScanForm";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Screen B: the new-scan builder. One page, five inputs — the brand/public
 * figure's name, keywords, one category, the platforms and the languages —
 * wrapping the Sprint 1 search config so starting a scan is a single action.
 */
export default async function NewScanPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createServerSupabaseClient();

  const { data: clients, error } = await supabase
    .from("clients")
    .select("id, name")
    .order("name", { ascending: true });

  const options = clients ?? [];
  const initialClientId =
    params.clientId && options.some((client) => client.id === params.clientId)
      ? params.clientId
      : options[0]?.id ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-6">
        <div>
          <Link
            href="/console"
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
          >
            <ArrowLeft className="h-3 w-3" />
            Back to dashboard
          </Link>
          <p className="mt-3 text-xs font-medium uppercase tracking-wider text-sky-400">
            New scan
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-white">Set up a scan</h1>
          <p className="mt-1 text-sm text-slate-400">
            Name the brand or public figure, add keywords, pick a category, platforms and
            languages. The tool proposes Hindi-script, Hinglish, hashtag and misspelt forms to
            tick before you start.
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">Could not load clients</p>
            <p className="mt-0.5 text-xs text-amber-200/80">{error.message}</p>
          </div>
        </div>
      )}

      {options.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <p className="text-sm font-medium text-white">No clients yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Create a client before starting a scan. Clients group every search and its results.
          </p>
        </div>
      ) : (
        <NewScanForm clients={options} initialClientId={initialClientId} />
      )}
    </div>
  );
}
