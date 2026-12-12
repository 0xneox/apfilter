import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { normalizeRole, type AppRole } from "@/modules/tenancy/service";

export interface ApiActor {
  supabase: SupabaseClient<Database>;
  userId: string;
  role: AppRole;
}

/** Resolve the signed-in staff user and role, or null when unauthenticated. */
export async function getApiActor(): Promise<ApiActor | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("app_users")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  return { supabase, userId: user.id, role: normalizeRole(profile?.role) };
}

export function isAdmin(actor: ApiActor): boolean {
  return actor.role === "admin";
}
