export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      code?: string;
      statusCode?: number;
      details?: Record<string, unknown>;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code ?? "APP_ERROR";
    this.statusCode = options.statusCode ?? 500;
    this.details = options.details;
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: "CONFIGURATION_ERROR",
      statusCode: 500,
      details,
    });
  }
}

export class ProviderNotConfiguredError extends AppError {
  constructor(providerName: string, missingKeys: string[]) {
    super(
      `Provider "${providerName}" is not configured. Missing environment variables: ${missingKeys.join(", ")}.`,
      {
        code: "PROVIDER_NOT_CONFIGURED",
        statusCode: 503,
        details: { providerName, missingKeys },
      },
    );
  }
}

export class ProviderNotImplementedError extends AppError {
  constructor(capability: string, providerName?: string) {
    super(
      providerName
        ? `Provider "${providerName}" for capability "${capability}" is not implemented in this build batch.`
        : `No provider implementation is registered for capability "${capability}".`,
      {
        code: "PROVIDER_NOT_IMPLEMENTED",
        statusCode: 501,
        details: { capability, providerName },
      },
    );
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: "VALIDATION_ERROR",
      statusCode: 400,
      details,
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required.") {
    super(message, {
      code: "UNAUTHORIZED",
      statusCode: 401,
    });
  }
}

