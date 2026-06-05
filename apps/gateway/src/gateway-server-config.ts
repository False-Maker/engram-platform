import path from "node:path";

import {
  parseGatewayAuthPrincipalsJson,
  type GatewayAuthConfigInput
} from "./gateway-auth.js";

export type GatewayDeploymentMode = "development" | "production";

export type GatewayServerConfig = {
  deploymentMode: GatewayDeploymentMode;
  stateDirectory: string;
  port: number;
  bootstrapSample: boolean;
  auth: GatewayAuthConfigInput;
  taskControl: {
    concurrency: number;
  };
  rateLimit: {
    globalRpm?: number;
    perPrincipalRpm?: number;
  };
  cron: {
    enabled: boolean;
    intervalMs: number;
    storeFile?: string;
  };
  learningGovernance: {
    sweepEnabled: boolean;
    sweepCron: string;
  };
  issueAudit: {
    intervalMs: number;
    artifactRetentionRuns: number;
    artifactHistoryRuns: number;
    reconcileArtifactRetentionRuns: number;
    reconcileArtifactHistoryRuns: number;
    reconcileDryRunArtifactRetentionRuns: number;
    reconcileDryRunArtifactHistoryRuns: number;
    provenanceTrailEntries: number;
    provenanceRollupBuckets: number;
    provenanceRollupHistorySegments: number;
  };
};

type GatewayServerEnvSource = Record<string, string | undefined>;

function getDefaultEnv(): GatewayServerEnvSource {
  return (globalThis as { process?: { env?: GatewayServerEnvSource } }).process?.env ?? {};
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

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseCount(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseDeploymentMode(value: string | undefined): GatewayDeploymentMode {
  const normalized = normalize(value)?.toLowerCase();
  return normalized === "production" || normalized === "prod" ? "production" : "development";
}

function resolveStateDirectory(env: GatewayServerEnvSource): string {
  return normalize(env.ENGRAM_GATEWAY_STATE_DIR)
    ?? normalize(env.ENGRAM_PLATFORM_STATE_DIR)
    ?? path.resolve(".engram-platform-state");
}

export function resolveGatewayServerConfig(
  env: GatewayServerEnvSource = getDefaultEnv()
): GatewayServerConfig {
  const deploymentMode = parseDeploymentMode(env.ENGRAM_GATEWAY_DEPLOYMENT_MODE);
  const stateDirectory = resolveStateDirectory(env);
  const apiKey = normalize(env.ENGRAM_GATEWAY_API_KEY);
  const principals = parseGatewayAuthPrincipalsJson(normalize(env.ENGRAM_GATEWAY_AUTH_PRINCIPALS_JSON));
  const authRequired = parseBoolean(
    normalize(env.ENGRAM_GATEWAY_AUTH_REQUIRED),
    deploymentMode === "production" || Boolean(apiKey) || (principals?.length ?? 0) > 0
  );

  const issueAuditArtifactRetentionRuns = parseCount(normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS), 20);
  const issueAuditArtifactHistoryRuns = parseCount(normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS), 20);
  const configuredGlobalRpm = normalize(env.ENGRAM_GATEWAY_RATE_LIMIT_RPM);
  const configuredPrincipalRpm = normalize(env.ENGRAM_GATEWAY_USER_RATE_LIMIT_RPM);

  return {
    deploymentMode,
    stateDirectory,
    port: parsePort(normalize(env.ENGRAM_GATEWAY_DIAGNOSTIC_PORT), 3030),
    bootstrapSample: parseBoolean(
      normalize(env.ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP),
      deploymentMode === "production" ? false : true
    ),
    auth: {
      enabled: authRequired,
      headerName: normalize(env.ENGRAM_GATEWAY_AUTH_HEADER_NAME)?.toLowerCase() ?? "x-api-key",
      ...(apiKey ? { apiKey } : {}),
      ...(principals && principals.length > 0 ? { principals } : {})
    },
    taskControl: {
      concurrency: parseCount(normalize(env.ENGRAM_GATEWAY_TASK_CONCURRENCY), 1)
    },
    rateLimit: {
      ...((configuredGlobalRpm || deploymentMode === "production")
        ? { globalRpm: parseCount(configuredGlobalRpm, 600) }
        : {}),
      ...((configuredPrincipalRpm || deploymentMode === "production")
        ? { perPrincipalRpm: parseCount(configuredPrincipalRpm, 120) }
        : {})
    },
    cron: {
      enabled: parseBoolean(normalize(env.ENGRAM_GATEWAY_CRON_ENABLED), true),
      intervalMs: parseNonNegativeInteger(normalize(env.ENGRAM_GATEWAY_CRON_INTERVAL_MS), 60_000),
      ...(normalize(env.ENGRAM_GATEWAY_CRON_STORE_FILE)
        ? { storeFile: normalize(env.ENGRAM_GATEWAY_CRON_STORE_FILE)! }
        : { storeFile: path.join(stateDirectory, "cron-jobs.json") })
    },
    learningGovernance: {
      sweepEnabled: parseBoolean(
        normalize(env.ENGRAM_GATEWAY_LEARNING_GOVERNANCE_SWEEP_ENABLED),
        true
      ),
      sweepCron: normalize(env.ENGRAM_GATEWAY_LEARNING_GOVERNANCE_SWEEP_CRON) ?? "*/30 * * * *"
    },
    issueAudit: {
      intervalMs: parseNonNegativeInteger(normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_INTERVAL_MS), 200),
      artifactRetentionRuns: issueAuditArtifactRetentionRuns,
      artifactHistoryRuns: issueAuditArtifactHistoryRuns,
      reconcileArtifactRetentionRuns: parseCount(
        normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS),
        issueAuditArtifactRetentionRuns
      ),
      reconcileArtifactHistoryRuns: parseCount(
        normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS),
        issueAuditArtifactHistoryRuns
      ),
      reconcileDryRunArtifactRetentionRuns: parseCount(
        normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS),
        1
      ),
      reconcileDryRunArtifactHistoryRuns: parseCount(
        normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS),
        5
      ),
      provenanceTrailEntries: parseCount(normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES), 16),
      provenanceRollupBuckets: parseCount(normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS), 16),
      provenanceRollupHistorySegments: parseCount(normalize(env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS), 16)
    }
  };
}
