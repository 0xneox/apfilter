import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { Database, Json } from "@/lib/supabase/types";

const logger = createLogger("audit");

export interface AuditEventInput {
  action: string;
  clientId?: string | null;
  actorId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  detail?: Record<string, unknown>;
}

type AuditEventInsert = Database["public"]["Tables"]["audit_events"]["Insert"];

/**
 * Build the append-only audit row for an action. Kept pure so it can be unit
 * tested without a database.
 */
export function buildAuditRow(input: AuditEventInput): AuditEventInsert {
  return {
    action: input.action,
    client_id: input.clientId ?? null,
    actor_id: input.actorId ?? null,
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    detail: (input.detail ?? {}) as Json,
  };
}

/**
 * Record an audit event. Audit failures are logged but never thrown, so an
 * audit problem can never break the business action it is recording.
 */
export async function recordAuditEvent(
  supabase: SupabaseClient<Database>,
  input: AuditEventInput,
): Promise<void> {
  const { error } = await supabase.from("audit_events").insert(buildAuditRow(input));

  if (error) {
    logger.error("Failed to record audit event", {
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      error: error.message,
    });
  }
}
