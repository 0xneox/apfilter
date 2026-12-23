import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { getServerEnv } from "@/lib/env";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const { id } = await context.params;
  const { data: report } = await actor.supabase
    .from("period_report")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });
  if (!(await canManageClient(actor, report.client_id))) {
    return NextResponse.json({ error: "Workspace owner or team-lead role required" }, { status: 403 });
  }
  if (report.status !== "generated" || !report.storage_bucket || !report.storage_path) {
    return NextResponse.json({ error: "Report must be generated before delivery" }, { status: 409 });
  }

  const { data: recipients } = await actor.supabase
    .from("report_recipient")
    .select("id,client_id,method,address,display_name,verified_at,created_at,updated_at")
    .eq("client_id", report.client_id)
    .not("verified_at", "is", null);
  if (!recipients || recipients.length === 0) {
    return NextResponse.json({ error: "No OTP-verified recipients configured" }, { status: 409 });
  }

  const admin = createAdminSupabaseClient();
  const { data: blob, error: downloadError } = await admin.storage
    .from(report.storage_bucket)
    .download(report.storage_path);
  if (downloadError || !blob) {
    return NextResponse.json({ error: downloadError?.message ?? "Report file unavailable" }, { status: 404 });
  }
  const buffer = Buffer.from(await blob.arrayBuffer());
  const env = getServerEnv();
  const deliveries: Array<Record<string, unknown>> = [];
  const persistenceErrors: string[] = [];

  for (const recipient of recipients) {
    try {
      if (recipient.method === "email" && env.RESEND_API_KEY && env.REPORT_FROM_EMAIL) {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: env.REPORT_FROM_EMAIL,
            to: [recipient.address],
            subject: report.title,
            text: `Approved report: ${report.title}\nPeriod: ${report.period_start.slice(0, 10)} to ${report.period_end.slice(0, 10)}\nRows: ${report.row_count ?? 0}`,
            attachments: [{
              filename: `period-report.${report.storage_path.endsWith(".csv") ? "csv" : "xlsx"}`,
              content: buffer.toString("base64"),
            }],
          }),
        });
        if (!response.ok) throw new Error(`Resend returned ${response.status}`);
        const provider = await response.json() as { id?: string };
        const { error: deliveryError } = await admin.from("report_delivery").insert({
          report_id: report.id,
          recipient_id: recipient.id,
          status: "sent",
          provider: "resend",
          provider_message_id: provider.id ?? null,
          sent_at: new Date().toISOString(),
        });
        if (deliveryError) persistenceErrors.push(deliveryError.message);
        deliveries.push({
          recipientId: recipient.id,
          status: "sent",
          ...(deliveryError ? { trackingError: deliveryError.message } : {}),
        });
      } else if (recipient.method === "mobile" && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER) {
        const credentials = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
        const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${credentials}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            From: env.TWILIO_FROM_NUMBER,
            To: recipient.address,
            Body: `Approved report sent: ${report.title}. ${report.row_count ?? 0} confirmed matches for ${report.period_start.slice(0, 10)} to ${report.period_end.slice(0, 10)}.`,
          }),
        });
        if (!response.ok) throw new Error(`Twilio returned ${response.status}`);
        const provider = await response.json() as { sid?: string };
        const { error: deliveryError } = await admin.from("report_delivery").insert({
          report_id: report.id,
          recipient_id: recipient.id,
          status: "sent",
          provider: "twilio",
          provider_message_id: provider.sid ?? null,
          sent_at: new Date().toISOString(),
        });
        if (deliveryError) persistenceErrors.push(deliveryError.message);
        deliveries.push({
          recipientId: recipient.id,
          status: "sent",
          ...(deliveryError ? { trackingError: deliveryError.message } : {}),
        });
      } else {
        throw new Error("Delivery provider is not configured");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Delivery failed";
      const { error: deliveryError } = await admin.from("report_delivery").insert({
        report_id: report.id,
        recipient_id: recipient.id,
        status: "failed",
        error: message,
      });
      if (deliveryError) persistenceErrors.push(deliveryError.message);
      deliveries.push({
        recipientId: recipient.id,
        status: "failed",
        error: message,
        ...(deliveryError ? { trackingError: deliveryError.message } : {}),
      });
    }
  }

  const sent = deliveries.some((delivery) => delivery.status === "sent");
  if (sent) {
    const { error: updateError } = await admin
      .from("period_report")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", report.id);
    if (updateError) persistenceErrors.push(updateError.message);
  }

  if (persistenceErrors.length > 0) {
    return NextResponse.json({ deliveries, error: "Delivery occurred but tracking could not be fully persisted", details: persistenceErrors }, { status: 500 });
  }
  return NextResponse.json({ deliveries });
}
