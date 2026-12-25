import { redirect } from "next/navigation";
import { ConsoleHeader } from "@/components/console/ConsoleHeader";
import { ConsoleFooter } from "@/components/console/ConsoleFooter";
import { canManagePrimaryWorkspace, getApiActor, isAdmin } from "@/lib/api/guard";
import { getEnvironmentStatus } from "@/lib/env";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const envStatus = getEnvironmentStatus();
  if (!envStatus.supabasePublicConfigured) {
    redirect("/login?reason=supabase_not_configured");
  }

  const actor = await getApiActor();
  if (!actor) {
    redirect("/login");
  }

  const adminUser = isAdmin(actor);
  const { data: primaryClient } = actor.primaryClientId
    ? await actor.supabase
      .from("clients")
      .select("owner_user_id")
      .eq("id", actor.primaryClientId)
      .maybeSingle()
    : { data: null };
  const workspaceLabel =
    primaryClient?.owner_user_id === actor.userId ? "Agency workspace" : "Analyst workspace";
  const canManageWorkspace = await canManagePrimaryWorkspace(actor);
  let entitlements = null;
  if (actor.primaryClientId) {
    try {
      entitlements = await getWorkspaceEntitlements(actor.supabase, actor.primaryClientId);
    } catch {
      entitlements = null;
    }
  }

  const planLabel = entitlements
    ? entitlements.subscriptionActive
      ? `${entitlements.plan.name} · ${entitlements.tokenBalance} tokens · ${entitlements.queryBalance} queries`
      : "Free plan · Upgrade to Pro $15/mo"
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-[#090d16] text-slate-100">
      <ConsoleHeader
        isAdmin={adminUser}
        email={actor.email ?? actor.userId}
        planLabel={planLabel}
        planActive={entitlements?.subscriptionActive ?? false}
        workspaceLabel={workspaceLabel}
        canManageWorkspace={canManageWorkspace}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">{children}</main>
      <ConsoleFooter isAdmin={adminUser} canManageWorkspace={canManageWorkspace} />
    </div>
  );
}
