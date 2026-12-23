import { AlertTriangle, CheckCircle2, Plug, XCircle } from "lucide-react";
import { ConnectorToggle } from "@/components/console/ConnectorToggle";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { loadConnectorHealth, type ConnectorHealthSummary } from "@/modules/connectors/health";
import { CONNECTOR_OPERATIONS } from "@/modules/connectors/types";

export const dynamic = "force-dynamic";

function statusBadge(ready: boolean, label: string) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        ready
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-slate-700 bg-slate-800/80 text-slate-400"
      }`}
    >
      {ready ? (
        <CheckCircle2 className="h-3 w-3 text-emerald-400" />
      ) : (
        <XCircle className="h-3 w-3 text-slate-500" />
      )}
      {label}
    </span>
  );
}

function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

function ConnectorCard({
  summary,
  canManage,
}: {
  summary: ConnectorHealthSummary;
  canManage: boolean;
}) {
  const supported = CONNECTOR_OPERATIONS.filter((op) => summary.capabilities[op]);
  const errorRatePct = (summary.errorRate * 100).toFixed(0);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold capitalize text-white">{summary.platform}</h2>
          </div>
          <p className="mt-1 font-mono text-xs text-slate-400">{summary.providerName}</p>
        </div>
        <ConnectorToggle
          platform={summary.platform}
          enabled={summary.enabled}
          canManage={canManage}
        />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {summary.enabled
          ? statusBadge(true, "Enabled")
          : statusBadge(false, "Paused")}
        {statusBadge(summary.configured, summary.configured ? "Configured" : "Not configured")}
        {statusBadge(summary.ready, summary.ready ? "Ready" : "Not ready")}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
        <div>
          <dt className="text-slate-400">Last success</dt>
          <dd className="mt-0.5 text-slate-200">{formatWhen(summary.lastSuccessAt)}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Last run</dt>
          <dd className="mt-0.5 text-slate-200">{formatWhen(summary.lastRunAt)}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Error rate</dt>
          <dd
            className={`mt-0.5 font-medium ${
              summary.erroredRuns > 0 ? "text-amber-300" : "text-emerald-300"
            }`}
          >
            {errorRatePct}% ({summary.erroredRuns}/{summary.runs})
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Quota left (today)</dt>
          <dd className="mt-0.5 text-slate-200">
            {summary.quotaLeft === null ? "Unlimited" : summary.quotaLeft}
            <span className="ml-1 text-slate-500">· {summary.costUnitsToday} used</span>
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Rate limit</dt>
          <dd className="mt-0.5 text-slate-200">{summary.rateLimitPerMinute} / min</dd>
        </div>
        <div>
          <dt className="text-slate-400">Capabilities</dt>
          <dd className="mt-0.5 flex flex-wrap gap-1">
            {supported.length === 0 ? (
              <span className="text-slate-500">none</span>
            ) : (
              supported.map((op) => (
                <span
                  key={op}
                  className="rounded border border-slate-700 bg-slate-950/60 px-1.5 py-0.5 font-mono text-[11px] text-slate-300"
                >
                  {op}
                </span>
              ))
            )}
          </dd>
        </div>
      </dl>

      {summary.lastError && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span className="line-clamp-3">{summary.lastError}</span>
        </p>
      )}

      {summary.details && <p className="mt-3 text-[11px] text-slate-500">{summary.details}</p>}
    </div>
  );
}

export default async function ConnectorsPage() {
  const actor = await getApiActor();
  const canManage = actor ? isAdmin(actor) : false;

  if (!canManage) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center">
        <h1 className="text-lg font-semibold text-white">Administrator access required</h1>
        <p className="mt-2 text-xs text-slate-400">
          Platform connector controls are restricted to system administrators. Manage your
          monitoring agents and plan capabilities from the Agents and Billing tabs.
        </p>
      </div>
    );
  }

  let summaries: ConnectorHealthSummary[] = [];
  let error: string | null = null;
  if (actor) {
    try {
      summaries = await loadConnectorHealth(actor.supabase);
    } catch (err) {
      error = err instanceof Error ? err.message : "Failed to load connector health.";
    }
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-6">
        <p className="text-xs font-medium uppercase tracking-wider text-sky-400">Scanning</p>
        <h1 className="mt-1 text-2xl font-semibold text-white">Connector Health</h1>
        <p className="mt-1 text-sm text-slate-400">
          Per-platform connectors (SN-7): last success, error rate and quota left. Pausing a
          connector stops only that platform.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">Connector health unavailable</p>
            <p className="mt-0.5 text-xs text-amber-200/80">{error}</p>
          </div>
        </div>
      )}

      <section className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        {summaries.map((summary) => (
          <ConnectorCard key={summary.platform} summary={summary} canManage={canManage} />
        ))}
      </section>
    </div>
  );
}
