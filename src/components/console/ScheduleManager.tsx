"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, Pencil, Play, Plus, Pause, Trash2, X } from "lucide-react";
import { EXPORT_COLUMN_KEYS } from "@/modules/export/schema";
import type { SchedulePatch } from "@/modules/export/schedule-schema";

interface ClientOption {
  id: string;
  name: string;
}

interface PresetOption {
  id: string;
  clientId: string;
  name: string;
  format: "csv" | "xlsx";
}

interface SearchOption {
  id: string;
  clientId: string;
  name: string;
}

interface ScheduleRecord {
  id: string;
  client_id: string;
  preset_id: string;
  name: string;
  enabled: boolean;
  cadence: "daily" | "weekly";
  weekday: number | null;
  hour_utc: number;
  next_run_at: string | null;
  last_run_at: string | null;
}

interface ScheduleManagerProps {
  clients: ClientOption[];
  presets: PresetOption[];
  searches: SearchOption[];
  schedules: ScheduleRecord[];
  canSchedule: boolean;
}

const PRESET_COLUMNS = [
  { value: "title", label: "Title" },
  { value: "platform", label: "Platform" },
  { value: "category", label: "Category" },
  { value: "severityTier", label: "Severity" },
  { value: "originalUrl", label: "Source URL" },
  { value: "discoveredAt", label: "Date found" },
  { value: "matchConfidence", label: "Match confidence" },
  { value: "aiSummary", label: "AI summary" },
] as const satisfies ReadonlyArray<{
  value: (typeof EXPORT_COLUMN_KEYS)[number];
  label: string;
}>;

const inputClass =
  "rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white";

export function ScheduleManager({
  clients,
  presets: initialPresets,
  searches,
  schedules: initialSchedules,
  canSchedule,
}: ScheduleManagerProps) {
  const router = useRouter();
  const [presets, setPresets] = useState(initialPresets);
  const [schedules, setSchedules] = useState(initialSchedules);
  const [busy, setBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [presetId, setPresetId] = useState(
    initialPresets.find((preset) => preset.clientId === clients[0]?.id)?.id ?? "",
  );
  const [name, setName] = useState("Weekly agency export");
  const [presetName, setPresetName] = useState("Agency findings export");
  const [presetFormat, setPresetFormat] = useState<"csv" | "xlsx">("xlsx");
  const [presetColumns, setPresetColumns] = useState<string[]>([
    "title",
    "platform",
    "category",
    "severityTier",
    "originalUrl",
    "discoveredAt",
  ]);
  const [presetSearchId, setPresetSearchId] = useState("");
  const [cadence, setCadence] = useState<"daily" | "weekly">("weekly");
  const [weekday, setWeekday] = useState("1");
  const [hourUtc, setHourUtc] = useState("6");

  const clientPresets = presets.filter((preset) => preset.clientId === clientId);
  const clientSearches = searches.filter((search) => search.clientId === clientId);

  function changeClient(nextClientId: string) {
    setClientId(nextClientId);
    setPresetId(presets.find((preset) => preset.clientId === nextClientId)?.id ?? "");
    setPresetSearchId("");
  }

  function togglePresetColumn(column: string) {
    setPresetColumns((current) =>
      current.includes(column)
        ? current.filter((value) => value !== column)
        : [...current, column],
    );
  }

  async function createPreset() {
    if (!presetName.trim() || !clientId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/export-presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          name: presetName.trim(),
          format: presetFormat,
          columns: presetColumns,
          filters: { searchId: presetSearchId || null },
        }),
      });
      const payload = (await response.json()) as {
        error?: string;
        preset?: { id: string; client_id: string; name: string; format: "csv" | "xlsx" };
      };
      if (!response.ok || !payload.preset) {
        throw new Error(payload.error ?? "Failed to create preset.");
      }
      const created = payload.preset;
      setPresets((current) => [
        ...current.filter((preset) => preset.id !== created.id),
        {
          id: created.id,
          clientId: created.client_id,
          name: created.name,
          format: created.format,
        },
      ]);
      setPresetId(created.id);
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
      const payload = (await response.json()) as {
        error?: string;
        schedule?: ScheduleRecord;
      };
      if (!response.ok || !payload.schedule) {
        throw new Error(payload.error ?? "Failed to create schedule.");
      }
      setSchedules((current) => [payload.schedule!, ...current]);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create schedule.");
    } finally {
      setBusy(false);
    }
  }

  async function updateSchedule(id: string, patch: SchedulePatch): Promise<boolean> {
    setRowBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/export-schedules/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const payload = (await response.json()) as {
        error?: string;
        schedule?: ScheduleRecord;
      };
      if (!response.ok || !payload.schedule) {
        throw new Error(payload.error ?? "Failed to update schedule.");
      }
      setSchedules((current) =>
        current.map((schedule) => schedule.id === id ? payload.schedule! : schedule),
      );
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update schedule.");
      return false;
    } finally {
      setRowBusyId(null);
    }
  }

  async function deleteSchedule(id: string): Promise<boolean> {
    setRowBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/export-schedules/${id}`, { method: "DELETE" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Failed to delete schedule.");
      setSchedules((current) => current.filter((schedule) => schedule.id !== id));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete schedule.");
      return false;
    } finally {
      setRowBusyId(null);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-sm font-semibold text-white">Scheduled exports</h2>
      {error && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs text-slate-300">
          Workspace
          <select value={clientId} onChange={(event) => changeClient(event.target.value)} className={`${inputClass} mt-1 w-full`}>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-300">
          Preset name
          <input value={presetName} onChange={(event) => setPresetName(event.target.value)} className={`${inputClass} mt-1 w-full`} />
        </label>
        <label className="text-xs text-slate-300">
          File format
          <select value={presetFormat} onChange={(event) => setPresetFormat(event.target.value as "csv" | "xlsx")} className={`${inputClass} mt-1 w-full`}>
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="csv">CSV (.csv)</option>
          </select>
        </label>
        <label className="text-xs text-slate-300">
          Limit preset to search
          <select value={presetSearchId} onChange={(event) => setPresetSearchId(event.target.value)} className={`${inputClass} mt-1 w-full`}>
            <option value="">All searches</option>
            {clientSearches.map((search) => <option key={search.id} value={search.id}>{search.name}</option>)}
          </select>
        </label>
        <fieldset className="md:col-span-2 lg:col-span-3">
          <legend className="mb-2 text-xs font-medium text-slate-300">Columns to include</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {PRESET_COLUMNS.map((column) => (
              <label key={column.value} className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <input
                  type="checkbox"
                  checked={presetColumns.includes(column.value)}
                  onChange={() => togglePresetColumn(column.value)}
                  className="rounded border-slate-600 bg-slate-900"
                />
                {column.label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <button
        type="button"
        disabled={!canSchedule || busy || !clientId || !presetName.trim() || presetColumns.length === 0}
        onClick={createPreset}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        Save custom preset
      </button>

      <div className="mt-6 border-t border-slate-800 pt-5">
        <h3 className="text-xs font-semibold text-white">Create a schedule</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs text-slate-300">
            Schedule name
            <input value={name} onChange={(event) => setName(event.target.value)} className={`${inputClass} mt-1 w-full`} />
          </label>
          <label className="text-xs text-slate-300">
            Export preset
            <select value={presetId} onChange={(event) => setPresetId(event.target.value)} className={`${inputClass} mt-1 w-full`}>
              {clientPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name} ({preset.format})</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-300">
            Frequency
            <select value={cadence} onChange={(event) => setCadence(event.target.value as "daily" | "weekly")} className={`${inputClass} mt-1 w-full`}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          {cadence === "weekly" && (
            <label className="text-xs text-slate-300">
              Weekday
              <select value={weekday} onChange={(event) => setWeekday(event.target.value)} className={`${inputClass} mt-1 w-full`}>
                <option value="0">Sunday</option>
                <option value="1">Monday</option>
                <option value="2">Tuesday</option>
                <option value="3">Wednesday</option>
                <option value="4">Thursday</option>
                <option value="5">Friday</option>
                <option value="6">Saturday</option>
              </select>
            </label>
          )}
          <label className="text-xs text-slate-300">
            Hour (UTC)
            <input type="number" min={0} max={23} value={hourUtc} onChange={(event) => setHourUtc(event.target.value)} className={`${inputClass} mt-1 w-full`} />
          </label>
        </div>
        <button
          type="button"
          disabled={!canSchedule || busy || !clientId || !presetId || !name.trim()}
          onClick={createSchedule}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Create schedule
        </button>
        {!canSchedule && <p className="mt-2 text-[11px] text-slate-500">Only a workspace owner or team lead can create auto-approved scheduled reports.</p>}
        {clientPresets.length === 0 && (
          <p className="mt-2 text-[11px] text-amber-200">
            Save a preset above; it will be selected for this schedule automatically.
          </p>
        )}
      </div>

      <div className="mt-6 border-t border-slate-800 pt-5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-white">Existing schedules</h3>
          <span className="text-[11px] text-slate-500">{schedules.length}</span>
        </div>
        {schedules.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No scheduled exports configured.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {schedules.map((schedule) => (
              <ScheduleRow
                key={schedule.id}
                schedule={schedule}
                presets={presets.filter((preset) => preset.clientId === schedule.client_id)}
                busy={rowBusyId === schedule.id}
                canSchedule={canSchedule}
                onUpdate={updateSchedule}
                onDelete={deleteSchedule}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function ScheduleRow({
  schedule,
  presets,
  busy,
  canSchedule,
  onUpdate,
  onDelete,
}: {
  schedule: ScheduleRecord;
  presets: PresetOption[];
  busy: boolean;
  canSchedule: boolean;
  onUpdate: (id: string, patch: SchedulePatch) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(schedule.name);
  const [presetId, setPresetId] = useState(schedule.preset_id);
  const [cadence, setCadence] = useState<"daily" | "weekly">(schedule.cadence);
  const [weekday, setWeekday] = useState(String(schedule.weekday ?? 1));
  const [hourUtc, setHourUtc] = useState(String(schedule.hour_utc));
  const presetName = presets.find((preset) => preset.id === schedule.preset_id)?.name ?? "Preset";

  function beginEdit() {
    setName(schedule.name);
    setPresetId(schedule.preset_id);
    setCadence(schedule.cadence);
    setWeekday(String(schedule.weekday ?? 1));
    setHourUtc(String(schedule.hour_utc));
    setEditing(true);
  }

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await onUpdate(schedule.id, {
      name: name.trim(),
      presetId,
      cadence,
      weekday: cadence === "weekly" ? Number(weekday) : null,
      hourUtc: Number(hourUtc),
    });
    if (saved) setEditing(false);
  }

  async function toggleEnabled() {
    await onUpdate(schedule.id, { enabled: !schedule.enabled });
  }

  async function remove() {
    if (window.confirm(`Delete the scheduled export "${schedule.name}"?`)) {
      await onDelete(schedule.id);
    }
  }

  return (
    <article className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <div className="font-medium text-slate-200">{schedule.name}</div>
          <div className="mt-1 text-[10px] text-slate-400">
            {presetName} · {schedule.cadence} at {schedule.hour_utc}:00 UTC · {schedule.enabled ? "Active" : "Paused"}
          </div>
        </div>
        <div className="ml-auto text-[10px] text-slate-500">
          {schedule.enabled
            ? `Next: ${schedule.next_run_at ? new Date(schedule.next_run_at).toLocaleString() : "Not scheduled"}`
            : `Last run: ${schedule.last_run_at ? new Date(schedule.last_run_at).toLocaleString() : "Never"}`}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy || !canSchedule} onClick={beginEdit} className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800 disabled:opacity-50">
            <Pencil className="h-3 w-3" /> Edit
          </button>
          <button type="button" disabled={busy || !canSchedule} onClick={() => void toggleEnabled()} className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800 disabled:opacity-50">
            {schedule.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {schedule.enabled ? "Pause" : "Resume"}
          </button>
          <button type="button" disabled={busy || !canSchedule} onClick={() => void remove()} className="inline-flex items-center gap-1 rounded border border-rose-500/30 px-2 py-1 text-rose-300 hover:bg-rose-500/10 disabled:opacity-50">
            <Trash2 className="h-3 w-3" /> Delete
          </button>
        </div>
      </div>
      {editing && (
        <form onSubmit={saveEdit} className="mt-3 grid gap-2 border-t border-slate-800 pt-3 sm:grid-cols-2 lg:grid-cols-3">
          <input aria-label="Schedule name" value={name} onChange={(event) => setName(event.target.value)} className={inputClass} required maxLength={200} />
          <select aria-label="Export preset" value={presetId} onChange={(event) => setPresetId(event.target.value)} className={inputClass}>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name} ({preset.format})</option>)}
          </select>
          <select aria-label="Frequency" value={cadence} onChange={(event) => setCadence(event.target.value as "daily" | "weekly")} className={inputClass}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
          {cadence === "weekly" && (
            <select aria-label="Weekday" value={weekday} onChange={(event) => setWeekday(event.target.value)} className={inputClass}>
              <option value="0">Sunday</option>
              <option value="1">Monday</option>
              <option value="2">Tuesday</option>
              <option value="3">Wednesday</option>
              <option value="4">Thursday</option>
              <option value="5">Friday</option>
              <option value="6">Saturday</option>
            </select>
          )}
          <input aria-label="Hour (UTC)" type="number" min={0} max={23} value={hourUtc} onChange={(event) => setHourUtc(event.target.value)} className={inputClass} required />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !canSchedule || !presetId} className="inline-flex items-center gap-1 rounded bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className="inline-flex items-center gap-1 rounded border border-slate-700 px-3 py-2 text-xs text-slate-300">
              <X className="h-3 w-3" /> Cancel
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
