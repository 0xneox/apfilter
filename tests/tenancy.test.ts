import { describe, expect, it } from "vitest";
import { buildAuditRow } from "@/modules/audit/service";
import {
  APP_ROLES,
  canManageClients,
  canReviewClient,
  isAdminRole,
  normalizeRole,
} from "@/modules/tenancy/service";

describe("audit event builder", () => {
  it("defaults optional fields to null and detail to an empty object", () => {
    expect(buildAuditRow({ action: "client.created" })).toEqual({
      action: "client.created",
      client_id: null,
      actor_id: null,
      entity_type: null,
      entity_id: null,
      detail: {},
    });
  });

  it("preserves client, actor, entity and detail when provided", () => {
    const row = buildAuditRow({
      action: "match.confirmed",
      clientId: "c1",
      actorId: "u1",
      entityType: "match",
      entityId: "m1",
      detail: { before: "new", after: "confirmed" },
    });

    expect(row.client_id).toBe("c1");
    expect(row.actor_id).toBe("u1");
    expect(row.entity_type).toBe("match");
    expect(row.entity_id).toBe("m1");
    expect(row.detail).toEqual({ before: "new", after: "confirmed" });
  });
});

describe("tenancy role helpers", () => {
  it("exposes exactly the admin and reviewer roles", () => {
    expect([...APP_ROLES]).toEqual(["admin", "reviewer"]);
  });

  it("normalizes unknown values to the least-privilege role", () => {
    expect(normalizeRole("admin")).toBe("admin");
    expect(normalizeRole("reviewer")).toBe("reviewer");
    expect(normalizeRole("owner")).toBe("reviewer");
    expect(normalizeRole(null)).toBe("reviewer");
    expect(normalizeRole(undefined)).toBe("reviewer");
  });

  it("restricts client management to admins", () => {
    expect(canManageClients("admin")).toBe(true);
    expect(canManageClients("reviewer")).toBe(false);
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("reviewer")).toBe(false);
  });

  it("lets admins review any client while reviewers need an assignment", () => {
    expect(canReviewClient("admin", false)).toBe(true);
    expect(canReviewClient("reviewer", true)).toBe(true);
    expect(canReviewClient("reviewer", false)).toBe(false);
  });
});
