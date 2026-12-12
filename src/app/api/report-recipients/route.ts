import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import { getServerEnv } from "@/lib/env";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

const RecipientSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    clientId: z.string().uuid(),
    method: z.enum(["email", "mobile"]),
    address: z.string().trim().min(3).max(320),
    displayName: z.string().trim().max(200).nullable().optional(),
  }),
  z.object({
    action: z.literal("verify"),
    recipientId: z.string().uuid(),
    code: z.string().regex(/^\d{6}$/),
  }),
]);

function hashCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export async function POST(request: Request) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const parsed = RecipientSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid recipient payload", details: parsed.error.flatten() }, { status: 400 });
  }
  const body = parsed.data;

  if (body.action === "verify") {
    const { data: recipient } = await actor.supabase
      .from("report_recipient")
      .select("id,client_id,method,address,display_name,verified_at,created_at,updated_at")
      .eq("id", body.recipientId)
      .maybeSingle();
    if (!recipient) return NextResponse.json({ error: "Recipient not found" }, { status: 404 });
    const admin = createAdminSupabaseClient();
    const { data: verification, error: verificationError } = await admin
      .from("report_recipient")
      .select("verification_code_hash,verification_expires_at")
      .eq("id", recipient.id)
      .maybeSingle();
    if (verificationError) return NextResponse.json({ error: verificationError.message }, { status: 500 });
    if (!verification?.verification_code_hash || !verification.verification_expires_at) {
      return NextResponse.json({ error: "Verification has not been started" }, { status: 400 });
    }
    if (new Date(verification.verification_expires_at).getTime() < Date.now()) {
      return NextResponse.json({ error: "Verification code expired" }, { status: 400 });
    }
    if (verification.verification_code_hash !== hashCode(body.code)) {
      return NextResponse.json({ error: "Invalid verification code" }, { status: 400 });
    }
    const { data, error } = await admin
      .from("report_recipient")
      .update({
        verified_at: new Date().toISOString(),
        verification_code_hash: null,
        verification_expires_at: null,
      })
      .eq("id", recipient.id)
      .eq("verification_code_hash", verification.verification_code_hash)
      .gte("verification_expires_at", new Date().toISOString())
      .select("id,client_id,method,address,display_name,verified_at,created_at,updated_at")
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: "Verification code expired or was already used" }, { status: 409 });
    return NextResponse.json({ recipient: data });
  }

  const { data: accessibleClient, error: accessError } = await actor.supabase
    .from("clients")
    .select("id")
    .eq("id", body.clientId)
    .maybeSingle();
  if (accessError) return NextResponse.json({ error: accessError.message }, { status: 500 });
  if (!accessibleClient) return NextResponse.json({ error: "Client not found" }, { status: 404 });

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const admin = createAdminSupabaseClient();
  const { data: recipient, error } = await admin
    .from("report_recipient")
    .upsert({
      client_id: body.clientId,
      method: body.method,
      address: body.address,
      display_name: body.displayName ?? null,
      verified_at: null,
      verification_code_hash: hashCode(code),
      verification_expires_at: expiresAt,
    }, { onConflict: "client_id,method,address" })
    .select("id,client_id,method,address,display_name,verified_at,created_at,updated_at")
    .single();
  if (error || !recipient) {
    return NextResponse.json({ error: error?.message ?? "Failed to create recipient" }, { status: 500 });
  }

  try {
    const env = getServerEnv();
    if (body.method === "email" && env.RESEND_API_KEY && env.REPORT_FROM_EMAIL) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.REPORT_FROM_EMAIL,
          to: [body.address],
          subject: "Scanning Tools report recipient verification",
          text: `Your verification code is ${code}. It expires in 15 minutes.`,
        }),
      });
      if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}`);
    } else if (body.method === "mobile" && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER) {
      const credentials = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          From: env.TWILIO_FROM_NUMBER,
          To: body.address,
          Body: `Your Scanning Tools verification code is ${code}. It expires in 15 minutes.`,
        }),
      });
      if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}`);
    } else {
      return NextResponse.json({
        recipient,
        developmentCode: process.env.NODE_ENV === "development" ? code : undefined,
        warning: "OTP delivery provider is not configured.",
      }, { status: 202 });
    }
  } catch (error) {
    return NextResponse.json({
      recipient,
      error: error instanceof Error ? error.message : "OTP delivery failed",
    }, { status: 502 });
  }

  return NextResponse.json({ recipient }, { status: 202 });
}
