import type {
  MemoryGraphAuthConfig,
  MemoryGraphEnvSource,
  MemoryGraphServiceConfig
} from "./types.js";

function getDefaultEnv(): MemoryGraphEnvSource {
  return (globalThis as { process?: { env?: MemoryGraphEnvSource } }).process?.env ?? {};
}

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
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

function encodeBasicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`;
  return btoa(raw);
}

export function resolveMemoryGraphAuthConfig(env: MemoryGraphEnvSource): MemoryGraphAuthConfig {
  const basicPassword = normalize(env.ENGRAM_MEMORY_GRAPH_BASIC_PASSWORD);
  if (basicPassword) {
    return {
      type: "basic",
      username: normalize(env.ENGRAM_MEMORY_GRAPH_BASIC_USERNAME) ?? "memory-graph",
      password: basicPassword
    };
  }

  const bearerToken = normalize(env.ENGRAM_MEMORY_GRAPH_BEARER_TOKEN);
  if (bearerToken) {
    const config: MemoryGraphAuthConfig = {
      type: "bearer",
      token: bearerToken
    };

    const headerName = normalize(env.ENGRAM_MEMORY_GRAPH_BEARER_HEADER_NAME);
    if (headerName && config.type === "bearer") {
      config.headerName = headerName;
    }

    return config;
  }

  const headerName = normalize(env.ENGRAM_MEMORY_GRAPH_AUTH_HEADER_NAME);
  const headerValue = normalize(env.ENGRAM_MEMORY_GRAPH_AUTH_HEADER_VALUE);
  if (headerName && headerValue) {
    return {
      type: "header",
      headerName,
      headerValue
    };
  }

  return {
    type: "none"
  };
}

export function resolveMemoryGraphAuthHeaders(auth: MemoryGraphAuthConfig): Record<string, string> {
  switch (auth.type) {
    case "basic":
      return {
        authorization: `Basic ${encodeBasicAuth(auth.username, auth.password)}`
      };
    case "bearer":
      return {
        [auth.headerName ?? "authorization"]: `Bearer ${auth.token}`
      };
    case "header":
      return {
        [auth.headerName]: auth.headerValue
      };
    case "none":
    default:
      return {};
  }
}

export function resolveMemoryGraphServiceConfig(
  env: MemoryGraphEnvSource = getDefaultEnv()
): MemoryGraphServiceConfig {
  const baseUrl = normalize(env.ENGRAM_MEMORY_GRAPH_BASE_URL);
  if (!baseUrl) {
    throw new Error("ENGRAM_MEMORY_GRAPH_BASE_URL is required for Memory_graph HTTP access");
  }

  const auth = resolveMemoryGraphAuthConfig(env);
  const defaultHeaders = resolveMemoryGraphAuthHeaders(auth);
  const config: MemoryGraphServiceConfig = {
    auth,
    http: {
      baseUrl
    },
    boot: {
      validateOnBoot: parseBoolean(normalize(env.ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT), false)
    }
  };

  if (Object.keys(defaultHeaders).length > 0) {
    config.http.defaultHeaders = defaultHeaders;
  }

  return config;
}
