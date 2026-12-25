import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Coins,
  CreditCard,
  PauseCircle,
  PlusCircle,
  Radio,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import { canManagePrimaryWorkspace, getApiActor, isAdmin } from "@/lib/api/guard";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { listAgents } from "@/modules/agents/service";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import {
  loadConnectorHealth,
  type ConnectorHealthSummary,
} from "@/modules/connectors/health";

export const dynamic = "force-dynamic";

const NEW_MATCH_WINDOW_DAYS = 7;

function relativeTime(iso: string | null): string {
  if (!iso) return "never";
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 0) return "just now";
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function PlatformCard({ health }: { health: ConnectorHealthSummary }) {
  const paused = !health.enabled;
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold capitalize text-white">
          {health.platform}
        </span>
        {paused ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
            <PauseCircle className="h-3 w-3" />
            Paused
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            <CheckCircle2 className="h-3 w-3" />
            On
          </span>
        )}
      </div>
      <div className="mt-3 space-y-1 text-[11px] text-slate-400">
        <div>
          Credentials:{" "}
          <span className={health.ready ? "text-emerald-300" : "text-rose-300"}>
            {health.ready ? "present" : "missing"}
          </span>
        </div>
        {health.ready && health.platform === "youtube" && (
          <div className="text-amber-200/80">
            API access is unverified until a scan succeeds.
          </div>
        )}
        <div>
          Last success:{" "}
          <span className="text-slate-300">{relativeTime(health.lastSuccessAt)}</span>
        </div>
        <div>
          Err rate:{" "}
          <span className={health.errorRate > 0.3 ? "text-rose-300" : "text-slate-300"}>
            {Math.round(health.errorRate * 100)}%
          </span>{" "}
          ({health.erroredRuns}/{health.runs})
        </div>
        <div>
          Quota left:{" "}
          <span className="text-slate-300">
            {health.quotaLeft === null ? "unlimited" : health.quotaLeft}
          </span>
        </div>
      </div>
      {paused && (
        <p className="mt-2 text-[10px] text-amber-200/80">
          Results on this source are switched off (never &ldquo;nothing found&rdquo;).
        </p>
      )}
      {!paused && !health.ready && (
        <p className="mt-2 text-[10px] text-amber-200/80">
          Credentials are missing — scans cannot query this source.
        </p>
      )}
    </div>
  );
}

export default async function DashboardPage() {
  const actor = await getApiActor();
  const isWorkspaceOwner = actor ? await canManagePrimaryWorkspace(actor) && !isAdmin(actor) : false;
  if (actor && !isAdmin(actor) && actor.primaryClientId && isWorkspaceOwner) {
    const [entitlements, agents, recentRes, matchCountRes, needsReviewRes] = await Promise.all([
      getWorkspaceEntitlements(actor.supabase, actor.primaryClientId),
      listAgents(actor.supabase, actor.primaryClientId),
      actor.supabase
        .from("discovered_videos")
        .select("id", { count: "exact", head: true })
        .eq("client_id", actor.primaryClientId),
      actor.supabase
        .from("match")
        .select("id", { count: "exact", head: true })
        .eq("client_id", actor.primaryClientId)
        .or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true"),
      actor.supabase
        .from("match")
        .select("id", { count: "exact", head: true })
        .eq("client_id", actor.primaryClientId)
        .eq("status", "new")
        .or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true"),
    ]);

    const isNewWorkspace = agents.length === 0 && (recentRes.count ?? 0) === 0;
    const workspaceMetricsError =
      recentRes.error?.message ??
      matchCountRes.error?.message ??
      needsReviewRes.error?.message ??
      null;

    return (
      <div className="space-y-8">
        <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
              Workspace Overview
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-white">
              Monitoring &amp; Plan Status
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Track your token and query allowance, automated single/multi-name agents, and
              discovered content.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!entitlements.subscriptionActive && (
              <Link
                href="/console/billing"
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Subscribe $15/mo
              </Link>
            )}
            <Link
              href="/console/agents"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:border-slate-600"
            >
              <Bot className="h-3.5 w-3.5" />
              Manage Agents
            </Link>
          </div>
        </div>

        {isNewWorkspace && (
          <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-white">
                Get started with Apfilter
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Three quick steps to your first monitored result.
            </p>
            <ol className="mt-4 grid gap-3 sm:grid-cols-3">
              {[
                {
                  href: "/console/agents",
                  Icon: Bot,
                  step: "1",
                  title: "Create a monitoring agent",
                  copy: "Add the names or brands you want watched.",
                },
                {
                  href: "/console/scans/new",
                  Icon: PlusCircle,
                  step: "2",
                  title: "Run your first scan",
                  copy: "Discover matching public content.",
                },
                {
                  href: "/console/discoveries",
                  Icon: Search,
                  step: "3",
                  title: "Review discoveries",
                  copy: "Inspect evidence before deciding.",
                },
              ].map(({ href, Icon, step, title, copy }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="flex h-full flex-col gap-1 rounded-lg border border-slate-800 bg-slate-950/40 p-4 transition hover:border-slate-600"
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold text-white">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/15 text-[11px] text-sky-300">
                        {step}
                      </span>
                      <Icon className="h-3.5 w-3.5 text-sky-400" />
                      {title}
                    </span>
                    <span className="text-[11px] text-slate-400">{copy}</span>
                  </Link>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-[11px] text-slate-400">
              Auto-running agents and scheduled scans need Pro Monitor ($15/mo).{" "}
              <Link href="/console/billing" className="text-sky-400 hover:text-sky-300">
                Compare plans
              </Link>
            </p>
          </section>
        )}

        {workspaceMetricsError && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            Some workspace metrics could not be loaded: {workspaceMetricsError}
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Current Plan</span>
              <CreditCard className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {entitlements.plan.name}
            </div>
            <Link
              href="/console/billing"
              className="mt-2 inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
            >
              {entitlements.subscriptionActive ? "Manage subscription" : "Upgrade for $15/mo"}
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Token Balance</span>
              <Coins className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {entitlements.tokenBalance.toLocaleString()}
              <span className="ml-1 text-xs font-normal text-slate-400">
                / {entitlements.monthlyTokenAllowance.toLocaleString()}
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-400">
              Used: {entitlements.tokensUsedThisPeriod.toLocaleString()}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Query Allowance</span>
              <Search className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {entitlements.queryBalance.toLocaleString()}
              <span className="ml-1 text-xs font-normal text-slate-400">
                / {entitlements.monthlyQueryAllowance.toLocaleString()}
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-400">
              Used: {entitlements.queriesUsedThisPeriod.toLocaleString()}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Auto-Running Agents</span>
              <Bot className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {entitlements.activeAgentCount}
              <span className="ml-1 text-xs font-normal text-slate-400">
                / {entitlements.plan.maxActiveAgents} active
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-400">
              Total discoveries: {recentRes.count ?? 0}
            </div>
          </div>

          <Link
            href="/console/review?status=new"
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-sky-500/40"
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Scored matches</span>
              <Activity className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {matchCountRes.count ?? 0}
            </div>
            <div className="mt-2 text-[11px] text-slate-400">
              {needsReviewRes.count ?? 0} need review
            </div>
          </Link>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
            <h2 className="text-sm font-semibold text-white">Your Monitoring Agents</h2>
            <Link
              href="/console/agents"
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              Open Agents
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {agents.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No agents yet. Create a single-name or multi-name monitoring agent from the Agents
              tab.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {agents.slice(0, 5).map((agent) => (
                <div
                  key={agent.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div>
                    <div className="font-medium text-white">{agent.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      Names: {agent.monitoredNames.join(", ")} · Schedule: {agent.schedule}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-[10px] capitalize text-slate-300">
                      {agent.status}
                    </span>
                    <span className="text-slate-400">{agent.totalDiscovered} discoveries</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  const supabase = await createServerSupabaseClient();
  const since = new Date(
    Date.now() - NEW_MATCH_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [clientsRes, searchesRes] = await Promise.all([
    supabase.from("clients").select("id, name, slug, status, platforms, languages"),
    supabase.from("search").select("id, client_id, status"),
  ]);
  const clients = clientsRes.data ?? [];
  const recentMatchCounts = await Promise.all(
    clients.map(async (client) => {
      const { count, error } = await supabase
        .from("match")
        .select("id", { count: "exact", head: true })
        .eq("client_id", client.id)
        .gte("created_at", since)
        .or("metadata->>meetsThreshold.is.null,metadata->>meetsThreshold.eq.true");
      return { clientId: client.id, count: count ?? 0, error };
    }),
  );

  let connectorHealth: ConnectorHealthSummary[] = [];
  try {
    connectorHealth = await loadConnectorHealth(supabase);
  } catch {
    connectorHealth = [];
  }

  const dbError =
    clientsRes.error?.message ??
    searchesRes.error?.message ??
    recentMatchCounts.find((result) => result.error)?.error?.message ??
    null;

  const newMatchesByClient = new Map<string, number>();
  for (const result of recentMatchCounts) {
    newMatchesByClient.set(result.clientId, result.count);
  }

  const searchesByClient = new Map<string, { total: number; active: number }>();
  for (const row of searchesRes.data ?? []) {
    const entry = searchesByClient.get(row.client_id) ?? { total: 0, active: 0 };
    entry.total += 1;
    if (row.status === "active") entry.active += 1;
    searchesByClient.set(row.client_id, entry);
  }

  // Clients sorted by new matches: where is work waiting?
  const ranked = [...clients].sort(
    (a, b) => (newMatchesByClient.get(b.id) ?? 0) - (newMatchesByClient.get(a.id) ?? 0),
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
            Dashboard
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-white">Where is work waiting?</h1>
          <p className="mt-1 text-sm text-slate-400">
            Clients ranked by new matches in the last {NEW_MATCH_WINDOW_DAYS} days, with the
            platform strip so an empty result is never mistaken for &ldquo;nothing found&rdquo;.
          </p>
        </div>
        {actor && isAdmin(actor) && (
          <Link
            href="/console/scans/new"
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <PlusCircle className="h-4 w-4" />
            New scan
          </Link>
        )}
      </div>

      {dbError && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">Database schema check returned an error</p>
            <p className="mt-0.5 text-xs text-amber-200/80">
              {dbError} — apply the migrations in <code className="font-mono">supabase/migrations/</code> first.
            </p>
          </div>
        </div>
      )}

      <section className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Radio className="h-4 w-4 text-sky-400" />
          Platform status
        </div>
        {connectorHealth.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-400">
            No connectors registered.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {connectorHealth.map((health) => (
              <PlatformCard key={health.platform} health={health} />
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Users className="h-4 w-4 text-sky-400" />
            Clients by new matches
          </div>
          <span className="text-[11px] text-slate-400">
            {clients.length} client{clients.length === 1 ? "" : "s"}
          </span>
        </div>

        {ranked.length === 0 ? (
          <div className="flex flex-col items-center gap-3 p-10 text-center">
            <Activity className="h-8 w-8 text-slate-600" />
            <p className="text-sm font-medium text-white">No assigned client workspaces</p>
            <p className="max-w-md text-xs text-slate-400">
              Once a workspace is assigned, new matches and review work will surface here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-medium">Client</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Searches</th>
                  <th className="px-5 py-3 font-medium">New matches ({NEW_MATCH_WINDOW_DAYS}d)</th>
                  <th className="px-5 py-3 font-medium">Platforms</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {ranked.map((client) => {
                  const searches = searchesByClient.get(client.id) ?? { total: 0, active: 0 };
                  const matches = newMatchesByClient.get(client.id) ?? 0;
                  return (
                    <tr key={client.id}>
                      <td className="px-5 py-3">
                        <div className="font-medium text-white">{client.name}</div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {client.slug}
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-[10px] ${
                            client.status === "active"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : "border-slate-700 bg-slate-800 text-slate-400"
                          }`}
                        >
                          {client.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-slate-300">
                        {searches.active} active / {searches.total} total
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            matches > 0
                              ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                              : "border-slate-700 bg-slate-800 text-slate-400"
                          }`}
                        >
                          {matches}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-slate-400">
                        {client.platforms.length > 0 ? client.platforms.join(", ") : "—"}
                      </td>
                      <td className="px-5 py-3">
                        {actor && isAdmin(actor) ? (
                          <Link
                            href={`/console/scans/new?clientId=${client.id}`}
                            className="inline-flex items-center gap-1 font-medium text-sky-400 hover:text-sky-300"
                          >
                            Start scan
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        ) : (
                          <Link
                            href="/console/alerts"
                            className="inline-flex items-center gap-1 font-medium text-sky-400 hover:text-sky-300"
                          >
                            Review alerts
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
