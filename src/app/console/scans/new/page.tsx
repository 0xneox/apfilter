import Link from "next/link";
import { ArrowLeft, AlertTriangle, Sparkles } from "lucide-react";
import { NewScanForm } from "@/components/console/NewScanForm";
import { canManagePrimaryWorkspace, getApiActor } from "@/lib/api/guard";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Screen B: the new-scan builder. One page for the target, keywords, category,
 * platforms and languages —
 * wrapping the Sprint 1 search config so starting a scan is a single action.
 */
export default async function NewScanPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string }>;
}) {
  const params = await searchParams;
  const actor = await getApiActor();
  if (
    actor?.primaryClientId &&
    !(await canManagePrimaryWorkspace(actor))
  ) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center">
        <h1 className="text-sm font-semibold text-white">Scan setup is for workspace owners</h1>
        <p className="mt-2 text-xs text-slate-400">
          Your analyst account can return to the Alerts inbox or review findings in assigned client workspaces.
        </p>
        <Link href="/console/alerts" className="mt-4 inline-flex rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950">
          Open alerts
        </Link>
      </div>
    );
  }
  const supabase = actor?.supabase ?? (await createServerSupabaseClient());

  const { data: clients, error } = await supabase
    .from("clients")
    .select("id, name")
    .order("name", { ascending: true });

  const options = clients ?? [];
  const initialClientId =
    params.clientId && options.some((client) => client.id === params.clientId)
      ? params.clientId
      : actor?.primaryClientId ?? options[0]?.id ?? null;

  const entitlements = initialClientId
    ? await getWorkspaceEntitlements(supabase, initialClientId).catch(() => null)
    : null;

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
            languages. Review suggested name variants before starting.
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

      {entitlements && !entitlements.subscriptionActive && (
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 sm:flex-row sm:items-center">
          <div className="text-xs text-amber-200">
            <strong className="text-amber-100">Free plan:</strong> Subscribe to{" "}
            <strong>Pro Monitor ($15/month)</strong> to run scans and activate automated
            monitoring.
          </div>
          <Link
            href="/console/billing"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Subscribe $15/mo
          </Link>
        </div>
      )}

      {options.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <p className="text-sm font-medium text-white">No workspace yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Sign out and sign back in to initialize your workspace before starting a scan.
          </p>
        </div>
      ) : (
        <NewScanForm
          clients={options}
          initialClientId={initialClientId}
          subscriptionActive={entitlements?.subscriptionActive ?? true}
        />
      )}
    </div>
  );
}
