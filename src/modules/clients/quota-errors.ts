export interface ClientQuotaErrorResponse {
  status: 409 | 429;
  error: string;
}

export function clientQuotaErrorResponse(error: unknown): ClientQuotaErrorResponse | null {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("CLIENT_SEARCH_LIMIT_REACHED")) {
    return {
      status: 409,
      error: "Client search limit reached. Archive an existing search or increase the client limit.",
    };
  }
  if (message.includes("CLIENT_DAILY_SCAN_LIMIT_REACHED")) {
    return {
      status: 429,
      error: "Client daily scan limit reached. Try again after the UTC day resets or increase the client limit.",
    };
  }
  return null;
}
