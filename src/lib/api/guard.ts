import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { normalizeRole, type AppRole } from "@/modules/tenancy/service";
import { ensureUserWorkspace } from "@/modules/tenancy/workspace";

export interface ApiActor {
  supabase: SupabaseClient<Database>;
  userId: string;
  email: string | null;
  role: AppRole;
  primaryClientId: string | null;
}

/** Resolve the signed-in user, role, and personal workspace, or null when unauthenticated. */
export async function getApiActor(): Promise<ApiActor | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [{ data: profile }, { data: ownedClient }, { data: assignment }] = await Promise.all([
    supabase.from("app_users").select("role").eq("id", user.id).maybeSingle(),
    supabase
      .from("clients")
      .select("id")
      .eq("owner_user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("user_client_assignments")
      .select("client_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  let role = normalizeRole(profile?.role);
  let primaryClientId = ownedClient?.id ?? assignment?.client_id ?? null;

  if (!profile || !primaryClientId) {
    try {
      const admin = createAdminSupabaseClient();
      const workspace = await ensureUserWorkspace(admin, {
        userId: user.id,
        email: user.email ?? null,
        fullName:
          typeof user.user_metadata?.full_name === "string"
            ? user.user_metadata.full_name
            : null,
      });
      role = workspace.role;
      primaryClientId = workspace.clientId;
    } catch {
      // Ignore fallback failures when service role key is absent in local checks.
    }
  }

  return {
    supabase,
    userId: user.id,
    email: user.email ?? null,
    role,
    primaryClientId,
  };
}

export function isAdmin(actor: ApiActor): boolean {
  return actor.role === "admin";
}

export async function canManageClient(
  actor: ApiActor,
  clientId: string,
): Promise<boolean> {
  if (isAdmin(actor)) return true;
  const { data: client } = await actor.supabase
    .from("clients")
    .select("id, owner_user_id")
    .eq("id", clientId)
    .maybeSingle();
  return Boolean(client && client.owner_user_id === actor.userId);
}

export async function canManagePrimaryWorkspace(actor: ApiActor): Promise<boolean> {
  if (isAdmin(actor)) return true;
  return actor.primaryClientId
    ? canManageClient(actor, actor.primaryClientId)
    : false;
}
