import { getApiActor } from "@/lib/api/guard";
import { getServerEnv } from "@/lib/env";
import { BillingDashboard } from "@/components/console/BillingDashboard";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { TOKEN_COSTS } from "@/modules/billing/pricing";
import { listAvailablePlans } from "@/modules/billing/service";
import { getTokenAccountAndLedger } from "@/modules/billing/tokens";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const actor = await getApiActor();
  if (!actor || !actor.primaryClientId) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
        Unable to load workspace billing details.
      </div>
    );
  }

  const [plans, entitlements, usage] = await Promise.all([
    listAvailablePlans(actor.supabase),
    getWorkspaceEntitlements(actor.supabase, actor.primaryClientId),
    getTokenAccountAndLedger(actor.supabase, actor.primaryClientId, 30),
  ]);

  const billingMode = getServerEnv().PAF_BILLING_MODE;

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-6">
        <p className="text-xs font-medium uppercase tracking-wider text-sky-400">
          Plan & Usage
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-white">
          Subscription & Token Accounting
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Manage your $15/month subscription, track monthly tokens and search queries, and review
          every deduction in your ledger.
        </p>
      </div>

      <BillingDashboard
        plans={plans}
        initialEntitlements={entitlements}
        initialLedger={usage.ledger}
        tokenCosts={TOKEN_COSTS}
        billingMode={billingMode}
      />
    </div>
  );
}
