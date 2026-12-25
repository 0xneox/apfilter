import { describe, expect, it } from "vitest";
import {
  readDiagnosticNumber,
  readQueryAttemptCount,
} from "@/modules/discovery/diagnostics";

describe("scan diagnostics", () => {
  it("uses persisted attempt counts and falls back to legacy query failures", () => {
    expect(readQueryAttemptCount({ queriesAttempted: 4, errors: [] }, 0)).toBe(4);
    expect(
      readQueryAttemptCount(
        { errors: [{ query: "term 1" }, { query: "term 2" }, { query: "*" }] },
        0,
      ),
    ).toBe(2);
    expect(readQueryAttemptCount({}, 3)).toBe(3);
  });

  it("reads numeric diagnostics without coercing strings", () => {
    expect(readDiagnosticNumber({ filtered: 3 }, "filtered")).toBe(3);
    expect(readDiagnosticNumber({ filtered: "3" }, "filtered")).toBe(0);
    expect(readDiagnosticNumber(null, "filtered")).toBe(0);
  });
});
