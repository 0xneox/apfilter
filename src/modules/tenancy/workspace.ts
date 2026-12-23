import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import type { AppRole } from "@/modules/tenancy/service";
import { normalizeRole } from "@/modules/tenancy/service";

export interface EnsureWorkspaceInput {
  userId: string;
  email?: string | null;
  fullName?: string | null;
}

export interface EnsureWorkspaceResult {
  clientId: string;
  role: AppRole;
  createdWorkspace: boolean;
}

export function deriveWorkspaceName(input: {
  fullName?: string | null;
  email?: string | null;
}): string {
  const full = input.fullName?.trim();
  if (full) return full;
  const emailPrefix = input.email?.split("@")[0]?.trim();
  if (emailPrefix) return emailPrefix;
  return "My Workspace";
}

export function personalWorkspaceSlug(userId: string): string {
  return `ws-${userId.replace(/-/g, "").toLowerCase()}`;
}

/**
 * Idempotently provision a self-serve user's profile, personal tenant workspace,
 * assignment, inactive free subscription, and empty token account.
 * Never promotes or demotes an existing admin role.
 */
export async function ensureUserWorkspace(
  admin: SupabaseClient<Database>,
  input: EnsureWorkspaceInput,
): Promise<EnsureWorkspaceResult> {
  const displayName = deriveWorkspaceName(input);

  const { data: existingProfile } = await admin
    .from("app_users")
    .select("id, role, full_name")
    .eq("id", input.userId)
    .maybeSingle();

  let role: AppRole = normalizeRole(existingProfile?.role);
  if (!existingProfile) {
    const { data: insertedProfile, error: profileError } = await admin
      .from("app_users")
      .upsert(
        {
          id: input.userId,
          email: input.email ?? null,
          full_name: displayName,
          role: "reviewer",
        },
        { onConflict: "id" },
      )
      .select("role")
      .single();
    if (profileError) {
      throw new Error(`Failed to provision user profile: ${profileError.message}`);
    }
    role = normalizeRole(insertedProfile?.role);
  }

  // Prefer the user's owned personal workspace; for legacy staff/admins without
  // an owned workspace, reuse their first assigned client before creating one.
  const { data: ownedClient } = await admin
    .from("clients")
    .select("id")
    .eq("owner_user_id", input.userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let clientId = ownedClient?.id ?? null;
  let createdWorkspace = false;

  if (!clientId && role === "admin") {
    const { data: assignment } = await admin
      .from("user_client_assignments")
      .select("client_id")
      .eq("user_id", input.userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    clientId = assignment?.client_id ?? null;
  }

  if (!clientId) {
    const slug = personalWorkspaceSlug(input.userId);
    const { data: client, error: clientError } = await admin
      .from("clients")
      .upsert(
        {
          slug,
          name: displayName,
          owner_user_id: input.userId,
          status: "active",
          categories: ["defamation"],
          platforms: ["youtube", "instagram", "facebook"],
          languages: ["en", "hi"],
        },
        { onConflict: "slug" },
      )
      .select("id")
      .single();

    if (clientError || !client) {
      throw new Error(`Failed to provision personal workspace: ${clientError?.message ?? "unknown"}`);
    }
    clientId = client.id;
    createdWorkspace = true;
  }

  const { error: assignmentError } = await admin
    .from("user_client_assignments")
    .upsert(
      { user_id: input.userId, client_id: clientId },
      { onConflict: "user_id,client_id" },
    );
  if (assignmentError) {
    throw new Error(`Failed to link user to workspace: ${assignmentError.message}`);
  }

  const { error: subError } = await admin
    .from("subscriptions")
    .upsert(
      {
        client_id: clientId,
        user_id: input.userId,
        plan_id: "free",
        status: "inactive",
        provider: "mock",
      },
      { onConflict: "client_id", ignoreDuplicates: true },
    );
  if (subError) {
    throw new Error(`Failed to initialize subscription: ${subError.message}`);
  }

  const { error: tokenError } = await admin
    .from("token_accounts")
    .upsert(
      {
        client_id: clientId,
        user_id: input.userId,
        token_balance: 0,
        monthly_token_allowance: 0,
        query_balance: 0,
        monthly_query_allowance: 0,
      },
      { onConflict: "client_id", ignoreDuplicates: true },
    );
  if (tokenError) {
    throw new Error(`Failed to initialize token account: ${tokenError.message}`);
  }

  return { clientId, role, createdWorkspace };
}
