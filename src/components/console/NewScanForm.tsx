"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Play, Sparkles } from "lucide-react";
import { SEARCH_LANGUAGE_OPTIONS } from "@/modules/search/languages";

interface ClientOption {
  id: string;
  name: string;
}

interface ExistingSearch {
  id: string;
  name: string;
}

interface NewScanFormProps {
  clients: ClientOption[];
  initialClientId: string | null;
  subscriptionActive?: boolean;
}

const PLATFORM_OPTIONS = [
  { value: "youtube", label: "YouTube" },
  { value: "instagram", label: "Instagram (Hashtag)" },
];

const CATEGORY_OPTIONS = [
  { value: "defamation", label: "Defamation" },
  { value: "piracy", label: "Piracy" },
  { value: "impersonation", label: "Impersonation" },
];

type VariantMap = Record<string, string[]>;

const inputClass =
  "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none";

export function NewScanForm({
  clients,
  initialClientId,
  subscriptionActive = true,
}: NewScanFormProps) {
  const router = useRouter();

  const [clientId, setClientId] = useState(initialClientId ?? clients[0]?.id ?? "");
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [category, setCategory] = useState("defamation");
  const [platforms, setPlatforms] = useState<string[]>(["youtube"]);
  const [languages, setLanguages] = useState<string[]>(["en", "hi"]);

  const [preview, setPreview] = useState<VariantMap>({});
  const [approved, setApproved] = useState<VariantMap>({});
  const [existingSearch, setExistingSearch] = useState<ExistingSearch | null>(null);

  const [busy, setBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function toggle(list: string[], value: string, setter: (next: string[]) => void) {
    setter(
      list.includes(value) ? list.filter((item) => item !== value) : [...list, value],
    );
  }

  function toggleVariant(term: string, value: string) {
    setApproved((current) => {
      const selected = current[term] ?? [];
      const next = selected.includes(value)
        ? selected.filter((item) => item !== value)
        : [...selected, value];
      return { ...current, [term]: next };
    });
  }

  function searchConfig() {
    return {
      category,
      name: name.trim(),
      keywords: keywords.trim(),
      approvedVariants: approved,
      exclusionKeywords: [],
      exclusionAccounts: [],
      exclusionDomains: [],
      platforms,
      languages,
      schedule: "manual",
      intervalHours: null,
      backSearchFrom: null,
      backSearchTo: null,
      confidenceThreshold: 0.5,
      linkedEntityIds: [],
    };
  }

  function existingSearchPatch() {
    return {
      category,
      name: name.trim(),
      keywords: keywords.trim(),
      approvedVariants: approved,
      platforms,
      languages,
      status: "active",
    };
  }

  async function startScan(searchId: string) {
    const started: string[] = [];
    const failures: Array<{ platform: string; error: string }> = [];

    for (const platform of platforms) {
      try {
        const scanResponse = await fetch("/api/scans", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ searchId, platform }),
        });
        const scanPayload = (await scanResponse.json()) as {
          scanRunId?: string;
          error?: string;
        };
        if (scanResponse.ok && scanPayload.scanRunId) {
          started.push(scanPayload.scanRunId);
        } else {
          failures.push({
            platform,
            error: scanPayload.error ?? "Could not start this platform scan.",
          });
        }
      } catch (error) {
        failures.push({
          platform,
          error: error instanceof Error ? error.message : "The scan request failed.",
        });
      }
    }

    if (started.length === 0) {
      setErrorMessage(
        failures.map(({ platform, error }) => `${platform}: ${error}`).join("; ") ||
          "Search saved, but the scan could not start.",
      );
      return;
    }

    if (started.length === 1 && failures.length === 0) {
      router.push(`/console/scans/${started[0]}`);
      return;
    }

    const query = new URLSearchParams({
      runIds: started.join(","),
      failures: JSON.stringify(
        failures.map(({ platform, error }) => ({
          platform,
          error: error.slice(0, 240),
        })),
      ),
    });
    router.push(`/console/scans/group?${query.toString()}`);
  }

  async function updateExistingAndStart() {
    if (!existingSearch) return;

    setErrorMessage(null);
    setBusy(true);
    try {
      const updateResponse = await fetch(`/api/searches/${existingSearch.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(existingSearchPatch()),
      });
      const updatePayload = (await updateResponse.json()) as { error?: string };
      if (!updateResponse.ok) {
        setErrorMessage(updatePayload.error ?? "Could not update the existing search.");
        return;
      }

      setExistingSearch(null);
      await startScan(existingSearch.id);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to update the search.");
    } finally {
      setBusy(false);
    }
  }

  const loadVariants = useCallback(async () => {
    if (!keywords.trim()) return;
    setPreviewBusy(true);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/searches/variants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keywords: keywords.trim() }),
      });
      const payload = (await response.json()) as { variants?: VariantMap; error?: string };
      if (!response.ok || !payload.variants) {
        setErrorMessage(payload.error ?? "Could not generate variants.");
        return;
      }
      setPreview(payload.variants);
      // Tick every proposed form by default — the broadest net surfaces the most work.
      setApproved(payload.variants);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Variant preview failed.");
    } finally {
      setPreviewBusy(false);
    }
  }, [keywords]);

  async function handleStart() {
    setErrorMessage(null);

    if (!clientId) {
      setErrorMessage("Choose a client first.");
      return;
    }
    if (!name.trim()) {
      setErrorMessage("Name the search (e.g. the brand or public figure).");
      return;
    }
    if (!keywords.trim()) {
      setErrorMessage("Add keywords — the name plus any context terms.");
      return;
    }
    if (platforms.length === 0) {
      setErrorMessage("Choose at least one platform.");
      return;
    }
    if (languages.length === 0) {
      setErrorMessage("Choose at least one language.");
      return;
    }

    setBusy(true);
    try {
      const createResponse = await fetch("/api/searches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          ...searchConfig(),
        }),
      });
      const createPayload = (await createResponse.json()) as {
        search?: { id: string };
        existingSearch?: ExistingSearch | null;
        error?: string;
      };
      if (!createResponse.ok || !createPayload.search) {
        setExistingSearch(createPayload.existingSearch ?? null);
        setErrorMessage(createPayload.error ?? "Could not create the search.");
        return;
      }

      const searchId = createPayload.search.id;

      // Mark the search live so it shows as active on the dashboard.
      await fetch(`/api/searches/${searchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "active" }),
      }).catch(() => undefined);

      await startScan(searchId);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to start the scan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          {clients.length > 1 ? (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-400">
                Workspace / Client
              </label>
              <select
                value={clientId}
                onChange={(event) => {
                  setClientId(event.target.value);
                  setExistingSearch(null);
                  setErrorMessage(null);
                }}
                className={inputClass}
              >
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
              <span className="text-slate-400">Workspace</span>
              <span className="font-medium text-slate-200">{clients[0]?.name}</span>
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Person or brand name to monitor
            </label>
            <input
              type="text"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setExistingSearch(null);
                setErrorMessage(null);
              }}
              placeholder="Type any person, public figure, or brand name"
              className={inputClass}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Keywords (boolean expression)
            </label>
            <textarea
              value={keywords}
              onChange={(event) => setKeywords(event.target.value)}
              onBlur={loadVariants}
              rows={3}
              placeholder='"brand or person name" OR "known alias"'
              className={inputClass}
            />
            <p className="mt-1 text-[10px] text-slate-500">
              Use AND / OR / NOT and quotes for exact phrases.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">Category</label>
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className={inputClass}
            >
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <div>
            <span className="mb-2 block text-[11px] font-medium text-slate-400">Platforms</span>
            <div className="flex flex-wrap gap-2">
              {PLATFORM_OPTIONS.map((option) => {
                const active = platforms.includes(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggle(platforms, option.value, setPlatforms)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                        : "border-slate-700 bg-slate-950 text-slate-400 hover:bg-slate-800"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-[11px] font-medium text-slate-400">
              Language preferences (not a strict source filter)
            </span>
            <div className="flex flex-wrap gap-2">
              {SEARCH_LANGUAGE_OPTIONS.map((option) => {
                const active = languages.includes(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggle(languages, option.value, setLanguages)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                        : "border-slate-700 bg-slate-950 text-slate-400 hover:bg-slate-800"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[10px] text-slate-500">
              Saved with the search but not applied as a provider filter. Add accurate
              transliterations under Suggested variants for language-specific queries; providers
              may still return other languages.
            </p>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                Suggested variants
              </span>
              <button
                type="button"
                onClick={loadVariants}
                disabled={previewBusy || !keywords.trim()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
              >
                {previewBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                {previewBusy ? "Generating..." : "Generate"}
              </button>
            </div>

            {Object.keys(preview).length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-3 text-[11px] text-slate-500">
                Add keywords to see Hindi-script, Hinglish, hashtag and misspelt forms.
              </p>
            ) : (
              <div className="space-y-3">
                {Object.entries(preview).map(([term, variants]) => (
                  <div key={term}>
                    <div className="text-[11px] font-semibold text-slate-300">{term}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {variants.length === 0 ? (
                        <span className="text-[10px] text-slate-500">no suggestions</span>
                      ) : (
                        variants.map((variant) => {
                          const checked = (approved[term] ?? []).includes(variant);
                          return (
                            <button
                              key={`${term}-${variant}`}
                              type="button"
                              onClick={() => toggleVariant(term, variant)}
                              className={`rounded border px-2 py-0.5 text-[10px] transition ${
                                checked
                                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                  : "border-slate-700 bg-slate-950 text-slate-400 hover:bg-slate-800"
                              }`}
                            >
                              {checked ? "✓ " : ""}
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
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errorMessage}
          {existingSearch && (
            <div className="mt-3">
              <p className="mb-2">
                Existing search: <strong>{existingSearch.name}</strong>
              </p>
              <p className="mb-2">
                You can update its settings with the values above and start a new scan.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => router.push(`/console/review?searchId=${existingSearch.id}`)}
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-800"
                >
                  View existing results
                </button>
                <button
                  type="button"
                  onClick={updateExistingAndStart}
                  disabled={busy}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Update existing search &amp; start scan
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleStart}
          disabled={busy || !subscriptionActive}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          {busy ? "Starting scan..." : "Start scan"}
        </button>
        <span className="text-[11px] text-slate-400">
          {subscriptionActive
            ? "The scan runs in the background — you will see results arrive live."
            : "Subscribe to Pro Monitor ($15/month) to start scans."}
        </span>
      </div>
    </div>
  );
}
