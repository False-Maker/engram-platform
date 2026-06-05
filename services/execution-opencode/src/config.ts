import type {
  ExecutionOpencodeServiceConfig,
  OpencodeEnvSource,
  OpencodeSessionStrategy
} from "./types.js";

function getDefaultEnv(): OpencodeEnvSource {
  return (globalThis as { process?: { env?: OpencodeEnvSource } }).process?.env ?? {};
}

function parseSessionStrategy(
  value: string | undefined,
  fallback: OpencodeSessionStrategy = "reuse_or_create"
): OpencodeSessionStrategy {
  if (value === "reuse_or_create" || value === "require_existing" || value === "create_new") {
    return value;
  }

  return fallback;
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

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function resolveOpencodeServiceConfig(
  env: OpencodeEnvSource = getDefaultEnv()
): ExecutionOpencodeServiceConfig {
  const defaultSessionTitle = normalize(env.ENGRAM_OPENCODE_SESSION_TITLE);
  const agent = normalize(env.ENGRAM_OPENCODE_AGENT);
  const providerId = normalize(env.ENGRAM_OPENCODE_MODEL_PROVIDER);
  const modelId = normalize(env.ENGRAM_OPENCODE_MODEL_ID);
  const sessionStrategy = parseSessionStrategy(normalize(env.ENGRAM_OPENCODE_SESSION_STRATEGY));
  const abortOnError = parseBoolean(normalize(env.ENGRAM_OPENCODE_ABORT_ON_ERROR), false);
  const validateOnBoot = parseBoolean(normalize(env.ENGRAM_OPENCODE_VALIDATE_ON_BOOT), false);
  const healthcheckDirectory = normalize(env.ENGRAM_OPENCODE_HEALTHCHECK_DIRECTORY);

  const sessionLifecycle: NonNullable<ExecutionOpencodeServiceConfig["options"]["sessionLifecycle"]> = {
    strategy: sessionStrategy,
    abortOnError
  };

  if (defaultSessionTitle) {
    sessionLifecycle.defaultTitle = defaultSessionTitle;
  }

  const config: ExecutionOpencodeServiceConfig = {
    runtimeMode: "local",
    options: {
      sessionLifecycle
    },
    boot: {
      validateOnBoot
    }
  };

  if (healthcheckDirectory) {
    config.boot.healthcheckDirectory = healthcheckDirectory;
  }

  if (defaultSessionTitle) {
    config.options.defaultSessionTitle = defaultSessionTitle;
  }

  if (agent) {
    config.options.agent = agent;
  }

  if (providerId && modelId) {
    config.options.model = {
      providerId,
      modelId
    };
  }

  return config;
}
