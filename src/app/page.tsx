import Link from "next/link";
import { Activity, Bot, FileSearch, ShieldCheck, type LucideIcon } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function RootPage() {
  return (
    <main className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-slate-800/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="font-semibold text-white">Apfilter</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link href="/login" className="rounded-lg px-3 py-2 text-xs font-medium text-slate-300 hover:text-white">
              Sign in
            </Link>
            <Link href="/signup" className="rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400">
              Get started
            </Link>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-5 py-20 sm:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-sky-400">For agencies and analyst teams</p>
          <h1 className="mt-5 text-4xl font-semibold leading-tight text-white sm:text-6xl">
            Reputation intelligence for agencies and their analysts.
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-7 text-slate-400">
            Agency customers manage their own workspaces. Apfilter analysts work in assigned client spaces to investigate findings, review evidence, and prepare decision-ready reports.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/signup" className="rounded-lg bg-sky-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-sky-400">
              Start monitoring
            </Link>
            <Link href="/login" className="rounded-lg border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 hover:border-slate-600">
              Sign in to Apfilter
            </Link>
          </div>
        </div>

        <div className="mx-auto mt-12 grid max-w-4xl gap-4 md:grid-cols-2">
          <article className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
            <h2 className="text-sm font-semibold text-white">For agencies</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              Create a workspace for your clients, configure monitoring, review new findings, and export reports.
            </p>
            <Link href="/signup" className="mt-4 inline-flex rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400">
              Create an agency workspace
            </Link>
          </article>
          <article className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
            <h2 className="text-sm font-semibold text-white">For Apfilter analysts</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              Sign in to your provisioned account to work with the client spaces assigned to you.
            </p>
            <Link href="/login" className="mt-4 inline-flex rounded-lg border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:border-slate-600">
              Analyst sign in
            </Link>
          </article>
        </div>

        <div className="mt-16 grid gap-4 md:grid-cols-3">
          {(
            [
              [Bot, "Recurring agents", "Monitor names and brands with scheduled, repeatable searches."],
              [FileSearch, "Evidence-first review", "Inspect transcripts, frames, signals, and audit history before a decision."],
              [Activity, "Operational reports", "Turn reviewed findings into CSV, XLSX, and scheduled reports."],
            ] as [LucideIcon, string, string][]
          ).map(([Icon, title, copy]) => (
            <div key={title} className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
              <Icon className="h-5 w-5 text-sky-400" />
              <h2 className="mt-4 text-sm font-semibold text-white">{title}</h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">{copy}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

