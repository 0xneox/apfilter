"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Download, Loader2, Send, X } from "lucide-react";

interface ReportActionsProps {
  reportId: string;
  status: string;
  canApprove: boolean;
  ready: boolean;
}

export function ReportActions({ reportId, status, canApprove, ready }: ReportActionsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function action(nextAction: "submit" | "approve" | "reject" | "generate" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/reports/${reportId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: nextAction }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Report action failed.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Report action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function sendReport() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/reports/${reportId}/send`, { method: "POST" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Report delivery failed.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Report delivery failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {error && <div className="text-[11px] text-rose-300">{error}</div>}
      <div className="flex flex-wrap gap-1.5">
        {["draft", "failed"].includes(status) && (
          <button type="button" disabled={busy} onClick={() => action("submit")} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800">
            <Send className="h-3 w-3" /> Submit
          </button>
        )}
        {status === "pending_approval" && canApprove && (
          <>
            <button type="button" disabled={busy} onClick={() => action("approve")} className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 px-2.5 py-1.5 text-[11px] text-emerald-200 hover:bg-emerald-500/10">
              <Check className="h-3 w-3" /> Approve
            </button>
            <button type="button" disabled={busy} onClick={() => action("reject")} className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/10">
              <X className="h-3 w-3" /> Reject
            </button>
          </>
        )}
        {status === "approved" && (
          <button type="button" disabled={busy} onClick={() => action("generate")} className="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />} Generate
          </button>
        )}
        {ready && (
          <>
            <a href={`/api/reports/${reportId}/download`} className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 px-2.5 py-1.5 text-[11px] text-sky-200 hover:bg-sky-500/10">
              <Download className="h-3 w-3" /> Download
            </a>
            {status === "generated" && canApprove && (
              <button type="button" disabled={busy} onClick={sendReport} className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 px-2.5 py-1.5 text-[11px] text-emerald-200 hover:bg-emerald-500/10">
                <Send className="h-3 w-3" /> Send
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
