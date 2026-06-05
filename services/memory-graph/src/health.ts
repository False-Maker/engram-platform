import type {
  MemoryGraphHealthStatus,
  MemoryGraphServiceConfig,
  MinimalHttpClient
} from "./types.js";

function getDefaultHttpClient(): MinimalHttpClient {
  return globalThis.fetch as unknown as MinimalHttpClient;
}

async function readHealthError(
  response: Awaited<ReturnType<MinimalHttpClient>>
): Promise<string> {
  const raw = await response.text().catch(() => "");
  return raw.length > 0 ? raw : `HTTP ${response.status}`;
}

function buildHealthUrl(baseUrl: string): string {
  const normalized = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  return `${normalized}/health`;
}

function classifyHint(statusCode?: number): string | undefined {
  switch (statusCode) {
    case 401:
    case 403:
      return "The server is reachable but requires auth. Configure ENGRAM_MEMORY_GRAPH_* auth environment variables.";
    case 404:
      return "The base URL is reachable, but /health is not exposed there. Verify ENGRAM_MEMORY_GRAPH_BASE_URL points to the Memory_graph server root.";
    default:
      return undefined;
  }
}

export async function checkMemoryGraphHealth(
  config: MemoryGraphServiceConfig,
  httpClient: MinimalHttpClient = getDefaultHttpClient()
): Promise<MemoryGraphHealthStatus> {
  const checkedAt = new Date().toISOString();

  try {
    const requestInit: Parameters<MinimalHttpClient>[1] = {
      method: "GET"
    };

    if (config.http.defaultHeaders) {
      requestInit.headers = config.http.defaultHeaders;
    }

    const response = await httpClient(buildHealthUrl(config.http.baseUrl), requestInit);

    if (!response.ok) {
      const result: MemoryGraphHealthStatus = {
        checkedAt,
        ok: false,
        detail: await readHealthError(response),
        baseUrl: config.http.baseUrl,
        statusCode: response.status
      };

      const hint = classifyHint(response.status);
      if (hint) {
        result.hint = hint;
      }

      return result;
    }

    return {
      checkedAt,
      ok: true,
      detail: "memory-graph health endpoint reachable",
      baseUrl: config.http.baseUrl,
      statusCode: response.status
    };
  } catch (error) {
    return {
      checkedAt,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
      hint: "Ensure the Memory_graph HTTP server is running and ENGRAM_MEMORY_GRAPH_BASE_URL is correct.",
      baseUrl: config.http.baseUrl
    };
  }
}
