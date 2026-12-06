import { AlertTriangle } from "lucide-react";
import { TargetConfigForm } from "@/components/console/TargetConfigForm";
import { getActiveTargetWorkspace } from "@/modules/targets/service";

export const dynamic = "force-dynamic";

export default async function TargetProfilePage() {
  const workspace = await getActiveTargetWorkspace();

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
          Target Configuration
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-white">
          Target Profile & Search Queries
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Configure identity resolution anchors, aliases, disambiguation rules, and discovery queries.
        </p>
      </div>

      {!workspace.target ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">
              No active target profile loaded
            </p>
            <p className="mt-1 text-xs text-amber-200/80">
              {workspace.error ??
                "Apply Supabase migrations (0001_initial_schema.sql and 0002_seed_initial_target.sql) to seed Acharya Prashant."}
            </p>
          </div>
        </div>
      ) : (
        <TargetConfigForm
          initialTarget={workspace.target}
          initialQueries={workspace.queries}
        />
      )}
    </div>
  );
}

