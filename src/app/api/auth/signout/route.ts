import { NextResponse } from "next/server";
import { getEnvironmentStatus } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const envStatus = getEnvironmentStatus();
  if (envStatus.supabasePublicConfigured) {
    const supabase = await createServerSupabaseClient();
    await supabase.auth.signOut();
  }

  const redirectUrl = new URL("/login", request.url);
  return NextResponse.redirect(redirectUrl, { status: 303 });
}

