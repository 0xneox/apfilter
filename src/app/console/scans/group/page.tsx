import Link from "next/link";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { ScanGroupView, type ScanLaunchFailure } from "@/components/console/ScanGroupView";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseFailures(value: string | undefined): ScanLaunchFailure[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): ScanLaunchFailure[] => {
      if (
        item &&
        typeof item === "object" &&
        "platform" in item &&
        "error" in item &&
        typeof item.platform === "string" &&
        typeof item.error === "string"
      ) {
        return [{ platform: item.platform, error: item.error }];
      }
      return [];
    });
  } catch {
    return [];
  }
}

export default async function ScanGroupPage({
  searchParams,
}: {
  searchParams: Promise<{ runIds?: string; failures?: string }>;
}) {
  const params = await searchParams;
  const runIds = [
    ...new Set(
      (params.runIds ?? "")
        .split(",")
        .filter((id) => UUID_PATTERN.test(id)),
    ),
  ].slice(0, 10);
  const failures = parseFailures(params.failures);

  if (runIds.length === 0) {
    return (
      <div className="space-y-4">
        <Link
          href="/console/scans"
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to scan history
        </Link>
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <p>No valid scan runs were provided. Start a new scan to see its results.</p>
        </div>
      </div>
    );
  }

  return <ScanGroupView scanIds={runIds} failures={failures} />;
}
