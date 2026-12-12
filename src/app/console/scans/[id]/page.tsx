import Link from "next/link";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { LiveScanView } from "@/components/console/LiveScanView";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Screen B2: the live scan view. The scan runs in the background while results
 * stream in newest-first, each tagged with platform, language and risk level,
 * and a first report can be downloaded at any point.
 */
export default async function ScanDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();

  const { data: scan, error } = await supabase
    .from("scan_runs")
    .select("id, status, platform")
    .eq("id", id)
    .maybeSingle();

  if (error || !scan) {
    return (
      <div className="space-y-4">
        <Link
          href="/console"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
        >
          <ArrowLeft className="h-3 w-3" />
          Back to dashboard
        </Link>
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-100">Scan not found</p>
            <p className="mt-0.5 text-xs text-amber-200/80">
              {error?.message ?? "This scan run does not exist or you do not have access to it."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <LiveScanView scanId={scan.id} initialStatus={scan.status} initialPlatform={scan.platform} />
  );
}
