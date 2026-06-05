import path from "node:path";

import type {
  PlatformStateLocalConfig,
  PlatformStateLocalEnvSource
} from "./types.js";

function getDefaultEnv(): PlatformStateLocalEnvSource {
  return (globalThis as { process?: { env?: PlatformStateLocalEnvSource } }).process?.env ?? {};
}

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function resolveStateDirectory(env: Record<string, string | undefined>): string | undefined {
  return normalize(env.ENGRAM_PLATFORM_STATE_DIR)
    ?? normalize((env as Record<string, string | undefined>).ENGRAM_GATEWAY_STATE_DIR);
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

export function resolvePlatformStateLocalConfig(
  env: PlatformStateLocalEnvSource = getDefaultEnv()
): PlatformStateLocalConfig {
  const stateDirectory = resolveStateDirectory(env);
  const filePath = normalize(env.ENGRAM_PLATFORM_STATE_FILE)
    ?? (stateDirectory ? path.resolve(stateDirectory, "gateway-state.json") : path.resolve(".engram-platform-state", "gateway-state.json"));

  return {
    filePath,
    resetOnBoot: parseBoolean(normalize(env.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT), false)
  };
}
