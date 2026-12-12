import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { id } = await context.params;

  const { data: report } = await actor.supabase
    .from("period_report")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });
  if (!report.storage_bucket || !report.storage_path) {
    return NextResponse.json({ error: "Report is not ready" }, { status: 202 });
  }

  const { data: blob, error } = await actor.supabase.storage
    .from(report.storage_bucket)
    .download(report.storage_path);
  if (error || !blob) {
    return NextResponse.json({ error: error?.message ?? "Report file unavailable" }, { status: 404 });
  }

  const buffer = Buffer.from(await blob.arrayBuffer());
  let format: "csv" | "xlsx" = "xlsx";
  if (report.preset_id) {
    const { data: preset } = await actor.supabase
      .from("export_preset")
      .select("format")
      .eq("id", report.preset_id)
      .maybeSingle();
    if (preset?.format === "csv") format = "csv";
  }
  return new NextResponse(buffer as unknown as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": format === "csv"
        ? "text/csv; charset=utf-8"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="period-report-${id}.${format}"`,
      "Content-Length": String(buffer.byteLength),
    },
  });
}
