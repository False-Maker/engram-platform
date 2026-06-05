import path from "node:path";

import type {
  PlatformStateSqliteConfig,
  PlatformStateSqliteEnvSource,
  PlatformStateSqliteJournalMode
} from "./types.js";

function getDefaultEnv(): PlatformStateSqliteEnvSource {
  return (globalThis as { process?: { env?: PlatformStateSqliteEnvSource } }).process?.env ?? {};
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

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseJournalMode(
  value: string | undefined,
  fallback: PlatformStateSqliteJournalMode
): PlatformStateSqliteJournalMode {
  const normalized = normalize(value)?.toUpperCase();
  if (
    normalized === "WAL" ||
    normalized === "DELETE" ||
    normalized === "TRUNCATE" ||
    normalized === "MEMORY"
  ) {
    return normalized;
  }

  return fallback;
}

export function resolvePlatformStateSqliteConfig(
  env: PlatformStateSqliteEnvSource = getDefaultEnv()
): PlatformStateSqliteConfig {
  const stateDirectory = resolveStateDirectory(env);
  const filePath = normalize(env.ENGRAM_PLATFORM_STATE_SQLITE_FILE)
    ?? normalize(env.ENGRAM_PLATFORM_STATE_FILE)
    ?? (stateDirectory ? path.resolve(stateDirectory, "gateway-state.sqlite") : path.resolve(".engram-platform-state", "gateway-state.sqlite"));

  return {
    filePath,
    resetOnBoot: parseBoolean(normalize(env.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT), false),
    busyTimeoutMs: parsePositiveInteger(normalize(env.ENGRAM_PLATFORM_STATE_SQLITE_BUSY_TIMEOUT_MS), 5000),
    journalMode: parseJournalMode(normalize(env.ENGRAM_PLATFORM_STATE_SQLITE_JOURNAL_MODE), "WAL")
  };
}
