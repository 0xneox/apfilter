import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  Database,
  ListChecks,
  LogOut,
  Plug,
  PlusCircle,
  Search,
  Shield,
  FileSpreadsheet,
} from "lucide-react";
import { getEnvironmentStatus } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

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

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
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
                href="/console/scans/new"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                New scan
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
                href="/console/connectors"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <Plug className="h-3.5 w-3.5" />
                Connectors
              </Link>
              <Link
                href="/console/reports"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Reports
              </Link>
              <Link
                href="/api/health"
                target="_blank"
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
              >
                <Database className="h-3.5 w-3.5" />
                Health API
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-slate-400 sm:inline">
              {user.email ?? user.id}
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

