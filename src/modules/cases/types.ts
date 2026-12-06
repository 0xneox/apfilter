import { z } from "zod";
import type { RemovalCaseStatus } from "@/lib/supabase/types";

export const RemovalCaseStatusSchema = z.enum([
  "DETECTED",
  "TRIAGED",
  "APPROVED",
  "NOTICE_SENT",
  "PLATFORM_REVIEW",
  "STRUCK",
  "REMOVED",
  "REJECTED",
  "COUNTER_NOTICE",
  "CLOSED",
]);

/**
 * Legal notice -> strike -> removal workflow. Each entry lists the statuses a
 * case may move to next. A no-op transition (status -> same status) is always
 * allowed so idempotent updates don't need special-casing.
 */
const TRANSITIONS: Record<RemovalCaseStatus, readonly RemovalCaseStatus[]> = {
  DETECTED: ["TRIAGED", "REJECTED", "CLOSED"],
  TRIAGED: ["APPROVED", "REJECTED", "CLOSED"],
  APPROVED: ["NOTICE_SENT", "REJECTED", "CLOSED"],
  NOTICE_SENT: ["PLATFORM_REVIEW", "STRUCK", "REMOVED", "REJECTED", "CLOSED"],
  PLATFORM_REVIEW: ["STRUCK", "REMOVED", "REJECTED", "COUNTER_NOTICE", "CLOSED"],
  STRUCK: ["REMOVED", "CLOSED"],
  REMOVED: ["CLOSED"],
  REJECTED: ["CLOSED"],
  COUNTER_NOTICE: ["PLATFORM_REVIEW", "REMOVED", "CLOSED"],
  CLOSED: [],
};

export const TERMINAL_CASE_STATUSES: readonly RemovalCaseStatus[] = ["CLOSED"];

export function canTransition(
  from: RemovalCaseStatus,
  to: RemovalCaseStatus,
): boolean {
  if (from === to) return true;
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function allowedTransitions(from: RemovalCaseStatus): RemovalCaseStatus[] {
  return [...(TRANSITIONS[from] ?? [])];
}

export function isTerminalCaseStatus(status: RemovalCaseStatus): boolean {
  return TERMINAL_CASE_STATUSES.includes(status);
}
