export type GatewayExecutionHealthPolicy = {
  firstLiveEventGraceMs: number;
  staleLiveEventThresholdMs: number;
};

type GatewayExecutionHealthEnvSource = Record<string, string | undefined>;

const DEFAULT_EXECUTION_HEALTH_POLICY: GatewayExecutionHealthPolicy = {
  firstLiveEventGraceMs: 500,
  staleLiveEventThresholdMs: 750
};

function getDefaultEnv(): GatewayExecutionHealthEnvSource {
  return (globalThis as { process?: { env?: GatewayExecutionHealthEnvSource } }).process?.env ?? {};
}

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function parseNonNegativeInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function resolveGatewayExecutionHealthPolicy(
  env: GatewayExecutionHealthEnvSource = getDefaultEnv()
): GatewayExecutionHealthPolicy {
  return {
    firstLiveEventGraceMs: parseNonNegativeInteger(
      normalize(env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS),
      DEFAULT_EXECUTION_HEALTH_POLICY.firstLiveEventGraceMs
    ),
    staleLiveEventThresholdMs: parseNonNegativeInteger(
      normalize(env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS),
      DEFAULT_EXECUTION_HEALTH_POLICY.staleLiveEventThresholdMs
    )
  };
}
