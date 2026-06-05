import type { SessionContext } from "@engram/shared-types";

import type {
  GatewayIssueAuditColdHistoryReconcileLinkSet,
  GatewayIssueAuditColdHistoryArtifactSample,
  GatewayIssueAuditColdHistoryReconcileDetailResponse,
  GatewayIssueAuditColdHistoryReconcileMutationQuery,
  GatewayIssueAuditColdHistoryReconcileMutationRecord,
  GatewayIssueAuditColdHistoryReconcileMutationResponse,
  GatewayIssueAuditColdHistoryReconcileMutationSummary,
  GatewayIssueAuditColdHistoryReconcileQuery,
  GatewayIssueAuditColdHistoryReconcileRecord,
  GatewayIssueAuditColdHistoryIssueSample,
  GatewayIssueAuditColdHistoryStateSummary,
  GatewayIssueAuditColdHistoryStatus,
  GatewayIssueAuditChangeRecord,
  GatewayIssueAuditCodeSummary,
  GatewayIssueAuditArtifactSourceInventorySummary,
  GatewayIssueAuditRepairCoveragePreservationFallbackSource,
  GatewayIssueAuditRepairCoveragePreservation,
  GatewayIssueAuditRepairCoveragePreservationPolicy,
  GatewayIssueAuditRepairCoveragePreservationTrigger,
  GatewayIssueAuditRepairCoveragePreservationSummary,
  GatewayIssueAuditRepairCoverageSample,
  GatewayIssueAuditRepairCoverageSource,
  GatewayIssueAuditRepairCoverageFleetSummary,
  GatewayIssueAuditRepairFleetSummary,
  GatewayIssueAuditRunDetailResponse,
  GatewayIssueAuditRunLinkSet,
  GatewayIssueAuditRunRecord,
  GatewayIssueAuditSnapshotResponse,
  GatewayIssueAuditStateSummary,
  GatewayIssueAuditTaskRecord,
  GatewayIssueSeverity,
  GatewayIssueSummary,
  GatewayVisibilitySummary
} from "./gateway-api-types.js";
import {
  buildGatewayIssueAuditColdHistoryReconcileArtifactId,
  buildGatewayIssueAuditColdHistoryReconcileLinks,
  loadGatewayIssueAuditColdHistoryReconcileDetailFromArtifact
} from "./gateway-issue-audit-cold-history-reconcile-artifact.js";
import {
  buildGatewayIssueAuditRunArtifactId,
  buildGatewayIssueAuditRunLinks,
  loadGatewayIssueAuditRunDetailFromArtifact
} from "./gateway-issue-audit-run-artifact.js";
import type { GatewayEnvironment } from "./main.js";

type StoredGatewayIssueAuditRunDetail = Omit<GatewayIssueAuditRunDetailResponse, "visibility">;
type StoredGatewayIssueAuditColdHistoryReconcileDetail = Omit<GatewayIssueAuditColdHistoryReconcileDetailResponse, "visibility">;
type StoredGatewayIssueAuditArtifactSourceRecord = {
  artifactId: string;
  taskId: string;
  issueId: string;
  source: "issue_dossier" | "cold_history_artifact";
  updatedAt: string;
};

type StoredGatewayIssueAuditLedger = {
  version: 1;
  summary: GatewayIssueAuditStateSummary;
  recentRuns: GatewayIssueAuditRunRecord[];
  runDetails?: Record<string, StoredGatewayIssueAuditRunDetail>;
  recentReconciles?: GatewayIssueAuditColdHistoryReconcileRecord[];
  reconcileDetails?: Record<string, StoredGatewayIssueAuditColdHistoryReconcileDetail>;
  artifactSources?: Record<string, StoredGatewayIssueAuditArtifactSourceRecord>;
};

const GATEWAY_INTERNAL_METADATA_KEY = "gatewayInternal";
const GATEWAY_ISSUE_AUDIT_LEDGER_METADATA_KEY = "gatewayIssueAuditLedger";
const GATEWAY_ISSUE_AUDIT_SESSION_ID = "session_gateway_issue_audit";
const GATEWAY_ISSUE_AUDIT_THREAD_ID = "thread_gateway_issue_audit";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : undefined;
}

function normalizeBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function normalizeSeverity(value: unknown): GatewayIssueSeverity | undefined {
  return value === "error" || value === "warning" ? value : undefined;
}

function normalizeColdHistoryReason(
  value: unknown
): GatewayIssueAuditColdHistoryIssueSample["reason"] | GatewayIssueAuditColdHistoryArtifactSample["reason"] | undefined {
  return value === "missing_artifact" || value === "mismatched_artifact" || value === "orphan_artifact"
    ? value
    : undefined;
}

function normalizeRepairCoverageSource(
  value: unknown
): GatewayIssueAuditRepairCoverageSource | undefined {
  return value === "issue_observation"
    || value === "cold_history_artifact"
    || value === "issue_dossier"
    || value === "reconcile_ledger"
    ? value
    : undefined;
}

function readGatewayIssueAuditArtifactSourceInventorySummary(
  value: unknown
): GatewayIssueAuditArtifactSourceInventorySummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const artifactBackedCount = normalizeCount(value.artifactBackedCount);
  const ledgerRecordCount = normalizeCount(value.ledgerRecordCount);
  const taskShadowRecordCount = normalizeCount(value.taskShadowRecordCount);
  const missingLedgerCount = normalizeCount(value.missingLedgerCount);
  const missingTaskShadowCount = normalizeCount(value.missingTaskShadowCount);
  const reconciledLedgerCount = normalizeCount(value.reconciledLedgerCount);
  const reconciledTaskShadowCount = normalizeCount(value.reconciledTaskShadowCount);
  if (
    artifactBackedCount === undefined
    || ledgerRecordCount === undefined
    || taskShadowRecordCount === undefined
    || missingLedgerCount === undefined
    || missingTaskShadowCount === undefined
    || reconciledLedgerCount === undefined
    || reconciledTaskShadowCount === undefined
  ) {
    return undefined;
  }

  return {
    status: value.status === "idle" || value.status === "healthy" || value.status === "degraded"
      ? value.status
      : artifactBackedCount === 0
        ? "idle"
        : missingLedgerCount > 0 || missingTaskShadowCount > 0
          ? "degraded"
          : "healthy",
    artifactBackedCount,
    ledgerRecordCount,
    taskShadowRecordCount,
    missingLedgerCount,
    missingTaskShadowCount,
    reconciledLedgerCount,
    reconciledTaskShadowCount,
    ...(normalizeString(value.lastReconciledAt) ? { lastReconciledAt: normalizeString(value.lastReconciledAt)! } : {})
  };
}

function normalizeRepairCoveragePreservationPolicy(
  value: unknown
): GatewayIssueAuditRepairCoveragePreservationPolicy | undefined {
  return value === "critical_single_source_pending_repair"
    || value === "degraded_multi_source_pending_repair"
    ? value
    : undefined;
}

function normalizeRepairCoveragePreservationTrigger(
  value: unknown
): GatewayIssueAuditRepairCoveragePreservationTrigger | undefined {
  return value === "issue_audit_cycle" || value === "source_loss_guard"
    ? value
    : undefined;
}

function normalizeRepairCoveragePreservationFallbackSource(
  value: unknown
): GatewayIssueAuditRepairCoveragePreservationFallbackSource | undefined {
  return value === "artifact_id" || value === "artifact_payload" || value === "artifact_registry"
    ? value
    : undefined;
}

function readGatewayIssueAuditArtifactSourceRecordValue(
  value: unknown
): StoredGatewayIssueAuditArtifactSourceRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const artifactId = normalizeString(value.artifactId);
  const taskId = normalizeString(value.taskId);
  const issueId = normalizeString(value.issueId);
  const updatedAt = normalizeString(value.updatedAt);
  const source = value.source === "issue_dossier" || value.source === "cold_history_artifact"
    ? value.source
    : undefined;
  if (!artifactId || !taskId || !issueId || !updatedAt || !source) {
    return undefined;
  }

  return {
    artifactId,
    taskId,
    issueId,
    source,
    updatedAt
  };
}

function readGatewayIssueAuditRepairCoveragePreservationValue(
  value: unknown
): GatewayIssueAuditRepairCoveragePreservation | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const policy = normalizeRepairCoveragePreservationPolicy(value.policy);
  const trigger = normalizeRepairCoveragePreservationTrigger(value.trigger);
  const fallbackSource = normalizeRepairCoveragePreservationFallbackSource(value.fallbackSource);
  const preservedAt = normalizeString(value.preservedAt);
  const coverageStatus = value.coverageStatus === "durable" || value.coverageStatus === "backfill_pending" || value.coverageStatus === "absent"
    ? value.coverageStatus
    : undefined;
  const coverageHealth = value.coverageHealth === "idle" || value.coverageHealth === "healthy" || value.coverageHealth === "degraded" || value.coverageHealth === "critical"
    ? value.coverageHealth
    : undefined;
  const sources = Array.isArray(value.sources)
    ? value.sources.flatMap((entry): GatewayIssueAuditRepairCoverageSource[] => {
        const source = normalizeRepairCoverageSource(entry);
        return source ? [source] : [];
      })
    : [];
  if (!policy || !trigger || !preservedAt || !coverageStatus || !coverageHealth) {
    return undefined;
  }

  return {
    policy,
    trigger,
    ...(fallbackSource ? { fallbackSource } : {}),
    preservedAt,
    coverageStatus,
    coverageHealth,
    sources
  };
}

function createGatewayIssueAuditRunLinks(run: {
  runId: string;
  requestedTaskId?: string;
}): GatewayIssueAuditRunLinkSet {
  return buildGatewayIssueAuditRunLinks(run);
}

function createGatewayIssueAuditColdHistoryReconcileLinks(input: {
  reconcileId: string;
  taskId?: string;
}): GatewayIssueAuditColdHistoryReconcileLinkSet {
  return buildGatewayIssueAuditColdHistoryReconcileLinks(input);
}

function resolveGatewayIssueAuditColdHistoryStatus(
  summary: Pick<GatewayIssueAuditColdHistoryStateSummary, "issueCount" | "artifactCount" | "orphanArtifactCount" | "missingArtifactCount" | "mismatchedArtifactCount">
): GatewayIssueAuditColdHistoryStatus {
  if (
    summary.missingArtifactCount > 0
    || summary.mismatchedArtifactCount > 0
    || summary.orphanArtifactCount > 0
  ) {
    return "degraded";
  }
  if (summary.issueCount > 0 || summary.artifactCount > 0) {
    return "healthy";
  }
  return "idle";
}

function decorateGatewayIssueAuditRunRecord(
  run: GatewayIssueAuditRunRecord
): GatewayIssueAuditRunRecord {
  return {
    ...run,
    artifactId: run.artifactId ?? buildGatewayIssueAuditRunArtifactId(run.runId),
    links: createGatewayIssueAuditRunLinks(run)
  };
}

function decorateGatewayIssueAuditColdHistoryReconcileRecord(
  operation: GatewayIssueAuditColdHistoryReconcileRecord
): GatewayIssueAuditColdHistoryReconcileRecord {
  return {
    ...operation,
    artifactId: operation.artifactId ?? buildGatewayIssueAuditColdHistoryReconcileArtifactId(operation.reconcileId),
    links: createGatewayIssueAuditColdHistoryReconcileLinks({
      reconcileId: operation.reconcileId,
      ...(operation.taskId ? { taskId: operation.taskId } : {})
    })
  };
}

function decorateGatewayIssueAuditSummary(
  summary: GatewayIssueAuditStateSummary
): GatewayIssueAuditStateSummary {
  return {
    ...summary,
    coldHistory: {
      ...summary.coldHistory,
      links: {
        integrity: summary.coldHistory.links?.integrity ?? "/api/admin/issue-audit/cold-history/integrity",
        integrityV1: summary.coldHistory.links?.integrityV1 ?? "/api/v1/admin/issue-audit/cold-history/integrity",
        reconcile: summary.coldHistory.links?.reconcile ?? "/api/admin/issue-audit/cold-history/reconcile",
        reconcileV1: summary.coldHistory.links?.reconcileV1 ?? "/api/v1/admin/issue-audit/cold-history/reconcile",
        reconciles: summary.coldHistory.links?.reconciles ?? "/api/admin/issue-audit/cold-history/reconciles",
        reconcilesV1: summary.coldHistory.links?.reconcilesV1 ?? "/api/v1/admin/issue-audit/cold-history/reconciles",
        reconcileMutations: summary.coldHistory.links?.reconcileMutations ?? "/api/admin/issue-audit/cold-history/reconciles/mutations",
        reconcileMutationsV1: summary.coldHistory.links?.reconcileMutationsV1 ?? "/api/v1/admin/issue-audit/cold-history/reconciles/mutations"
      }
    },
    repairSummary: {
      ...summary.repairSummary,
      links: {
        issues: summary.repairSummary.links?.issues ?? "/api/admin/issues?repaired=true",
        issuesV1: summary.repairSummary.links?.issuesV1 ?? "/api/v1/admin/issues?repaired=true",
        reconciles: summary.repairSummary.links?.reconciles ?? "/api/admin/issue-audit/cold-history/reconciles",
        reconcilesV1: summary.repairSummary.links?.reconcilesV1 ?? "/api/v1/admin/issue-audit/cold-history/reconciles",
        reconcileMutations: summary.repairSummary.links?.reconcileMutations ?? "/api/admin/issue-audit/cold-history/reconciles/mutations",
        reconcileMutationsV1: summary.repairSummary.links?.reconcileMutationsV1 ?? "/api/v1/admin/issue-audit/cold-history/reconciles/mutations",
        ...(summary.repairSummary.links?.lastIssue ? { lastIssue: summary.repairSummary.links.lastIssue } : {}),
        ...(summary.repairSummary.links?.lastReconcile ? { lastReconcile: summary.repairSummary.links.lastReconcile } : {}),
        ...(summary.repairSummary.links?.lastReconcileArtifact ? { lastReconcileArtifact: summary.repairSummary.links.lastReconcileArtifact } : {})
      }
    },
    repairCoverage: {
      ...summary.repairCoverage,
      links: {
        durableIssues: summary.repairCoverage.links?.durableIssues ?? "/api/admin/issues?repairCoverage=durable",
        durableIssuesV1: summary.repairCoverage.links?.durableIssuesV1 ?? "/api/v1/admin/issues?repairCoverage=durable",
        healthyIssues: summary.repairCoverage.links?.healthyIssues ?? "/api/admin/issues?repairCoverageHealth=healthy",
        healthyIssuesV1: summary.repairCoverage.links?.healthyIssuesV1 ?? "/api/v1/admin/issues?repairCoverageHealth=healthy",
        degradedIssues: summary.repairCoverage.links?.degradedIssues ?? "/api/admin/issues?repairCoverageHealth=degraded",
        degradedIssuesV1: summary.repairCoverage.links?.degradedIssuesV1 ?? "/api/v1/admin/issues?repairCoverageHealth=degraded",
        criticalIssues: summary.repairCoverage.links?.criticalIssues ?? "/api/admin/issues?repairCoverageHealth=critical",
        criticalIssuesV1: summary.repairCoverage.links?.criticalIssuesV1 ?? "/api/v1/admin/issues?repairCoverageHealth=critical",
        backfillPendingIssues: summary.repairCoverage.links?.backfillPendingIssues ?? "/api/admin/issues?repairCoverage=backfill_pending",
        backfillPendingIssuesV1: summary.repairCoverage.links?.backfillPendingIssuesV1 ?? "/api/v1/admin/issues?repairCoverage=backfill_pending",
        backfillPendingFromColdHistoryArtifactIssues: summary.repairCoverage.links?.backfillPendingFromColdHistoryArtifactIssues ?? "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=cold_history_artifact",
        backfillPendingFromColdHistoryArtifactIssuesV1: summary.repairCoverage.links?.backfillPendingFromColdHistoryArtifactIssuesV1 ?? "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=cold_history_artifact",
        backfillPendingFromIssueDossierIssues: summary.repairCoverage.links?.backfillPendingFromIssueDossierIssues ?? "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier",
        backfillPendingFromIssueDossierIssuesV1: summary.repairCoverage.links?.backfillPendingFromIssueDossierIssuesV1 ?? "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier",
        backfillPendingFromReconcileLedgerIssues: summary.repairCoverage.links?.backfillPendingFromReconcileLedgerIssues ?? "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=reconcile_ledger",
        backfillPendingFromReconcileLedgerIssuesV1: summary.repairCoverage.links?.backfillPendingFromReconcileLedgerIssuesV1 ?? "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=reconcile_ledger",
        absentIssues: summary.repairCoverage.links?.absentIssues ?? "/api/admin/issues?repairCoverage=absent",
        absentIssuesV1: summary.repairCoverage.links?.absentIssuesV1 ?? "/api/v1/admin/issues?repairCoverage=absent"
      }
    },
    artifactSourceInventory: summary.artifactSourceInventory,
    ...(summary.lastRunId
      ? {
          lastRunArtifactId: summary.lastRunArtifactId ?? buildGatewayIssueAuditRunArtifactId(summary.lastRunId),
          lastRunLinks: createGatewayIssueAuditRunLinks({
            runId: summary.lastRunId,
            ...(summary.lastRequestedTaskId ? { requestedTaskId: summary.lastRequestedTaskId } : {})
          })
        }
      : {}),
    ...(summary.lastReconcileId
      ? {
          lastReconcileArtifactId: summary.lastReconcileArtifactId ?? buildGatewayIssueAuditColdHistoryReconcileArtifactId(summary.lastReconcileId),
          lastReconcileLinks: createGatewayIssueAuditColdHistoryReconcileLinks({
            reconcileId: summary.lastReconcileId,
            ...(summary.lastReconcileTaskId ? { taskId: summary.lastReconcileTaskId } : {})
          })
        }
      : {}),
    ...(summary.lastAppliedReconcileId
      ? {
          lastAppliedReconcileArtifactId: summary.lastAppliedReconcileArtifactId ?? buildGatewayIssueAuditColdHistoryReconcileArtifactId(summary.lastAppliedReconcileId),
          lastAppliedReconcileLinks: createGatewayIssueAuditColdHistoryReconcileLinks({
            reconcileId: summary.lastAppliedReconcileId,
            ...(summary.lastAppliedReconcileTaskId ? { taskId: summary.lastAppliedReconcileTaskId } : {})
          })
        }
      : {})
  };
}

function createEmptyGatewayIssueAuditColdHistoryStateSummary(): GatewayIssueAuditColdHistoryStateSummary {
  return {
    status: "idle",
    issueCount: 0,
    artifactCount: 0,
    orphanArtifactCount: 0,
    missingArtifactCount: 0,
    mismatchedArtifactCount: 0,
    archivedSegmentCount: 0,
    archivedEntryCount: 0,
    sampleIssues: [],
    sampleArtifacts: []
  };
}

function createEmptyGatewayIssueAuditRepairFleetSummary(): GatewayIssueAuditRepairFleetSummary {
  return {
    issueCount: 0,
    repairCount: 0,
    applyCount: 0,
    dryRunCount: 0,
    links: {
      issues: "/api/admin/issues?repaired=true",
      issuesV1: "/api/v1/admin/issues?repaired=true",
      reconciles: "/api/admin/issue-audit/cold-history/reconciles",
      reconcilesV1: "/api/v1/admin/issue-audit/cold-history/reconciles",
      reconcileMutations: "/api/admin/issue-audit/cold-history/reconciles/mutations",
      reconcileMutationsV1: "/api/v1/admin/issue-audit/cold-history/reconciles/mutations"
    }
  };
}

function createEmptyGatewayIssueAuditArtifactSourceInventorySummary(): GatewayIssueAuditArtifactSourceInventorySummary {
  return {
    status: "idle",
    artifactBackedCount: 0,
    ledgerRecordCount: 0,
    taskShadowRecordCount: 0,
    missingLedgerCount: 0,
    missingTaskShadowCount: 0,
    reconciledLedgerCount: 0,
    reconciledTaskShadowCount: 0
  };
}

function createEmptyGatewayIssueAuditRepairCoverageFleetSummary(): GatewayIssueAuditRepairCoverageFleetSummary {
  return {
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
    preservation: {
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
        preservedIssues: "/api/admin/issues?repairCoveragePreserved=true",
        preservedIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true",
        criticalPolicyIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=critical_single_source_pending_repair",
        criticalPolicyIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=critical_single_source_pending_repair",
        degradedPolicyIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair",
        degradedPolicyIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair",
        issueAuditCycleIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle",
        issueAuditCycleIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle",
        sourceLossGuardIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=source_loss_guard",
        sourceLossGuardIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=source_loss_guard",
        artifactIdFallbackIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_id",
        artifactIdFallbackIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_id",
        artifactPayloadFallbackIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_payload",
        artifactPayloadFallbackIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_payload",
        artifactRegistryFallbackIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_registry",
        artifactRegistryFallbackIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_registry",
        taskMetadataShadowFallbackIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=task_metadata_shadow",
        taskMetadataShadowFallbackIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=task_metadata_shadow",
        preservedFromColdHistoryArtifactIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=cold_history_artifact",
        preservedFromColdHistoryArtifactIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=cold_history_artifact",
        preservedFromIssueDossierIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=issue_dossier",
        preservedFromIssueDossierIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=issue_dossier",
        preservedFromReconcileLedgerIssues: "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=reconcile_ledger",
        preservedFromReconcileLedgerIssuesV1: "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=reconcile_ledger"
      }
    },
    links: {
      durableIssues: "/api/admin/issues?repairCoverage=durable",
      durableIssuesV1: "/api/v1/admin/issues?repairCoverage=durable",
      healthyIssues: "/api/admin/issues?repairCoverageHealth=healthy",
      healthyIssuesV1: "/api/v1/admin/issues?repairCoverageHealth=healthy",
      degradedIssues: "/api/admin/issues?repairCoverageHealth=degraded",
      degradedIssuesV1: "/api/v1/admin/issues?repairCoverageHealth=degraded",
      criticalIssues: "/api/admin/issues?repairCoverageHealth=critical",
      criticalIssuesV1: "/api/v1/admin/issues?repairCoverageHealth=critical",
      backfillPendingIssues: "/api/admin/issues?repairCoverage=backfill_pending",
      backfillPendingIssuesV1: "/api/v1/admin/issues?repairCoverage=backfill_pending",
      backfillPendingFromColdHistoryArtifactIssues: "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=cold_history_artifact",
      backfillPendingFromColdHistoryArtifactIssuesV1: "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=cold_history_artifact",
      backfillPendingFromIssueDossierIssues: "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier",
      backfillPendingFromIssueDossierIssuesV1: "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier",
      backfillPendingFromReconcileLedgerIssues: "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=reconcile_ledger",
      backfillPendingFromReconcileLedgerIssuesV1: "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=reconcile_ledger",
      absentIssues: "/api/admin/issues?repairCoverage=absent",
      absentIssuesV1: "/api/v1/admin/issues?repairCoverage=absent"
    }
  };
}

function readGatewayIssueAuditColdHistoryStateSummaryValue(
  value: unknown
): GatewayIssueAuditColdHistoryStateSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const coldHistoryLinks = isObject(value.links)
    ? value.links
    : undefined;
  const issueCount = normalizeCount(value.issueCount) ?? 0;
  const artifactCount = normalizeCount(value.artifactCount) ?? 0;
  const orphanArtifactCount = normalizeCount(value.orphanArtifactCount) ?? 0;
  const missingArtifactCount = normalizeCount(value.missingArtifactCount) ?? 0;
  const mismatchedArtifactCount = normalizeCount(value.mismatchedArtifactCount) ?? 0;
  const archivedSegmentCount = normalizeCount(value.archivedSegmentCount) ?? 0;
  const archivedEntryCount = normalizeCount(value.archivedEntryCount) ?? 0;
  const sampleIssues = Array.isArray(value.sampleIssues)
    ? value.sampleIssues.flatMap((entry): GatewayIssueAuditColdHistoryIssueSample[] => {
        if (!isObject(entry)) {
          return [];
        }

        const issueId = normalizeString(entry.issueId);
        const taskId = normalizeString(entry.taskId);
        const code = normalizeString(entry.code);
        const archivedSegmentCount = normalizeCount(entry.archivedSegmentCount);
        const archivedEntryCount = normalizeCount(entry.archivedEntryCount);
        const links = isObject(entry.links)
          ? {
              issue: normalizeString(entry.links.issue),
              coldHistoryQuery: normalizeString(entry.links.coldHistoryQuery),
              coldHistoryArtifact: normalizeString(entry.links.coldHistoryArtifact)
            }
          : undefined;
        if (
          !issueId
          || !taskId
          || !code
          || (entry.reason !== "missing_artifact" && entry.reason !== "mismatched_artifact")
          || archivedSegmentCount === undefined
          || archivedEntryCount === undefined
          || !links?.issue
          || !links.coldHistoryQuery
          || !links.coldHistoryArtifact
        ) {
          return [];
        }

        return [{
          issueId,
          taskId,
          code,
          reason: entry.reason,
          archivedSegmentCount,
          archivedEntryCount,
          links: {
            issue: links.issue,
            coldHistoryQuery: links.coldHistoryQuery,
            coldHistoryArtifact: links.coldHistoryArtifact
          }
        }];
      })
    : [];
  const sampleArtifacts = Array.isArray(value.sampleArtifacts)
    ? value.sampleArtifacts.flatMap((entry): GatewayIssueAuditColdHistoryArtifactSample[] => {
        if (!isObject(entry)) {
          return [];
        }

        const artifactId = normalizeString(entry.artifactId);
        const links = isObject(entry.links)
          ? {
              artifact: normalizeString(entry.links.artifact),
              issue: normalizeString(entry.links.issue),
              coldHistoryQuery: normalizeString(entry.links.coldHistoryQuery)
            }
          : undefined;
        if (!artifactId || entry.reason !== "orphan_artifact" || !links?.artifact) {
          return [];
        }

        return [{
          artifactId,
          reason: "orphan_artifact",
          ...(normalizeString(entry.taskId) ? { taskId: normalizeString(entry.taskId)! } : {}),
          ...(normalizeString(entry.issueId) ? { issueId: normalizeString(entry.issueId)! } : {}),
          ...(normalizeString(entry.issueCode) ? { issueCode: normalizeString(entry.issueCode)! } : {}),
          ...(normalizeString(entry.updatedAt) ? { updatedAt: normalizeString(entry.updatedAt)! } : {}),
          links: {
            artifact: links.artifact,
            ...(links.issue ? { issue: links.issue } : {}),
            ...(links.coldHistoryQuery ? { coldHistoryQuery: links.coldHistoryQuery } : {})
          }
        }];
      })
    : [];

  return {
    status: value.status === "idle" || value.status === "healthy" || value.status === "degraded"
      ? value.status
      : resolveGatewayIssueAuditColdHistoryStatus({
          issueCount,
          artifactCount,
          orphanArtifactCount,
          missingArtifactCount,
          mismatchedArtifactCount
        }),
    issueCount,
    artifactCount,
    orphanArtifactCount,
    missingArtifactCount,
    mismatchedArtifactCount,
    archivedSegmentCount,
    archivedEntryCount,
    ...(normalizeString(value.lastArtifactUpdatedAt)
      ? { lastArtifactUpdatedAt: normalizeString(value.lastArtifactUpdatedAt)! }
      : {}),
    sampleIssues,
    sampleArtifacts,
    ...(coldHistoryLinks
      ? {
          links: {
            ...(normalizeString(coldHistoryLinks.integrity) ? { integrity: normalizeString(coldHistoryLinks.integrity)! } : {}),
            ...(normalizeString(coldHistoryLinks.integrityV1) ? { integrityV1: normalizeString(coldHistoryLinks.integrityV1)! } : {}),
            ...(normalizeString(coldHistoryLinks.reconcile) ? { reconcile: normalizeString(coldHistoryLinks.reconcile)! } : {}),
            ...(normalizeString(coldHistoryLinks.reconcileV1) ? { reconcileV1: normalizeString(coldHistoryLinks.reconcileV1)! } : {}),
            ...(normalizeString(coldHistoryLinks.reconciles) ? { reconciles: normalizeString(coldHistoryLinks.reconciles)! } : {}),
            ...(normalizeString(coldHistoryLinks.reconcilesV1) ? { reconcilesV1: normalizeString(coldHistoryLinks.reconcilesV1)! } : {}),
            ...(normalizeString(coldHistoryLinks.reconcileMutations) ? { reconcileMutations: normalizeString(coldHistoryLinks.reconcileMutations)! } : {}),
            ...(normalizeString(coldHistoryLinks.reconcileMutationsV1) ? { reconcileMutationsV1: normalizeString(coldHistoryLinks.reconcileMutationsV1)! } : {})
          }
        }
      : {})
  };
}

function readGatewayIssueAuditRepairFleetSummaryValue(
  value: unknown
): GatewayIssueAuditRepairFleetSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const issueCount = normalizeCount(value.issueCount);
  const repairCount = normalizeCount(value.repairCount);
  const applyCount = normalizeCount(value.applyCount);
  const dryRunCount = normalizeCount(value.dryRunCount);
  const links = isObject(value.links)
    ? {
        issues: normalizeString(value.links.issues) ?? "/api/admin/issues?repaired=true",
        issuesV1: normalizeString(value.links.issuesV1) ?? "/api/v1/admin/issues?repaired=true",
        reconciles: normalizeString(value.links.reconciles) ?? "/api/admin/issue-audit/cold-history/reconciles",
        reconcilesV1: normalizeString(value.links.reconcilesV1) ?? "/api/v1/admin/issue-audit/cold-history/reconciles",
        reconcileMutations: normalizeString(value.links.reconcileMutations) ?? "/api/admin/issue-audit/cold-history/reconciles/mutations",
        reconcileMutationsV1: normalizeString(value.links.reconcileMutationsV1) ?? "/api/v1/admin/issue-audit/cold-history/reconciles/mutations",
        ...(normalizeString(value.links.lastIssue) ? { lastIssue: normalizeString(value.links.lastIssue)! } : {}),
        ...(normalizeString(value.links.lastReconcile) ? { lastReconcile: normalizeString(value.links.lastReconcile)! } : {}),
        ...(normalizeString(value.links.lastReconcileArtifact) ? { lastReconcileArtifact: normalizeString(value.links.lastReconcileArtifact)! } : {})
      }
    : createEmptyGatewayIssueAuditRepairFleetSummary().links;

  if (
    issueCount === undefined
    || repairCount === undefined
    || applyCount === undefined
    || dryRunCount === undefined
  ) {
    return undefined;
  }

  return {
    issueCount,
    repairCount,
    applyCount,
    dryRunCount,
    ...(normalizeString(value.lastIssueId) ? { lastIssueId: normalizeString(value.lastIssueId)! } : {}),
    ...(normalizeString(value.lastReconcileId) ? { lastReconcileId: normalizeString(value.lastReconcileId)! } : {}),
    ...(normalizeString(value.lastReconcileArtifactId) ? { lastReconcileArtifactId: normalizeString(value.lastReconcileArtifactId)! } : {}),
    ...(normalizeColdHistoryReason(value.lastReason) ? { lastReason: normalizeColdHistoryReason(value.lastReason)! } : {}),
    ...(normalizeString(value.lastReconciledAt) ? { lastReconciledAt: normalizeString(value.lastReconciledAt)! } : {}),
    links
  };
}

function readGatewayIssueAuditRepairCoverageSampleValue(
  value: unknown
): GatewayIssueAuditRepairCoverageSample | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const issueId = normalizeString(value.issueId);
  const taskId = normalizeString(value.taskId);
  const code = normalizeString(value.code);
  const health = value.health === "idle" || value.health === "healthy" || value.health === "degraded" || value.health === "critical"
    ? value.health
    : undefined;
  const currentlyDetected = normalizeBoolean(value.currentlyDetected);
  const triageStatus = value.triageStatus === "open" || value.triageStatus === "acknowledged" || value.triageStatus === "resolved"
    ? value.triageStatus
    : undefined;
  const links = isObject(value.links)
    ? {
        issue: normalizeString(value.links.issue),
        task: normalizeString(value.links.task),
        dossierArtifact: normalizeString(value.links.dossierArtifact),
        coldHistoryArtifact: normalizeString(value.links.coldHistoryArtifact),
        reconciles: normalizeString(value.links.reconciles),
        reconcilesV1: normalizeString(value.links.reconcilesV1)
      }
    : undefined;
  const sources = Array.isArray(value.sources)
    ? value.sources.flatMap((entry): GatewayIssueAuditRepairCoverageSource[] => {
        const source = normalizeRepairCoverageSource(entry);
        return source ? [source] : [];
      })
    : [];
  const preservation = readGatewayIssueAuditRepairCoveragePreservationValue(value.preservation);

  if (!issueId || !taskId || !code || !health || currentlyDetected === undefined || !triageStatus || !links?.issue || !links.task) {
    return undefined;
  }

  return {
    issueId,
    taskId,
    code,
    health,
    currentlyDetected,
    triageStatus,
    sources,
    ...(preservation ? { preservation } : {}),
    links: {
      issue: links.issue,
      task: links.task,
      ...(links.dossierArtifact ? { dossierArtifact: links.dossierArtifact } : {}),
      ...(links.coldHistoryArtifact ? { coldHistoryArtifact: links.coldHistoryArtifact } : {}),
      ...(links.reconciles ? { reconciles: links.reconciles } : {}),
      ...(links.reconcilesV1 ? { reconcilesV1: links.reconcilesV1 } : {})
    }
  };
}

function readGatewayIssueAuditRepairCoveragePreservationSummaryValue(
  value: unknown
): GatewayIssueAuditRepairCoveragePreservationSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const runCount = normalizeCount(value.runCount) ?? 0;
  const hydratedIssueCount = normalizeCount(value.hydratedIssueCount) ?? 0;
  const lastCriticalIssueCount = normalizeCount(value.lastCriticalIssueCount) ?? 0;
  const lastDegradedIssueCount = normalizeCount(value.lastDegradedIssueCount) ?? 0;
  const lastHydratedIssueCount = normalizeCount(value.lastHydratedIssueCount) ?? 0;
  const sampleLimit = normalizeCount(value.sampleLimit) ?? 5;
  const lastHydratedSamples = Array.isArray(value.lastHydratedSamples)
    ? value.lastHydratedSamples.flatMap((entry) => {
        const sample = readGatewayIssueAuditRepairCoverageSampleValue(entry);
        return sample ? [sample] : [];
      })
    : [];
  const policyCounts = isObject(value.policyCounts)
    ? {
        criticalSingleSourceCount: normalizeCount(value.policyCounts.criticalSingleSourceCount) ?? 0,
        degradedMultiSourceCount: normalizeCount(value.policyCounts.degradedMultiSourceCount) ?? 0
      }
    : createEmptyGatewayIssueAuditRepairCoverageFleetSummary().preservation.policyCounts;
  const triggerCounts = isObject(value.triggerCounts)
    ? {
        issueAuditCycleCount: normalizeCount(value.triggerCounts.issueAuditCycleCount) ?? 0,
        sourceLossGuardCount: normalizeCount(value.triggerCounts.sourceLossGuardCount) ?? 0
      }
    : createEmptyGatewayIssueAuditRepairCoverageFleetSummary().preservation.triggerCounts;
  const fallbackCounts = isObject(value.fallbackCounts)
    ? {
        artifactIdCount: normalizeCount(value.fallbackCounts.artifactIdCount) ?? 0,
        artifactPayloadCount: normalizeCount(value.fallbackCounts.artifactPayloadCount) ?? 0,
        artifactRegistryCount: normalizeCount(value.fallbackCounts.artifactRegistryCount) ?? 0,
        taskMetadataShadowCount: normalizeCount(value.fallbackCounts.taskMetadataShadowCount) ?? 0
      }
    : createEmptyGatewayIssueAuditRepairCoverageFleetSummary().preservation.fallbackCounts;
  const sourceCounts = isObject(value.sourceCounts)
    ? {
        coldHistoryArtifactCount: normalizeCount(value.sourceCounts.coldHistoryArtifactCount) ?? 0,
        issueDossierCount: normalizeCount(value.sourceCounts.issueDossierCount) ?? 0,
        reconcileLedgerCount: normalizeCount(value.sourceCounts.reconcileLedgerCount) ?? 0
      }
    : createEmptyGatewayIssueAuditRepairCoverageFleetSummary().preservation.sourceCounts;
  const links = isObject(value.links)
    ? {
        preservedIssues: normalizeString(value.links.preservedIssues) ?? "/api/admin/issues?repairCoveragePreserved=true",
        preservedIssuesV1: normalizeString(value.links.preservedIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true",
        criticalPolicyIssues: normalizeString(value.links.criticalPolicyIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=critical_single_source_pending_repair",
        criticalPolicyIssuesV1: normalizeString(value.links.criticalPolicyIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=critical_single_source_pending_repair",
        degradedPolicyIssues: normalizeString(value.links.degradedPolicyIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair",
        degradedPolicyIssuesV1: normalizeString(value.links.degradedPolicyIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair",
        issueAuditCycleIssues: normalizeString(value.links.issueAuditCycleIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle",
        issueAuditCycleIssuesV1: normalizeString(value.links.issueAuditCycleIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle",
        sourceLossGuardIssues: normalizeString(value.links.sourceLossGuardIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=source_loss_guard",
        sourceLossGuardIssuesV1: normalizeString(value.links.sourceLossGuardIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=source_loss_guard",
        artifactIdFallbackIssues: normalizeString(value.links.artifactIdFallbackIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_id",
        artifactIdFallbackIssuesV1: normalizeString(value.links.artifactIdFallbackIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_id",
        artifactPayloadFallbackIssues: normalizeString(value.links.artifactPayloadFallbackIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_payload",
        artifactPayloadFallbackIssuesV1: normalizeString(value.links.artifactPayloadFallbackIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_payload",
        artifactRegistryFallbackIssues: normalizeString(value.links.artifactRegistryFallbackIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_registry",
        artifactRegistryFallbackIssuesV1: normalizeString(value.links.artifactRegistryFallbackIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_registry",
        taskMetadataShadowFallbackIssues: normalizeString(value.links.taskMetadataShadowFallbackIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=task_metadata_shadow",
        taskMetadataShadowFallbackIssuesV1: normalizeString(value.links.taskMetadataShadowFallbackIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=task_metadata_shadow",
        preservedFromColdHistoryArtifactIssues: normalizeString(value.links.preservedFromColdHistoryArtifactIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=cold_history_artifact",
        preservedFromColdHistoryArtifactIssuesV1: normalizeString(value.links.preservedFromColdHistoryArtifactIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=cold_history_artifact",
        preservedFromIssueDossierIssues: normalizeString(value.links.preservedFromIssueDossierIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=issue_dossier",
        preservedFromIssueDossierIssuesV1: normalizeString(value.links.preservedFromIssueDossierIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=issue_dossier",
        preservedFromReconcileLedgerIssues: normalizeString(value.links.preservedFromReconcileLedgerIssues) ?? "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=reconcile_ledger",
        preservedFromReconcileLedgerIssuesV1: normalizeString(value.links.preservedFromReconcileLedgerIssuesV1) ?? "/api/v1/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationSource=reconcile_ledger"
      }
    : createEmptyGatewayIssueAuditRepairCoverageFleetSummary().preservation.links;

  return {
    runCount,
    hydratedIssueCount,
    lastCriticalIssueCount,
    lastDegradedIssueCount,
    lastHydratedIssueCount,
    sampleLimit,
    ...(normalizeString(value.lastRunAt) ? { lastRunAt: normalizeString(value.lastRunAt)! } : {}),
    ...(normalizeString(value.lastHydratedAt) ? { lastHydratedAt: normalizeString(value.lastHydratedAt)! } : {}),
    lastHydratedSamples,
    policyCounts,
    triggerCounts,
    fallbackCounts,
    sourceCounts,
    links
  };
}

function readGatewayIssueAuditRepairCoverageFleetSummaryValue(
  value: unknown
): GatewayIssueAuditRepairCoverageFleetSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const issueCount = normalizeCount(value.issueCount);
  const status = value.status === "idle" || value.status === "healthy" || value.status === "degraded" || value.status === "critical"
    ? value.status
    : "idle";
  const durableIssueCount = normalizeCount(value.durableIssueCount);
  const backfillPendingIssueCount = normalizeCount(value.backfillPendingIssueCount);
  const absentIssueCount = normalizeCount(value.absentIssueCount);
  const backfillPendingFromColdHistoryArtifactCount = normalizeCount(value.backfillPendingFromColdHistoryArtifactCount);
  const backfillPendingFromIssueDossierCount = normalizeCount(value.backfillPendingFromIssueDossierCount);
  const backfillPendingFromReconcileLedgerCount = normalizeCount(value.backfillPendingFromReconcileLedgerCount);
  const degradedIssueCount = normalizeCount(value.degradedIssueCount) ?? 0;
  const criticalIssueCount = normalizeCount(value.criticalIssueCount) ?? 0;
  const sampleLimit = normalizeCount(value.sampleLimit) ?? 5;
  const backfillPendingSamples = Array.isArray(value.backfillPendingSamples)
    ? value.backfillPendingSamples.flatMap((entry) => {
        const sample = readGatewayIssueAuditRepairCoverageSampleValue(entry);
        return sample ? [sample] : [];
      })
    : [];
  const degradedSamples = Array.isArray(value.degradedSamples)
    ? value.degradedSamples.flatMap((entry) => {
        const sample = readGatewayIssueAuditRepairCoverageSampleValue(entry);
        return sample ? [sample] : [];
      })
    : [];
  const criticalSamples = Array.isArray(value.criticalSamples)
    ? value.criticalSamples.flatMap((entry) => {
        const sample = readGatewayIssueAuditRepairCoverageSampleValue(entry);
        return sample ? [sample] : [];
      })
    : [];
  const absentSamples = Array.isArray(value.absentSamples)
    ? value.absentSamples.flatMap((entry) => {
        const sample = readGatewayIssueAuditRepairCoverageSampleValue(entry);
        return sample ? [sample] : [];
      })
    : [];
  const preservation = readGatewayIssueAuditRepairCoveragePreservationSummaryValue(value.preservation)
    ?? createEmptyGatewayIssueAuditRepairCoverageFleetSummary().preservation;
  const links = isObject(value.links)
    ? {
        durableIssues: normalizeString(value.links.durableIssues) ?? "/api/admin/issues?repairCoverage=durable",
        durableIssuesV1: normalizeString(value.links.durableIssuesV1) ?? "/api/v1/admin/issues?repairCoverage=durable",
        healthyIssues: normalizeString(value.links.healthyIssues) ?? "/api/admin/issues?repairCoverageHealth=healthy",
        healthyIssuesV1: normalizeString(value.links.healthyIssuesV1) ?? "/api/v1/admin/issues?repairCoverageHealth=healthy",
        degradedIssues: normalizeString(value.links.degradedIssues) ?? "/api/admin/issues?repairCoverageHealth=degraded",
        degradedIssuesV1: normalizeString(value.links.degradedIssuesV1) ?? "/api/v1/admin/issues?repairCoverageHealth=degraded",
        criticalIssues: normalizeString(value.links.criticalIssues) ?? "/api/admin/issues?repairCoverageHealth=critical",
        criticalIssuesV1: normalizeString(value.links.criticalIssuesV1) ?? "/api/v1/admin/issues?repairCoverageHealth=critical",
        backfillPendingIssues: normalizeString(value.links.backfillPendingIssues) ?? "/api/admin/issues?repairCoverage=backfill_pending",
        backfillPendingIssuesV1: normalizeString(value.links.backfillPendingIssuesV1) ?? "/api/v1/admin/issues?repairCoverage=backfill_pending",
        backfillPendingFromColdHistoryArtifactIssues: normalizeString(value.links.backfillPendingFromColdHistoryArtifactIssues) ?? "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=cold_history_artifact",
        backfillPendingFromColdHistoryArtifactIssuesV1: normalizeString(value.links.backfillPendingFromColdHistoryArtifactIssuesV1) ?? "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=cold_history_artifact",
        backfillPendingFromIssueDossierIssues: normalizeString(value.links.backfillPendingFromIssueDossierIssues) ?? "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier",
        backfillPendingFromIssueDossierIssuesV1: normalizeString(value.links.backfillPendingFromIssueDossierIssuesV1) ?? "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier",
        backfillPendingFromReconcileLedgerIssues: normalizeString(value.links.backfillPendingFromReconcileLedgerIssues) ?? "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=reconcile_ledger",
        backfillPendingFromReconcileLedgerIssuesV1: normalizeString(value.links.backfillPendingFromReconcileLedgerIssuesV1) ?? "/api/v1/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=reconcile_ledger",
        absentIssues: normalizeString(value.links.absentIssues) ?? "/api/admin/issues?repairCoverage=absent",
        absentIssuesV1: normalizeString(value.links.absentIssuesV1) ?? "/api/v1/admin/issues?repairCoverage=absent"
      }
    : createEmptyGatewayIssueAuditRepairCoverageFleetSummary().links;

  if (
    issueCount === undefined
    || durableIssueCount === undefined
    || backfillPendingIssueCount === undefined
    || absentIssueCount === undefined
    || backfillPendingFromColdHistoryArtifactCount === undefined
    || backfillPendingFromIssueDossierCount === undefined
    || backfillPendingFromReconcileLedgerCount === undefined
  ) {
    return undefined;
  }

  return {
    status,
    issueCount,
    durableIssueCount,
    backfillPendingIssueCount,
    absentIssueCount,
    backfillPendingFromColdHistoryArtifactCount,
    backfillPendingFromIssueDossierCount,
    backfillPendingFromReconcileLedgerCount,
    degradedIssueCount,
    criticalIssueCount,
    sampleLimit,
    backfillPendingSamples,
    degradedSamples,
    criticalSamples,
    absentSamples,
    preservation,
    links
  };
}

function readGatewayIssueAuditRunRecord(value: unknown): GatewayIssueAuditRunRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const runId = normalizeString(value.runId);
  const startedAt = normalizeString(value.startedAt);
  const completedAt = normalizeString(value.completedAt);
  const scannedTaskCount = normalizeCount(value.scannedTaskCount);
  const updatedTaskCount = normalizeCount(value.updatedTaskCount);
  const currentlyDetectedCount = normalizeCount(value.currentlyDetectedCount);
  const historicalCount = normalizeCount(value.historicalCount);
  if (
    !runId
    || !startedAt
    || !completedAt
    || scannedTaskCount === undefined
    || updatedTaskCount === undefined
    || currentlyDetectedCount === undefined
    || historicalCount === undefined
  ) {
    return undefined;
  }

  return {
    runId,
    trigger: value.trigger === "startup" || value.trigger === "interval" || value.trigger === "write_path" || value.trigger === "manual"
      ? value.trigger
      : "interval",
    scope: value.scope === "task" ? "task" : "all",
    ...(normalizeString(value.requestedTaskId) ? { requestedTaskId: normalizeString(value.requestedTaskId)! } : {}),
    ...(normalizeString(value.reason) ? { reason: normalizeString(value.reason)! } : {}),
    startedAt,
    completedAt,
    durationMs: normalizeCount(value.durationMs) ?? 0,
    scannedTaskCount,
    updatedTaskCount,
    affectedTaskCount: normalizeCount(value.affectedTaskCount) ?? 0,
    scannedIssueCount: normalizeCount(value.scannedIssueCount) ?? 0,
    scannedCurrentlyDetectedCount: normalizeCount(value.scannedCurrentlyDetectedCount) ?? 0,
    scannedHistoricalCount: normalizeCount(value.scannedHistoricalCount) ?? 0,
    introducedIssueCount: normalizeCount(value.introducedIssueCount) ?? 0,
    archivedIssueCount: normalizeCount(value.archivedIssueCount) ?? 0,
    currentlyDetectedCount,
    historicalCount,
    ...(normalizeString(value.artifactId) ? { artifactId: normalizeString(value.artifactId)! } : {}),
    ...(value.artifactRetentionState === "retained" || value.artifactRetentionState === "archived"
      ? { artifactRetentionState: value.artifactRetentionState }
      : {}),
    topIssueCodes: Array.isArray(value.topIssueCodes)
      ? value.topIssueCodes.flatMap((entry) => {
          if (!isObject(entry)) {
            return [];
          }
          const code = normalizeString(entry.code);
          const count = normalizeCount(entry.count);
          return code && count !== undefined
            ? [{
                code,
                count
              }]
            : [];
        })
      : [],
    coldHistory: isObject(value.coldHistory)
      ? (() => {
          const coldHistoryLinks = isObject(value.coldHistory.links)
            ? value.coldHistory.links
            : undefined;
          return {
          affectedIssueCount: normalizeCount(value.coldHistory.affectedIssueCount) ?? 0,
          artifactUpsertCount: normalizeCount(value.coldHistory.artifactUpsertCount) ?? 0,
          archivedSegmentCount: normalizeCount(value.coldHistory.archivedSegmentCount) ?? 0,
          archivedEntryCount: normalizeCount(value.coldHistory.archivedEntryCount) ?? 0,
          integrityStatus: value.coldHistory.integrityStatus === "idle" || value.coldHistory.integrityStatus === "healthy" || value.coldHistory.integrityStatus === "degraded"
            ? value.coldHistory.integrityStatus
            : "idle",
          links: {
            integrity: normalizeString(coldHistoryLinks?.integrity) ?? "/api/admin/issue-audit/cold-history/integrity",
            integrityV1: normalizeString(coldHistoryLinks?.integrityV1) ?? "/api/v1/admin/issue-audit/cold-history/integrity",
            ...(normalizeString(coldHistoryLinks?.requestedTaskIntegrity) ? { requestedTaskIntegrity: normalizeString(coldHistoryLinks?.requestedTaskIntegrity)! } : {}),
            ...(normalizeString(coldHistoryLinks?.requestedTaskIntegrityV1) ? { requestedTaskIntegrityV1: normalizeString(coldHistoryLinks?.requestedTaskIntegrityV1)! } : {})
          }
        };
      })()
      : {
          affectedIssueCount: 0,
          artifactUpsertCount: 0,
          archivedSegmentCount: 0,
          archivedEntryCount: 0,
          integrityStatus: "idle",
          links: {
            integrity: "/api/admin/issue-audit/cold-history/integrity",
            integrityV1: "/api/v1/admin/issue-audit/cold-history/integrity"
          }
        },
    links: createGatewayIssueAuditRunLinks({
      runId,
      ...(normalizeString(value.requestedTaskId) ? { requestedTaskId: normalizeString(value.requestedTaskId)! } : {})
    })
  };
}

function readGatewayIssueAuditSummary(value: unknown): GatewayIssueAuditStateSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const enabled = typeof value.enabled === "boolean" ? value.enabled : undefined;
  const intervalMs = normalizeCount(value.intervalMs);
  const running = typeof value.running === "boolean" ? value.running : undefined;
  const pendingTaskCount = normalizeCount(value.pendingTaskCount);
  const runCount = normalizeCount(value.runCount);
  const lastScannedTaskCount = normalizeCount(value.lastScannedTaskCount);
  const lastUpdatedTaskCount = normalizeCount(value.lastUpdatedTaskCount);
  const currentlyDetectedCount = normalizeCount(value.currentlyDetectedCount);
  const historicalCount = normalizeCount(value.historicalCount);
  const artifactRetentionRuns = normalizeCount(value.artifactRetentionRuns) ?? 20;
  const artifactHistoryRuns = normalizeCount(value.artifactHistoryRuns) ?? Math.max(artifactRetentionRuns, 20);
  const reconcileArtifactRetentionRuns = normalizeCount(value.reconcileArtifactRetentionRuns) ?? artifactRetentionRuns;
  const reconcileArtifactHistoryRuns = normalizeCount(value.reconcileArtifactHistoryRuns) ?? Math.max(reconcileArtifactRetentionRuns, artifactHistoryRuns);
  const reconcileDryRunArtifactRetentionRuns = normalizeCount(value.reconcileDryRunArtifactRetentionRuns) ?? 1;
  const reconcileDryRunArtifactHistoryRuns = normalizeCount(value.reconcileDryRunArtifactHistoryRuns) ?? Math.max(reconcileDryRunArtifactRetentionRuns, 5);
  const provenanceTrailEntries = normalizeCount(value.provenanceTrailEntries) ?? 16;
  const provenanceRollupBuckets = normalizeCount(value.provenanceRollupBuckets) ?? 16;
  const provenanceRollupHistorySegments = normalizeCount(value.provenanceRollupHistorySegments) ?? 16;
  const retainedArtifactCount = normalizeCount(value.retainedArtifactCount) ?? 0;
  const archivedArtifactCount = normalizeCount(value.archivedArtifactCount) ?? 0;
  const prunedArtifactCount = normalizeCount(value.prunedArtifactCount) ?? 0;
  const reconcileCount = normalizeCount(value.reconcileCount) ?? 0;
  const reconcileApplyCount = normalizeCount(value.reconcileApplyCount) ?? 0;
  const reconcileDryRunCount = normalizeCount(value.reconcileDryRunCount) ?? 0;
  const reconcileRetainedArtifactCount = normalizeCount(value.reconcileRetainedArtifactCount) ?? 0;
  const reconcileArchivedArtifactCount = normalizeCount(value.reconcileArchivedArtifactCount) ?? 0;
  const reconcilePrunedArtifactCount = normalizeCount(value.reconcilePrunedArtifactCount) ?? 0;
  const reconcileApplyRetainedArtifactCount = normalizeCount(value.reconcileApplyRetainedArtifactCount) ?? 0;
  const reconcileApplyArchivedArtifactCount = normalizeCount(value.reconcileApplyArchivedArtifactCount) ?? 0;
  const reconcileApplyPrunedArtifactCount = normalizeCount(value.reconcileApplyPrunedArtifactCount) ?? 0;
  const reconcileDryRunRetainedArtifactCount = normalizeCount(value.reconcileDryRunRetainedArtifactCount) ?? 0;
  const reconcileDryRunArchivedArtifactCount = normalizeCount(value.reconcileDryRunArchivedArtifactCount) ?? 0;
  const reconcileDryRunPrunedArtifactCount = normalizeCount(value.reconcileDryRunPrunedArtifactCount) ?? 0;
  const coldHistory = readGatewayIssueAuditColdHistoryStateSummaryValue(value.coldHistory)
    ?? createEmptyGatewayIssueAuditColdHistoryStateSummary();
  const repairSummary = readGatewayIssueAuditRepairFleetSummaryValue(value.repairSummary)
    ?? createEmptyGatewayIssueAuditRepairFleetSummary();
  const repairCoverage = readGatewayIssueAuditRepairCoverageFleetSummaryValue(value.repairCoverage)
    ?? createEmptyGatewayIssueAuditRepairCoverageFleetSummary();
  const artifactSourceInventory = readGatewayIssueAuditArtifactSourceInventorySummary(value.artifactSourceInventory)
    ?? createEmptyGatewayIssueAuditArtifactSourceInventorySummary();
  if (
    enabled === undefined
    || intervalMs === undefined
    || running === undefined
    || pendingTaskCount === undefined
    || runCount === undefined
    || lastScannedTaskCount === undefined
    || lastUpdatedTaskCount === undefined
    || currentlyDetectedCount === undefined
    || historicalCount === undefined
  ) {
    return undefined;
  }

  return {
    enabled,
    intervalMs,
    running,
    pendingTaskCount,
    runCount,
    lastScannedTaskCount,
    lastUpdatedTaskCount,
    currentlyDetectedCount,
    historicalCount,
    artifactRetentionRuns,
    artifactHistoryRuns,
    reconcileArtifactRetentionRuns,
    reconcileArtifactHistoryRuns,
    reconcileDryRunArtifactRetentionRuns,
    reconcileDryRunArtifactHistoryRuns,
    provenanceTrailEntries,
    provenanceRollupBuckets,
    provenanceRollupHistorySegments,
    retainedArtifactCount,
    archivedArtifactCount,
    prunedArtifactCount,
    reconcileCount,
    reconcileApplyCount,
    reconcileDryRunCount,
    reconcileRetainedArtifactCount,
    reconcileArchivedArtifactCount,
    reconcilePrunedArtifactCount,
    reconcileApplyRetainedArtifactCount,
    reconcileApplyArchivedArtifactCount,
    reconcileApplyPrunedArtifactCount,
    reconcileDryRunRetainedArtifactCount,
    reconcileDryRunArchivedArtifactCount,
    reconcileDryRunPrunedArtifactCount,
    coldHistory,
    repairSummary,
    repairCoverage,
    artifactSourceInventory,
    ...(normalizeString(value.lastRunStartedAt) ? { lastRunStartedAt: normalizeString(value.lastRunStartedAt)! } : {}),
    ...(normalizeString(value.lastRunCompletedAt) ? { lastRunCompletedAt: normalizeString(value.lastRunCompletedAt)! } : {}),
    ...(normalizeString(value.lastRunId) ? { lastRunId: normalizeString(value.lastRunId)! } : {}),
    ...(value.lastRunTrigger === "startup" || value.lastRunTrigger === "interval" || value.lastRunTrigger === "write_path" || value.lastRunTrigger === "manual"
      ? { lastRunTrigger: value.lastRunTrigger }
      : {}),
    ...(value.lastRunScope === "task" || value.lastRunScope === "all"
      ? { lastRunScope: value.lastRunScope }
      : {}),
    ...(normalizeCount(value.lastRunDurationMs) !== undefined
      ? { lastRunDurationMs: normalizeCount(value.lastRunDurationMs)! }
      : {}),
    ...(normalizeCount(value.lastIntroducedIssueCount) !== undefined
      ? { lastIntroducedIssueCount: normalizeCount(value.lastIntroducedIssueCount)! }
      : {}),
    ...(normalizeCount(value.lastArchivedIssueCount) !== undefined
      ? { lastArchivedIssueCount: normalizeCount(value.lastArchivedIssueCount)! }
      : {}),
    ...(normalizeCount(value.lastPrunedArtifactCount) !== undefined
      ? { lastPrunedArtifactCount: normalizeCount(value.lastPrunedArtifactCount)! }
      : {}),
    ...(normalizeString(value.lastRequestedTaskId) ? { lastRequestedTaskId: normalizeString(value.lastRequestedTaskId)! } : {}),
    ...(normalizeString(value.lastRunArtifactId) ? { lastRunArtifactId: normalizeString(value.lastRunArtifactId)! } : {}),
    ...(isObject(value.lastRunLinks) && normalizeString(value.lastRunLinks.self) && normalizeString(value.lastRunLinks.artifact)
      ? {
          lastRunLinks: {
            self: normalizeString(value.lastRunLinks.self)!,
            artifact: normalizeString(value.lastRunLinks.artifact)!,
            coldHistoryIntegrity: normalizeString(value.lastRunLinks.coldHistoryIntegrity) ?? "/api/admin/issue-audit/cold-history/integrity",
            coldHistoryIntegrityV1: normalizeString(value.lastRunLinks.coldHistoryIntegrityV1) ?? "/api/v1/admin/issue-audit/cold-history/integrity",
            ...(normalizeString(value.lastRunLinks.requestedTask) ? { requestedTask: normalizeString(value.lastRunLinks.requestedTask)! } : {}),
            ...(normalizeString(value.lastRunLinks.requestedTaskDebug) ? { requestedTaskDebug: normalizeString(value.lastRunLinks.requestedTaskDebug)! } : {}),
            ...(normalizeString(value.lastRunLinks.requestedTaskColdHistoryIntegrity) ? { requestedTaskColdHistoryIntegrity: normalizeString(value.lastRunLinks.requestedTaskColdHistoryIntegrity)! } : {}),
            ...(normalizeString(value.lastRunLinks.requestedTaskColdHistoryIntegrityV1) ? { requestedTaskColdHistoryIntegrityV1: normalizeString(value.lastRunLinks.requestedTaskColdHistoryIntegrityV1)! } : {})
          }
        }
      : {}),
    ...(normalizeString(value.lastReconcileStartedAt) ? { lastReconcileStartedAt: normalizeString(value.lastReconcileStartedAt)! } : {}),
    ...(normalizeString(value.lastReconcileCompletedAt) ? { lastReconcileCompletedAt: normalizeString(value.lastReconcileCompletedAt)! } : {}),
    ...(normalizeString(value.lastReconcileId) ? { lastReconcileId: normalizeString(value.lastReconcileId)! } : {}),
    ...(normalizeString(value.lastReconcileTaskId) ? { lastReconcileTaskId: normalizeString(value.lastReconcileTaskId)! } : {}),
    ...(normalizeBoolean(value.lastReconcileDryRun) !== undefined ? { lastReconcileDryRun: normalizeBoolean(value.lastReconcileDryRun)! } : {}),
    ...(normalizeCount(value.lastReconcileDurationMs) !== undefined ? { lastReconcileDurationMs: normalizeCount(value.lastReconcileDurationMs)! } : {}),
    ...(normalizeCount(value.lastReconcileMutationCount) !== undefined ? { lastReconcileMutationCount: normalizeCount(value.lastReconcileMutationCount)! } : {}),
    ...(normalizeCount(value.lastReconcileRebuiltIssueArtifacts) !== undefined ? { lastReconcileRebuiltIssueArtifacts: normalizeCount(value.lastReconcileRebuiltIssueArtifacts)! } : {}),
    ...(normalizeCount(value.lastReconcileDeletedOrphanArtifacts) !== undefined ? { lastReconcileDeletedOrphanArtifacts: normalizeCount(value.lastReconcileDeletedOrphanArtifacts)! } : {}),
    ...(normalizeString(value.lastReconcileArtifactId) ? { lastReconcileArtifactId: normalizeString(value.lastReconcileArtifactId)! } : {}),
    ...(isObject(value.lastReconcileLinks) && normalizeString(value.lastReconcileLinks.self) && normalizeString(value.lastReconcileLinks.artifact)
      ? {
          lastReconcileLinks: {
            self: normalizeString(value.lastReconcileLinks.self)!,
            artifact: normalizeString(value.lastReconcileLinks.artifact)!,
            list: normalizeString(value.lastReconcileLinks.list) ?? "/api/admin/issue-audit/cold-history/reconciles",
            listV1: normalizeString(value.lastReconcileLinks.listV1) ?? "/api/v1/admin/issue-audit/cold-history/reconciles",
            integrity: normalizeString(value.lastReconcileLinks.integrity) ?? "/api/admin/issue-audit/cold-history/integrity",
            integrityV1: normalizeString(value.lastReconcileLinks.integrityV1) ?? "/api/v1/admin/issue-audit/cold-history/integrity",
            ...(normalizeString(value.lastReconcileLinks.requestedTaskIntegrity) ? { requestedTaskIntegrity: normalizeString(value.lastReconcileLinks.requestedTaskIntegrity)! } : {}),
            ...(normalizeString(value.lastReconcileLinks.requestedTaskIntegrityV1) ? { requestedTaskIntegrityV1: normalizeString(value.lastReconcileLinks.requestedTaskIntegrityV1)! } : {})
          }
        }
      : {}),
    ...(normalizeString(value.lastAppliedReconcileCompletedAt) ? { lastAppliedReconcileCompletedAt: normalizeString(value.lastAppliedReconcileCompletedAt)! } : {}),
    ...(normalizeString(value.lastAppliedReconcileId) ? { lastAppliedReconcileId: normalizeString(value.lastAppliedReconcileId)! } : {}),
    ...(normalizeString(value.lastAppliedReconcileTaskId) ? { lastAppliedReconcileTaskId: normalizeString(value.lastAppliedReconcileTaskId)! } : {}),
    ...(normalizeCount(value.lastAppliedReconcileDurationMs) !== undefined ? { lastAppliedReconcileDurationMs: normalizeCount(value.lastAppliedReconcileDurationMs)! } : {}),
    ...(normalizeCount(value.lastAppliedReconcileMutationCount) !== undefined ? { lastAppliedReconcileMutationCount: normalizeCount(value.lastAppliedReconcileMutationCount)! } : {}),
    ...(normalizeCount(value.lastAppliedReconcileRebuiltIssueArtifacts) !== undefined ? { lastAppliedReconcileRebuiltIssueArtifacts: normalizeCount(value.lastAppliedReconcileRebuiltIssueArtifacts)! } : {}),
    ...(normalizeCount(value.lastAppliedReconcileDeletedOrphanArtifacts) !== undefined ? { lastAppliedReconcileDeletedOrphanArtifacts: normalizeCount(value.lastAppliedReconcileDeletedOrphanArtifacts)! } : {}),
    ...(normalizeString(value.lastAppliedReconcileArtifactId) ? { lastAppliedReconcileArtifactId: normalizeString(value.lastAppliedReconcileArtifactId)! } : {}),
    ...(isObject(value.lastAppliedReconcileLinks) && normalizeString(value.lastAppliedReconcileLinks.self) && normalizeString(value.lastAppliedReconcileLinks.artifact)
      ? {
          lastAppliedReconcileLinks: {
            self: normalizeString(value.lastAppliedReconcileLinks.self)!,
            artifact: normalizeString(value.lastAppliedReconcileLinks.artifact)!,
            list: normalizeString(value.lastAppliedReconcileLinks.list) ?? "/api/admin/issue-audit/cold-history/reconciles",
            listV1: normalizeString(value.lastAppliedReconcileLinks.listV1) ?? "/api/v1/admin/issue-audit/cold-history/reconciles",
            integrity: normalizeString(value.lastAppliedReconcileLinks.integrity) ?? "/api/admin/issue-audit/cold-history/integrity",
            integrityV1: normalizeString(value.lastAppliedReconcileLinks.integrityV1) ?? "/api/v1/admin/issue-audit/cold-history/integrity",
            ...(normalizeString(value.lastAppliedReconcileLinks.requestedTaskIntegrity) ? { requestedTaskIntegrity: normalizeString(value.lastAppliedReconcileLinks.requestedTaskIntegrity)! } : {}),
            ...(normalizeString(value.lastAppliedReconcileLinks.requestedTaskIntegrityV1) ? { requestedTaskIntegrityV1: normalizeString(value.lastAppliedReconcileLinks.requestedTaskIntegrityV1)! } : {})
          }
        }
      : {})
  };
}

function createEmptyIssueSummary(): GatewayIssueSummary {
  return {
    total: 0,
    errorCount: 0,
    warningCount: 0,
    currentlyDetectedCount: 0,
    historicalCount: 0,
    openCount: 0,
    acknowledgedCount: 0,
    resolvedCount: 0,
    actionableCount: 0,
    byCode: []
  };
}

function readGatewayIssueSummary(value: unknown): GatewayIssueSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const total = normalizeCount(value.total);
  const errorCount = normalizeCount(value.errorCount);
  const warningCount = normalizeCount(value.warningCount);
  const currentlyDetectedCount = normalizeCount(value.currentlyDetectedCount);
  const historicalCount = normalizeCount(value.historicalCount);
  const openCount = normalizeCount(value.openCount);
  const acknowledgedCount = normalizeCount(value.acknowledgedCount);
  const resolvedCount = normalizeCount(value.resolvedCount);
  const actionableCount = normalizeCount(value.actionableCount);
  if (
    total === undefined
    || errorCount === undefined
    || warningCount === undefined
    || currentlyDetectedCount === undefined
    || historicalCount === undefined
    || openCount === undefined
    || acknowledgedCount === undefined
    || resolvedCount === undefined
    || actionableCount === undefined
    || !Array.isArray(value.byCode)
  ) {
    return undefined;
  }

  return {
    total,
    errorCount,
    warningCount,
    currentlyDetectedCount,
    historicalCount,
    openCount,
    acknowledgedCount,
    resolvedCount,
    actionableCount,
    byCode: value.byCode.flatMap((entry) => {
      if (!isObject(entry)) {
        return [];
      }
      const code = normalizeString(entry.code);
      const count = normalizeCount(entry.count);
      return code && count !== undefined
        ? [{
            code,
            count
          }]
        : [];
    })
  };
}

function readGatewayIssueAuditTaskRecord(value: unknown): GatewayIssueAuditTaskRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const taskId = normalizeString(value.taskId);
  const sessionId = normalizeString(value.sessionId);
  const taskStatus = value.taskStatus;
  const metadataUpdated = typeof value.metadataUpdated === "boolean" ? value.metadataUpdated : undefined;
  const issueCount = normalizeCount(value.issueCount);
  const currentlyDetectedCount = normalizeCount(value.currentlyDetectedCount);
  const historicalCount = normalizeCount(value.historicalCount);
  if (
    !taskId
    || !sessionId
    || (taskStatus !== "queued" && taskStatus !== "routing" && taskStatus !== "planning" && taskStatus !== "running" && taskStatus !== "waiting_approval" && taskStatus !== "blocked" && taskStatus !== "completed" && taskStatus !== "failed" && taskStatus !== "cancelled")
    || metadataUpdated === undefined
    || issueCount === undefined
    || currentlyDetectedCount === undefined
    || historicalCount === undefined
    || !Array.isArray(value.issueCodes)
  ) {
    return undefined;
  }

  return {
    taskId,
    sessionId,
    ...(normalizeString(value.workspaceId) ? { workspaceId: normalizeString(value.workspaceId)! } : {}),
    taskStatus,
    metadataUpdated,
    issueCount,
    currentlyDetectedCount,
    historicalCount,
    issueCodes: value.issueCodes.flatMap((entry) => normalizeString(entry) ? [normalizeString(entry)!] : []),
    coldHistory: isObject(value.coldHistory)
      ? (() => {
          const coldHistoryLinks = isObject(value.coldHistory.links)
            ? value.coldHistory.links
            : undefined;
          return {
          affectedIssueCount: normalizeCount(value.coldHistory.affectedIssueCount) ?? 0,
          artifactUpsertCount: normalizeCount(value.coldHistory.artifactUpsertCount) ?? 0,
          archivedSegmentCount: normalizeCount(value.coldHistory.archivedSegmentCount) ?? 0,
          archivedEntryCount: normalizeCount(value.coldHistory.archivedEntryCount) ?? 0,
          links: {
            integrity: normalizeString(coldHistoryLinks?.integrity) ?? `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(taskId)}`,
            integrityV1: normalizeString(coldHistoryLinks?.integrityV1) ?? `/api/v1/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(taskId)}`
          }
        };
      })()
      : {
          affectedIssueCount: 0,
          artifactUpsertCount: 0,
          archivedSegmentCount: 0,
          archivedEntryCount: 0,
          links: {
            integrity: `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(taskId)}`,
            integrityV1: `/api/v1/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(taskId)}`
          }
        }
  };
}

function readGatewayIssueAuditChangeRecord(value: unknown): GatewayIssueAuditChangeRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const issueId = normalizeString(value.issueId);
  const code = normalizeString(value.code);
  const severity = normalizeSeverity(value.severity);
  const scope = value.scope;
  const taskId = normalizeString(value.taskId);
  const sessionId = normalizeString(value.sessionId);
  const currentlyDetected = typeof value.currentlyDetected === "boolean" ? value.currentlyDetected : undefined;
  const triageStatus = value.triageStatus;
  if (
    !issueId
    || !code
    || !severity
    || (scope !== "task" && scope !== "execution_run")
    || !taskId
    || !sessionId
    || currentlyDetected === undefined
    || (triageStatus !== "open" && triageStatus !== "acknowledged" && triageStatus !== "resolved")
  ) {
    return undefined;
  }

  return {
    issueId,
    code,
    severity,
    scope,
    taskId,
    ...(normalizeString(value.runId) ? { runId: normalizeString(value.runId)! } : {}),
    sessionId,
    ...(normalizeString(value.workspaceId) ? { workspaceId: normalizeString(value.workspaceId)! } : {}),
    ...(normalizeString(value.principalId) ? { principalId: normalizeString(value.principalId)! } : {}),
    currentlyDetected,
    triageStatus
  };
}

function readGatewayIssueAuditCodeSummary(value: unknown): GatewayIssueAuditCodeSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const code = normalizeString(value.code);
  const count = normalizeCount(value.count);
  const currentlyDetectedCount = normalizeCount(value.currentlyDetectedCount);
  const historicalCount = normalizeCount(value.historicalCount);
  const errorCount = normalizeCount(value.errorCount);
  const warningCount = normalizeCount(value.warningCount);
  const openCount = normalizeCount(value.openCount);
  const acknowledgedCount = normalizeCount(value.acknowledgedCount);
  const resolvedCount = normalizeCount(value.resolvedCount);
  if (
    !code
    || count === undefined
    || currentlyDetectedCount === undefined
    || historicalCount === undefined
    || errorCount === undefined
    || warningCount === undefined
    || openCount === undefined
    || acknowledgedCount === undefined
    || resolvedCount === undefined
  ) {
    return undefined;
  }

  return {
    code,
    count,
    currentlyDetectedCount,
    historicalCount,
    errorCount,
    warningCount,
    openCount,
    acknowledgedCount,
    resolvedCount
  };
}

function readGatewayIssueAuditRunDetail(value: unknown): StoredGatewayIssueAuditRunDetail | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const run = readGatewayIssueAuditRunRecord(value.run);
  const summary = readGatewayIssueSummary(value.summary);
  if (!run || !summary || !Array.isArray(value.tasks) || !isObject(value.changes) || !Array.isArray(value.codes)) {
    return undefined;
  }

  return {
    run,
    summary,
    tasks: value.tasks.flatMap((entry) => {
      const parsed = readGatewayIssueAuditTaskRecord(entry);
      return parsed ? [parsed] : [];
    }),
    changes: {
      introduced: Array.isArray(value.changes.introduced)
        ? value.changes.introduced.flatMap((entry) => {
            const parsed = readGatewayIssueAuditChangeRecord(entry);
            return parsed ? [parsed] : [];
          })
        : [],
      archived: Array.isArray(value.changes.archived)
        ? value.changes.archived.flatMap((entry) => {
            const parsed = readGatewayIssueAuditChangeRecord(entry);
            return parsed ? [parsed] : [];
          })
        : []
    },
    codes: value.codes.flatMap((entry) => {
      const parsed = readGatewayIssueAuditCodeSummary(entry);
      return parsed ? [parsed] : [];
    }),
    ...(isObject(value.artifact) && normalizeString(value.artifact.artifactId) && normalizeString(value.artifact.createdAt)
      ? {
          artifact: {
            artifactId: normalizeString(value.artifact.artifactId)!,
            createdAt: normalizeString(value.artifact.createdAt)!,
            ...(normalizeString(value.artifact.updatedAt) ? { updatedAt: normalizeString(value.artifact.updatedAt)! } : {})
          }
        }
      : {}),
    links: isObject(value.links) && normalizeString(value.links.self) && normalizeString(value.links.artifact)
      ? {
          self: normalizeString(value.links.self)!,
          artifact: normalizeString(value.links.artifact)!,
          coldHistoryIntegrity: normalizeString(value.links.coldHistoryIntegrity) ?? "/api/admin/issue-audit/cold-history/integrity",
          coldHistoryIntegrityV1: normalizeString(value.links.coldHistoryIntegrityV1) ?? "/api/v1/admin/issue-audit/cold-history/integrity",
          ...(normalizeString(value.links.requestedTask) ? { requestedTask: normalizeString(value.links.requestedTask)! } : {}),
          ...(normalizeString(value.links.requestedTaskDebug) ? { requestedTaskDebug: normalizeString(value.links.requestedTaskDebug)! } : {}),
          ...(normalizeString(value.links.requestedTaskColdHistoryIntegrity) ? { requestedTaskColdHistoryIntegrity: normalizeString(value.links.requestedTaskColdHistoryIntegrity)! } : {}),
          ...(normalizeString(value.links.requestedTaskColdHistoryIntegrityV1) ? { requestedTaskColdHistoryIntegrityV1: normalizeString(value.links.requestedTaskColdHistoryIntegrityV1)! } : {})
        }
      : createGatewayIssueAuditRunLinks(run)
  };
}

function readGatewayIssueAuditColdHistoryReconcileStateSnapshot(
  value: unknown
): GatewayIssueAuditColdHistoryReconcileRecord["before"] | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const issueCount = normalizeCount(value.issueCount);
  const artifactCount = normalizeCount(value.artifactCount);
  const orphanArtifactCount = normalizeCount(value.orphanArtifactCount);
  const missingArtifactCount = normalizeCount(value.missingArtifactCount);
  const mismatchedArtifactCount = normalizeCount(value.mismatchedArtifactCount);
  const archivedSegmentCount = normalizeCount(value.archivedSegmentCount);
  const archivedEntryCount = normalizeCount(value.archivedEntryCount);
  if (
    (value.status !== "idle" && value.status !== "healthy" && value.status !== "degraded")
    || issueCount === undefined
    || artifactCount === undefined
    || orphanArtifactCount === undefined
    || missingArtifactCount === undefined
    || mismatchedArtifactCount === undefined
    || archivedSegmentCount === undefined
    || archivedEntryCount === undefined
  ) {
    return undefined;
  }

  return {
    status: value.status,
    issueCount,
    artifactCount,
    orphanArtifactCount,
    missingArtifactCount,
    mismatchedArtifactCount,
    archivedSegmentCount,
    archivedEntryCount
  };
}

function readGatewayIssueAuditColdHistoryReconcileRecord(
  value: unknown
): GatewayIssueAuditColdHistoryReconcileRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const reconcileId = normalizeString(value.reconcileId);
  const startedAt = normalizeString(value.startedAt);
  const completedAt = normalizeString(value.completedAt);
  const durationMs = normalizeCount(value.durationMs);
  const dryRun = normalizeBoolean(value.dryRun);
  const before = readGatewayIssueAuditColdHistoryReconcileStateSnapshot(value.before);
  const after = readGatewayIssueAuditColdHistoryReconcileStateSnapshot(value.after);
  const result = isObject(value.result)
    ? {
        rebuiltIssueArtifacts: normalizeCount(value.result.rebuiltIssueArtifacts),
        deletedOrphanArtifacts: normalizeCount(value.result.deletedOrphanArtifacts),
        mutationCount: normalizeCount(value.result.mutationCount)
      }
    : undefined;
  if (
    !reconcileId
    || !startedAt
    || !completedAt
    || durationMs === undefined
    || dryRun === undefined
    || !before
    || !after
    || result?.rebuiltIssueArtifacts === undefined
    || result.deletedOrphanArtifacts === undefined
    || result.mutationCount === undefined
  ) {
    return undefined;
  }

  return {
    reconcileId,
    startedAt,
    completedAt,
    durationMs,
    ...(normalizeString(value.taskId) ? { taskId: normalizeString(value.taskId)! } : {}),
    dryRun,
    before,
    after,
    result: {
      rebuiltIssueArtifacts: result.rebuiltIssueArtifacts,
      deletedOrphanArtifacts: result.deletedOrphanArtifacts,
      mutationCount: result.mutationCount
    },
    ...(normalizeString(value.artifactId) ? { artifactId: normalizeString(value.artifactId)! } : {}),
    ...(value.artifactRetentionState === "retained" || value.artifactRetentionState === "archived"
      ? { artifactRetentionState: value.artifactRetentionState }
      : {}),
    links: createGatewayIssueAuditColdHistoryReconcileLinks({
      reconcileId,
      ...(normalizeString(value.taskId) ? { taskId: normalizeString(value.taskId)! } : {})
    })
  };
}

function readGatewayIssueAuditColdHistoryReconcileDetail(
  value: unknown
): StoredGatewayIssueAuditColdHistoryReconcileDetail | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const operation = readGatewayIssueAuditColdHistoryReconcileRecord(value.operation);
  const before = readGatewayIssueAuditColdHistoryStateSummaryValue(value.before);
  const after = readGatewayIssueAuditColdHistoryStateSummaryValue(value.after);
  const request = isObject(value.request)
    ? {
        dryRun: normalizeBoolean(value.request.dryRun),
        ...(normalizeString(value.request.taskId) ? { taskId: normalizeString(value.request.taskId)! } : {})
      }
    : undefined;
  const result = isObject(value.result)
    ? {
        rebuiltIssueArtifacts: normalizeCount(value.result.rebuiltIssueArtifacts),
        deletedOrphanArtifacts: normalizeCount(value.result.deletedOrphanArtifacts),
        mutations: Array.isArray(value.result.mutations) ? value.result.mutations : undefined
      }
    : undefined;
  if (
    !operation
    || !before
    || !after
    || request?.dryRun === undefined
    || result?.rebuiltIssueArtifacts === undefined
    || result.deletedOrphanArtifacts === undefined
    || !result.mutations
  ) {
    return undefined;
  }

  return {
    operation,
    request: {
      ...(request.taskId ? { taskId: request.taskId } : {}),
      dryRun: request.dryRun
    },
    before,
    after,
    result: {
      rebuiltIssueArtifacts: result.rebuiltIssueArtifacts,
      deletedOrphanArtifacts: result.deletedOrphanArtifacts,
      mutations: result.mutations
    },
    ...(isObject(value.artifact) && normalizeString(value.artifact.artifactId) && normalizeString(value.artifact.createdAt)
      ? {
          artifact: {
            artifactId: normalizeString(value.artifact.artifactId)!,
            createdAt: normalizeString(value.artifact.createdAt)!,
            ...(normalizeString(value.artifact.updatedAt) ? { updatedAt: normalizeString(value.artifact.updatedAt)! } : {})
          }
        }
      : {}),
    links: createGatewayIssueAuditColdHistoryReconcileLinks({
      reconcileId: operation.reconcileId,
      ...(operation.taskId ? { taskId: operation.taskId } : {})
    })
  };
}

function readStoredGatewayIssueAuditLedger(value: unknown): StoredGatewayIssueAuditLedger | undefined {
  if (!isObject(value) || value.version !== 1) {
    return undefined;
  }

  const summary = readGatewayIssueAuditSummary(value.summary);
  if (!summary || !Array.isArray(value.recentRuns)) {
    return undefined;
  }

  return {
    version: 1,
    summary,
    recentRuns: value.recentRuns.flatMap((entry) => {
      const parsed = readGatewayIssueAuditRunRecord(entry);
      return parsed ? [parsed] : [];
    }),
    ...(isObject(value.runDetails)
      ? {
          runDetails: Object.fromEntries(
            Object.entries(value.runDetails)
              .flatMap(([runId, entry]) => {
                const parsed = readGatewayIssueAuditRunDetail(entry);
                return parsed ? [[runId, parsed] as const] : [];
              })
          )
        }
      : {}),
    ...(Array.isArray(value.recentReconciles)
      ? {
          recentReconciles: value.recentReconciles.flatMap((entry) => {
            const parsed = readGatewayIssueAuditColdHistoryReconcileRecord(entry);
            return parsed ? [parsed] : [];
          })
        }
      : {}),
    ...(isObject(value.reconcileDetails)
      ? {
          reconcileDetails: Object.fromEntries(
            Object.entries(value.reconcileDetails)
              .flatMap(([reconcileId, entry]) => {
                const parsed = readGatewayIssueAuditColdHistoryReconcileDetail(entry);
                return parsed ? [[reconcileId, parsed] as const] : [];
              })
          )
        }
      : {}),
    ...(isObject(value.artifactSources)
      ? {
          artifactSources: Object.fromEntries(
            Object.entries(value.artifactSources)
              .flatMap(([artifactId, entry]) => {
                const parsed = readGatewayIssueAuditArtifactSourceRecordValue(entry);
                return parsed ? [[artifactId, parsed] as const] : [];
              })
          )
        }
      : {})
  };
}

export function isGatewayInternalSession(session: Pick<SessionContext, "id" | "metadata">): boolean {
  if (session.id === GATEWAY_ISSUE_AUDIT_SESSION_ID) {
    return true;
  }

  return isObject(session.metadata?.[GATEWAY_INTERNAL_METADATA_KEY])
    && session.metadata?.[GATEWAY_INTERNAL_METADATA_KEY]?.scope === "issue_audit";
}

export function filterGatewayExternalSessions<T extends Pick<SessionContext, "id" | "metadata">>(
  sessions: T[]
): T[] {
  return sessions.filter((session) => !isGatewayInternalSession(session));
}

export async function ensureGatewayIssueAuditSession(
  env: GatewayEnvironment
): Promise<SessionContext> {
  const existing = await env.sessionStore.get(GATEWAY_ISSUE_AUDIT_SESSION_ID);
  if (existing) {
    return existing;
  }

  const now = env.clock.now();
  const session: SessionContext = {
    id: GATEWAY_ISSUE_AUDIT_SESSION_ID,
    threadId: GATEWAY_ISSUE_AUDIT_THREAD_ID,
    source: "system",
    memoryScopeOrder: ["session", "workspace", "user"],
    approvalMode: "inherit",
    metadata: {
      gatewayInternal: {
        scope: "issue_audit"
      }
    },
    createdAt: now,
    updatedAt: now
  };
  await env.sessionStore.upsert(session);
  return session;
}

export async function readGatewayIssueAuditLedger(
  env: GatewayEnvironment
): Promise<StoredGatewayIssueAuditLedger | undefined> {
  const session = await env.sessionStore.get(GATEWAY_ISSUE_AUDIT_SESSION_ID);
  if (!session || !isObject(session.metadata)) {
    return undefined;
  }

  return readStoredGatewayIssueAuditLedger(session.metadata[GATEWAY_ISSUE_AUDIT_LEDGER_METADATA_KEY]);
}

export async function writeGatewayIssueAuditLedger(
  env: GatewayEnvironment,
  ledger: StoredGatewayIssueAuditLedger
): Promise<void> {
  const session = await ensureGatewayIssueAuditSession(env);
  const metadata = {
    ...(session.metadata ?? {}),
    gatewayInternal: {
      scope: "issue_audit"
    },
    [GATEWAY_ISSUE_AUDIT_LEDGER_METADATA_KEY]: ledger
  };
  await env.sessionStore.upsert({
    ...session,
    metadata,
    updatedAt: env.clock.now()
  });
}

export async function readGatewayIssueAuditArtifactSourceRecord(
  env: GatewayEnvironment,
  artifactId: string
): Promise<StoredGatewayIssueAuditArtifactSourceRecord | undefined> {
  const ledger = await readGatewayIssueAuditLedger(env);
  return ledger?.artifactSources?.[artifactId];
}

export async function upsertGatewayIssueAuditArtifactSourceRecord(
  env: GatewayEnvironment,
  record: {
    artifactId: string;
    taskId: string;
    issueId: string;
    source: "issue_dossier" | "cold_history_artifact";
    updatedAt?: string;
  }
): Promise<void> {
  const existing = await readGatewayIssueAuditLedger(env);
  const nextRecord: StoredGatewayIssueAuditArtifactSourceRecord = {
    artifactId: record.artifactId,
    taskId: record.taskId,
    issueId: record.issueId,
    source: record.source,
    updatedAt: record.updatedAt ?? env.clock.now()
  };
  await writeGatewayIssueAuditLedger(env, {
    version: 1,
    summary: existing?.summary ?? env.issueAuditor.inspect(),
    recentRuns: existing?.recentRuns ?? [],
    ...(existing?.runDetails ? { runDetails: existing.runDetails } : {}),
    ...(existing?.recentReconciles ? { recentReconciles: existing.recentReconciles } : {}),
    ...(existing?.reconcileDetails ? { reconcileDetails: existing.reconcileDetails } : {}),
    artifactSources: {
      ...(existing?.artifactSources ?? {}),
      [record.artifactId]: nextRecord
    }
  });
}

export async function deleteGatewayIssueAuditArtifactSourceRecord(
  env: GatewayEnvironment,
  artifactId: string
): Promise<void> {
  const existing = await readGatewayIssueAuditLedger(env);
  if (!existing?.artifactSources?.[artifactId]) {
    return;
  }

  const artifactSources = {
    ...existing.artifactSources
  };
  delete artifactSources[artifactId];

  await writeGatewayIssueAuditLedger(env, {
    version: 1,
    summary: existing.summary,
    recentRuns: existing.recentRuns,
    ...(existing.runDetails ? { runDetails: existing.runDetails } : {}),
    ...(existing.recentReconciles ? { recentReconciles: existing.recentReconciles } : {}),
    ...(existing.reconcileDetails ? { reconcileDetails: existing.reconcileDetails } : {}),
    ...(Object.keys(artifactSources).length > 0 ? { artifactSources } : {})
  });
}

export async function resolveGatewayIssueAuditSnapshot(
  env: GatewayEnvironment,
  runtimeSummary: GatewayIssueAuditStateSummary,
  visibility: GatewayVisibilitySummary
): Promise<GatewayIssueAuditSnapshotResponse> {
  const persisted = await readGatewayIssueAuditLedger(env);
  const summary = decorateGatewayIssueAuditSummary(runtimeSummary.runCount === 0 && persisted
    ? {
        ...persisted.summary,
        pendingTaskCount: runtimeSummary.pendingTaskCount,
        running: runtimeSummary.running
      }
    : runtimeSummary);

  return {
    visibility,
    summary,
    recentRuns: (persisted?.recentRuns ?? []).map((run) => decorateGatewayIssueAuditRunRecord(run))
  };
}

export async function getGatewayIssueAuditRunDetail(
  env: GatewayEnvironment,
  runId: string,
  visibility: GatewayVisibilitySummary
): Promise<GatewayIssueAuditRunDetailResponse | undefined> {
  const persisted = await readGatewayIssueAuditLedger(env);
  const run = persisted?.recentRuns.find((entry) => entry.runId === runId);
  const detail = persisted?.runDetails?.[runId];
  if (detail) {
    const fromArtifact = !detail.artifact
      ? await loadGatewayIssueAuditRunDetailFromArtifact(env, runId, visibility)
      : undefined;
    return {
      visibility,
      ...detail,
      ...(fromArtifact?.artifact ? { artifact: fromArtifact.artifact } : {}),
      run: decorateGatewayIssueAuditRunRecord(detail.run),
      links: detail.links ?? createGatewayIssueAuditRunLinks(detail.run)
    };
  }

  const fromArtifact = await loadGatewayIssueAuditRunDetailFromArtifact(env, runId, visibility);
  if (fromArtifact) {
    return {
      ...fromArtifact,
      run: decorateGatewayIssueAuditRunRecord(fromArtifact.run),
      links: fromArtifact.links ?? createGatewayIssueAuditRunLinks(fromArtifact.run)
    };
  }

  if (!run) {
    return undefined;
  }

  return {
    visibility,
    run: decorateGatewayIssueAuditRunRecord(run),
    summary: createEmptyIssueSummary(),
    tasks: [],
    changes: {
      introduced: [],
      archived: []
    },
    codes: [],
    links: createGatewayIssueAuditRunLinks(run)
  };
}

export async function listGatewayIssueAuditColdHistoryReconciles(
  env: GatewayEnvironment,
  query: GatewayIssueAuditColdHistoryReconcileQuery,
  visibility: GatewayVisibilitySummary
): Promise<{
  visibility: GatewayVisibilitySummary;
  summary: GatewayIssueAuditStateSummary["coldHistory"];
  items: GatewayIssueAuditColdHistoryReconcileRecord[];
}> {
  const persisted = await readGatewayIssueAuditLedger(env);
  const snapshot = await resolveGatewayIssueAuditSnapshot(env, env.issueAuditor.inspect(), visibility);
  const details = persisted?.reconcileDetails ?? {};
  const items = (persisted?.recentReconciles ?? [])
    .map((entry) => decorateGatewayIssueAuditColdHistoryReconcileRecord(entry))
    .filter((entry) => (query.taskId ? entry.taskId === query.taskId : true))
    .filter((entry) => (typeof query.dryRun === "boolean" ? entry.dryRun === query.dryRun : true))
    .filter((entry) => {
      if (!query.issueId) {
        return true;
      }
      const detail = details[entry.reconcileId];
      if (!detail) {
        return false;
      }
      return detail.result.mutations.some((mutation) =>
        ("issue" in mutation && mutation.issue.issueId === query.issueId)
        || ("artifact" in mutation && mutation.artifact.issueId === query.issueId)
      );
    });

  return {
    visibility,
    summary: snapshot.summary.coldHistory,
    items
  };
}

export async function listGatewayIssueAuditColdHistoryReconcileMutations(
  env: GatewayEnvironment,
  query: GatewayIssueAuditColdHistoryReconcileMutationQuery,
  visibility: GatewayVisibilitySummary
): Promise<{
  visibility: GatewayVisibilitySummary;
  summary: GatewayIssueAuditColdHistoryReconcileMutationSummary;
  items: GatewayIssueAuditColdHistoryReconcileMutationRecord[];
}> {
  const persisted = await readGatewayIssueAuditLedger(env);
  const details = persisted?.reconcileDetails ?? {};
  const items: GatewayIssueAuditColdHistoryReconcileMutationRecord[] = [];
  let latestCompletedAt: string | undefined;

  for (const operation of persisted?.recentReconciles ?? []) {
    const detail = details[operation.reconcileId]
      ?? await loadGatewayIssueAuditColdHistoryReconcileDetailFromArtifact(env, operation.reconcileId, visibility);
    if (!detail) {
      continue;
    }

    for (const mutation of detail.result.mutations) {
      const record = mutation.kind === "rebuild_issue_artifact"
        ? {
            reconcileId: detail.operation.reconcileId,
            completedAt: detail.operation.completedAt,
            ...(detail.operation.taskId ? { taskId: detail.operation.taskId } : {}),
            dryRun: detail.operation.dryRun,
            kind: "rebuild_issue_artifact" as const,
            mode: mutation.mode,
            reason: mutation.issue.reason,
            issue: mutation.issue,
            links: {
              reconcile: detail.links.self,
              reconcileArtifact: detail.links.artifact
            }
          }
        : {
            reconcileId: detail.operation.reconcileId,
            completedAt: detail.operation.completedAt,
            ...(detail.operation.taskId ? { taskId: detail.operation.taskId } : {}),
            dryRun: detail.operation.dryRun,
            kind: "delete_orphan_artifact" as const,
            reason: mutation.artifact.reason,
            artifact: mutation.artifact,
            links: {
              reconcile: detail.links.self,
              reconcileArtifact: detail.links.artifact
            }
          };

      if (query.taskId && record.taskId !== query.taskId) {
        continue;
      }
      if (query.issueId) {
        if ("issue" in record && record.issue.issueId !== query.issueId) {
          continue;
        }
        if ("artifact" in record && record.artifact.issueId !== query.issueId) {
          continue;
        }
      }
      if (typeof query.dryRun === "boolean" && record.dryRun !== query.dryRun) {
        continue;
      }
      if (query.kind && record.kind !== query.kind) {
        continue;
      }
      if (query.reason && record.reason !== query.reason) {
        continue;
      }

      if (!latestCompletedAt || record.completedAt > latestCompletedAt) {
        latestCompletedAt = record.completedAt;
      }
      items.push(record);
    }
  }

  return {
    visibility,
    summary: {
      totalMutations: items.length,
      rebuildIssueArtifactCount: items.filter((entry) => entry.kind === "rebuild_issue_artifact").length,
      deleteOrphanArtifactCount: items.filter((entry) => entry.kind === "delete_orphan_artifact").length,
      ...(latestCompletedAt ? { latestCompletedAt } : {})
    },
    items
  };
}

export async function getGatewayIssueAuditColdHistoryReconcileDetail(
  env: GatewayEnvironment,
  reconcileId: string,
  visibility: GatewayVisibilitySummary
): Promise<GatewayIssueAuditColdHistoryReconcileDetailResponse | undefined> {
  const persisted = await readGatewayIssueAuditLedger(env);
  const operation = persisted?.recentReconciles?.find((entry) => entry.reconcileId === reconcileId);
  const detail = persisted?.reconcileDetails?.[reconcileId];
  if (detail) {
    const fromArtifact = !detail.artifact
      ? await loadGatewayIssueAuditColdHistoryReconcileDetailFromArtifact(env, reconcileId, visibility)
      : undefined;
    return {
      visibility,
      ...detail,
      ...(fromArtifact?.artifact ? { artifact: fromArtifact.artifact } : {}),
      operation: decorateGatewayIssueAuditColdHistoryReconcileRecord(detail.operation),
      links: detail.links ?? createGatewayIssueAuditColdHistoryReconcileLinks({
        reconcileId: detail.operation.reconcileId,
        ...(detail.operation.taskId ? { taskId: detail.operation.taskId } : {})
      })
    };
  }

  const fromArtifact = await loadGatewayIssueAuditColdHistoryReconcileDetailFromArtifact(env, reconcileId, visibility);
  if (fromArtifact) {
    return {
      ...fromArtifact,
      operation: decorateGatewayIssueAuditColdHistoryReconcileRecord(fromArtifact.operation),
      links: fromArtifact.links ?? createGatewayIssueAuditColdHistoryReconcileLinks({
        reconcileId: fromArtifact.operation.reconcileId,
        ...(fromArtifact.operation.taskId ? { taskId: fromArtifact.operation.taskId } : {})
      })
    };
  }

  if (!operation) {
    return undefined;
  }

  return {
    visibility,
    operation: decorateGatewayIssueAuditColdHistoryReconcileRecord(operation),
    request: {
      ...(operation.taskId ? { taskId: operation.taskId } : {}),
      dryRun: operation.dryRun
    },
    before: {
      ...createEmptyGatewayIssueAuditColdHistoryStateSummary(),
      ...operation.before
    },
    after: {
      ...createEmptyGatewayIssueAuditColdHistoryStateSummary(),
      ...operation.after
    },
    result: {
      rebuiltIssueArtifacts: operation.result.rebuiltIssueArtifacts,
      deletedOrphanArtifacts: operation.result.deletedOrphanArtifacts,
      mutations: []
    },
    links: createGatewayIssueAuditColdHistoryReconcileLinks({
      reconcileId: operation.reconcileId,
      ...(operation.taskId ? { taskId: operation.taskId } : {})
    })
  };
}
