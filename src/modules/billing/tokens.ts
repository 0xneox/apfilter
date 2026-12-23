import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import type { Database, Json } from "@/lib/supabase/types";

export type TokenAccountRow = Database["public"]["Tables"]["token_accounts"]["Row"];
export type TokenLedgerRow = Database["public"]["Tables"]["token_ledger"]["Row"];

export interface ConsumeCreditsInput {
  clientId: string;
  userId?: string | null;
  tokens: number;
  queries?: number;
  action: string;
  referenceType?: string | null;
  referenceId?: string | null;
  providerTokensUsed?: number | null;
  metadata?: Record<string, unknown>;
}

export interface GrantCreditsInput {
  clientId: string;
  userId: string;
  tokens: number;
  queries: number;
  action: string;
  periodStart: string;
  periodEnd: string;
  referenceId?: string | null;
  metadata?: Record<string, unknown>;
}

export function mapTokenError(error: unknown): AppError | null {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (message.includes("INSUFFICIENT_TOKENS")) {
    return new AppError(
      "Insufficient token balance for this action. Renew or upgrade your plan.",
      { code: "INSUFFICIENT_TOKENS", statusCode: 402 },
    );
  }
  if (message.includes("INSUFFICIENT_QUERIES")) {
    return new AppError(
      "Monthly query allowance exhausted for this billing period.",
      { code: "INSUFFICIENT_QUERIES", statusCode: 402 },
    );
  }
  if (message.includes("TOKEN_ACCOUNT_NOT_FOUND")) {
    return new AppError("Token account not initialized for this workspace.", {
      code: "TOKEN_ACCOUNT_NOT_FOUND",
      statusCode: 404,
    });
  }
  return null;
}

export async function consumeUsageCredits(
  admin: SupabaseClient<Database>,
  input: ConsumeCreditsInput,
): Promise<TokenAccountRow> {
  const { data, error } = await admin.rpc("consume_usage_credits", {
    p_client_id: input.clientId,
    p_user_id: input.userId ?? null,
    p_tokens: Math.max(0, Math.round(input.tokens)),
    p_queries: Math.max(0, Math.round(input.queries ?? 0)),
    p_action: input.action,
    p_reference_type: input.referenceType ?? null,
    p_reference_id: input.referenceId ?? null,
    p_provider_tokens: input.providerTokensUsed ?? null,
    p_metadata: (input.metadata ?? {}) as Json,
  });

  if (error) {
    const mapped = mapTokenError(error);
    if (mapped) throw mapped;
    throw new Error(error.message);
  }

  return data;
}

export async function grantPlanCredits(
  admin: SupabaseClient<Database>,
  input: GrantCreditsInput,
): Promise<TokenAccountRow> {
  const { data, error } = await admin.rpc("grant_plan_credits", {
    p_client_id: input.clientId,
    p_user_id: input.userId,
    p_tokens: input.tokens,
    p_queries: input.queries,
    p_action: input.action,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_reference_id: input.referenceId ?? null,
    p_metadata: (input.metadata ?? {}) as Json,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function getTokenAccountAndLedger(
  supabase: SupabaseClient<Database>,
  clientId: string,
  limit = 30,
): Promise<{ account: TokenAccountRow | null; ledger: TokenLedgerRow[] }> {
  const [accountRes, ledgerRes] = await Promise.all([
    supabase.from("token_accounts").select("*").eq("client_id", clientId).maybeSingle(),
    supabase
      .from("token_ledger")
      .select("*")
      .eq("client_id", clientId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);

  if (accountRes.error) throw new Error(accountRes.error.message);
  if (ledgerRes.error) throw new Error(ledgerRes.error.message);

  return {
    account: accountRes.data ?? null,
    ledger: ledgerRes.data ?? [],
  };
}
