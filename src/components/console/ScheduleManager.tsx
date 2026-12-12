"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, Plus } from "lucide-react";

interface ScheduleManagerProps {
  clients: Array<{ id: string; name: string }>;
  presets: Array<{ id: string; name: string; format: "csv" | "xlsx" }>;
  canSchedule: boolean;
}

export function ScheduleManager({ clients, presets, canSchedule }: ScheduleManagerProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [presetId, setPresetId] = useState(presets[0]?.id ?? "");
  const [name, setName] = useState("Weekly agency export");
  const [cadence, setCadence] = useState<"daily" | "weekly">("weekly");
  const [weekday, setWeekday] = useState("1");
  const [hourUtc, setHourUtc] = useState("6");

  async function createPreset() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/export-presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          name,
          format: "xlsx",
          columns: [],
          filters: {},
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Failed to create preset.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create preset.");
    } finally {
      setBusy(false);
    }
  }

  async function createSchedule() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/export-schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          presetId,
          name,
          cadence,
          weekday: cadence === "weekly" ? Number(weekday) : null,
          hourUtc: Number(hourUtc),
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Failed to create schedule.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create schedule.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-sm font-semibold text-white">Presets & scheduled exports</h2>
      {error && <div className="mt-3 text-xs text-rose-300">{error}</div>}
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
          {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
        </select>
        <select value={presetId} onChange={(e) => setPresetId(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
          {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name} ({preset.format})</option>)}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Schedule name" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
        <select value={cadence} onChange={(e) => setCadence(e.target.value as "daily" | "weekly")} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
        </select>
        {cadence === "weekly" && (
          <select value={weekday} onChange={(e) => setWeekday(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
            <option value="0">Sunday</option>
            <option value="1">Monday</option>
            <option value="2">Tuesday</option>
            <option value="3">Wednesday</option>
            <option value="4">Thursday</option>
            <option value="5">Friday</option>
            <option value="6">Saturday</option>
          </select>
        )}
        <input type="number" min={0} max={23} value={hourUtc} onChange={(e) => setHourUtc(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy || !clientId || !name} onClick={createPreset} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-60">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Save XLSX preset
        </button>
        <button type="button" disabled={!canSchedule || busy || !clientId || !presetId || !name} onClick={createSchedule} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-60">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Create schedule
        </button>
      </div>
      {!canSchedule && <p className="mt-2 text-[11px] text-slate-500">Only a team lead can create auto-approved scheduled reports.</p>}
    </section>
  );
}
