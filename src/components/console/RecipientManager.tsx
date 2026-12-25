"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, Mail, Plus } from "lucide-react";

interface RecipientManagerProps {
  clients: Array<{ id: string; name: string }>;
  recipients: Array<{
    id: string;
    client_id: string;
    method: "email" | "mobile";
    address: string;
    display_name: string | null;
    verified_at: string | null;
  }>;
}

export function RecipientManager({ clients, recipients }: RecipientManagerProps) {
  const router = useRouter();
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [method, setMethod] = useState<"email" | "mobile">("email");
  const [address, setAddress] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [code, setCode] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    setMessage(null);
    setWarning(null);
    try {
      const response = await fetch("/api/report-recipients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          clientId,
          method,
          address,
          displayName: displayName || null,
        }),
      });
      const payload = (await response.json()) as {
        recipient?: { id: string };
        error?: string;
        warning?: string;
        developmentCode?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Failed to start verification.");
      setPendingId(payload.recipient?.id ?? null);
      setWarning(payload.warning ?? null);
      setMessage(payload.warning ? null : "Verification code sent.");
      if (payload.developmentCode) setCode(payload.developmentCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start verification.");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!pendingId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/report-recipients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", recipientId: pendingId, code }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Verification failed.");
      setPendingId(null);
      setCode("");
      setAddress("");
      setMessage("Recipient verified.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <Mail className="h-4 w-4 text-sky-400" />
        Verified report recipients
      </div>
      {error && <div className="mt-3 text-xs text-rose-300">{error}</div>}
      {message && <div className="mt-3 text-xs text-emerald-300">{message}</div>}
      {warning && <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-200">{warning}</div>}
      <div className="mt-4 grid gap-3 md:grid-cols-4">
        <select aria-label="Workspace" value={clientId} onChange={(e) => setClientId(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
          {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
        </select>
        <select aria-label="Verification method" value={method} onChange={(e) => setMethod(e.target.value as "email" | "mobile")} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
          <option value="email">Email</option>
          <option value="mobile">Mobile</option>
        </select>
        <input aria-label="Recipient email or mobile number" value={address} onChange={(e) => setAddress(e.target.value)} placeholder={method === "email" ? "name@example.com" : "+91 99999 99999"} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
        <input aria-label="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
      </div>
      <button type="button" disabled={busy || !clientId || !address} onClick={start} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-60">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        Start OTP verification
      </button>
      {pendingId && (
        <div className="mt-3 flex items-end gap-2">
          <label className="text-xs text-slate-300">
            6-digit code
            <input value={code} onChange={(e) => setCode(e.target.value)} maxLength={6} className="mt-1 block rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" />
          </label>
          <button type="button" disabled={busy || code.length !== 6} onClick={verify} className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-60">
            Verify
          </button>
        </div>
      )}
      <div className="mt-4 space-y-1">
        {recipients.map((recipient) => (
          <div key={recipient.id} className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs">
            <span className="text-slate-300">{recipient.display_name || recipient.address}</span>
            <span className="font-mono text-[10px] text-slate-500">{recipient.method}</span>
            <span className={`ml-auto rounded px-2 py-0.5 text-[10px] ${recipient.verified_at ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>
              {recipient.verified_at ? "verified" : "pending"}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
