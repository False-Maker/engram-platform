import { OpencodeExecutionAdapter } from "@engram/adapter-execution-opencode";

import { resolveOpencodeServiceConfig } from "./config.js";
import { LocalOpencodeRuntimeClient } from "./local-client.js";
import { ServiceOpencodeTransport } from "./transport.js";
import type {
  ExecutionOpencodeServiceConfig,
  OpencodeEnvSource,
  OpencodeRuntimeClient
} from "./types.js";

function getDefaultEnv(): OpencodeEnvSource {
  return (globalThis as { process?: { env?: OpencodeEnvSource } }).process?.env ?? {};
}

export function createOpencodeRuntimeClient(
  config: ExecutionOpencodeServiceConfig
): OpencodeRuntimeClient {
  if (config.runtimeMode !== "local") {
    throw new Error(`Unsupported opencode runtime mode: ${config.runtimeMode satisfies never}`);
  }

  return new LocalOpencodeRuntimeClient();
}

export function createOpencodeTransport(
  config: ExecutionOpencodeServiceConfig
): ServiceOpencodeTransport {
  return new ServiceOpencodeTransport(
    createOpencodeRuntimeClient(config),
    config.options
  );
}

export function createOpencodeExecutionAdapter(
  config: ExecutionOpencodeServiceConfig
): OpencodeExecutionAdapter {
  return new OpencodeExecutionAdapter(createOpencodeTransport(config));
}

export function createOpencodeExecutionAdapterFromEnv(
  env: OpencodeEnvSource = getDefaultEnv()
): OpencodeExecutionAdapter {
  return createOpencodeExecutionAdapter(resolveOpencodeServiceConfig(env));
}
