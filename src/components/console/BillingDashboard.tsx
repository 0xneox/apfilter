"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  CreditCard,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { WorkspaceEntitlements } from "@/modules/billing/entitlements";
import type { PlanDefinition } from "@/modules/billing/pricing";
import type { TokenLedgerRow } from "@/modules/billing/tokens";

interface BillingDashboardProps {
  plans: PlanDefinition[];
  initialEntitlements: WorkspaceEntitlements;
  initialLedger: TokenLedgerRow[];
  billingMode: "mock" | "live";
  tokenCosts: {
    SCAN_QUERY_TOKENS: number;
    SCAN_QUERY_UNITS: number;
    AI_CLASSIFY_TOKENS: number;
    AI_VISION_TOKENS: number;
    AI_STT_TOKENS: number;
    AI_EMBEDDING_TOKENS: number;
  };
}

function formatPrice(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

export function BillingDashboard({
  plans,
  initialEntitlements,
  initialLedger,
  billingMode,
  tokenCosts,
}: BillingDashboardProps) {
  const router = useRouter();
  const [entitlements, setEntitlements] = useState(initialEntitlements);
  const [ledger, setLedger] = useState(initialLedger);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function refreshBilling() {
    const res = await fetch("/api/billing/status");
    if (!res.ok) return;
    const data = (await res.json()) as {
      entitlements: WorkspaceEntitlements;
      ledger: TokenLedgerRow[];
    };
    setEntitlements(data.entitlements);
    setLedger(data.ledger);
  }

  async function handleSubscribe(planId: string) {
    setBusyAction(`subscribe-${planId}`);
    setErrorMessage(null);
    setMessage(null);
    try {
      const res = await fetch("/api/billing/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Subscription activation failed.");
        return;
      }
      await refreshBilling();
      setMessage(
        "Pro Monitor ($15/month) activated! Monthly tokens and query credits have been added to your ledger.",
      );
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Subscription failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRenew() {
    setBusyAction("renew");
    setErrorMessage(null);
    setMessage(null);
    try {
      const res = await fetch("/api/billing/renew", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Renewal failed.");
        return;
      }
      await refreshBilling();
      setMessage("Monthly billing cycle renewed and usage allowance refilled.");
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Renewal failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCancel(immediate: boolean) {
    setBusyAction(immediate ? "cancel-now" : "cancel-eop");
    setErrorMessage(null);
    setMessage(null);
    try {
      const res = await fetch("/api/billing/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ immediate }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Cancellation failed.");
        return;
      }
      await refreshBilling();
      setMessage(
        immediate
          ? "Subscription cancelled immediately. Active agents have been paused."
          : "Subscription set to cancel at the end of the current billing period.",
      );
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Cancellation failed.");
    } finally {
      setBusyAction(null);
    }
  }

  const tokenPct =
    entitlements.monthlyTokenAllowance > 0
      ? Math.min(
          100,
          Math.round((entitlements.tokenBalance / entitlements.monthlyTokenAllowance) * 100),
        )
      : 0;
  const queryPct =
    entitlements.monthlyQueryAllowance > 0
      ? Math.min(
          100,
          Math.round((entitlements.queryBalance / entitlements.monthlyQueryAllowance) * 100),
        )
      : 0;

  return (
    <div className="space-y-8">
      {message && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>{message}</span>
        </div>
      )}
      {errorMessage && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Token & Query Usage Summary */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Current Plan</span>
            <CreditCard className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-white">
              {entitlements.plan.name}
            </span>
            <span className="text-xs text-slate-400">
              {formatPrice(entitlements.plan.priceCents)}/{entitlements.plan.billingInterval}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px]">
            <span
              className={`rounded-full border px-2 py-0.5 font-medium ${
                entitlements.subscriptionActive
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-200"
              }`}
            >
              {entitlements.subscriptionActive ? "Active" : entitlements.subscriptionStatus}
            </span>
            {entitlements.cancelAtPeriodEnd && (
              <span className="text-amber-300">Cancels at period end</span>
            )}
          </div>
          {entitlements.currentPeriodEnd && (
            <p className="mt-3 text-[11px] text-slate-400">
              Period ends: {new Date(entitlements.currentPeriodEnd).toLocaleDateString()}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Token Balance</span>
            <Coins className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {entitlements.tokenBalance.toLocaleString()}
            <span className="ml-1.5 text-xs font-normal text-slate-400">
              / {entitlements.monthlyTokenAllowance.toLocaleString()}
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-500 transition-all"
              style={{ width: `${tokenPct}%` }}
            />
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Used this period: {entitlements.tokensUsedThisPeriod.toLocaleString()} tokens
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Search Query Allowance</span>
            <Search className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {entitlements.queryBalance.toLocaleString()}
            <span className="ml-1.5 text-xs font-normal text-slate-400">
              / {entitlements.monthlyQueryAllowance.toLocaleString()}
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${queryPct}%` }}
            />
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Active agents: {entitlements.activeAgentCount} / {entitlements.plan.maxActiveAgents}
          </p>
        </div>
      </section>

      {/* Plans */}
      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-white">Subscription Plans</h2>
          <p className="text-xs text-slate-400">
            {billingMode === "mock"
              ? "Test billing mode is enabled so you can activate, renew, or cancel the $15/month plan without external card charges until a payment gateway is wired."
              : "Activate Pro Monitor for $15/month to unlock automated agents, AI classification, and evidence-backed exports."}
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {plans.map((plan) => {
            const isCurrent =
              plan.id === entitlements.plan.id &&
              (plan.priceCents === 0 || entitlements.subscriptionActive);
            const isPaid = plan.priceCents > 0;

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-xl border p-6 ${
                  isPaid
                    ? "border-sky-500/40 bg-slate-900/90"
                    : "border-slate-800 bg-slate-900/50"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-white">{plan.name}</h3>
                    <span className="text-lg font-bold text-white">
                      {formatPrice(plan.priceCents)}
                      <span className="text-xs font-normal text-slate-400">
                        /{plan.billingInterval}
                      </span>
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-400">{plan.description}</p>

                  <ul className="mt-5 space-y-2 text-xs text-slate-300">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-sky-400" />
                      {plan.monthlyTokens.toLocaleString()} monthly AI & scan tokens
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-sky-400" />
                      {plan.monthlyQueries.toLocaleString()} monthly platform search queries
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-sky-400" />
                      Up to {plan.maxActiveAgents} active auto-running agents
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-sky-400" />
                      Up to {plan.maxNamesPerAgent} monitored name
                      {plan.maxNamesPerAgent === 1 ? "" : "s"} per agent
                    </li>
                    <li className="flex items-center gap-2">
                      {plan.features.autoAgents ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 text-slate-600" />
                      )}
                      Daily & weekly automated runs ({plan.allowedPlatforms.join(", ")})
                    </li>
                    <li className="flex items-center gap-2">
                      {plan.features.exports ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 text-slate-600" />
                      )}
                      AI classification, evidence packs & CSV/XLSX exports
                    </li>
                  </ul>
                </div>

                <div className="mt-6 flex flex-wrap gap-2">
                  {isPaid && !entitlements.subscriptionActive && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleSubscribe(plan.id)}
                      className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {busyAction === `subscribe-${plan.id}`
                        ? "Activating..."
                        : `Subscribe for ${formatPrice(plan.priceCents)}/month`}
                    </button>
                  )}

                  {isPaid && entitlements.subscriptionActive && (
                    <>
                      {billingMode === "mock" && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={handleRenew}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-60"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {busyAction === "renew" ? "Renewing..." : "Simulate Monthly Renewal"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleCancel(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:text-rose-200 disabled:opacity-60"
                      >
                        {busyAction === "cancel-now" ? "Cancelling..." : "Cancel Plan"}
                      </button>
                    </>
                  )}

                  {!isPaid && isCurrent && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-400">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Current plan
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Token Rate Card */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-semibold text-white">Token & Query Consumption Rates</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="text-slate-400">Platform Search Query</div>
            <div className="mt-1 font-semibold text-white">
              {tokenCosts.SCAN_QUERY_UNITS} query + {tokenCosts.SCAN_QUERY_TOKENS} tokens
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="text-slate-400">AI Defamation Classification</div>
            <div className="mt-1 font-semibold text-white">
              {tokenCosts.AI_CLASSIFY_TOKENS} tokens / item
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="text-slate-400">Visual Frame OCR</div>
            <div className="mt-1 font-semibold text-white">
              {tokenCosts.AI_VISION_TOKENS} tokens / item
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="text-slate-400">Audio Transcription</div>
            <div className="mt-1 font-semibold text-white">
              {tokenCosts.AI_STT_TOKENS} tokens / item
            </div>
          </div>
        </div>
      </section>

      {/* Token Ledger */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-sm font-semibold text-white">Token & Query Ledger</h2>
          <span className="text-[11px] text-slate-400">
            Latest {ledger.length} entries
          </span>
        </div>

        {ledger.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No token or query activity yet. Subscribe to Pro Monitor ($15/month) to receive your
            starting balance.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-medium">When</th>
                  <th className="px-5 py-3 font-medium">Action</th>
                  <th className="px-5 py-3 font-medium">Tokens</th>
                  <th className="px-5 py-3 font-medium">Queries</th>
                  <th className="px-5 py-3 font-medium">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {ledger.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-5 py-3 text-slate-400">{formatDate(entry.created_at)}</td>
                    <td className="px-5 py-3 font-mono text-slate-200">{entry.action}</td>
                    <td
                      className={`px-5 py-3 font-medium ${
                        entry.token_delta >= 0 ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      {entry.token_delta >= 0 ? `+${entry.token_delta}` : entry.token_delta}
                    </td>
                    <td
                      className={`px-5 py-3 font-medium ${
                        entry.query_delta >= 0 ? "text-emerald-300" : "text-sky-300"
                      }`}
                    >
                      {entry.query_delta >= 0 ? `+${entry.query_delta}` : entry.query_delta}
                    </td>
                    <td className="px-5 py-3 text-slate-300">
                      {entry.balance_after} tokens · {entry.query_balance_after} queries
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
