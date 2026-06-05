import type { NamedError } from "../util/named-error.js";
import { iife } from "../util/iife.js";
import { MessageV2 } from "./message-v2.js";

export namespace SessionRetry {
  export const RETRY_INITIAL_DELAY = 2000;
  export const RETRY_BACKOFF_FACTOR = 2;
  export const RETRY_MAX_DELAY_NO_HEADERS = 30_000;
  export const RETRY_MAX_DELAY = 2_147_483_647;

  export async function sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const abortHandler = () => {
        clearTimeout(timeout);
        reject(new DOMException("Aborted", "AbortError"));
      };

      const timeout = setTimeout(() => {
        signal.removeEventListener("abort", abortHandler);
        resolve();
      }, Math.min(ms, RETRY_MAX_DELAY));

      signal.addEventListener("abort", abortHandler, { once: true });
    });
  }

  export function delay(attempt: number, error?: MessageV2.APIError) {
    if (error) {
      const headers = error.data.responseHeaders;
      if (headers) {
        const retryAfterMs = headers["retry-after-ms"];
        if (retryAfterMs) {
          const parsedMs = Number.parseFloat(retryAfterMs);
          if (!Number.isNaN(parsedMs)) {
            return parsedMs;
          }
        }

        const retryAfter = headers["retry-after"];
        if (retryAfter) {
          const parsedSeconds = Number.parseFloat(retryAfter);
          if (!Number.isNaN(parsedSeconds)) {
            return Math.ceil(parsedSeconds * 1000);
          }

          const parsed = Date.parse(retryAfter) - Date.now();
          if (!Number.isNaN(parsed) && parsed > 0) {
            return Math.ceil(parsed);
          }
        }

        return RETRY_INITIAL_DELAY * Math.pow(RETRY_BACKOFF_FACTOR, attempt - 1);
      }
    }

    return Math.min(RETRY_INITIAL_DELAY * Math.pow(RETRY_BACKOFF_FACTOR, attempt - 1), RETRY_MAX_DELAY_NO_HEADERS);
  }

  export function retryable(error: ReturnType<NamedError["toObject"]>) {
    if (MessageV2.ContextOverflowError.isInstance(error)) {
      return undefined;
    }

    if (MessageV2.APIError.isInstance(error)) {
      if (!error.data.isRetryable) {
        return undefined;
      }

      if (error.data.responseBody?.includes("FreeUsageLimitError")) {
        return "Free usage exceeded, add credits https://opencode.ai/zen";
      }

      return error.data.message.includes("Overloaded") ? "Provider is overloaded" : error.data.message;
    }

    const json = iife(() => {
      try {
        const message = extractMessage(error.data);
        if (!message) {
          return undefined;
        }

        return JSON.parse(message) as unknown;
      } catch {
        return undefined;
      }
    });

    if (!isRecord(json)) {
      return undefined;
    }

    const code = typeof json.code === "string" ? json.code : "";
    const errorObject = isRecord(json.error) ? json.error : undefined;

    if (json.type === "error" && errorObject?.type === "too_many_requests") {
      return "Too Many Requests";
    }

    if (code.includes("exhausted") || code.includes("unavailable")) {
      return "Provider is overloaded";
    }

    if (json.type === "error" && typeof errorObject?.code === "string" && errorObject.code.includes("rate_limit")) {
      return "Rate Limited";
    }

    try {
      return JSON.stringify(json);
    } catch {
      return undefined;
    }
  }

  function extractMessage(data: unknown): string | undefined {
    if (!isRecord(data)) {
      return undefined;
    }

    return typeof data.message === "string" ? data.message : undefined;
  }

  function isRecord(value: unknown): value is Record<string, any> {
    return typeof value === "object" && value !== null;
  }
}
