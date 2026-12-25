import { canManagePrimaryWorkspace, getApiActor } from "@/lib/api/guard";
import { AgentsConsole } from "@/components/console/AgentsConsole";
import { listAgents } from "@/modules/agents/service";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const actor = await getApiActor();
  if (!actor || !actor.primaryClientId) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
        Unable to load workspace agents.
      </div>
    );
  }
  if (!(await canManagePrimaryWorkspace(actor))) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center">
        <h1 className="text-sm font-semibold text-white">Agent management is for workspace owners</h1>
        <p className="mt-2 text-xs text-slate-400">
          Your analyst account can review alerts and discoveries in assigned client workspaces.
        </p>
      </div>
    );
  }

  const [agents, entitlements] = await Promise.all([
    listAgents(actor.supabase, actor.primaryClientId),
    getWorkspaceEntitlements(actor.supabase, actor.primaryClientId),
  ]);

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-6">
        <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
          Automated Monitoring
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-white">Monitoring Agents</h1>
        <p className="mt-1 text-sm text-slate-400">
          Create automatically running agents for a single name or multiple names across your
          plan&rsquo;s supported platforms, check run status, or trigger an immediate scan.
        </p>
      </div>

      <AgentsConsole initialAgents={agents} initialEntitlements={entitlements} />
    </div>
  );
}
