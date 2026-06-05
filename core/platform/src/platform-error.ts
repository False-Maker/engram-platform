export type PlatformErrorCode =
  | "ROUTING_FAILED"
  | "PLANNER_FAILED"
  | "EXECUTION_FAILED"
  | "EXECUTION_TIMEOUT"
  | "EXECUTION_NO_ADAPTER"
  | "MEMORY_READ_FAILED"
  | "MEMORY_WRITE_FAILED"
  | "SESSION_NOT_FOUND"
  | "WORKSPACE_RESOLVE_FAILED"
  | "INTERNAL_ERROR";

export type PlatformErrorEnvelope = {
  error: {
    code: string;
    message: string;
    requestId?: string;
  };
};

export class PlatformError extends Error {
  constructor(
    public readonly code: PlatformErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

export function isPlatformError(err: unknown): err is PlatformError {
  return err instanceof PlatformError;
}

export function createPlatformErrorEnvelope(
  code: string,
  message: string,
  requestId?: string
): PlatformErrorEnvelope {
  const envelope: PlatformErrorEnvelope = {
    error: {
      code,
      message
    }
  };

  if (requestId !== undefined) {
    envelope.error.requestId = requestId;
  }

  return envelope;
}

export function toPlatformError(
  err: unknown,
  fallback: {
    code: PlatformErrorCode;
    message: string;
    details?: Record<string, unknown>;
  }
): PlatformError {
  if (isPlatformError(err)) {
    return err;
  }

  const message = err instanceof Error && err.message.length > 0
    ? err.message
    : fallback.message;

  return new PlatformError(
    fallback.code,
    message,
    fallback.details,
    err
  );
}
