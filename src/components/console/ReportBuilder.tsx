"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarRange, Loader2, Plus } from "lucide-react";

interface Option {
  id: string;
  name: string;
}

interface ReportBuilderProps {
  clients: Option[];
  presets: Array<Option & { format: "csv" | "xlsx" }>;
  searches: Option[];
}

export function ReportBuilder({ clients, presets, searches }: ReportBuilderProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [presetId, setPresetId] = useState(presets[0]?.id ?? "");
  const [searchId, setSearchId] = useState("");
  const [title, setTitle] = useState("Weekly reputation report");
  const [periodStart, setPeriodStart] = useState(() => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - 7);
    return date.toISOString().slice(0, 10);
  });
  const [periodEnd, setPeriodEnd] = useState(() => new Date().toISOString().slice(0, 10));

  async function submitReport() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          title,
          periodStart: new Date(`${periodStart}T00:00:00.000Z`).toISOString(),
          periodEnd: new Date(`${periodEnd}T23:59:59.999Z`).toISOString(),
          presetId: presetId || null,
          searchId: searchId || null,
          filters: { searchId: searchId || null },
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Failed to create report.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <CalendarRange className="h-4 w-4 text-sky-400" />
        Build period report
      </div>
      {error && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs text-slate-300">
          Client
          <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-300">
          Report title
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
        </label>
        <label className="text-xs text-slate-300">
          Saved preset
          <select value={presetId} onChange={(e) => setPresetId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
            <option value="">Default XLSX</option>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name} ({preset.format})</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-300">
          Search
          <select value={searchId} onChange={(e) => setSearchId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
            <option value="">All confirmed matches</option>
            {searches.map((search) => <option key={search.id} value={search.id}>{search.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-300">
          Period start
          <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
        </label>
        <label className="text-xs text-slate-300">
          Period end
          <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
        </label>
      </div>
      <button type="button" disabled={busy || !clientId || !title} onClick={submitReport} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-60">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        Create draft report
      </button>
    </section>
  );
}
