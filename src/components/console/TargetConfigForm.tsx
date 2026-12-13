"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, Save, Trash2 } from "lucide-react";
import {
  buildTargetSearchTerms,
  RECOMMENDED_ADVERSE_QUERIES,
} from "@/modules/targets/defaults";
import type { SearchQueryConfig, TargetProfile } from "@/modules/targets/types";

interface TargetConfigFormProps {
  initialTarget: TargetProfile;
  initialQueries: SearchQueryConfig[];
}

function splitCommaOrLineList(input: string): string[] {
  return input
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function TargetConfigForm({
  initialTarget,
  initialQueries,
}: TargetConfigFormProps) {
  const router = useRouter();
  const [primaryName, setPrimaryName] = useState(initialTarget.primaryName);
  const [aliasesText, setAliasesText] = useState(initialTarget.aliases.join(", "));
  const [contextText, setContextText] = useState(
    initialTarget.contextKeywords.join(", "),
  );
  const [exclusionText, setExclusionText] = useState(
    initialTarget.exclusionKeywords.join(", "),
  );
  const [disambiguationNotes, setDisambiguationNotes] = useState(
    initialTarget.disambiguationNotes,
  );
  const [savingTarget, setSavingTarget] = useState(false);
  const [targetFeedback, setTargetFeedback] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);

  const [queries, setQueries] = useState<SearchQueryConfig[]>(initialQueries);
  const [newQueryText, setNewQueryText] = useState("");
  const [newQueryPlatform, setNewQueryPlatform] = useState<"youtube" | "instagram">(
    "youtube",
  );
  const [addingQuery, setAddingQuery] = useState(false);
  const [seedingAdverse, setSeedingAdverse] = useState(false);
  const [queryFeedback, setQueryFeedback] = useState<string | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  const previewTerms = buildTargetSearchTerms({
    primaryName: primaryName || initialTarget.primaryName,
    aliases: splitCommaOrLineList(aliasesText),
    contextKeywords: splitCommaOrLineList(contextText),
  });

  async function handleSaveTarget(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingTarget(true);
    setTargetFeedback(null);
    setTargetError(null);

    try {
      const response = await fetch(`/api/targets/${initialTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          primaryName,
          aliases: splitCommaOrLineList(aliasesText),
          contextKeywords: splitCommaOrLineList(contextText),
          exclusionKeywords: splitCommaOrLineList(exclusionText),
          disambiguationNotes,
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setTargetError(payload.error ?? "Failed to update target profile.");
      } else {
        setTargetFeedback("Target profile saved.");
        router.refresh();
      }
    } catch (error) {
      setTargetError(
        error instanceof Error ? error.message : "Failed to save target profile.",
      );
    } finally {
      setSavingTarget(false);
    }
  }

  async function handleAddQuery(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newQueryText.trim()) return;

    setAddingQuery(true);
    setQueryError(null);

    try {
      const response = await fetch("/api/targets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetId: initialTarget.id,
          platform: newQueryPlatform,
          queryText: newQueryText.trim(),
          includeShorts: true,
          isEnabled: true,
          priority: (queries.length + 1) * 10,
        }),
      });

      const payload = (await response.json()) as {
        query?: SearchQueryConfig;
        error?: string;
      };

      if (!response.ok || !payload.query) {
        setQueryError(payload.error ?? "Failed to add search query.");
      } else {
        setQueries((prev) => [...prev, payload.query!]);
        setNewQueryText("");
        router.refresh();
      }
    } catch (error) {
      setQueryError(
        error instanceof Error ? error.message : "Failed to create search query.",
      );
    } finally {
      setAddingQuery(false);
    }
  }

  async function handleSeedAdverseQueries() {
    setSeedingAdverse(true);
    setQueryError(null);
    setQueryFeedback(null);

    try {
      const existingKeys = new Set(
        queries.map((q) => `${q.platform}:${q.queryText.trim().toLowerCase()}`),
      );
      const missing = RECOMMENDED_ADVERSE_QUERIES.filter(
        (q) => !existingKeys.has(`${q.platform}:${q.queryText.trim().toLowerCase()}`),
      );

      const added: SearchQueryConfig[] = [];
      for (const item of missing) {
        const response = await fetch("/api/targets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetId: initialTarget.id,
            platform: item.platform,
            queryText: item.queryText,
            includeShorts: item.includeShorts,
            isEnabled: item.isEnabled,
            priority: item.priority,
          }),
        });
        const payload = (await response.json()) as {
          query?: SearchQueryConfig;
          error?: string;
        };
        if (response.ok && payload.query) {
          added.push(payload.query);
        }
      }

      // Also disable broad non-adverse brand queries that pull positive/official uploads
      const broadQueryTexts = new Set([
        '"acharya prashant"',
        "acharya prashant",
        "आचार्य प्रशान्त",
        "advait_prashant",
        "acharyaprashant.org",
      ]);
      const toDisable = queries.filter(
        (q) => q.isEnabled && broadQueryTexts.has(q.queryText.trim().toLowerCase()),
      );
      const disabledIds = new Set<string>();
      for (const broad of toDisable) {
        const res = await fetch(`/api/targets/queries/${broad.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isEnabled: false }),
        });
        if (res.ok) {
          disabledIds.add(broad.id);
        }
      }

      if (added.length > 0 || disabledIds.size > 0) {
        setQueries((prev) =>
          [
            ...prev.map((item) =>
              disabledIds.has(item.id) ? { ...item, isEnabled: false } : item,
            ),
            ...added,
          ].sort((a, b) => a.priority - b.priority),
        );
        setQueryFeedback(
          `Enabled harmful/adverse focus: added ${added.length} adverse query/queries and disabled ${disabledIds.size} broad brand query/queries.`,
        );
        router.refresh();
      } else {
        setQueryFeedback("Adverse/defamation queries are already active and broad brand queries are disabled.");
      }
    } catch (error) {
      setQueryError(
        error instanceof Error ? error.message : "Failed to seed adverse queries.",
      );
    } finally {
      setSeedingAdverse(false);
    }
  }

  async function handleToggleQuery(query: SearchQueryConfig) {
    setQueryError(null);
    const response = await fetch(`/api/targets/queries/${query.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isEnabled: !query.isEnabled }),
    });

    const payload = (await response.json()) as {
      query?: SearchQueryConfig;
      error?: string;
    };

    if (!response.ok || !payload.query) {
      setQueryError(payload.error ?? "Failed to update search query.");
      return;
    }

    setQueries((prev) =>
      prev.map((item) => (item.id === query.id ? payload.query! : item)),
    );
  }

  async function handleDeleteQuery(queryId: string) {
    setQueryError(null);
    const response = await fetch(`/api/targets/queries/${queryId}`, {
      method: "DELETE",
    });

    if (!response.ok) {
      const payload = (await response.json()) as { error?: string };
      setQueryError(payload.error ?? "Failed to delete search query.");
      return;
    }

    setQueries((prev) => prev.filter((item) => item.id !== queryId));
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <form
        onSubmit={handleSaveTarget}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-2"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              Target Identity Profile
            </h2>
            <p className="text-xs text-slate-400">
              Slug: <code className="font-mono text-slate-300">{initialTarget.slug}</code>
            </p>
          </div>
          <button
            type="submit"
            disabled={savingTarget}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            {savingTarget ? "Saving..." : "Save Profile"}
          </button>
        </div>

        {targetError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {targetError}
          </div>
        )}
        {targetFeedback && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <Check className="h-4 w-4 text-emerald-400" />
            {targetFeedback}
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            Primary Name
          </label>
          <input
            type="text"
            required
            value={primaryName}
            onChange={(event) => setPrimaryName(event.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            Known Aliases / Spelling Variants (comma-separated)
          </label>
          <input
            type="text"
            value={aliasesText}
            onChange={(event) => setAliasesText(event.target.value)}
            placeholder="Alternate names, spellings, or handles"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Context Keywords (comma-separated)
            </label>
            <textarea
              rows={3}
              value={contextText}
              onChange={(event) => setContextText(event.target.value)}
              placeholder="interview, podcast, statement"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Exclusion Keywords (disambiguation)
            </label>
            <textarea
              rows={3}
              value={exclusionText}
              onChange={(event) => setExclusionText(event.target.value)}
              placeholder="unrelated namesake terms"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            Identity Resolution & Disambiguation Rules
          </label>
          <textarea
            rows={3}
            value={disambiguationNotes}
            onChange={(event) => setDisambiguationNotes(event.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          />
        </div>
      </form>

      <div className="space-y-6">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h3 className="text-sm font-semibold text-white">
            Generated Discovery Terms Preview
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Derived automatically from primary name, aliases, and context keywords.
          </p>
          <ul className="mt-3 space-y-1.5">
            {previewTerms.map((term) => (
              <li
                key={term}
                className="rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-300"
              >
                {term}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-3">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-white">
              Persisted Search Queries
            </h2>
            <p className="text-xs text-slate-400">
              Queries executed by discovery providers during scan runs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={seedingAdverse}
              onClick={handleSeedAdverseQueries}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              {seedingAdverse ? "Applying..." : "Focus on Defamation & Troll Queries"}
            </button>

            <form onSubmit={handleAddQuery} className="flex flex-wrap items-center gap-2">
            <select
              value={newQueryPlatform}
              onChange={(event) =>
                setNewQueryPlatform(event.target.value as "youtube" | "instagram")
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
            >
              <option value="youtube">youtube</option>
              <option value="instagram">instagram</option>
            </select>
            <input
              type="text"
              value={newQueryText}
              onChange={(event) => setNewQueryText(event.target.value)}
              placeholder='e.g. "brand or person name" podcast'
              className="w-64 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={addingQuery}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-medium text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Query
            </button>
          </form>
          </div>
        </div>

        {queryFeedback && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <Check className="h-4 w-4 text-emerald-400" />
            {queryFeedback}
          </div>
        )}

        {queryError && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {queryError}
          </div>
        )}

        <div className="mt-4 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/60">
          {queries.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400">
              No search queries configured for this target yet.
            </div>
          ) : (
            queries.map((query) => (
              <div
                key={query.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="flex items-center gap-3">
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                    {query.platform}
                  </span>
                  <span className="font-mono text-slate-100">
                    {query.queryText}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleQuery(query)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      query.isEnabled
                        ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border border-slate-700 bg-slate-800 text-slate-400"
                    }`}
                  >
                    {query.isEnabled ? "Enabled" : "Disabled"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteQuery(query.id)}
                    aria-label={`Delete query ${query.queryText}`}
                    className="rounded-md border border-slate-800 p-1.5 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

