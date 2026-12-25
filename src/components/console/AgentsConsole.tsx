"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  Clock,
  Link2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { AgentSummary } from "@/modules/agents/service";
import type { WorkspaceEntitlements } from "@/modules/billing/entitlements";
import { SEARCH_LANGUAGE_OPTIONS } from "@/modules/search/languages";

interface AgentsConsoleProps {
  initialAgents: AgentSummary[];
  initialEntitlements: WorkspaceEntitlements;
}

const PLATFORM_LABELS: Record<string, string> = {
  youtube: "YouTube",
  instagram: "Instagram (Hashtag)",
};
const LANGUAGE_LABELS = new Map<string, string>(
  SEARCH_LANGUAGE_OPTIONS.map((option) => [option.value, option.label]),
);

const inputClass =
  "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

export function AgentsConsole({
  initialAgents,
  initialEntitlements,
}: AgentsConsoleProps) {
  const router = useRouter();
  const [agents, setAgents] = useState<AgentSummary[]>(initialAgents);
  const [entitlements, setEntitlements] = useState<WorkspaceEntitlements>(initialEntitlements);

  const [agentName, setAgentName] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [monitoredNames, setMonitoredNames] = useState<string[]>([]);
  const [category, setCategory] = useState<"defamation" | "piracy" | "impersonation">(
    "defamation",
  );
  const [additionalKeywords, setAdditionalKeywords] = useState("");
  const [contextNotes, setContextNotes] = useState("");
  const [exclusionKeywordsInput, setExclusionKeywordsInput] = useState("");
  const [suggestedVariants, setSuggestedVariants] = useState<Record<string, string[]>>({});
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [platforms, setPlatforms] = useState<string[]>(["youtube"]);
  const [languages, setLanguages] = useState<string[]>(["en", "hi"]);
  const [schedule, setSchedule] = useState<"daily" | "weekly" | "manual">(
    initialEntitlements.subscriptionActive ? "daily" : "manual",
  );

  const [busy, setBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [intakeUrl, setIntakeUrl] = useState("");
  const [intakeAgentId, setIntakeAgentId] = useState(initialAgents[0]?.id ?? "");
  const [intakeTitle, setIntakeTitle] = useState("");
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  function addNamesFromText(raw: string) {
    const parts = raw
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setSuggestedVariants({});
    setMonitoredNames((prev) => {
      const seen = new Set(prev.map((n) => n.toLowerCase()));
      const next = [...prev];
      for (const part of parts) {
        if (!seen.has(part.toLowerCase())) {
          seen.add(part.toLowerCase());
          next.push(part);
        }
      }
      return next;
    });
    setNameInput("");
  }

  function removeName(target: string) {
    setSuggestedVariants({});
    setMonitoredNames((prev) => prev.filter((item) => item !== target));
  }

  function toggleSuggestedVariant(term: string, variant: string) {
    setSuggestedVariants((current) => {
      const selected = current[term] ?? [];
      const next = selected.includes(variant)
        ? selected.filter((item) => item !== variant)
        : [...selected, variant];
      return { ...current, [term]: next };
    });
  }

  function togglePlatform(platform: string) {
    setPlatforms((prev) =>
      prev.includes(platform)
        ? prev.length > 1
          ? prev.filter((p) => p !== platform)
          : prev
        : [...prev, platform],
    );
  }

  function toggleLanguage(language: string) {
    setSuggestedVariants({});
    setLanguages((current) =>
      current.includes(language)
        ? current.filter((item) => item !== language)
        : [...current, language],
    );
  }

  async function handleSuggestWithSarvam() {
    let names = monitoredNames;
    if (nameInput.trim()) {
      const pending = nameInput
        .split(/[\n,]+/)
        .map((n) => n.trim())
        .filter(Boolean);
      const seen = new Set(names.map((n) => n.toLowerCase()));
      names = [...names, ...pending.filter((n) => !seen.has(n.toLowerCase()))];
      setMonitoredNames(names);
      setNameInput("");
    }
    if (names.length === 0) {
      setErrorMessage("Add at least one monitored name first so Sarvam AI can generate suggestions.");
      return;
    }
    if (languages.length === 0) {
      setErrorMessage("Choose at least one language before generating suggestions.");
      return;
    }

    setSuggestBusy(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch("/api/agents/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monitoredNames: names,
          category,
          contextNotes: contextNotes.trim() || undefined,
          languages,
        }),
      });
      const data = (await res.json()) as {
        provider?: string;
        variants?: Record<string, string[]>;
        additionalKeywords?: string;
        exclusionKeywords?: string[];
        disambiguationSummary?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Could not generate AI suggestions.");
        return;
      }
      if (data.additionalKeywords) setAdditionalKeywords(data.additionalKeywords);
      if (data.exclusionKeywords && data.exclusionKeywords.length > 0) {
        setExclusionKeywordsInput(data.exclusionKeywords.join(", "));
      }
      if (data.disambiguationSummary && !contextNotes.trim()) {
        setContextNotes(data.disambiguationSummary);
      }
      if (data.variants) setSuggestedVariants(data.variants);
      setSuccessMessage(
        `Generated targeted keywords, exclusions, and language variants via ${data.provider ?? "Sarvam AI"}.`,
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Suggestion failed.");
    } finally {
      setSuggestBusy(false);
    }
  }

  async function reloadAgents() {
    const res = await fetch("/api/agents");
    if (!res.ok) return;
    const data = (await res.json()) as {
      agents: AgentSummary[];
      entitlements: WorkspaceEntitlements;
    };
    setAgents(data.agents);
    setEntitlements(data.entitlements);
  }

  async function handleCreateAgent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    let namesToSubmit = monitoredNames;
    if (nameInput.trim()) {
      const pending = nameInput
        .split(/[\n,]+/)
        .map((n) => n.trim())
        .filter(Boolean);
      const seen = new Set(namesToSubmit.map((n) => n.toLowerCase()));
      namesToSubmit = [
        ...namesToSubmit,
        ...pending.filter((n) => !seen.has(n.toLowerCase())),
      ];
      setMonitoredNames(namesToSubmit);
      setNameInput("");
    }

    if (namesToSubmit.length === 0) {
      setErrorMessage("Add at least one person or brand name to monitor.");
      return;
    }
    if (languages.length === 0) {
      setErrorMessage("Choose at least one language to monitor.");
      return;
    }

    setBusy(true);
    try {
      const exclusionKeywords = exclusionKeywordsInput
        .split(/[\n,]+/)
        .map((k) => k.trim())
        .filter(Boolean);

      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: agentName.trim() || undefined,
          monitoredNames: namesToSubmit,
          category,
          additionalKeywords: additionalKeywords.trim(),
          contextNotes: contextNotes.trim(),
          exclusionKeywords,
          approvedVariants: suggestedVariants,
          platforms,
          languages,
          schedule: entitlements.subscriptionActive ? schedule : "manual",
          activate: entitlements.subscriptionActive,
        }),
      });
      const data = (await res.json()) as { error?: string; agent?: AgentSummary };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Failed to create agent.");
        return;
      }

      setAgentName("");
      setMonitoredNames([]);
      setAdditionalKeywords("");
      setContextNotes("");
      setExclusionKeywordsInput("");
      setSuggestedVariants({});
      await reloadAgents();
      setSuccessMessage(
        entitlements.subscriptionActive
          ? `Agent "${data.agent?.name}" created and activated!`
          : `Draft agent "${data.agent?.name}" saved. Subscribe to Pro Monitor ($15/mo) to activate automatic runs.`,
      );
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to create agent.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleStatus(agent: AgentSummary) {
    setRowBusyId(agent.id);
    setErrorMessage(null);
    setSuccessMessage(null);
    const nextStatus = agent.status === "active" ? "paused" : "active";
    try {
      const res = await fetch(`/api/agents/${agent.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Could not update agent status.");
        return;
      }
      await reloadAgents();
      router.refresh();
    } finally {
      setRowBusyId(null);
    }
  }

  async function handleRunNow(agent: AgentSummary) {
    setRowBusyId(agent.id);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch(`/api/agents/${agent.id}/run`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        error?: string;
        runs?: Array<{ scanRunId: string }>;
      };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Could not run agent.");
        return;
      }
      await reloadAgents();
      const firstRunId = data.runs?.[0]?.scanRunId;
      setSuccessMessage(
        `Queued immediate scan for "${agent.name}".${firstRunId ? " Opening live status..." : ""}`,
      );
      if (firstRunId) {
        router.push(`/console/scans/${firstRunId}`);
      }
    } finally {
      setRowBusyId(null);
    }
  }

  async function handleDelete(agent: AgentSummary) {
    setRowBusyId(agent.id);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/agents/${agent.id}`, { method: "DELETE" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Could not delete agent.");
        return;
      }
      await reloadAgents();
      router.refresh();
    } finally {
      setRowBusyId(null);
    }
  }

  async function handleManualIntake(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!intakeUrl.trim()) return;

    setIntakeBusy(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch("/api/videos/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: intakeUrl.trim(),
          title: intakeTitle.trim() || undefined,
          searchId: intakeAgentId || undefined,
          clientId: entitlements.clientId,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        inserted?: boolean;
        candidate?: { platform?: string; title?: string };
      };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Failed to submit URL.");
        return;
      }
      setIntakeUrl("");
      setIntakeTitle("");
      await reloadAgents();
      setSuccessMessage(
        data.inserted
          ? `Queued ${data.candidate?.platform ?? "video"} link for Sarvam AI analysis.`
          : "This URL is already tracked and has been queued for re-analysis.",
      );
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "URL submission failed.");
    } finally {
      setIntakeBusy(false);
    }
  }

  const maxNames = entitlements.plan.maxNamesPerAgent;

  return (
    <div className="space-y-8">
      {!entitlements.subscriptionActive && (
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-amber-100">
                Free plan — Subscribe to activate auto-running agents
              </h2>
              <p className="mt-1 text-xs text-amber-200/80">
                You can draft a 1-name agent now. Unlock Pro Monitor ($15/month) for 1,000 tokens,
                300 search queries, multi-name agents (up to 10 names), and daily/weekly automated
                runs.
              </p>
            </div>
          </div>
          <Link
            href="/console/billing"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Subscribe $15/mo
          </Link>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
          {successMessage}
        </div>
      )}

      {/* Create Agent Form */}
      <form
        onSubmit={handleCreateAgent}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">
              Create Monitoring Agent (Single or Multiple Names)
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">
            Plan limit: {entitlements.activeAgentCount}/{entitlements.plan.maxActiveAgents} active
            agents · up to {maxNames} name{maxNames === 1 ? "" : "s"}/agent
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Agent Name (optional)
            </label>
            <input
              type="text"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="e.g. Executive Brand Watch"
              className={inputClass}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Monitoring Category
            </label>
            <select
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as "defamation" | "piracy" | "impersonation")
              }
              className={inputClass}
            >
              <option value="defamation">Defamation</option>
              <option value="piracy">Piracy</option>
              <option value="impersonation">Impersonation</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            Names to Monitor (add 1 name or comma-separated multiple names)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={nameInput}
              onChange={(e) => {
                setNameInput(e.target.value);
                setSuggestedVariants({});
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addNamesFromText(nameInput);
                }
              }}
              placeholder="Type a name (or paste Name 1, Name 2) and click Add"
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => addNamesFromText(nameInput)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-white hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>

          {monitoredNames.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {monitoredNames.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs text-sky-200"
                >
                  <Users className="h-3 w-3" />
                  {name}
                  <button
                    type="button"
                    onClick={() => removeName(name)}
                    className="text-sky-300 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Who / What is this? (Disambiguation Context for Sarvam AI)
            </label>
            <input
              type="text"
              value={contextNotes}
              onChange={(e) => setContextNotes(e.target.value)}
              placeholder="e.g. Fintech founder in Mumbai — ignore cricketers or actors with this name"
              className={inputClass}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Exclude Unrelated Topics / Namesakes (comma-separated)
            </label>
            <input
              type="text"
              value={exclusionKeywordsInput}
              onChange={(e) => setExclusionKeywordsInput(e.target.value)}
              placeholder="e.g. cricket, IPL, song, movie trailer"
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Additional Adverse Keywords (optional)
            </label>
            <input
              type="text"
              value={additionalKeywords}
              onChange={(e) => setAdditionalKeywords(e.target.value)}
              placeholder="e.g. scam OR fraud OR exposed"
              className={inputClass}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Platforms (Planned)
            </label>
            <div className="flex flex-wrap gap-2 pt-1">
              {Object.entries(PLATFORM_LABELS).map(([value, label]) => {
                const allowed = entitlements.plan.allowedPlatforms.includes(value);
                const selected = platforms.includes(value);
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={!allowed}
                    aria-pressed={selected}
                    onClick={() => togglePlatform(value)}
                    className={`rounded-md border px-2.5 py-1 text-xs transition ${
                      selected
                        ? "border-sky-500 bg-sky-500/20 text-sky-200"
                        : "border-slate-700 bg-slate-950 text-slate-400"
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[10px] text-slate-500">
              Need to check a Facebook link? Paste specific URLs below (Facebook does not provide
              public keyword search).
            </p>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-300">
              Languages
            </span>
            <div className="flex flex-wrap gap-2 pt-1">
              {SEARCH_LANGUAGE_OPTIONS.map((option) => {
                const selected = languages.includes(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleLanguage(option.value)}
                    className={`rounded-md border px-2.5 py-1 text-xs transition ${
                      selected
                        ? "border-sky-500 bg-sky-500/20 text-sky-200"
                        : "border-slate-700 bg-slate-950 text-slate-400 hover:bg-slate-800"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[10px] text-slate-500">
              These languages guide generated query variants; providers may still return other
              languages.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Auto-Run Schedule
            </label>
            <select
              value={entitlements.subscriptionActive ? schedule : "manual"}
              disabled={!entitlements.subscriptionActive}
              onChange={(e) =>
                setSchedule(e.target.value as "daily" | "weekly" | "manual")
              }
              className={inputClass}
            >
              <option value="daily">Daily (automatic every 24h)</option>
              <option value="weekly">Weekly (automatic every 7d)</option>
              <option value="manual">Manual only</option>
            </select>
          </div>
        </div>

        <section className="rounded-lg border border-slate-800 bg-slate-950/40 p-4">
          <h3 className="text-xs font-semibold text-slate-200">Review search variants</h3>
          <p className="mt-1 text-[11px] text-slate-400">
            Only selected variants will be saved. Your monitored names remain active even if you
            leave all suggestions unselected.
          </p>
          {Object.keys(suggestedVariants).length === 0 ? (
            <p className="mt-3 text-[11px] text-slate-500">
              Use “AI Suggest Keywords &amp; Disambiguation” to generate variants for review.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {Object.entries(suggestedVariants).map(([term, variants]) => (
                <div key={term}>
                  <div className="text-[11px] font-medium text-slate-300">{term}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {variants.length === 0 ? (
                      <span className="text-[10px] text-slate-500">No suggestions</span>
                    ) : (
                      variants.map((variant) => {
                        const selected = suggestedVariants[term]?.includes(variant) ?? false;
                        return (
                          <button
                            key={`${term}-${variant}`}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleSuggestedVariant(term, variant)}
                            className={`rounded border px-2 py-0.5 text-[10px] transition ${
                              selected
                                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                : "border-slate-700 bg-slate-950 text-slate-400 hover:bg-slate-800"
                            }`}
                          >
                            {selected ? "✓ " : ""}
                            {variant}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={suggestBusy || busy}
            onClick={handleSuggestWithSarvam}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-60"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {suggestBusy ? "Thinking with Sarvam AI..." : "AI Suggest Keywords & Disambiguation"}
          </button>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
          >
            <Bot className="h-4 w-4" />
            {busy
              ? "Saving..."
              : entitlements.subscriptionActive
                ? "Create & Activate Agent"
                : "Save Draft Agent"}
          </button>
        </div>
      </form>

      {/* Agents List */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Your Monitoring Agents</h2>
          <span className="text-xs text-slate-400">
            {agents.length} agent{agents.length === 1 ? "" : "s"}
          </span>
        </div>

        {agents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
            <Bot className="mx-auto h-8 w-8 text-slate-600" />
            <p className="mt-3 text-sm font-medium text-white">No agents created yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Add one or more names above to deploy an automated monitoring agent.
            </p>
          </div>
        ) : (
          <div className="grid gap-4">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-white">{agent.name}</h3>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${
                          agent.status === "active"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : agent.status === "paused"
                              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                              : "border-slate-700 bg-slate-800 text-slate-300"
                        }`}
                      >
                        {agent.status}
                      </span>
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] capitalize text-slate-300">
                        {agent.category}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-300">
                        <Clock className="h-3 w-3 text-sky-400" />
                        {agent.schedule}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {agent.monitoredNames.map((n) => (
                        <span
                          key={n}
                          className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200"
                        >
                          {n}
                        </span>
                      ))}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-400">
                      <span>Platforms: {agent.platforms.join(", ")}</span>
                      <span>
                        Languages: {agent.languages.map((language) => LANGUAGE_LABELS.get(language) ?? language).join(", ")}
                      </span>
                      <span>Discoveries: {agent.totalDiscovered}</span>
                      <span>Last run: {formatDate(agent.lastRunAt)}</span>
                      <span>Next run: {formatDate(agent.nextRunAt)}</span>
                      {agent.lastRunStatus && (
                        <span>Last status: {agent.lastRunStatus}</span>
                      )}
                    </div>
                    {agent.lastRunError && (
                      <p className="mt-2 text-[11px] text-amber-300">
                        Notice: {agent.lastRunError}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={rowBusyId === agent.id || !entitlements.subscriptionActive}
                      onClick={() => handleRunNow(agent)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Run now
                    </button>
                    <button
                      type="button"
                      disabled={rowBusyId === agent.id}
                      onClick={() => handleToggleStatus(agent)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 disabled:opacity-50"
                    >
                      {agent.status === "active" ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          Activate
                        </>
                      )}
                    </button>
                    {agent.latestScanId && (
                      <Link
                        href={`/console/scans/${agent.latestScanId}`}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-sky-300 hover:border-slate-600"
                      >
                        Latest scan
                      </Link>
                    )}
                    <button
                      type="button"
                      disabled={rowBusyId === agent.id}
                      onClick={() => handleDelete(agent)}
                      className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                      aria-label={`Delete ${agent.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Direct URL Intake (YouTube / Instagram / Facebook) */}
      <form
        onSubmit={handleManualIntake}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      >
        <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
          <Link2 className="h-4 w-4 text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">
              Analyze a Specific Video URL (YouTube / Instagram / Facebook)
            </h2>
            <p className="text-[11px] text-slate-400">
              Submit any direct Facebook video, Instagram Reel, or YouTube URL to run through
              Sarvam AI under one of your agents.
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Video / Reel URL
            </label>
            <input
              type="url"
              required
              value={intakeUrl}
              onChange={(e) => setIntakeUrl(e.target.value)}
              placeholder="https://www.facebook.com/... or https://www.instagram.com/reel/..."
              className={inputClass}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Attribute to Agent
            </label>
            <select
              value={intakeAgentId}
              onChange={(e) => setIntakeAgentId(e.target.value)}
              className={inputClass}
            >
              <option value="">Default active agent</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={intakeTitle}
            onChange={(e) => setIntakeTitle(e.target.value)}
            placeholder="Optional label / note (helpful for Facebook links)"
            className="max-w-md flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={intakeBusy || !entitlements.subscriptionActive}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            {intakeBusy ? "Submitting..." : "Submit URL for Analysis"}
          </button>
        </div>
      </form>
    </div>
  );
}
