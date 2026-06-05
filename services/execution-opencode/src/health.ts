import { stat } from "node:fs/promises";

import type { ExecutionOpencodeServiceConfig, OpencodeServiceHealthStatus } from "./types.js";

export async function checkOpencodeServiceHealth(
  config: ExecutionOpencodeServiceConfig,
  directory: string
): Promise<OpencodeServiceHealthStatus> {
  const checkedAt = new Date().toISOString();

  if (config.runtimeMode !== "local") {
    return {
      runtimeMode: "local",
      checkedAt,
      ok: false,
      detail: `unsupported opencode runtime mode: ${config.runtimeMode satisfies never}`
    };
  }

  const directoryStatus = await stat(directory).catch(() => undefined);
  if (!directoryStatus?.isDirectory()) {
    return {
      runtimeMode: "local",
      checkedAt,
      ok: false,
      detail: `local runtime workspace is not a directory: ${directory}`
    };
  }

  return {
    runtimeMode: "local",
    checkedAt,
    ok: true,
    detail: "local opencode runtime ready"
  };
}
