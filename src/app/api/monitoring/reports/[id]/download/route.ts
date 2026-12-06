import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import {
  createAdminSupabaseClient,
  createServerSupabaseClient,
} from "@/lib/supabase/server";

const logger = createLogger("api-monitoring-report-download");

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") === "xlsx" ? "xlsx" : "csv";

    const admin = createAdminSupabaseClient();
    const { data: report, error: reportErr } = await admin
      .from("monitoring_reports")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (reportErr || !report) {
      return NextResponse.json({ error: "Monitoring report not found." }, { status: 404 });
    }

    const storagePath =
      format === "xlsx" ? report.xlsx_storage_path : report.csv_storage_path;

    if (!storagePath) {
      return NextResponse.json(
        { error: `No ${format.toUpperCase()} artifact was saved for this snapshot.` },
        { status: 404 },
      );
    }

    const { data: fileBlob, error: downloadErr } = await admin.storage
      .from(report.storage_bucket)
      .download(storagePath);

    if (downloadErr || !fileBlob) {
      return NextResponse.json(
        { error: downloadErr?.message ?? "Failed to download report artifact." },
        { status: 500 },
      );
    }

    const filename = storagePath.split("/").pop() ?? `flagged-report.${format}`;
    const arrayBuffer = await fileBlob.arrayBuffer();

    return new NextResponse(new Uint8Array(arrayBuffer), {
      status: 200,
      headers: {
        "Content-Type":
          format === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Download failed";
    logger.error("GET /api/monitoring/reports/[id]/download failed", {
      error: message,
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

