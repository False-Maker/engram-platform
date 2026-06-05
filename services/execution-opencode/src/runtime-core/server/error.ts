import z from "zod";

import { NotFoundError } from "../storage/db.js";
import { Session } from "../session/session.js";
import { NamedError } from "../util/named-error.js";

export const BadRequestError = z
  .object({
    data: z.any(),
    errors: z.array(z.record(z.string(), z.any())),
    success: z.literal(false)
  })
  .meta({
    ref: "BadRequestError"
  });
export type BadRequestError = z.infer<typeof BadRequestError>;

export const NotImplementedError = NamedError.create(
  "NotImplementedError",
  z.object({
    feature: z.string(),
    message: z.string()
  })
);

export const ErrorResponse = z.union([BadRequestError, NotFoundError.Schema, NotImplementedError.Schema]).meta({
  ref: "ServerErrorResponse"
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;

export const ERRORS = {
  400: {
    description: "Bad request",
    content: {
      "application/json": {
        schema: BadRequestError
      }
    }
  },
  404: {
    description: "Not found",
    content: {
      "application/json": {
        schema: NotFoundError.Schema
      }
    }
  },
  501: {
    description: "Not implemented",
    content: {
      "application/json": {
        schema: NotImplementedError.Schema
      }
    }
  }
} as const;

export function errors(...codes: number[]) {
  return Object.fromEntries(codes.map((code) => [code, ERRORS[code as keyof typeof ERRORS]]));
}

export function toRouteErrorResponse(error: unknown) {
  if (error instanceof Session.BusyError) {
    return {
      status: 400,
      body: {
        success: false as const,
        data: {
          sessionID: error.sessionID
        },
        errors: [
          {
            message: error.message
          }
        ]
      }
    };
  }

  if (error instanceof NotFoundError) {
    return {
      status: 404,
      body: error.toObject()
    };
  }

  if (error instanceof NotImplementedError) {
    return {
      status: 501,
      body: error.toObject()
    };
  }

  return undefined;
}
