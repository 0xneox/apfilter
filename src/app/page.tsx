import { redirect } from "next/navigation";
import { getEnvironmentStatus } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function RootPage() {
  const envStatus = getEnvironmentStatus();
  if (!envStatus.supabasePublicConfigured) {
    redirect("/login?reason=supabase_not_configured");
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect("/console");
  }

  redirect("/login");
}

