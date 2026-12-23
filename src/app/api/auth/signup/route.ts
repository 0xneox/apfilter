import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { ensureUserWorkspace } from "@/modules/tenancy/workspace";

const logger = createLogger("api-auth-signup");

const SignupSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password is too long"),
  fullName: z.string().trim().min(1, "Enter your name").max(120).optional(),
});

export async function POST(request: Request) {
  try {
    const envStatus = getEnvironmentStatus();
    if (!envStatus.supabasePublicConfigured || !envStatus.supabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Supabase authentication is not configured." },
        { status: 503 },
      );
    }

    const parsed = SignupSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid signup details", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const supabase = await createServerSupabaseClient();
    const email = parsed.data.email.toLowerCase();
    const { data, error } = await supabase.auth.signUp({
      email,
      password: parsed.data.password,
      options: {
        data: {
          full_name: parsed.data.fullName ?? null,
        },
      },
    });

    if (error) {
      const status = error.message.toLowerCase().includes("already") ? 409 : 400;
      return NextResponse.json({ error: error.message }, { status });
    }

    if (!data.user) {
      return NextResponse.json(
        { error: "Unable to create user account." },
        { status: 500 },
      );
    }

    const admin = createAdminSupabaseClient();
    const workspace = await ensureUserWorkspace(admin, {
      userId: data.user.id,
      email: data.user.email ?? email,
      fullName: parsed.data.fullName ?? null,
    });

    logger.info("User signed up", {
      userId: data.user.id,
      clientId: workspace.clientId,
      hasSession: Boolean(data.session),
    });

    return NextResponse.json(
      {
        user: {
          id: data.user.id,
          email: data.user.email ?? email,
        },
        clientId: workspace.clientId,
        needsEmailConfirmation: !data.session,
      },
      { status: 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Signup failed";
    logger.error("POST /api/auth/signup failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
