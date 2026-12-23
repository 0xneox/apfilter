import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import type { BillingProvider, Database, Json } from "@/lib/supabase/types";
import { recordAuditEvent } from "@/modules/audit/service";
import { mapPlanRow } from "@/modules/billing/entitlements";
import { DEFAULT_PLANS, PRO_15_PLAN, type PlanDefinition } from "@/modules/billing/pricing";
import { grantPlanCredits } from "@/modules/billing/tokens";

export interface CheckoutActivationResult {
  subscription: Database["public"]["Tables"]["subscriptions"]["Row"];
  plan: PlanDefinition;
  tokenAccount: Database["public"]["Tables"]["token_accounts"]["Row"];
}

export interface BillingGateway {
  readonly provider: BillingProvider;
  activateSubscription(input: {
    clientId: string;
    userId: string;
    plan: PlanDefinition;
  }): Promise<{
    providerCustomerId: string;
    providerSubscriptionId: string;
    periodStart: string;
    periodEnd: string;
  }>;
}

function addDaysIso(from: Date, days: number): string {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Built-in mock billing gateway so users can test subscribing ($15/month),
 * receiving token + query allowances, renewing, and cancelling before wiring
 * Stripe or Razorpay credentials.
 */
export const mockBillingGateway: BillingGateway = {
  provider: "mock",
  async activateSubscription({ clientId }) {
    const now = new Date();
    return {
      providerCustomerId: `mock_cus_${clientId.slice(0, 8)}`,
      providerSubscriptionId: `mock_sub_${crypto.randomUUID().slice(0, 12)}`,
      periodStart: now.toISOString(),
      periodEnd: addDaysIso(now, 30),
    };
  },
};

export async function listAvailablePlans(
  supabase: SupabaseClient<Database>,
): Promise<PlanDefinition[]> {
  const { data, error } = await supabase
    .from("plans")
    .select("*")
    .eq("is_active", true)
    .order("price_cents", { ascending: true });
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return DEFAULT_PLANS;
  return data.map((row) => mapPlanRow(row));
}

export async function subscribeWorkspace(
  admin: SupabaseClient<Database>,
  input: {
    clientId: string;
    userId: string;
    planId: string;
    gateway?: BillingGateway;
  },
): Promise<CheckoutActivationResult> {
  const { data: planRow, error: planError } = await admin
    .from("plans")
    .select("*")
    .eq("id", input.planId)
    .eq("is_active", true)
    .maybeSingle();
  if (planError) throw new Error(planError.message);

  const plan =
    planRow
      ? mapPlanRow(planRow)
      : input.planId === PRO_15_PLAN.id
        ? PRO_15_PLAN
        : null;

  if (!plan || plan.priceCents <= 0) {
    throw new AppError("Choose a paid subscription plan to activate.", {
      code: "INVALID_PLAN",
      statusCode: 400,
    });
  }

  const gateway = input.gateway ?? mockBillingGateway;
  const activation = await gateway.activateSubscription({
    clientId: input.clientId,
    userId: input.userId,
    plan,
  });

  const { data: subscription, error: subError } = await admin
    .from("subscriptions")
    .upsert(
      {
        client_id: input.clientId,
        user_id: input.userId,
        plan_id: plan.id,
        status: "active",
        provider: gateway.provider,
        provider_customer_id: activation.providerCustomerId,
        provider_subscription_id: activation.providerSubscriptionId,
        current_period_start: activation.periodStart,
        current_period_end: activation.periodEnd,
        cancel_at_period_end: false,
      },
      { onConflict: "client_id" },
    )
    .select("*")
    .single();

  if (subError || !subscription) {
    throw new Error(subError?.message ?? "Failed to activate subscription.");
  }

  const tokenAccount = await grantPlanCredits(admin, {
    clientId: input.clientId,
    userId: input.userId,
    tokens: plan.monthlyTokens,
    queries: plan.monthlyQueries,
    action: "subscription.grant",
    periodStart: activation.periodStart,
    periodEnd: activation.periodEnd,
    referenceId: subscription.id,
    metadata: {
      planId: plan.id,
      priceCents: plan.priceCents,
      provider: gateway.provider,
    },
  });

  await admin.from("billing_events").insert({
    client_id: input.clientId,
    user_id: input.userId,
    subscription_id: subscription.id,
    provider: gateway.provider,
    event_type: "checkout.completed",
    amount_cents: plan.priceCents,
    currency: plan.currency,
    metadata: {
      planId: plan.id,
      monthlyTokens: plan.monthlyTokens,
      monthlyQueries: plan.monthlyQueries,
    } as Json,
  });

  await recordAuditEvent(admin, {
    action: "billing.subscribed",
    clientId: input.clientId,
    actorId: input.userId,
    entityType: "subscription",
    entityId: subscription.id,
    detail: {
      planId: plan.id,
      priceCents: plan.priceCents,
      provider: gateway.provider,
    },
  });

  return { subscription, plan, tokenAccount };
}

export async function renewWorkspaceSubscription(
  admin: SupabaseClient<Database>,
  input: { clientId: string; userId: string },
): Promise<CheckoutActivationResult> {
  const { data: sub, error } = await admin
    .from("subscriptions")
    .select("*")
    .eq("client_id", input.clientId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!sub || sub.plan_id === "free") {
    throw new AppError("No paid subscription found to renew.", {
      code: "SUBSCRIPTION_NOT_FOUND",
      statusCode: 404,
    });
  }

  return subscribeWorkspace(admin, {
    clientId: input.clientId,
    userId: input.userId,
    planId: sub.plan_id,
  });
}

export async function cancelWorkspaceSubscription(
  admin: SupabaseClient<Database>,
  input: { clientId: string; userId: string; immediate?: boolean },
): Promise<Database["public"]["Tables"]["subscriptions"]["Row"]> {
  const { data: existing, error: readError } = await admin
    .from("subscriptions")
    .select("*")
    .eq("client_id", input.clientId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!existing || existing.status !== "active") {
    throw new AppError("No active subscription to cancel.", {
      code: "SUBSCRIPTION_NOT_FOUND",
      statusCode: 404,
    });
  }

  const patch = input.immediate
    ? {
        status: "cancelled" as const,
        plan_id: "free",
        cancel_at_period_end: false,
        current_period_end: new Date().toISOString(),
      }
    : { cancel_at_period_end: true };

  const { data: updated, error: updateError } = await admin
    .from("subscriptions")
    .update(patch)
    .eq("id", existing.id)
    .select("*")
    .single();
  if (updateError || !updated) {
    throw new Error(updateError?.message ?? "Failed to cancel subscription.");
  }

  if (input.immediate) {
    // Pause all scheduled agents so they stop running automatically once cancelled.
    await admin
      .from("search")
      .update({ status: "paused" })
      .eq("client_id", input.clientId)
      .eq("status", "active");
  }

  await admin.from("billing_events").insert({
    client_id: input.clientId,
    user_id: input.userId,
    subscription_id: existing.id,
    provider: existing.provider,
    event_type: "subscription.cancelled",
    amount_cents: 0,
    currency: "USD",
    metadata: { immediate: Boolean(input.immediate) } as Json,
  });

  await recordAuditEvent(admin, {
    action: "billing.cancelled",
    clientId: input.clientId,
    actorId: input.userId,
    entityType: "subscription",
    entityId: existing.id,
    detail: { immediate: Boolean(input.immediate) },
  });

  return updated;
}
