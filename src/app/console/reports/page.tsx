import { ReportBuilder } from "@/components/console/ReportBuilder";
import { ReportActions } from "@/components/console/ReportActions";
import { RecipientManager } from "@/components/console/RecipientManager";
import { ScheduleManager } from "@/components/console/ScheduleManager";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  const [{ data: profile }, { data: clients }, { data: presets }, { data: searches }, { data: reports }, { data: schedules }, { data: recipients }] =
    await Promise.all([
      userId
        ? supabase.from("app_users").select("role").eq("id", userId).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from("clients").select("id, name, owner_user_id").order("name"),
      supabase.from("export_preset").select("id, name, format").order("name"),
      supabase.from("search").select("id, name").order("name"),
      supabase.from("period_report").select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from("export_schedule").select("*").order("next_run_at"),
      supabase.from("report_recipient")
        .select("id,client_id,method,address,display_name,verified_at,created_at,updated_at")
        .order("created_at", { ascending: false }),
    ]);

  const canApprove =
    profile?.role === "admin" ||
    Boolean(userId && (clients ?? []).some((client) => client.owner_user_id === userId));

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <p className="text-xs font-medium uppercase tracking-wider text-sky-400">Sprint 7</p>
        <h1 className="mt-1 text-2xl font-semibold text-white">Reports & exports</h1>
        <p className="mt-1 text-sm text-slate-400">
          Build checked period reports, submit them for team-lead approval, and download generated CSV/XLSX files.
        </p>
      </div>

      <ReportBuilder
        clients={(clients ?? []).map((client) => ({ id: client.id, name: client.name }))}
        presets={(presets ?? []).map((preset) => ({
          id: preset.id,
          name: preset.name,
          format: preset.format,
        }))}
        searches={(searches ?? []).map((search) => ({ id: search.id, name: search.name }))}
      />

      <RecipientManager
        clients={(clients ?? []).map((client) => ({ id: client.id, name: client.name }))}
        recipients={(recipients ?? []).map((recipient) => ({
          id: recipient.id,
          client_id: recipient.client_id,
          method: recipient.method,
          address: recipient.address,
          display_name: recipient.display_name,
          verified_at: recipient.verified_at,
        }))}
      />

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Period reports</h2>
          <span className="text-[11px] text-slate-500">{reports?.length ?? 0} report(s)</span>
        </div>
        {(reports?.length ?? 0) === 0 ? (
          <p className="mt-4 text-xs text-slate-500">No period reports created yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Report</th>
                  <th className="px-3 py-2 font-medium">Period</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Rows</th>
                  <th className="px-3 py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(reports ?? []).map((report) => (
                  <tr key={report.id}>
                    <td className="px-3 py-3">
                      <div className="font-medium text-slate-200">{report.title}</div>
                      <div className="mt-1 font-mono text-[10px] text-slate-500">{report.id.slice(0, 8)}</div>
                    </td>
                    <td className="px-3 py-3 text-slate-400">
                      {report.period_start.slice(0, 10)} → {report.period_end.slice(0, 10)}
                    </td>
                    <td className="px-3 py-3">
                      <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                        {report.status}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-300">{report.row_count ?? "—"}</td>
                    <td className="px-3 py-3">
                      <ReportActions
                        reportId={report.id}
                        status={report.status}
                        canApprove={canApprove}
                        ready={Boolean(report.storage_path)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ScheduleManager
        clients={(clients ?? []).map((client) => ({ id: client.id, name: client.name }))}
        presets={(presets ?? []).map((preset) => ({
          id: preset.id,
          name: preset.name,
          format: preset.format,
        }))}
        canSchedule={canApprove}
      />

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-semibold text-white">Scheduled exports</h2>
        {(schedules?.length ?? 0) === 0 ? (
          <p className="mt-4 text-xs text-slate-500">No scheduled exports configured.</p>
        ) : (
          <div className="mt-4 space-y-2">
            {(schedules ?? []).map((schedule) => (
              <div key={schedule.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                <div className="font-medium text-slate-200">{schedule.name}</div>
                <div className="text-slate-400">{schedule.cadence} at {schedule.hour_utc}:00 UTC</div>
                <div className="ml-auto font-mono text-[10px] text-slate-500">
                  next: {schedule.next_run_at ? new Date(schedule.next_run_at).toLocaleString() : "—"}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
