import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  Bot,
  Coins,
  CreditCard,
  Database,
  FileSpreadsheet,
  ListChecks,
  LogOut,
  Plug,
  Search,
  Shield,
} from "lucide-react";
import { getApiActor, isAdmin } from "@/lib/api/guard";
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
  let entitlements = null;
  if (actor.primaryClientId) {
    try {
      entitlements = await getWorkspaceEntitlements(actor.supabase, actor.primaryClientId);
    } catch {
      entitlements = null;
    }
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/console" className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                <Shield className="h-4 w-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-white">
                  Reputation Intelligence
                </div>
                <div className="text-[11px] text-slate-400">
                  24/7 Reputation Intelligence
                </div>
              </div>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              <Link
                href="/console"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <Activity className="h-3.5 w-3.5" />
                Dashboard
              </Link>
              <Link
                href="/console/agents"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <Bot className="h-3.5 w-3.5" />
                Agents
              </Link>
              <Link
                href="/console/discoveries"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <Search className="h-3.5 w-3.5" />
                Discoveries
              </Link>
              <Link
                href="/console/review"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <ListChecks className="h-3.5 w-3.5" />
                Review
              </Link>
              <Link
                href="/console/reports"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Reports
              </Link>
              <Link
                href="/console/billing"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <CreditCard className="h-3.5 w-3.5" />
                Billing
              </Link>
              {adminUser && (
                <>
                  <Link
                    href="/console/connectors"
                    className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
                  >
                    <Plug className="h-3.5 w-3.5" />
                    Connectors
                  </Link>
                  <Link
                    href="/api/health"
                    target="_blank"
                    className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
                  >
                    <Database className="h-3.5 w-3.5" />
                    Health API
                  </Link>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {entitlements && (
              <Link
                href="/console/billing"
                className={`hidden items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition sm:inline-flex ${
                  entitlements.subscriptionActive
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                }`}
              >
                <Coins className="h-3.5 w-3.5" />
                {entitlements.subscriptionActive
                  ? `${entitlements.plan.name} · ${entitlements.tokenBalance} tokens · ${entitlements.queryBalance} queries`
                  : "Free Preview · Subscribe $15/mo"}
              </Link>
            )}
            <span className="hidden text-xs text-slate-400 lg:inline">
              {actor.email ?? actor.userId}
            </span>
            <form action="/api/auth/signout" method="post">
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
