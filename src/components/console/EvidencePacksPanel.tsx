"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Plus, ShieldCheck } from "lucide-react";

interface EvidencePackSummary {
  id: string;
  match_id: string;
  version: number;
  captured_at: string;
  captured_by: string | null;
  tool_version: string;
  byte_size: number | null;
  storage_path: string | null;
}

interface EvidencePacksPanelProps {
  matchId: string;
  initialPacks: EvidencePackSummary[];
}

export function EvidencePacksPanel({
  matchId,
  initialPacks,
}: EvidencePacksPanelProps) {
  const [packs, setPacks] = useState(initialPacks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/matches/${matchId}/evidence`, { cache: "no-store" });
    const payload = (await response.json()) as {
      packs?: EvidencePackSummary[];
      error?: string;
    };
    if (response.ok && payload.packs) {
      setPacks(payload.packs);
      setError(null);
    } else if (!response.ok) {
      setError(payload.error ?? "Failed to load evidence packs.");
    }
  }, [matchId]);

  useEffect(() => {
    if (packs.some((pack) => !pack.storage_path)) {
      const timer = window.setInterval(() => void refresh(), 3000);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [packs, refresh]);

  async function recapture() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/matches/${matchId}/evidence`, {
        method: "POST",
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Failed to start evidence capture.");
      } else {
        await refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evidence capture failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <ShieldCheck className="h-4 w-4 text-emerald-400" />
        Evidence packs
        <span className="ml-auto rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-300">
          {packs.length} version(s)
        </span>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {packs.length === 0 ? (
        <p className="mt-4 text-xs text-slate-500">
          No evidence pack has been captured yet.
        </p>
      ) : (
        <div className="mt-4 space-y-2">
          {packs.map((pack) => (
            <div
              key={pack.id}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
            >
              <div className="min-w-48">
                <div className="font-semibold text-slate-200">Version {pack.version}</div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {new Date(pack.captured_at).toLocaleString()}
                  {pack.byte_size
                    ? ` · ${(pack.byte_size / (1024 * 1024)).toFixed(2)} MB`
                    : " · building"}
                </div>
              </div>
              <div className="ml-auto">
                {pack.storage_path ? (
                  <a
                    href={`/api/matches/${matchId}/evidence/${pack.id}/download`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download ZIP
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Packaging
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={recapture}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        Capture new version
      </button>

      <p className="mt-3 text-[10px] text-slate-500">
        Each recapture creates an immutable new version. The certificate is a template and
        requires counsel review and an authorised signature before legal use.
      </p>
    </section>
  );
}
