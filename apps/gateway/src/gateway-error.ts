import {
  createPlatformErrorEnvelope,
  isPlatformError,
  type PlatformErrorCode,
  type PlatformErrorEnvelope
} from "@engram/core-platform";

export type GatewayErrorResponse = {
  body: PlatformErrorEnvelope;
  status: number;
};

function statusForPlatformError(code: PlatformErrorCode): number {
  if (code === "SESSION_NOT_FOUND") {
    return 404;
  }

  if (code.includes("TIMEOUT")) {
    return 504;
  }

  return 500;
}

export function createGatewayErrorResponse(
  code: string,
  message: string,
  status: number,
  requestId?: string
): GatewayErrorResponse {
  return {
    body: createPlatformErrorEnvelope(code, message, requestId),
    status
  };
}

export function toGatewayErrorResponse(
  err: unknown,
  requestId?: string
): GatewayErrorResponse {
  if (isPlatformError(err)) {
    return {
      body: createPlatformErrorEnvelope(err.code, err.message, requestId),
      status: statusForPlatformError(err.code)
    };
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  return createGatewayErrorResponse("internal_error", message, 500, requestId);
}
