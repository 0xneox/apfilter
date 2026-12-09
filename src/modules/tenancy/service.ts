/**
 * Tenancy role helpers. Pure functions over the two staff roles introduced in
 * migration 0012 so the UI and API layers agree on permissions without hitting
 * the database for simple checks.
 */
export type AppRole = "admin" | "reviewer";

export const APP_ROLES: readonly AppRole[] = ["admin", "reviewer"];

/** Coerce any stored/unknown value to a valid role, defaulting to the least privilege. */
export function normalizeRole(value: unknown): AppRole {
  return value === "admin" ? "admin" : "reviewer";
}

export function isAdminRole(role: AppRole): boolean {
  return role === "admin";
}

/** Only admins may create/edit clients, searches, and staff assignments. */
export function canManageClients(role: AppRole): boolean {
  return role === "admin";
}

/** Admins can review any client; reviewers only the clients they are assigned to. */
export function canReviewClient(role: AppRole, isAssigned: boolean): boolean {
  return role === "admin" || isAssigned;
}
