function isDiagnosticRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readDiagnosticNumber(diagnostics: unknown, key: string): number {
  const value = isDiagnosticRecord(diagnostics) ? diagnostics[key] : undefined;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function readQueryAttemptCount(
  diagnostics: unknown,
  queriesExecuted: number,
): number {
  const record = isDiagnosticRecord(diagnostics) ? diagnostics : null;
  const storedCount = record?.queriesAttempted;
  if (typeof storedCount === "number" && Number.isFinite(storedCount)) {
    return storedCount;
  }

  const errors = record?.errors;
  const perQueryFailures = Array.isArray(errors)
    ? errors.filter((entry) => {
        const query = isDiagnosticRecord(entry) ? entry.query : null;
        return typeof query === "string" && query !== "*";
      }).length
    : 0;

  return queriesExecuted + perQueryFailures;
}
