import type { SupabaseClient } from "@supabase/supabase-js";
import { ValidationError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Database, RemovalCaseStatus } from "@/lib/supabase/types";
import { canTransition, isTerminalCaseStatus } from "@/modules/cases/types";

const logger = createLogger("cases-service");

type CaseRow = Database["public"]["Tables"]["removal_cases"]["Row"];
type CaseInsert = Database["public"]["Tables"]["removal_cases"]["Insert"];
type CaseUpdate = Database["public"]["Tables"]["removal_cases"]["Update"];
type CaseClient = SupabaseClient<Database>;

export interface RemovalCase {
  id: string;
  videoId: string;
  analysisId: string | null;
  status: RemovalCaseStatus;
  noticeSentAt: string | null;
  platformResponseAt: string | null;
  strikeDate: string | null;
  removalDate: string | null;
  reported: boolean;
  removed: boolean;
  screenshotPath: string | null;
  billingTag: string | null;
  platformTicketId: string | null;
  assignedTo: string | null;
  notes: string;
  evidencePackPath: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapCase(row: CaseRow): RemovalCase {
  return {
    id: row.id,
    videoId: row.video_id,
    analysisId: row.analysis_id,
    status: row.status,
    noticeSentAt: row.notice_sent_at,
    platformResponseAt: row.platform_response_at,
    strikeDate: row.strike_date,
    removalDate: row.removal_date,
    reported: row.reported,
    removed: row.removed,
    screenshotPath: row.screenshot_path,
    billingTag: row.billing_tag,
    platformTicketId: row.platform_ticket_id,
    assignedTo: row.assigned_to,
    notes: row.notes,
    evidencePackPath: row.evidence_pack_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function resolveClient(client?: CaseClient): CaseClient {
  return client ?? createAdminSupabaseClient();
}

export interface CaseListFilters {
  status?: RemovalCaseStatus;
  videoId?: string;
  limit?: number;
}

export async function listCases(
  filters: CaseListFilters = {},
  client?: CaseClient,
): Promise<{ cases: RemovalCase[]; error: string | null }> {
  const supabase = resolveClient(client);
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 1000);

  let query = supabase
    .from("removal_cases")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (filters.videoId) {
    query = query.eq("video_id", filters.videoId);
  }

  const { data, error } = await query;
  if (error) {
    return { cases: [], error: error.message };
  }
  return { cases: (data ?? []).map(mapCase), error: null };
}

export async function getCaseById(
  id: string,
  client?: CaseClient,
): Promise<{ removalCase: RemovalCase | null; error: string | null }> {
  const supabase = resolveClient(client);
  const { data, error } = await supabase
    .from("removal_cases")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return { removalCase: null, error: error.message };
  }
  return { removalCase: data ? mapCase(data) : null, error: null };
}

export interface CreateCaseInput {
  videoId: string;
  analysisId?: string | null;
  assignedTo?: string | null;
  notes?: string;
}

/**
 * Create a removal case for a video. Idempotent per video: if the video already
 * has an open (non-terminal) case, that case is returned instead of a duplicate.
 */
export async function createCase(
  input: CreateCaseInput,
  client?: CaseClient,
): Promise<RemovalCase> {
  const supabase = resolveClient(client);

  const { data: existing, error: existingError } = await supabase
    .from("removal_cases")
    .select("*")
    .eq("video_id", input.videoId)
    .in("status", ["DETECTED", "TRIAGED", "APPROVED", "NOTICE_SENT", "PLATFORM_REVIEW", "STRUCK", "REMOVED", "REJECTED", "COUNTER_NOTICE"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    throw new ValidationError(`Failed to check for existing case: ${existingError.message}`);
  }
  if (existing) {
    return mapCase(existing);
  }

  const insert: CaseInsert = {
    video_id: input.videoId,
    analysis_id: input.analysisId ?? null,
    assigned_to: input.assignedTo ?? null,
    notes: input.notes ?? "",
    status: "DETECTED",
  };

  const { data, error } = await supabase
    .from("removal_cases")
    .insert(insert)
    .select("*")
    .single();

  if (error || !data) {
    throw new ValidationError(error?.message ?? "Failed to create removal case.");
  }

  logger.info("Created removal case", { caseId: data.id, videoId: input.videoId });
  return mapCase(data);
}

export interface UpdateCaseInput {
  status?: RemovalCaseStatus;
  noticeSentAt?: string | null;
  platformResponseAt?: string | null;
  strikeDate?: string | null;
  removalDate?: string | null;
  reported?: boolean;
  removed?: boolean;
  screenshotPath?: string | null;
  billingTag?: string | null;
  platformTicketId?: string | null;
  assignedTo?: string | null;
  notes?: string;
  evidencePackPath?: string | null;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function updateCase(
  id: string,
  patch: UpdateCaseInput,
  client?: CaseClient,
): Promise<RemovalCase> {
  const supabase = resolveClient(client);

  const { data: current, error: loadError } = await supabase
    .from("removal_cases")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (loadError) {
    throw new ValidationError(`Failed to load case: ${loadError.message}`);
  }
  if (!current) {
    throw new ValidationError(`Removal case ${id} was not found.`);
  }

  const nextStatus = patch.status;
  if (nextStatus && nextStatus !== current.status) {
    if (isTerminalCaseStatus(current.status)) {
      throw new ValidationError(
        `Case is CLOSED and cannot transition to ${nextStatus}.`,
      );
    }
    if (!canTransition(current.status, nextStatus)) {
      throw new ValidationError(
        `Invalid status transition ${current.status} -> ${nextStatus}.`,
      );
    }
  }

  const update: CaseUpdate = {};
  if (nextStatus) update.status = nextStatus;
  if (patch.noticeSentAt !== undefined) update.notice_sent_at = patch.noticeSentAt;
  if (patch.platformResponseAt !== undefined) {
    update.platform_response_at = patch.platformResponseAt;
  }
  if (patch.strikeDate !== undefined) update.strike_date = patch.strikeDate;
  if (patch.removalDate !== undefined) update.removal_date = patch.removalDate;
  if (patch.reported !== undefined) update.reported = patch.reported;
  if (patch.removed !== undefined) update.removed = patch.removed;
  if (patch.screenshotPath !== undefined) update.screenshot_path = patch.screenshotPath;
  if (patch.billingTag !== undefined) update.billing_tag = patch.billingTag;
  if (patch.platformTicketId !== undefined) {
    update.platform_ticket_id = patch.platformTicketId;
  }
  if (patch.assignedTo !== undefined) update.assigned_to = patch.assignedTo;
  if (patch.notes !== undefined) update.notes = patch.notes;
  if (patch.evidencePackPath !== undefined) {
    update.evidence_pack_path = patch.evidencePackPath;
  }

  // Status-driven side effects: stamp milestone dates / flags when not supplied.
  if (nextStatus && nextStatus !== current.status) {
    if (nextStatus === "NOTICE_SENT" && patch.noticeSentAt === undefined) {
      update.notice_sent_at = new Date().toISOString();
    }
    if (
      ["PLATFORM_REVIEW", "STRUCK", "REMOVED", "REJECTED"].includes(nextStatus) &&
      patch.platformResponseAt === undefined
    ) {
      update.platform_response_at = new Date().toISOString();
    }
    if (["STRUCK", "REMOVED"].includes(nextStatus)) {
      if (patch.removed === undefined) update.removed = true;
      if (patch.removalDate === undefined) update.removal_date = today();
    }
  }

  if (Object.keys(update).length === 0) {
    return mapCase(current);
  }

  const { data, error } = await supabase
    .from("removal_cases")
    .update(update)
    .eq("id", id)
    .select("*")
    .single();

  if (error || !data) {
    throw new ValidationError(error?.message ?? "Failed to update removal case.");
  }

  logger.info("Updated removal case", {
    caseId: id,
    fromStatus: current.status,
    toStatus: data.status,
  });
  return mapCase(data);
}
