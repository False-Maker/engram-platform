import type { Artifact, TaskState } from "@engram/shared-types";

import type {
  GatewayIssueAuditColdHistoryIntegrityReason,
  GatewayIssueAuditColdHistoryReconcileDetailResponse,
  GatewayIssueAuditRepairCoverage,
  GatewayIssueAuditRepairCoverageHealth,
  GatewayIssueAuditRepairCoveragePreservationFallbackSource,
  GatewayIssueAuditRepairCoveragePreservation,
  GatewayIssueAuditRepairCoveragePreservationPolicy,
  GatewayIssueAuditRepairCoveragePreservationTrigger,
  GatewayIssueAuditRepairCoveragePreservationSummary,
  GatewayIssueAuditRepairCoverageSample,
  GatewayIssueAuditRepairCoverageFleetSummary,
  GatewayIssueAuditRepairCoverageSource,
  GatewayIssueAuditRepairCoverageStatus
} from "./gateway-api-types.js";
import { buildGatewayIssueAuditColdHistoryArtifactId } from "./gateway-issue-audit-cold-history-artifact.js";
import { readGatewayIssueAuditLedger } from "./gateway-issue-audit-ledger.js";
import { buildGatewayIssueDossierArtifactId } from "./gateway-issue-dossier-artifact.js";
import {
  listStoredGatewayIssueRecords,
  resolveGatewayIssueAuditRepairSummary
} from "./gateway-issue-triage.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayLegacyIssueRepairSeed = {
  count: number;
  applyCount: number;
  dryRunCount: number;
  lastReconcileId: string;
  lastReconcileArtifactId?: string;
  lastReason?: GatewayIssueAuditColdHistoryIntegrityReason;
  lastReconciledAt?: string;
};

type GatewayStoredReconcileDetail = Pick<
  GatewayIssueAuditColdHistoryReconcileDetailResponse,
  "operation" | "result"
>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : undefined;
}

function normalizeRepairReason(
  value: unknown
): GatewayIssueAuditColdHistoryIntegrityReason | undefined {
  return value === "missing_artifact" || value === "mismatched_artifact" || value === "orphan_artifact"
    ? value
    : undefined;
}

function buildRepairCoverageListPath(
  status: GatewayIssueAuditRepairCoverageStatus,
  source?: GatewayIssueAuditRepairCoverageSource,
  version: "v0" | "v1" = "v0"
): string {
  const base = version === "v1"
    ? "/api/v1/admin/issues"
    : "/api/admin/issues";
  const query = new URLSearchParams({
    repairCoverage: status
  });
  if (source) {
    query.set("repairCoverageSource", source);
  }
  return `${base}?${query.toString()}`;
}

function buildRepairCoverageHealthListPath(
  health: GatewayIssueAuditRepairCoverageHealth,
  source?: GatewayIssueAuditRepairCoverageSource,
  version: "v0" | "v1" = "v0"
): string {
  const base = version === "v1"
    ? "/api/v1/admin/issues"
    : "/api/admin/issues";
  const query = new URLSearchParams({
    repairCoverageHealth: health
  });
  if (source) {
    query.set("repairCoverageSource", source);
  }
  return `${base}?${query.toString()}`;
}

function buildRepairCoveragePreservationListPath(
  options: {
    preserved?: boolean;
    policy?: GatewayIssueAuditRepairCoveragePreservationPolicy;
    trigger?: GatewayIssueAuditRepairCoveragePreservationTrigger;
    fallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource;
    source?: GatewayIssueAuditRepairCoverageSource;
  },
  version: "v0" | "v1" = "v0"
): string {
  const base = version === "v1"
    ? "/api/v1/admin/issues"
    : "/api/admin/issues";
  const query = new URLSearchParams();
  if (typeof options.preserved === "boolean") {
    query.set("repairCoveragePreserved", String(options.preserved));
  }
  if (options.policy) {
    query.set("repairCoveragePreservationPolicy", options.policy);
  }
  if (options.trigger) {
    query.set("repairCoveragePreservationTrigger", options.trigger);
  }
  if (options.fallbackSource) {
    query.set("repairCoveragePreservationFallbackSource", options.fallbackSource);
  }
  if (options.source) {
    query.set("repairCoveragePreservationSource", options.source);
  }
  return `${base}?${query.toString()}`;
}

export function resolveGatewayIssueAuditRepairCoverageHealth(
  coverage: Pick<GatewayIssueAuditRepairCoverage, "status" | "sources">
): GatewayIssueAuditRepairCoverageHealth {
  if (coverage.status === "durable") {
    return "healthy";
  }
  if (coverage.status === "absent") {
    return "idle";
  }
  return coverage.sources.length <= 1
    ? "critical"
    : "degraded";
}

function resolveGatewayIssueAuditRepairCoverageFleetHealth(
  summary: Pick<GatewayIssueAuditRepairCoverageFleetSummary, "criticalIssueCount" | "degradedIssueCount" | "durableIssueCount">
): GatewayIssueAuditRepairCoverageHealth {
  if (summary.criticalIssueCount > 0) {
    return "critical";
  }
  if (summary.degradedIssueCount > 0) {
    return "degraded";
  }
  if (summary.durableIssueCount > 0) {
    return "healthy";
  }
  return "idle";
}

export function buildGatewayIssueAuditRepairCoverageSample(
  task: Pick<TaskState, "id">,
  issue: ReturnType<typeof listStoredGatewayIssueRecords>[number],
  coverage: GatewayIssueAuditRepairCoverage,
  options: {
    preservation?: GatewayIssueAuditRepairCoveragePreservation;
  } = {}
): GatewayIssueAuditRepairCoverageSample {
  const health = resolveGatewayIssueAuditRepairCoverageHealth(coverage);
  const preservation = options.preservation ?? coverage.preservation;
  return {
    issueId: issue.id,
    taskId: task.id,
    code: issue.code,
    health,
    currentlyDetected: issue.currentlyDetected,
    triageStatus: issue.triage.status,
    sources: [...coverage.sources],
    ...(preservation ? { preservation } : {}),
    links: {
      issue: `/api/admin/issues/${encodeURIComponent(issue.id)}`,
      task: `/api/tasks/${encodeURIComponent(task.id)}`,
      ...(coverage.sources.includes("issue_dossier")
        ? { dossierArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueDossierArtifactId(task.id, issue.id))}` }
        : {}),
      ...(coverage.sources.includes("cold_history_artifact")
        ? { coldHistoryArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditColdHistoryArtifactId(task.id, issue.id))}` }
        : {}),
      ...(coverage.sources.includes("reconcile_ledger") || coverage.sources.includes("issue_observation") || coverage.sources.includes("issue_dossier") || coverage.sources.includes("cold_history_artifact")
        ? {
            reconciles: `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issue.id)}`,
            reconcilesV1: `/api/v1/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issue.id)}`
          }
        : {})
    }
  };
}

function createEmptyGatewayIssueAuditRepairCoveragePreservationSummary(): GatewayIssueAuditRepairCoveragePreservationSummary {
  return {
    runCount: 0,
    hydratedIssueCount: 0,
    lastCriticalIssueCount: 0,
    lastDegradedIssueCount: 0,
    lastHydratedIssueCount: 0,
    sampleLimit: 5,
    lastHydratedSamples: [],
    policyCounts: {
      criticalSingleSourceCount: 0,
      degradedMultiSourceCount: 0
    },
    triggerCounts: {
      issueAuditCycleCount: 0,
      sourceLossGuardCount: 0
    },
    fallbackCounts: {
      artifactIdCount: 0,
      artifactPayloadCount: 0,
      artifactRegistryCount: 0,
      taskMetadataShadowCount: 0
    },
    sourceCounts: {
      coldHistoryArtifactCount: 0,
      issueDossierCount: 0,
      reconcileLedgerCount: 0
    },
    links: {
      preservedIssues: buildRepairCoveragePreservationListPath({
        preserved: true
      }),
      preservedIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true
      }, "v1"),
      criticalPolicyIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        policy: "critical_single_source_pending_repair"
      }),
      criticalPolicyIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        policy: "critical_single_source_pending_repair"
      }, "v1"),
      degradedPolicyIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        policy: "degraded_multi_source_pending_repair"
      }),
      degradedPolicyIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        policy: "degraded_multi_source_pending_repair"
      }, "v1"),
      issueAuditCycleIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        trigger: "issue_audit_cycle"
      }),
      issueAuditCycleIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        trigger: "issue_audit_cycle"
      }, "v1"),
      sourceLossGuardIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        trigger: "source_loss_guard"
      }),
      sourceLossGuardIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        trigger: "source_loss_guard"
      }, "v1"),
      artifactIdFallbackIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "artifact_id"
      }),
      artifactIdFallbackIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "artifact_id"
      }, "v1"),
      artifactPayloadFallbackIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "artifact_payload"
      }),
      artifactPayloadFallbackIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "artifact_payload"
      }, "v1"),
      artifactRegistryFallbackIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "artifact_registry"
      }),
      artifactRegistryFallbackIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "artifact_registry"
      }, "v1"),
      taskMetadataShadowFallbackIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "task_metadata_shadow"
      }),
      taskMetadataShadowFallbackIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        fallbackSource: "task_metadata_shadow"
      }, "v1"),
      preservedFromColdHistoryArtifactIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        source: "cold_history_artifact"
      }),
      preservedFromColdHistoryArtifactIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        source: "cold_history_artifact"
      }, "v1"),
      preservedFromIssueDossierIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        source: "issue_dossier"
      }),
      preservedFromIssueDossierIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        source: "issue_dossier"
      }, "v1"),
      preservedFromReconcileLedgerIssues: buildRepairCoveragePreservationListPath({
        preserved: true,
        source: "reconcile_ledger"
      }),
      preservedFromReconcileLedgerIssuesV1: buildRepairCoveragePreservationListPath({
        preserved: true,
        source: "reconcile_ledger"
      }, "v1")
    }
  };
}

export function hasGatewayIssueAuditRepairCoverageSource(
  coverage: Pick<GatewayIssueAuditRepairCoverage, "sources">,
  source: GatewayIssueAuditRepairCoverageSource
): boolean {
  return coverage.sources.includes(source);
}

export function hasGatewayIssueAuditRepairCoveragePreservationSource(
  preservation: Pick<GatewayIssueAuditRepairCoveragePreservation, "sources">,
  source: GatewayIssueAuditRepairCoverageSource
): boolean {
  return preservation.sources.includes(source);
}

export function resolveGatewayIssueAuditRepairCoveragePreservationPolicy(
  health: GatewayIssueAuditRepairCoverageHealth
): GatewayIssueAuditRepairCoveragePreservationPolicy | undefined {
  if (health === "critical") {
    return "critical_single_source_pending_repair";
  }
  if (health === "degraded") {
    return "degraded_multi_source_pending_repair";
  }
  return undefined;
}

export function buildGatewayIssueAuditRepairCoveragePreservation(
  coverage: Pick<GatewayIssueAuditRepairCoverage, "status" | "health" | "sources">,
  preservedAt: string,
  trigger: GatewayIssueAuditRepairCoveragePreservationTrigger,
  fallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource
): GatewayIssueAuditRepairCoveragePreservation | undefined {
  const policy = resolveGatewayIssueAuditRepairCoveragePreservationPolicy(coverage.health);
  if (!policy) {
    return undefined;
  }

  return {
    policy,
    trigger,
    ...(fallbackSource ? { fallbackSource } : {}),
    preservedAt,
    coverageStatus: coverage.status,
    coverageHealth: coverage.health,
    sources: [...coverage.sources]
  };
}

export function chooseLatestGatewayLegacyIssueRepairSeed(
  current: GatewayLegacyIssueRepairSeed | undefined,
  candidate: GatewayLegacyIssueRepairSeed | undefined
): GatewayLegacyIssueRepairSeed | undefined {
  if (!candidate) {
    return current;
  }
  if (!current) {
    return candidate;
  }

  const currentKey = `${current.lastReconciledAt ?? ""}:${current.lastReconcileId}`;
  const candidateKey = `${candidate.lastReconciledAt ?? ""}:${candidate.lastReconcileId}`;
  const latest = candidateKey.localeCompare(currentKey) >= 0
    ? candidate
    : current;
  const other = latest === candidate ? current : candidate;

  return {
    count: Math.max(current.count, candidate.count),
    applyCount: Math.max(current.applyCount, candidate.applyCount),
    dryRunCount: Math.max(current.dryRunCount, candidate.dryRunCount),
    lastReconcileId: latest.lastReconcileId,
    ...(latest.lastReconcileArtifactId || other.lastReconcileArtifactId
      ? { lastReconcileArtifactId: latest.lastReconcileArtifactId ?? other.lastReconcileArtifactId }
      : {}),
    ...(latest.lastReason || other.lastReason
      ? { lastReason: latest.lastReason ?? other.lastReason }
      : {}),
    ...(latest.lastReconciledAt || other.lastReconciledAt
      ? { lastReconciledAt: latest.lastReconciledAt ?? other.lastReconciledAt }
      : {})
  };
}

export function readGatewayLegacyIssueRepairSeedFromColdHistoryArtifact(
  artifact: Artifact | undefined
): GatewayLegacyIssueRepairSeed | undefined {
  const count = normalizeCount(artifact?.metadata?.repairCount);
  const lastReconcileId = normalizeString(artifact?.metadata?.lastReconcileId);
  if (!count || !lastReconcileId) {
    return undefined;
  }

  return {
    count,
    applyCount: normalizeCount(artifact?.metadata?.repairApplyCount) ?? count,
    dryRunCount: normalizeCount(artifact?.metadata?.repairDryRunCount) ?? 0,
    lastReconcileId,
    ...(normalizeString(artifact?.metadata?.lastReconcileArtifactId)
      ? { lastReconcileArtifactId: normalizeString(artifact?.metadata?.lastReconcileArtifactId)! }
      : {}),
    ...(normalizeRepairReason(artifact?.metadata?.lastReconcileReason)
      ? { lastReason: normalizeRepairReason(artifact?.metadata?.lastReconcileReason)! }
      : {}),
    ...(normalizeString(artifact?.metadata?.lastReconciledAt)
      ? { lastReconciledAt: normalizeString(artifact?.metadata?.lastReconciledAt)! }
      : {})
  };
}

export function readGatewayLegacyIssueRepairSeedFromDossierArtifact(
  artifact: Artifact | undefined
): GatewayLegacyIssueRepairSeed | undefined {
  const metadataCount = normalizeCount(artifact?.metadata?.coldHistoryRepairCount);
  const metadataReconcileId = normalizeString(artifact?.metadata?.coldHistoryReconcileId);
  let fromMetadata: GatewayLegacyIssueRepairSeed | undefined;
  if (metadataCount && metadataReconcileId) {
    fromMetadata = {
      count: metadataCount,
      applyCount: metadataCount,
      dryRunCount: 0,
      lastReconcileId: metadataReconcileId,
      ...(normalizeString(artifact?.metadata?.coldHistoryReconcileArtifactId)
        ? { lastReconcileArtifactId: normalizeString(artifact?.metadata?.coldHistoryReconcileArtifactId)! }
        : {}),
      ...(normalizeRepairReason(artifact?.metadata?.coldHistoryLastReconcileReason)
        ? { lastReason: normalizeRepairReason(artifact?.metadata?.coldHistoryLastReconcileReason)! }
        : {})
    };
  }

  if (!artifact?.content) {
    return fromMetadata;
  }

  try {
    const parsed = JSON.parse(artifact.content) as unknown;
    if (!isObject(parsed) || !isObject(parsed.audit)) {
      return fromMetadata;
    }

    const audit = parsed.audit;
    const repair = isObject(audit.repair)
      ? audit.repair
      : isObject((audit.coldHistory as Record<string, unknown> | undefined)?.artifact)
        && isObject(((audit.coldHistory as Record<string, unknown>).artifact as Record<string, unknown>).repair)
        ? (((audit.coldHistory as Record<string, unknown>).artifact as Record<string, unknown>).repair as Record<string, unknown>)
        : undefined;
    if (!repair) {
      return fromMetadata;
    }

    const count = normalizeCount(repair.count);
    const lastReconcileId = normalizeString(repair.lastReconcileId);
    if (!count || !lastReconcileId) {
      return fromMetadata;
    }

    const fromContent: GatewayLegacyIssueRepairSeed = {
      count,
      applyCount: normalizeCount(repair.applyCount) ?? count,
      dryRunCount: normalizeCount(repair.dryRunCount) ?? 0,
      lastReconcileId,
      ...(normalizeString(repair.lastReconcileArtifactId)
        ? { lastReconcileArtifactId: normalizeString(repair.lastReconcileArtifactId)! }
        : {}),
      ...(normalizeRepairReason(repair.lastReason)
        ? { lastReason: normalizeRepairReason(repair.lastReason)! }
        : {}),
      ...(normalizeString(repair.lastReconciledAt)
        ? { lastReconciledAt: normalizeString(repair.lastReconciledAt)! }
        : {})
    };

    return fromMetadata
      ? chooseLatestGatewayLegacyIssueRepairSeed(fromMetadata, fromContent)
      : fromContent;
  } catch {
    return fromMetadata;
  }
}

export function readGatewayLegacyIssueRepairSeedFromReconcileLedger(
  issueId: string,
  details: Record<string, GatewayStoredReconcileDetail> | undefined
): GatewayLegacyIssueRepairSeed | undefined {
  let count = 0;
  let latest: GatewayLegacyIssueRepairSeed | undefined;

  for (const detail of Object.values(details ?? {})) {
    if (detail.operation.dryRun) {
      continue;
    }

    for (const mutation of detail.result.mutations) {
      if (mutation.kind !== "rebuild_issue_artifact" || mutation.issue.issueId !== issueId) {
        continue;
      }

      count += 1;
      latest = chooseLatestGatewayLegacyIssueRepairSeed(latest, {
        count,
        applyCount: count,
        dryRunCount: 0,
        lastReconcileId: detail.operation.reconcileId,
        ...(detail.operation.artifactId ? { lastReconcileArtifactId: detail.operation.artifactId } : {}),
        ...(mutation.issue.reason ? { lastReason: mutation.issue.reason } : {}),
        ...(detail.operation.completedAt ? { lastReconciledAt: detail.operation.completedAt } : {})
      });
    }
  }

  if (!latest) {
    return undefined;
  }

  return {
    ...latest,
    count: Math.max(latest.count, count),
    applyCount: Math.max(latest.applyCount, count)
  };
}

export async function resolveGatewayIssueAuditRepairCoverage(
  env: GatewayEnvironment,
  task: Pick<TaskState, "id" | "metadata">,
  issueId: string,
  options: {
    persistedLedger?: Awaited<ReturnType<typeof readGatewayIssueAuditLedger>>;
  } = {}
): Promise<GatewayIssueAuditRepairCoverage> {
  const repair = resolveGatewayIssueAuditRepairSummary(task, issueId);
  if (repair) {
    return {
      status: "durable",
      health: "healthy",
      hasRepairHistory: true,
      sources: ["issue_observation"],
      ...(repair.preservation ? { preservation: repair.preservation } : {})
    };
  }

  const persistedLedger = options.persistedLedger ?? await readGatewayIssueAuditLedger(env);
  const sources: GatewayIssueAuditRepairCoverage["sources"] = [];
  if (readGatewayLegacyIssueRepairSeedFromReconcileLedger(issueId, persistedLedger?.reconcileDetails)) {
    sources.push("reconcile_ledger");
  }
  if (readGatewayLegacyIssueRepairSeedFromColdHistoryArtifact(
    await env.artifactStore.get(buildGatewayIssueAuditColdHistoryArtifactId(task.id, issueId))
  )) {
    sources.push("cold_history_artifact");
  }
  if (readGatewayLegacyIssueRepairSeedFromDossierArtifact(
    await env.artifactStore.get(buildGatewayIssueDossierArtifactId(task.id, issueId))
  )) {
    sources.push("issue_dossier");
  }

  if (sources.length > 0) {
    return {
      status: "backfill_pending",
      health: sources.length <= 1 ? "critical" : "degraded",
      hasRepairHistory: true,
      sources
    };
  }

  return {
    status: "absent",
    health: "idle",
    hasRepairHistory: false,
    sources: []
  };
}

export async function summarizeGatewayIssueAuditRepairCoverageFleet(
  env: GatewayEnvironment,
  tasks: Array<Pick<TaskState, "id" | "metadata">>,
  options: {
    persistedLedger?: Awaited<ReturnType<typeof readGatewayIssueAuditLedger>>;
  } = {}
): Promise<GatewayIssueAuditRepairCoverageFleetSummary> {
  const summary: GatewayIssueAuditRepairCoverageFleetSummary = {
    status: "idle",
    issueCount: 0,
    durableIssueCount: 0,
    backfillPendingIssueCount: 0,
    absentIssueCount: 0,
    backfillPendingFromColdHistoryArtifactCount: 0,
    backfillPendingFromIssueDossierCount: 0,
    backfillPendingFromReconcileLedgerCount: 0,
    degradedIssueCount: 0,
    criticalIssueCount: 0,
    sampleLimit: 5,
    backfillPendingSamples: [],
    degradedSamples: [],
    criticalSamples: [],
    absentSamples: [],
    preservation: createEmptyGatewayIssueAuditRepairCoveragePreservationSummary(),
    links: {
      durableIssues: buildRepairCoverageListPath("durable"),
      durableIssuesV1: buildRepairCoverageListPath("durable", undefined, "v1"),
      healthyIssues: buildRepairCoverageHealthListPath("healthy"),
      healthyIssuesV1: buildRepairCoverageHealthListPath("healthy", undefined, "v1"),
      degradedIssues: buildRepairCoverageHealthListPath("degraded"),
      degradedIssuesV1: buildRepairCoverageHealthListPath("degraded", undefined, "v1"),
      criticalIssues: buildRepairCoverageHealthListPath("critical"),
      criticalIssuesV1: buildRepairCoverageHealthListPath("critical", undefined, "v1"),
      backfillPendingIssues: buildRepairCoverageListPath("backfill_pending"),
      backfillPendingIssuesV1: buildRepairCoverageListPath("backfill_pending", undefined, "v1"),
      backfillPendingFromColdHistoryArtifactIssues: buildRepairCoverageListPath("backfill_pending", "cold_history_artifact"),
      backfillPendingFromColdHistoryArtifactIssuesV1: buildRepairCoverageListPath("backfill_pending", "cold_history_artifact", "v1"),
      backfillPendingFromIssueDossierIssues: buildRepairCoverageListPath("backfill_pending", "issue_dossier"),
      backfillPendingFromIssueDossierIssuesV1: buildRepairCoverageListPath("backfill_pending", "issue_dossier", "v1"),
      backfillPendingFromReconcileLedgerIssues: buildRepairCoverageListPath("backfill_pending", "reconcile_ledger"),
      backfillPendingFromReconcileLedgerIssuesV1: buildRepairCoverageListPath("backfill_pending", "reconcile_ledger", "v1"),
      absentIssues: buildRepairCoverageListPath("absent"),
      absentIssuesV1: buildRepairCoverageListPath("absent", undefined, "v1")
    }
  };
  const persistedLedger = options.persistedLedger ?? await readGatewayIssueAuditLedger(env);

  for (const task of tasks) {
    for (const issue of listStoredGatewayIssueRecords(task)) {
      summary.issueCount += 1;
      const coverage = await resolveGatewayIssueAuditRepairCoverage(env, task, issue.id, {
        persistedLedger
      });
      const sample = buildGatewayIssueAuditRepairCoverageSample(task, issue, coverage);
      switch (coverage.status) {
        case "durable":
          summary.durableIssueCount += 1;
          break;
        case "backfill_pending":
          summary.backfillPendingIssueCount += 1;
          if (coverage.health === "critical") {
            summary.criticalIssueCount += 1;
            if (summary.criticalSamples.length < summary.sampleLimit) {
              summary.criticalSamples.push(sample);
            }
          } else {
            summary.degradedIssueCount += 1;
            if (summary.degradedSamples.length < summary.sampleLimit) {
              summary.degradedSamples.push(sample);
            }
          }
          if (hasGatewayIssueAuditRepairCoverageSource(coverage, "cold_history_artifact")) {
            summary.backfillPendingFromColdHistoryArtifactCount += 1;
          }
          if (hasGatewayIssueAuditRepairCoverageSource(coverage, "issue_dossier")) {
            summary.backfillPendingFromIssueDossierCount += 1;
          }
          if (hasGatewayIssueAuditRepairCoverageSource(coverage, "reconcile_ledger")) {
            summary.backfillPendingFromReconcileLedgerCount += 1;
          }
          if (summary.backfillPendingSamples.length < summary.sampleLimit) {
            summary.backfillPendingSamples.push(sample);
          }
          break;
        case "absent":
          summary.absentIssueCount += 1;
          if (summary.absentSamples.length < summary.sampleLimit) {
            summary.absentSamples.push(sample);
          }
          break;
      }
    }
  }

  summary.status = resolveGatewayIssueAuditRepairCoverageFleetHealth(summary);
  return summary;
}
