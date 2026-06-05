import type { Artifact, TaskState } from "@engram/shared-types";

import { collectGatewayCurrentIssuesForTask, getGatewayIssueDetail } from "./gateway-debug-registry.js";
import {
  buildGatewayIssueAuditColdHistoryArtifactId,
  parseGatewayIssueAuditColdHistoryArtifactId,
  persistGatewayIssueAuditColdHistoryArtifact,
  readGatewayIssueAuditColdHistoryArtifactPayload
} from "./gateway-issue-audit-cold-history-artifact.js";
import {
  applyGatewayIssueAuditColdHistoryReconcileArtifactRetention,
  buildGatewayIssueAuditColdHistoryReconcileArtifactId,
  buildGatewayIssueAuditColdHistoryReconcileLinks,
  persistGatewayIssueAuditColdHistoryReconcileArtifact
} from "./gateway-issue-audit-cold-history-reconcile-artifact.js";
import {
  buildGatewayIssueAuditRepairCoverageSample,
  buildGatewayIssueAuditRepairCoveragePreservation,
  chooseLatestGatewayLegacyIssueRepairSeed,
  readGatewayLegacyIssueRepairSeedFromColdHistoryArtifact,
  readGatewayLegacyIssueRepairSeedFromDossierArtifact,
  readGatewayLegacyIssueRepairSeedFromReconcileLedger,
  resolveGatewayIssueAuditRepairCoverage,
  summarizeGatewayIssueAuditRepairCoverageFleet
} from "./gateway-issue-audit-repair-coverage.js";
import {
  buildGatewayIssueDossierArtifactId,
  parseGatewayIssueDossierArtifactId,
  persistGatewayIssueDossierArtifact
} from "./gateway-issue-dossier-artifact.js";
import {
  applyGatewayIssueAuditRunArtifactRetention,
  buildGatewayIssueAuditRunArtifactId,
  buildGatewayIssueAuditRunLinks,
  persistGatewayIssueAuditRunArtifact
} from "./gateway-issue-audit-run-artifact.js";
import {
  type GatewayIssueAuditColdHistoryRollup,
  hydrateGatewayIssueAuditRepairSummary,
  readGatewayIssueArtifactSourceRegistry,
  recordGatewayIssueAuditRepair,
  resolveGatewayIssueAuditProvenance,
  resolveGatewayIssueAuditRepairSummary,
  upsertGatewayIssueArtifactSourceShadow,
  listStoredGatewayIssueRecords,
  observeGatewayIssues,
  summarizeGatewayIssueAuditRepairFleet
} from "./gateway-issue-triage.js";
import {
  readGatewayIssueAuditLedger,
  upsertGatewayIssueAuditArtifactSourceRecord,
  writeGatewayIssueAuditLedger
} from "./gateway-issue-audit-ledger.js";
import type {
  GatewayIssueAuditArtifactSourceInventorySummary,
  GatewayIssueAuditColdHistoryArtifactSample,
  GatewayIssueAuditColdHistoryIntegrityKind,
  GatewayIssueAuditColdHistoryIntegrityReason,
  GatewayIssueAuditColdHistoryIntegrityRecord,
  GatewayIssueAuditColdHistoryIssueSample,
  GatewayIssueAuditColdHistoryReconcileDetailResponse,
  GatewayIssueAuditColdHistoryReconcileInput,
  GatewayIssueAuditColdHistoryReconcileMutation,
  GatewayIssueAuditColdHistoryReconcileRecord,
  GatewayIssueAuditColdHistoryReconcileResponse,
  GatewayIssueAuditColdHistoryReconcileStateSnapshot,
  GatewayIssueAuditChangeRecord,
  GatewayIssueAuditColdHistoryStateSummary,
  GatewayIssueAuditCodeSummary,
  GatewayIssueAuditRepairCoverageHealth,
  GatewayIssueAuditRepairCoveragePreservationFallbackSource,
  GatewayIssueAuditRepairCoveragePreservationTrigger,
  GatewayIssueAuditRunDetailResponse,
  GatewayIssueAuditRunInput,
  GatewayIssueAuditRunRecord,
  GatewayIssueAuditRunScope,
  GatewayIssueAuditRunTrigger,
  GatewayIssueAuditRepairCoveragePreservationSummary,
  GatewayIssueAuditRepairCoverageSample,
  GatewayIssueAuditStateSummary,
  GatewayIssueAuditTaskRecord,
  GatewayIssueRecord,
  GatewayIssueSummary
} from "./gateway-api-types.js";
import type { GatewayEnvironment } from "./main.js";
import type { GatewayTaskEventHub } from "./task-event-hub.js";

type GatewayIssueAuditorOptions = {
  intervalMs?: number;
  artifactRetentionRuns?: number;
  artifactHistoryRuns?: number;
  reconcileArtifactRetentionRuns?: number;
  reconcileArtifactHistoryRuns?: number;
  reconcileDryRunArtifactRetentionRuns?: number;
  reconcileDryRunArtifactHistoryRuns?: number;
  provenanceTrailEntries?: number;
  provenanceRollupBuckets?: number;
  provenanceRollupHistorySegments?: number;
  persistTaskState: (task: TaskState) => Promise<void>;
};

type GatewayIssueAuditExecutionOptions = {
  trigger: GatewayIssueAuditRunTrigger;
  scope: GatewayIssueAuditRunScope;
  taskId?: string;
  reason?: string;
  failWhenMissingTask?: boolean;
};

type GatewayIssueAuditStoredRunDetail = Omit<GatewayIssueAuditRunDetailResponse, "visibility">;
type GatewayIssueAuditStoredColdHistoryReconcileDetail = Omit<GatewayIssueAuditColdHistoryReconcileDetailResponse, "visibility">;

type GatewayIssueAuditArtifactRetentionResult = Awaited<
  ReturnType<typeof applyGatewayIssueAuditRunArtifactRetention>
>;
type GatewayIssueAuditColdHistoryReconcileArtifactRetentionResult = Awaited<
  ReturnType<typeof applyGatewayIssueAuditColdHistoryReconcileArtifactRetention>
>;

type GatewayIssueAuditColdHistoryInspection = {
  summary: GatewayIssueAuditColdHistoryStateSummary;
  items: GatewayIssueAuditColdHistoryIntegrityRecord[];
};

type GatewayIssueRepairSummaryHydrationResult = {
  hydratedIssueCount: number;
  criticalIssueCount: number;
  degradedIssueCount: number;
  lastHydratedSamples: GatewayIssueAuditRepairCoverageSample[];
  policyCounts: GatewayIssueAuditRepairCoveragePreservationSummary["policyCounts"];
  triggerCounts: GatewayIssueAuditRepairCoveragePreservationSummary["triggerCounts"];
  fallbackCounts: GatewayIssueAuditRepairCoveragePreservationSummary["fallbackCounts"];
  sourceCounts: GatewayIssueAuditRepairCoveragePreservationSummary["sourceCounts"];
};

function isTerminalTaskStatus(status: TaskState["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function stringifyMetadata(task: Pick<TaskState, "metadata">): string {
  return JSON.stringify(task.metadata ?? {});
}

function parseTimestampMs(value: string): number | undefined {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function resolveDurationMs(startedAt: string, completedAt: string): number {
  const startedAtMs = parseTimestampMs(startedAt);
  const completedAtMs = parseTimestampMs(completedAt);
  if (startedAtMs === undefined || completedAtMs === undefined) {
    return 0;
  }

  return Math.max(0, completedAtMs - startedAtMs);
}

function toColdHistoryReconcileStateSnapshot(
  summary: GatewayIssueAuditColdHistoryStateSummary
): GatewayIssueAuditColdHistoryReconcileStateSnapshot {
  return {
    status: summary.status,
    issueCount: summary.issueCount,
    artifactCount: summary.artifactCount,
    orphanArtifactCount: summary.orphanArtifactCount,
    missingArtifactCount: summary.missingArtifactCount,
    mismatchedArtifactCount: summary.mismatchedArtifactCount,
    archivedSegmentCount: summary.archivedSegmentCount,
    archivedEntryCount: summary.archivedEntryCount
  };
}

function withColdHistorySummaryLinks(
  summary: GatewayIssueAuditColdHistoryStateSummary
): GatewayIssueAuditColdHistoryStateSummary {
  return {
    ...summary,
    links: {
      integrity: summary.links?.integrity ?? "/api/admin/issue-audit/cold-history/integrity",
      integrityV1: summary.links?.integrityV1 ?? "/api/v1/admin/issue-audit/cold-history/integrity",
      reconcile: summary.links?.reconcile ?? "/api/admin/issue-audit/cold-history/reconcile",
      reconcileV1: summary.links?.reconcileV1 ?? "/api/v1/admin/issue-audit/cold-history/reconcile",
      reconciles: summary.links?.reconciles ?? "/api/admin/issue-audit/cold-history/reconciles",
      reconcilesV1: summary.links?.reconcilesV1 ?? "/api/v1/admin/issue-audit/cold-history/reconciles",
      reconcileMutations: summary.links?.reconcileMutations ?? "/api/admin/issue-audit/cold-history/reconciles/mutations",
      reconcileMutationsV1: summary.links?.reconcileMutationsV1 ?? "/api/v1/admin/issue-audit/cold-history/reconciles/mutations"
    }
  };
}

function createEmptyRepairCoveragePreservationSummary(): GatewayIssueAuditRepairCoveragePreservationSummary {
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
  };
}

function createEmptyArtifactSourceInventorySummary(): GatewayIssueAuditArtifactSourceInventorySummary {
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

function resolveArtifactSourceIdentityFromArtifact(
  artifact: Artifact
): {
  artifactId: string;
  taskId: string;
  issueId: string;
  source: "issue_dossier" | "cold_history_artifact";
} | undefined {
  const metadataIssueId = typeof artifact.metadata?.issueId === "string" && artifact.metadata.issueId.length > 0
    ? artifact.metadata.issueId
    : undefined;
  const taskId = typeof artifact.taskId === "string" && artifact.taskId.length > 0
    ? artifact.taskId
    : undefined;
  if (artifact.metadata?.gatewayIssueDossier === true) {
    const parsedId = parseGatewayIssueDossierArtifactId(artifact.id);
    const issueId = metadataIssueId
      ?? parsedId?.issueId
      ?? (() => {
        if (!artifact.content) {
          return undefined;
        }
        try {
          const parsed = JSON.parse(artifact.content) as {
            issue?: {
              id?: unknown;
            };
          };
          return typeof parsed.issue?.id === "string" && parsed.issue.id.length > 0
            ? parsed.issue.id
            : undefined;
        } catch {
          return undefined;
        }
      })();
    const resolvedTaskId = taskId ?? parsedId?.taskId;
    if (resolvedTaskId && issueId) {
      return {
        artifactId: artifact.id,
        taskId: resolvedTaskId,
        issueId,
        source: "issue_dossier"
      };
    }
  }

  if (artifact.metadata?.gatewayIssueAuditColdHistory === true || artifact.id.includes(":issue-audit-cold-history:")) {
    const parsedId = parseGatewayIssueAuditColdHistoryArtifactId(artifact.id);
    const payloadIssueId = readGatewayIssueAuditColdHistoryArtifactPayload(artifact)?.issueId;
    const issueId = metadataIssueId ?? parsedId?.issueId ?? payloadIssueId;
    const resolvedTaskId = taskId ?? parsedId?.taskId;
    if (resolvedTaskId && issueId) {
      return {
        artifactId: artifact.id,
        taskId: resolvedTaskId,
        issueId,
        source: "cold_history_artifact"
      };
    }
  }

  return undefined;
}

function createIssueChange(issue: GatewayIssueRecord): GatewayIssueAuditChangeRecord {
  return {
    issueId: issue.id,
    code: issue.code,
    severity: issue.severity,
    scope: issue.scope,
    taskId: issue.taskId ?? "unknown",
    ...(issue.runId ? { runId: issue.runId } : {}),
    sessionId: issue.sessionId ?? "unknown",
    ...(issue.workspaceId ? { workspaceId: issue.workspaceId } : {}),
    ...(issue.principalId ? { principalId: issue.principalId } : {}),
    currentlyDetected: issue.currentlyDetected,
    triageStatus: issue.triage.status
  };
}

function summarizeIssueCodes(issues: GatewayIssueRecord[]): GatewayIssueAuditCodeSummary[] {
  const counts = new Map<string, GatewayIssueAuditCodeSummary>();

  for (const issue of issues) {
    const existing = counts.get(issue.code) ?? {
      code: issue.code,
      count: 0,
      currentlyDetectedCount: 0,
      historicalCount: 0,
      errorCount: 0,
      warningCount: 0,
      openCount: 0,
      acknowledgedCount: 0,
      resolvedCount: 0
    };
    existing.count += 1;
    if (issue.currentlyDetected) {
      existing.currentlyDetectedCount += 1;
    } else {
      existing.historicalCount += 1;
    }
    if (issue.severity === "error") {
      existing.errorCount += 1;
    } else {
      existing.warningCount += 1;
    }
    switch (issue.triage.status) {
      case "open":
        existing.openCount += 1;
        break;
      case "acknowledged":
        existing.acknowledgedCount += 1;
        break;
      case "resolved":
        existing.resolvedCount += 1;
        break;
    }
    counts.set(issue.code, existing);
  }

  return [...counts.values()].sort((left, right) => {
    if (right.count !== left.count) {
      return right.count - left.count;
    }
    return left.code.localeCompare(right.code);
  });
}

function summarizeIssues(issues: GatewayIssueRecord[]): GatewayIssueSummary {
  const byCode = summarizeIssueCodes(issues).map((entry) => ({
    code: entry.code,
    count: entry.count
  }));
  const summary: GatewayIssueSummary = {
    total: issues.length,
    errorCount: 0,
    warningCount: 0,
    currentlyDetectedCount: 0,
    historicalCount: 0,
    openCount: 0,
    acknowledgedCount: 0,
    resolvedCount: 0,
    actionableCount: 0,
    byCode
  };

  for (const issue of issues) {
    if (issue.severity === "error") {
      summary.errorCount += 1;
    } else {
      summary.warningCount += 1;
    }
    if (issue.currentlyDetected) {
      summary.currentlyDetectedCount += 1;
    } else {
      summary.historicalCount += 1;
    }
    switch (issue.triage.status) {
      case "open":
        summary.openCount += 1;
        summary.actionableCount += 1;
        break;
      case "acknowledged":
        summary.acknowledgedCount += 1;
        summary.actionableCount += 1;
        break;
      case "resolved":
        summary.resolvedCount += 1;
        break;
    }
  }

  return summary;
}

function buildTaskRecord(task: TaskState, issues: GatewayIssueRecord[], metadataUpdated: boolean): GatewayIssueAuditTaskRecord {
  return buildTaskRecordWithColdHistory(task, issues, metadataUpdated, {
    affectedIssueCount: 0,
    artifactUpsertCount: 0,
    archivedSegmentCount: 0,
    archivedEntryCount: 0
  });
}

function buildTaskRecordWithColdHistory(
  task: TaskState,
  issues: GatewayIssueRecord[],
  metadataUpdated: boolean,
  coldHistory: {
    affectedIssueCount: number;
    artifactUpsertCount: number;
    archivedSegmentCount: number;
    archivedEntryCount: number;
  }
): GatewayIssueAuditTaskRecord {
  const issueCodes = [...new Set(issues.map((issue) => issue.code))].sort((left, right) => left.localeCompare(right));
  const currentlyDetectedCount = issues.filter((issue) => issue.currentlyDetected).length;
  return {
    taskId: task.id,
    sessionId: task.sessionId,
    ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
    taskStatus: task.status,
    metadataUpdated,
    issueCount: issues.length,
    currentlyDetectedCount,
    historicalCount: issues.length - currentlyDetectedCount,
    issueCodes,
    coldHistory: {
      affectedIssueCount: coldHistory.affectedIssueCount,
      artifactUpsertCount: coldHistory.artifactUpsertCount,
      archivedSegmentCount: coldHistory.archivedSegmentCount,
      archivedEntryCount: coldHistory.archivedEntryCount,
      links: {
        integrity: `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(task.id)}`,
        integrityV1: `/api/v1/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(task.id)}`
      }
    }
  };
}

function toColdHistoryRecords(
  rollups: GatewayIssueAuditColdHistoryRollup[]
): GatewayIssueAuditColdHistoryRollup[] {
  return rollups.map((rollup) => ({
    totalEntries: rollup.totalEntries,
    detectedEntries: rollup.detectedEntries,
    archivedEntries: rollup.archivedEntries,
    firstObservedAt: rollup.firstObservedAt,
    lastObservedAt: rollup.lastObservedAt,
    firstRunId: rollup.firstRunId,
    lastRunId: rollup.lastRunId
  }));
}

function splitSummaryCount(total: number, segmentCount: number, index: number): number {
  const base = Math.floor(total / segmentCount);
  const remainder = total % segmentCount;
  return base + (index < remainder ? 1 : 0);
}

function createColdHistoryRecordsFromSummary(
  summary: NonNullable<NonNullable<ReturnType<typeof resolveGatewayIssueAuditProvenance>>["rollupHistoryCompactedSummary"]>,
  overrides: {
    totalRollups?: number;
    totalEntries?: number;
    detectedEntries?: number;
    archivedEntries?: number;
  } = {}
): GatewayIssueAuditColdHistoryRollup[] {
  const totalRollups = Math.max(1, overrides.totalRollups ?? summary.totalRollups);
  const totalEntries = Math.max(0, overrides.totalEntries ?? summary.totalEntries);
  const detectedEntries = Math.min(totalEntries, Math.max(0, overrides.detectedEntries ?? summary.detectedEntries));
  const archivedEntries = Math.min(totalEntries, Math.max(0, overrides.archivedEntries ?? summary.archivedEntries));
  return Array.from({ length: totalRollups }, (_, index) => ({
    totalEntries: splitSummaryCount(totalEntries, totalRollups, index),
    detectedEntries: splitSummaryCount(detectedEntries, totalRollups, index),
    archivedEntries: splitSummaryCount(archivedEntries, totalRollups, index),
    firstObservedAt: summary.firstObservedAt,
    lastObservedAt: summary.lastObservedAt,
    firstRunId: summary.firstRunId,
    lastRunId: summary.lastRunId
  }));
}

function createEmptyColdHistorySummary(): GatewayIssueAuditColdHistoryStateSummary {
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

function resolveColdHistoryStatus(
  summary: Pick<GatewayIssueAuditColdHistoryStateSummary, "issueCount" | "artifactCount" | "orphanArtifactCount" | "missingArtifactCount" | "mismatchedArtifactCount">
): GatewayIssueAuditColdHistoryStateSummary["status"] {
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

function isColdHistoryArtifactSummaryAligned(
  payload: ReturnType<typeof readGatewayIssueAuditColdHistoryArtifactPayload>,
  compactedSummary: NonNullable<NonNullable<ReturnType<typeof resolveGatewayIssueAuditProvenance>>["rollupHistoryCompactedSummary"]>,
  issueId: string,
  artifact?: Pick<Artifact, "metadata">
): boolean {
  if (!payload || payload.issueId !== issueId) {
    return false;
  }

  const entriesAligned = payload.summary.totalEntries === compactedSummary.totalEntries;
  if (artifact?.metadata?.reconciledFromSummary === true) {
    return entriesAligned;
  }

  return payload.summary.totalRollups === compactedSummary.totalRollups
    && entriesAligned;
}

async function summarizeColdHistoryState(
  env: GatewayEnvironment,
  tasks: TaskState[]
): Promise<GatewayIssueAuditColdHistoryStateSummary> {
  return (await inspectGatewayIssueAuditColdHistory(env, {
    tasks,
    sampleLimit: 5
  })).summary;
}

export async function inspectGatewayIssueAuditColdHistory(
  env: GatewayEnvironment,
  options: {
    tasks?: TaskState[];
    taskId?: string;
    kind?: GatewayIssueAuditColdHistoryIntegrityKind;
    reason?: GatewayIssueAuditColdHistoryIntegrityReason;
    sampleLimit?: number;
  } = {}
): Promise<GatewayIssueAuditColdHistoryInspection> {
  const summary = createEmptyColdHistorySummary();
  const items: GatewayIssueAuditColdHistoryIntegrityRecord[] = [];
  const sampleLimit = typeof options.sampleLimit === "number" && Number.isFinite(options.sampleLimit)
    ? Math.max(0, Math.trunc(options.sampleLimit))
    : 5;
  if (!env.artifactStore) {
    return {
      summary,
      items
    };
  }

  const tasks = options.tasks
    ?? (options.taskId
      ? await env.sessionStore.getTask(options.taskId).then((task) => task ? [task] : [])
      : await env.sessionStore.listTasks());
  const tasksToInspect = tasks ?? [];

  let latestArtifactUpdatedAt: string | undefined;
  let latestArtifactUpdatedAtMs = -1;
  const trackLatest = (candidate: string | undefined) => {
    if (!candidate) {
      return;
    }
    const parsed = Date.parse(candidate);
    if (Number.isFinite(parsed) && parsed > latestArtifactUpdatedAtMs) {
      latestArtifactUpdatedAtMs = parsed;
      latestArtifactUpdatedAt = candidate;
    }
  };

  for (const task of tasksToInspect) {
    const taskArtifacts = await env.artifactStore.listByTask(task.id);
    const coldHistoryArtifacts = new Map(
      taskArtifacts
        .filter((artifact) => artifact.metadata?.gatewayIssueAuditColdHistory === true)
        .map((artifact) => [artifact.id, artifact] as const)
    );

    for (const issue of listStoredGatewayIssueRecords(task)) {
      const compactedSummary = resolveGatewayIssueAuditProvenance(task, issue.id)?.rollupHistoryCompactedSummary;
      if (!compactedSummary || compactedSummary.totalEntries === 0 || compactedSummary.totalRollups === 0) {
        continue;
      }

      summary.issueCount += 1;
      summary.archivedSegmentCount += compactedSummary.totalRollups;
      summary.archivedEntryCount += compactedSummary.totalEntries;

      const artifactId = buildGatewayIssueAuditColdHistoryArtifactId(task.id, issue.id);
      const artifact = coldHistoryArtifacts.get(artifactId);
      if (!artifact) {
        const record: GatewayIssueAuditColdHistoryIntegrityRecord = {
          kind: "issue",
          issueId: issue.id,
          taskId: task.id,
          code: issue.code,
          reason: "missing_artifact",
          archivedSegmentCount: compactedSummary.totalRollups,
          archivedEntryCount: compactedSummary.totalEntries,
          links: {
            issue: `/api/admin/issues/${encodeURIComponent(issue.id)}`,
            coldHistoryQuery: `/api/admin/issues/${encodeURIComponent(issue.id)}/audit-trail/rollups/cold-history`,
            coldHistoryArtifact: `/api/v1/artifacts/${encodeURIComponent(artifactId)}`
          }
        };
        summary.missingArtifactCount += 1;
        items.push(record);
        if (summary.sampleIssues.length < sampleLimit) {
          summary.sampleIssues.push({
            issueId: record.issueId,
            taskId: record.taskId,
            code: record.code,
            reason: record.reason,
            archivedSegmentCount: record.archivedSegmentCount,
            archivedEntryCount: record.archivedEntryCount,
            links: record.links
          });
        }
        continue;
      }

      coldHistoryArtifacts.delete(artifactId);
      summary.artifactCount += 1;
      trackLatest(artifact.updatedAt ?? artifact.createdAt);
      const payload = readGatewayIssueAuditColdHistoryArtifactPayload(artifact);
      if (!isColdHistoryArtifactSummaryAligned(payload, compactedSummary, issue.id, artifact)) {
        const record: GatewayIssueAuditColdHistoryIntegrityRecord = {
          kind: "issue",
          issueId: issue.id,
          taskId: task.id,
          code: issue.code,
          reason: "mismatched_artifact",
          archivedSegmentCount: compactedSummary.totalRollups,
          archivedEntryCount: compactedSummary.totalEntries,
          links: {
            issue: `/api/admin/issues/${encodeURIComponent(issue.id)}`,
            coldHistoryQuery: `/api/admin/issues/${encodeURIComponent(issue.id)}/audit-trail/rollups/cold-history`,
            coldHistoryArtifact: `/api/v1/artifacts/${encodeURIComponent(artifactId)}`
          }
        };
        summary.mismatchedArtifactCount += 1;
        items.push(record);
        if (summary.sampleIssues.length < sampleLimit) {
          summary.sampleIssues.push({
            issueId: record.issueId,
            taskId: record.taskId,
            code: record.code,
            reason: record.reason,
            archivedSegmentCount: record.archivedSegmentCount,
            archivedEntryCount: record.archivedEntryCount,
            links: record.links
          });
        }
      }
    }

    summary.orphanArtifactCount += coldHistoryArtifacts.size;
    for (const orphanArtifact of coldHistoryArtifacts.values()) {
      trackLatest(orphanArtifact.updatedAt ?? orphanArtifact.createdAt);
      const issueId = typeof orphanArtifact.metadata?.issueId === "string" ? orphanArtifact.metadata.issueId : undefined;
      const taskId = typeof orphanArtifact.taskId === "string" ? orphanArtifact.taskId : undefined;
      const record: GatewayIssueAuditColdHistoryIntegrityRecord = {
        kind: "artifact",
        artifactId: orphanArtifact.id,
        reason: "orphan_artifact",
        ...(taskId ? { taskId } : {}),
        ...(issueId ? { issueId } : {}),
        ...(typeof orphanArtifact.metadata?.issueCode === "string" ? { issueCode: orphanArtifact.metadata.issueCode } : {}),
        ...(orphanArtifact.updatedAt ? { updatedAt: orphanArtifact.updatedAt } : {}),
        links: {
          artifact: `/api/v1/artifacts/${encodeURIComponent(orphanArtifact.id)}`,
          ...(issueId ? { issue: `/api/admin/issues/${encodeURIComponent(issueId)}` } : {}),
          ...(issueId ? { coldHistoryQuery: `/api/admin/issues/${encodeURIComponent(issueId)}/audit-trail/rollups/cold-history` } : {})
        }
      };
      items.push(record);
      if (summary.sampleArtifacts.length < sampleLimit) {
        summary.sampleArtifacts.push({
          artifactId: record.artifactId,
          reason: record.reason,
          ...("taskId" in record && record.taskId ? { taskId: record.taskId } : {}),
          ...("issueId" in record && record.issueId ? { issueId: record.issueId } : {}),
          ...("issueCode" in record && record.issueCode ? { issueCode: record.issueCode } : {}),
          ...("updatedAt" in record && record.updatedAt ? { updatedAt: record.updatedAt } : {}),
          links: record.links
        });
      }
    }
  }

  const filteredItems = items
    .filter((record) => options.kind ? record.kind === options.kind : true)
    .filter((record) => options.reason ? record.reason === options.reason : true)
    .filter((record) => options.taskId ? ("taskId" in record && record.taskId === options.taskId) : true)
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        return left.kind.localeCompare(right.kind);
      }
      if (left.reason !== right.reason) {
        return left.reason.localeCompare(right.reason);
      }
      if (left.kind === "issue" && right.kind === "issue") {
        return `${left.taskId}:${left.issueId}`.localeCompare(`${right.taskId}:${right.issueId}`);
      }
      return ("artifactId" in left ? left.artifactId : "").localeCompare("artifactId" in right ? right.artifactId : "");
    });

  return {
    summary: {
      ...summary,
      status: resolveColdHistoryStatus(summary),
      ...(latestArtifactUpdatedAt ? { lastArtifactUpdatedAt: latestArtifactUpdatedAt } : {})
    },
    items: filteredItems
  };
}

export class GatewayIssueAuditor {
  private readonly dirtyTaskIds = new Set<string>();
  private readonly pendingRepairDossierIssueIds = new Set<string>();
  private readonly persistTaskState: GatewayIssueAuditorOptions["persistTaskState"];
  private readonly intervalMs: number;
  private readonly artifactRetentionRuns: number;
  private readonly artifactHistoryRuns: number;
  private readonly reconcileArtifactRetentionRuns: number;
  private readonly reconcileArtifactHistoryRuns: number;
  private readonly reconcileDryRunArtifactRetentionRuns: number;
  private readonly reconcileDryRunArtifactHistoryRuns: number;
  private readonly provenanceTrailEntries: number;
  private readonly provenanceRollupBuckets: number;
  private readonly provenanceRollupHistorySegments: number;
  private started = false;
  private eventHub?: GatewayTaskEventHub;
  private timer: ReturnType<typeof setInterval> | undefined;
  private inflight: Promise<GatewayIssueAuditStoredRunDetail | undefined> | undefined;
  private summary: GatewayIssueAuditStateSummary;

  constructor(
    private readonly env: GatewayEnvironment,
    options: GatewayIssueAuditorOptions
  ) {
    this.persistTaskState = options.persistTaskState;
    this.intervalMs = typeof options.intervalMs === "number" && Number.isFinite(options.intervalMs)
      ? Math.max(0, Math.trunc(options.intervalMs))
      : 200;
    this.artifactRetentionRuns = typeof options.artifactRetentionRuns === "number" && Number.isFinite(options.artifactRetentionRuns)
      ? Math.max(1, Math.trunc(options.artifactRetentionRuns))
      : 20;
    this.artifactHistoryRuns = typeof options.artifactHistoryRuns === "number" && Number.isFinite(options.artifactHistoryRuns)
      ? Math.max(this.artifactRetentionRuns, Math.trunc(options.artifactHistoryRuns))
      : 20;
    this.reconcileArtifactRetentionRuns = typeof options.reconcileArtifactRetentionRuns === "number" && Number.isFinite(options.reconcileArtifactRetentionRuns)
      ? Math.max(1, Math.trunc(options.reconcileArtifactRetentionRuns))
      : this.artifactRetentionRuns;
    this.reconcileArtifactHistoryRuns = typeof options.reconcileArtifactHistoryRuns === "number" && Number.isFinite(options.reconcileArtifactHistoryRuns)
      ? Math.max(this.reconcileArtifactRetentionRuns, Math.trunc(options.reconcileArtifactHistoryRuns))
      : this.artifactHistoryRuns;
    this.reconcileDryRunArtifactRetentionRuns = typeof options.reconcileDryRunArtifactRetentionRuns === "number" && Number.isFinite(options.reconcileDryRunArtifactRetentionRuns)
      ? Math.max(1, Math.trunc(options.reconcileDryRunArtifactRetentionRuns))
      : 1;
    this.reconcileDryRunArtifactHistoryRuns = typeof options.reconcileDryRunArtifactHistoryRuns === "number" && Number.isFinite(options.reconcileDryRunArtifactHistoryRuns)
      ? Math.max(this.reconcileDryRunArtifactRetentionRuns, Math.trunc(options.reconcileDryRunArtifactHistoryRuns))
      : 5;
    this.provenanceTrailEntries = typeof options.provenanceTrailEntries === "number" && Number.isFinite(options.provenanceTrailEntries)
      ? Math.max(1, Math.trunc(options.provenanceTrailEntries))
      : 16;
    this.provenanceRollupBuckets = typeof options.provenanceRollupBuckets === "number" && Number.isFinite(options.provenanceRollupBuckets)
      ? Math.max(1, Math.trunc(options.provenanceRollupBuckets))
      : 16;
    this.provenanceRollupHistorySegments = typeof options.provenanceRollupHistorySegments === "number" && Number.isFinite(options.provenanceRollupHistorySegments)
      ? Math.max(1, Math.trunc(options.provenanceRollupHistorySegments))
      : 16;
    this.summary = {
      enabled: true,
      intervalMs: this.intervalMs,
      running: false,
      pendingTaskCount: 0,
      runCount: 0,
      lastScannedTaskCount: 0,
      lastUpdatedTaskCount: 0,
      currentlyDetectedCount: 0,
      historicalCount: 0,
      artifactRetentionRuns: this.artifactRetentionRuns,
      artifactHistoryRuns: this.artifactHistoryRuns,
      reconcileArtifactRetentionRuns: this.reconcileArtifactRetentionRuns,
      reconcileArtifactHistoryRuns: this.reconcileArtifactHistoryRuns,
      reconcileDryRunArtifactRetentionRuns: this.reconcileDryRunArtifactRetentionRuns,
      reconcileDryRunArtifactHistoryRuns: this.reconcileDryRunArtifactHistoryRuns,
      provenanceTrailEntries: this.provenanceTrailEntries,
      provenanceRollupBuckets: this.provenanceRollupBuckets,
      provenanceRollupHistorySegments: this.provenanceRollupHistorySegments,
      retainedArtifactCount: 0,
      archivedArtifactCount: 0,
      prunedArtifactCount: 0,
      reconcileCount: 0,
      reconcileApplyCount: 0,
      reconcileDryRunCount: 0,
      reconcileRetainedArtifactCount: 0,
      reconcileArchivedArtifactCount: 0,
      reconcilePrunedArtifactCount: 0,
      reconcileApplyRetainedArtifactCount: 0,
      reconcileApplyArchivedArtifactCount: 0,
      reconcileApplyPrunedArtifactCount: 0,
      reconcileDryRunRetainedArtifactCount: 0,
      reconcileDryRunArchivedArtifactCount: 0,
      reconcileDryRunPrunedArtifactCount: 0,
      coldHistory: createEmptyColdHistorySummary(),
      repairSummary: summarizeGatewayIssueAuditRepairFleet([]),
      artifactSourceInventory: createEmptyArtifactSourceInventorySummary(),
      repairCoverage: {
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
        preservation: createEmptyRepairCoveragePreservationSummary(),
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
      }
    };
  }

  touchTask(taskId: string) {
    this.dirtyTaskIds.add(taskId);
    this.summary.pendingTaskCount = this.dirtyTaskIds.size;
  }

  async auditTask(taskId: string): Promise<void> {
    await this.runNow({
      trigger: "write_path",
      scope: "task",
      taskId,
      failWhenMissingTask: false
    });
  }

  async runManual(input: GatewayIssueAuditRunInput = {}): Promise<GatewayIssueAuditStoredRunDetail> {
    const scope = input.scope ?? (input.taskId ? "task" : "all");
    if (scope === "task" && !input.taskId) {
      throw new Error("taskId is required when scope=task");
    }

    const detail = await this.runNow({
      trigger: "manual",
      scope,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
      failWhenMissingTask: true
    });
    if (!detail) {
      throw new Error("Issue audit run did not complete");
    }

    return detail;
  }

  async hydrateLegacyRepairSummaries(options: {
    syncDossiers?: boolean;
  } = {}): Promise<{
    hydratedIssueCount: number;
  }> {
    const tasks = await this.env.sessionStore.listTasks();
    const hydration = await this.hydrateRepairSummariesForTasks(tasks);

    if (hydration.hydratedIssueCount > 0) {
      await this.refreshSummaryCounts();
      await this.persistSummaryOnly();
    }
    if (options.syncDossiers !== false) {
      await this.flushPendingRepairDossiers();
    }

    return {
      hydratedIssueCount: hydration.hydratedIssueCount
    };
  }

  async reconcileArtifactSourceInventoryOnly(): Promise<GatewayIssueAuditArtifactSourceInventorySummary> {
    const tasks = await this.env.sessionStore.listTasks();
    const summary = await this.reconcileArtifactSourceInventory(tasks);
    this.summary.artifactSourceInventory = summary;
    return summary;
  }

  private async hydrateRepairSummariesForTasks(
    tasks: TaskState[],
    options: {
      coverageHealths?: GatewayIssueAuditRepairCoverageHealth[];
      trigger?: GatewayIssueAuditRepairCoveragePreservationTrigger;
      fallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource;
      persistedLedger?: Awaited<ReturnType<typeof readGatewayIssueAuditLedger>>;
      nextPersistedLedger?: Awaited<ReturnType<typeof readGatewayIssueAuditLedger>>;
      issueIdsByTask?: Map<string, Set<string>>;
      syncDossiers?: boolean;
      removedSource?: "issue_dossier" | "cold_history_artifact";
    } = {}
  ): Promise<GatewayIssueRepairSummaryHydrationResult> {
    const persistedLedger = options.persistedLedger ?? await readGatewayIssueAuditLedger(this.env);
    const sampleLimit = Math.max(1, this.summary.repairCoverage.preservation?.sampleLimit ?? 5);
    const coverageHealths = options.coverageHealths
      ? new Set(options.coverageHealths)
      : undefined;
    const preservationTrigger = options.trigger ?? "issue_audit_cycle";
    const result: GatewayIssueRepairSummaryHydrationResult = {
      hydratedIssueCount: 0,
      criticalIssueCount: 0,
      degradedIssueCount: 0,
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
      }
    };

    for (const task of tasks) {
      let nextTask = task;
      const hydratedIssueIds: string[] = [];
      const allowedIssueIds = options.issueIdsByTask?.get(task.id);

      for (const issue of listStoredGatewayIssueRecords(nextTask)) {
        if (allowedIssueIds && !allowedIssueIds.has(issue.id)) {
          continue;
        }
        if (resolveGatewayIssueAuditRepairSummary(nextTask, issue.id)) {
          continue;
        }

        const coverage = coverageHealths
          ? await resolveGatewayIssueAuditRepairCoverage(this.env, nextTask, issue.id, {
              persistedLedger
            })
          : undefined;
        if (coverage) {
          if (coverage.status !== "backfill_pending" || !coverageHealths?.has(coverage.health)) {
            continue;
          }
          if (options.nextPersistedLedger) {
            const nextCoverage = await resolveGatewayIssueAuditRepairCoverage(this.env, nextTask, issue.id, {
              persistedLedger: options.nextPersistedLedger
            });
            const losesReconcileLedgerSource = coverage.sources.includes("reconcile_ledger")
              && !nextCoverage.sources.includes("reconcile_ledger");
            const sourceCountShrinks = nextCoverage.sources.length < coverage.sources.length;
            const statusChanges = nextCoverage.status !== coverage.status;
            if (!losesReconcileLedgerSource || (!sourceCountShrinks && !statusChanges)) {
              continue;
            }
          }
          if (options.removedSource) {
            if (!coverage.sources.includes(options.removedSource)) {
              continue;
            }
            const nextSources = coverage.sources.filter((source) => source !== options.removedSource);
            const sourceCountShrinks = nextSources.length < coverage.sources.length;
            if (!sourceCountShrinks) {
              continue;
            }
          }
          if (coverage.health === "critical") {
            result.criticalIssueCount += 1;
          } else if (coverage.health === "degraded") {
            result.degradedIssueCount += 1;
          }
        }

        let seed = readGatewayLegacyIssueRepairSeedFromReconcileLedger(issue.id, persistedLedger?.reconcileDetails);
        seed = chooseLatestGatewayLegacyIssueRepairSeed(
          seed,
          readGatewayLegacyIssueRepairSeedFromColdHistoryArtifact(
            await this.env.artifactStore.get(buildGatewayIssueAuditColdHistoryArtifactId(nextTask.id, issue.id))
          )
        );
        seed = chooseLatestGatewayLegacyIssueRepairSeed(
          seed,
          readGatewayLegacyIssueRepairSeedFromDossierArtifact(
            await this.env.artifactStore.get(buildGatewayIssueDossierArtifactId(nextTask.id, issue.id))
          )
        );
        if (!seed) {
          continue;
        }

        const preservedAt = coverage
          ? this.env.clock.now()
          : undefined;
        const preservation = coverage && preservedAt
          ? buildGatewayIssueAuditRepairCoveragePreservation(coverage, preservedAt, preservationTrigger, options.fallbackSource)
          : undefined;
        const hydrated = hydrateGatewayIssueAuditRepairSummary(nextTask, issue.id, {
          count: seed.count,
          applyCount: seed.applyCount,
          dryRunCount: seed.dryRunCount,
          lastReconcileId: seed.lastReconcileId,
          ...(seed.lastReconcileArtifactId ? { lastReconcileArtifactId: seed.lastReconcileArtifactId } : {}),
          ...(seed.lastReason ? { lastReason: seed.lastReason } : {}),
          ...(seed.lastReconciledAt ? { lastReconciledAt: seed.lastReconciledAt } : {}),
          ...(preservation ? { preservation } : {}),
          updatedAt: preservedAt ?? seed.lastReconciledAt ?? nextTask.updatedAt
        });
        if (hydrated.task === nextTask) {
          continue;
        }

        if (coverage) {
          if (coverage.sources.includes("cold_history_artifact")) {
            result.sourceCounts.coldHistoryArtifactCount += 1;
          }
          if (coverage.sources.includes("issue_dossier")) {
            result.sourceCounts.issueDossierCount += 1;
          }
          if (coverage.sources.includes("reconcile_ledger")) {
            result.sourceCounts.reconcileLedgerCount += 1;
          }
          if (preservation?.policy === "critical_single_source_pending_repair") {
            result.policyCounts.criticalSingleSourceCount += 1;
          }
          if (preservation?.policy === "degraded_multi_source_pending_repair") {
            result.policyCounts.degradedMultiSourceCount += 1;
          }
          if (preservation?.trigger === "issue_audit_cycle") {
            result.triggerCounts.issueAuditCycleCount += 1;
          }
          if (preservation?.trigger === "source_loss_guard") {
            result.triggerCounts.sourceLossGuardCount += 1;
          }
          if (preservation?.fallbackSource === "artifact_id") {
            result.fallbackCounts.artifactIdCount += 1;
          }
          if (preservation?.fallbackSource === "artifact_payload") {
            result.fallbackCounts.artifactPayloadCount += 1;
          }
          if (preservation?.fallbackSource === "artifact_registry") {
            result.fallbackCounts.artifactRegistryCount += 1;
          }
          if (preservation?.fallbackSource === "task_metadata_shadow") {
            result.fallbackCounts.taskMetadataShadowCount += 1;
          }
          if (result.lastHydratedSamples.length < sampleLimit) {
            result.lastHydratedSamples.push(
              buildGatewayIssueAuditRepairCoverageSample(nextTask, issue, coverage, {
                ...(preservation ? { preservation } : {})
              })
            );
          }
        }

        nextTask = hydrated.task;
        hydratedIssueIds.push(issue.id);
        result.hydratedIssueCount += 1;
      }

      if (nextTask !== task) {
        await this.persistTaskState(nextTask);
        if (options.syncDossiers !== false) {
          for (const issueId of hydratedIssueIds) {
            this.pendingRepairDossierIssueIds.add(issueId);
          }
        }
      }
    }

    return result;
  }

  private async preservePendingRepairCoverage(tasks: TaskState[]): Promise<void> {
    const currentTasks = (
      await Promise.all(tasks.map(async (task) => this.env.sessionStore.getTask(task.id)))
    ).flatMap((task): TaskState[] => (task ? [task] : []));
    const hydrated = await this.hydrateRepairSummariesForTasks(currentTasks, {
      coverageHealths: ["critical", "degraded"],
      trigger: "issue_audit_cycle"
    });
    await this.recordRepairCoveragePreservation(hydrated, this.env.clock.now());
  }

  private async recordRepairCoveragePreservation(
    hydrated: GatewayIssueRepairSummaryHydrationResult,
    observedAt: string,
    options: {
      syncDossiers?: boolean;
    } = {}
  ): Promise<void> {
    const preservation = this.summary.repairCoverage.preservation ?? createEmptyRepairCoveragePreservationSummary();

    preservation.runCount += 1;
    preservation.lastRunAt = observedAt;
    preservation.lastCriticalIssueCount = hydrated.criticalIssueCount;
    preservation.lastDegradedIssueCount = hydrated.degradedIssueCount;
    preservation.lastHydratedIssueCount = hydrated.hydratedIssueCount;
    preservation.lastHydratedSamples = hydrated.lastHydratedSamples;
    preservation.hydratedIssueCount += hydrated.hydratedIssueCount;
    preservation.policyCounts = {
      criticalSingleSourceCount: preservation.policyCounts.criticalSingleSourceCount + hydrated.policyCounts.criticalSingleSourceCount,
      degradedMultiSourceCount: preservation.policyCounts.degradedMultiSourceCount + hydrated.policyCounts.degradedMultiSourceCount
    };
    preservation.triggerCounts = {
      issueAuditCycleCount: preservation.triggerCounts.issueAuditCycleCount + hydrated.triggerCounts.issueAuditCycleCount,
      sourceLossGuardCount: preservation.triggerCounts.sourceLossGuardCount + hydrated.triggerCounts.sourceLossGuardCount
    };
    preservation.fallbackCounts = {
      artifactIdCount: preservation.fallbackCounts.artifactIdCount + hydrated.fallbackCounts.artifactIdCount,
      artifactPayloadCount: preservation.fallbackCounts.artifactPayloadCount + hydrated.fallbackCounts.artifactPayloadCount,
      artifactRegistryCount: preservation.fallbackCounts.artifactRegistryCount + hydrated.fallbackCounts.artifactRegistryCount,
      taskMetadataShadowCount: preservation.fallbackCounts.taskMetadataShadowCount + hydrated.fallbackCounts.taskMetadataShadowCount
    };
    preservation.sourceCounts = {
      coldHistoryArtifactCount: preservation.sourceCounts.coldHistoryArtifactCount + hydrated.sourceCounts.coldHistoryArtifactCount,
      issueDossierCount: preservation.sourceCounts.issueDossierCount + hydrated.sourceCounts.issueDossierCount,
      reconcileLedgerCount: preservation.sourceCounts.reconcileLedgerCount + hydrated.sourceCounts.reconcileLedgerCount
    };
    if (hydrated.hydratedIssueCount > 0) {
      preservation.lastHydratedAt = observedAt;
    }

    this.summary.repairCoverage = {
      ...this.summary.repairCoverage,
      preservation
    };
    if (hydrated.hydratedIssueCount > 0) {
      await this.refreshSummaryCounts();
    }
    await this.persistSummaryOnly();
    if (options.syncDossiers !== false) {
      await this.flushPendingRepairDossiers();
    }
  }

  private async guardPendingRepairCoverageBeforeReconcileDetailPrune(
    existingLedger: Awaited<ReturnType<typeof readGatewayIssueAuditLedger>> | undefined,
    retainedReconcileIds: Set<string>
  ): Promise<void> {
    if (!existingLedger?.reconcileDetails) {
      return;
    }

    const nextReconcileDetails = Object.fromEntries(
      Object.entries(existingLedger.reconcileDetails).filter(([reconcileId]) => retainedReconcileIds.has(reconcileId))
    );
    const prunedDetails = Object.entries(existingLedger.reconcileDetails)
      .filter(([reconcileId]) => !retainedReconcileIds.has(reconcileId))
      .map(([, detail]) => detail);
    if (prunedDetails.length === 0) {
      return;
    }

    const issueIdsByTask = new Map<string, Set<string>>();
    for (const detail of prunedDetails) {
      for (const mutation of detail.result.mutations) {
        if (mutation.kind !== "rebuild_issue_artifact") {
          continue;
        }
        const taskId = mutation.issue.taskId;
        if (!taskId) {
          continue;
        }
        const issueIds = issueIdsByTask.get(taskId) ?? new Set<string>();
        issueIds.add(mutation.issue.issueId);
        issueIdsByTask.set(taskId, issueIds);
      }
    }
    if (issueIdsByTask.size === 0) {
      return;
    }

    const tasks = (
      await Promise.all([...issueIdsByTask.keys()].map(async (taskId) => this.env.sessionStore.getTask(taskId)))
    ).flatMap((task): TaskState[] => (task ? [task] : []));
    if (tasks.length === 0) {
      return;
    }

    const hydrated = await this.hydrateRepairSummariesForTasks(tasks, {
      coverageHealths: ["critical", "degraded"],
      trigger: "source_loss_guard",
      persistedLedger: existingLedger,
      nextPersistedLedger: {
        ...existingLedger,
        reconcileDetails: nextReconcileDetails
      },
      issueIdsByTask,
      syncDossiers: true
    });
    if (hydrated.hydratedIssueCount > 0) {
      await this.recordRepairCoveragePreservation(hydrated, this.env.clock.now(), {
        syncDossiers: true
      });
    }
  }

  async guardPendingRepairCoverageForArtifactSourceLoss(input: {
    taskId?: string;
    issueId?: string;
    removedSource: "issue_dossier" | "cold_history_artifact";
    fallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource;
  }): Promise<{
    hydratedIssueCount: number;
  }> {
    if (!input.taskId || !input.issueId) {
      return {
        hydratedIssueCount: 0
      };
    }

    const task = await this.env.sessionStore.getTask(input.taskId);
    if (!task) {
      return {
        hydratedIssueCount: 0
      };
    }

    const issueIdsByTask = new Map<string, Set<string>>([
      [task.id, new Set<string>([input.issueId])]
    ]);
    const hydrated = await this.hydrateRepairSummariesForTasks([task], {
      coverageHealths: ["critical", "degraded"],
      trigger: "source_loss_guard",
      issueIdsByTask,
      syncDossiers: false,
      persistedLedger: await readGatewayIssueAuditLedger(this.env),
      removedSource: input.removedSource,
      ...(input.fallbackSource ? { fallbackSource: input.fallbackSource } : {})
    });
    if (hydrated.hydratedIssueCount > 0) {
      await this.recordRepairCoveragePreservation(hydrated, this.env.clock.now(), {
        syncDossiers: false
      });
    }

    return {
      hydratedIssueCount: hydrated.hydratedIssueCount
    };
  }

  async reconcileColdHistory(
    input: GatewayIssueAuditColdHistoryReconcileInput = {}
  ): Promise<Omit<GatewayIssueAuditColdHistoryReconcileResponse, "visibility">> {
    if (input.taskId) {
      const task = await this.env.sessionStore.getTask(input.taskId);
      if (!task) {
        throw new Error(`Task ${input.taskId} not found`);
      }
    }

    const reconcileId = this.env.ids.next("issue_audit_cold_history_reconcile");
    const startedAt = this.env.clock.now();
    const before = await inspectGatewayIssueAuditColdHistory(this.env, {
      ...(input.taskId ? { taskId: input.taskId } : {}),
      sampleLimit: 10
    });
    const dryRun = input.dryRun === true;
    const existingLedger = !dryRun
      ? await readGatewayIssueAuditLedger(this.env)
      : undefined;
    const priorIssueRepairCounts = new Map<string, number>();
    for (const detail of Object.values(existingLedger?.reconcileDetails ?? {})) {
      if (detail.operation.dryRun) {
        continue;
      }
      for (const mutation of detail.result.mutations) {
        if (mutation.kind !== "rebuild_issue_artifact") {
          continue;
        }
        priorIssueRepairCounts.set(
          mutation.issue.issueId,
          (priorIssueRepairCounts.get(mutation.issue.issueId) ?? 0) + 1
        );
      }
    }
    const mutations: GatewayIssueAuditColdHistoryReconcileMutation[] = [];
    let rebuiltIssueArtifacts = 0;
    let deletedOrphanArtifacts = 0;

    if (!dryRun) {
      for (const item of before.items) {
        if (item.kind === "issue") {
          const task = await this.env.sessionStore.getTask(item.taskId);
          if (!task) {
            continue;
          }
          const issue = listStoredGatewayIssueRecords(task).find((entry) => entry.id === item.issueId);
          const compactedSummary = resolveGatewayIssueAuditProvenance(task, item.issueId)?.rollupHistoryCompactedSummary;
          if (!issue || !compactedSummary) {
            continue;
          }
          const reconciledAt = this.env.clock.now();
          const reconcileArtifactId = buildGatewayIssueAuditColdHistoryReconcileArtifactId(reconcileId);
          const existingRepairSummary = resolveGatewayIssueAuditRepairSummary(task, item.issueId);
          const recordedRepair = recordGatewayIssueAuditRepair(task, item.issueId, {
            reconcileId,
            reconcileArtifactId,
            reason: item.reason,
            reconciledAt
          });
          const nextRepairSummary = recordedRepair.repair ?? existingRepairSummary ?? {
            count: (priorIssueRepairCounts.get(item.issueId) ?? 0) + 1,
            applyCount: (priorIssueRepairCounts.get(item.issueId) ?? 0) + 1,
            dryRunCount: 0,
            lastReconcileId: reconcileId,
            lastReconcileArtifactId: reconcileArtifactId,
            lastReason: item.reason,
            lastReconciledAt: reconciledAt,
            links: {
              reconcile: buildGatewayIssueAuditColdHistoryReconcileLinks({
                reconcileId
              }).self,
              reconcileArtifact: reconcileArtifactId,
              reconciles: `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(item.issueId)}`,
              reconcilesV1: `/api/v1/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(item.issueId)}`,
              reconcileMutations: `/api/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(item.issueId)}`,
              reconcileMutationsV1: `/api/v1/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(item.issueId)}`
            }
          };
          const repairedArtifact = await persistGatewayIssueAuditColdHistoryArtifact(
            this.env,
            recordedRepair.task,
            issue,
            createColdHistoryRecordsFromSummary(compactedSummary, {
              totalRollups: item.archivedSegmentCount,
              totalEntries: item.archivedEntryCount
            }),
            {
              visibleRollupLimit: this.provenanceRollupBuckets,
              visibleHistoryLimit: this.provenanceRollupHistorySegments,
              replaceExisting: true,
              repairSummary: {
                count: nextRepairSummary.count,
                applyCount: nextRepairSummary.applyCount,
                dryRunCount: nextRepairSummary.dryRunCount,
                lastReconcileId: nextRepairSummary.lastReconcileId,
                ...(nextRepairSummary.lastReconcileArtifactId ? { lastReconcileArtifactId: nextRepairSummary.lastReconcileArtifactId } : {}),
                ...(nextRepairSummary.lastReason ? { lastReason: nextRepairSummary.lastReason } : {}),
                ...(nextRepairSummary.lastReconciledAt ? { lastReconciledAt: nextRepairSummary.lastReconciledAt } : {})
              },
              metadata: {
                reconciledFromSummary: true,
                reconcileId,
                reconcileArtifactId,
                reconcileReason: item.reason,
                reconciledAt,
                repairCountBase: priorIssueRepairCounts.get(item.issueId) ?? 0
              }
            }
          );
          if (repairedArtifact) {
            await this.persistTaskState(recordedRepair.task);
            if (this.eventHub) {
              const detail = await getGatewayIssueDetail(this.env, this.eventHub, issue.id, {
                visibility: {
                  scope: "all",
                  admin: true
                }
              });
              if (detail) {
                await persistGatewayIssueDossierArtifact(this.env, detail);
              }
            }
            rebuiltIssueArtifacts += 1;
            mutations.push({
              kind: "rebuild_issue_artifact",
              mode: "summary_rebuild",
              issue: item
            });
          }
          continue;
        }

        const deleted = await this.env.artifactStore?.delete(item.artifactId);
        if (deleted?.status === "deleted") {
          deletedOrphanArtifacts += 1;
          mutations.push({
            kind: "delete_orphan_artifact",
            artifact: item
          });
        }
      }
    }

    const after = await inspectGatewayIssueAuditColdHistory(this.env, {
      ...(input.taskId ? { taskId: input.taskId } : {}),
      sampleLimit: 10
    });
    await this.refreshSummaryCounts();
    const completedAt = this.env.clock.now();
    const operation: GatewayIssueAuditColdHistoryReconcileRecord = {
      reconcileId,
      startedAt,
      completedAt,
      durationMs: resolveDurationMs(startedAt, completedAt),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      dryRun,
      before: toColdHistoryReconcileStateSnapshot(before.summary),
      after: toColdHistoryReconcileStateSnapshot(after.summary),
      result: {
        rebuiltIssueArtifacts,
        deletedOrphanArtifacts,
        mutationCount: mutations.length
      },
      artifactId: buildGatewayIssueAuditColdHistoryReconcileArtifactId(reconcileId),
      links: buildGatewayIssueAuditColdHistoryReconcileLinks({
        reconcileId,
        ...(input.taskId ? { taskId: input.taskId } : {})
      })
    };
    const detail: GatewayIssueAuditStoredColdHistoryReconcileDetail = {
      operation,
      request: {
        ...(input.taskId ? { taskId: input.taskId } : {}),
        dryRun
      },
      before: withColdHistorySummaryLinks(before.summary),
      after: withColdHistorySummaryLinks(after.summary),
      result: {
        rebuiltIssueArtifacts,
        deletedOrphanArtifacts,
        mutations
      },
      links: operation.links
    };
    const artifact = await persistGatewayIssueAuditColdHistoryReconcileArtifact(this.env, detail);
    const artifactRetention = await applyGatewayIssueAuditColdHistoryReconcileArtifactRetention(
      this.env,
      this.reconcileArtifactRetentionRuns,
      this.reconcileArtifactHistoryRuns,
      this.reconcileDryRunArtifactRetentionRuns,
      this.reconcileDryRunArtifactHistoryRuns,
      new Set([reconcileId])
    );
    const retention = artifactRetention.byReconcileId.get(reconcileId);
    const persistedDetail: GatewayIssueAuditStoredColdHistoryReconcileDetail = {
      ...detail,
      operation: {
        ...detail.operation,
        ...(retention ? { artifactId: retention.artifactId } : { artifactId: artifact.id }),
        ...(retention ? { artifactRetentionState: retention.retentionState } : {})
      },
      artifact: {
        artifactId: artifact.id,
        createdAt: artifact.createdAt,
        ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {})
      }
    };
    this.summary.reconcileCount += 1;
    if (dryRun) {
      this.summary.reconcileDryRunCount += 1;
    } else {
      this.summary.reconcileApplyCount += 1;
    }
    this.summary.lastReconcileStartedAt = startedAt;
    this.summary.lastReconcileCompletedAt = completedAt;
    this.summary.lastReconcileId = reconcileId;
    if (input.taskId) {
      this.summary.lastReconcileTaskId = input.taskId;
    } else {
      delete this.summary.lastReconcileTaskId;
    }
    this.summary.lastReconcileDryRun = dryRun;
    this.summary.lastReconcileDurationMs = operation.durationMs;
    this.summary.lastReconcileMutationCount = mutations.length;
    this.summary.lastReconcileRebuiltIssueArtifacts = rebuiltIssueArtifacts;
    this.summary.lastReconcileDeletedOrphanArtifacts = deletedOrphanArtifacts;
    this.summary.lastReconcileArtifactId = retention?.artifactId ?? artifact.id;
    this.summary.lastReconcileLinks = persistedDetail.links;
    this.summary.reconcileArtifactRetentionRuns = artifactRetention.retentionRuns;
    this.summary.reconcileArtifactHistoryRuns = artifactRetention.historyRuns;
    this.summary.reconcileDryRunArtifactRetentionRuns = artifactRetention.dryRunRetentionRuns;
    this.summary.reconcileDryRunArtifactHistoryRuns = artifactRetention.dryRunHistoryRuns;
    this.summary.reconcileRetainedArtifactCount = artifactRetention.retainedCount;
    this.summary.reconcileArchivedArtifactCount = artifactRetention.archivedCount;
    this.summary.reconcilePrunedArtifactCount += artifactRetention.prunedCount;
    this.summary.reconcileApplyRetainedArtifactCount = artifactRetention.apply.retainedCount;
    this.summary.reconcileApplyArchivedArtifactCount = artifactRetention.apply.archivedCount;
    this.summary.reconcileApplyPrunedArtifactCount += artifactRetention.apply.prunedCount;
    this.summary.reconcileDryRunRetainedArtifactCount = artifactRetention.dryRun.retainedCount;
    this.summary.reconcileDryRunArchivedArtifactCount = artifactRetention.dryRun.archivedCount;
    this.summary.reconcileDryRunPrunedArtifactCount += artifactRetention.dryRun.prunedCount;
    if (!dryRun) {
      this.summary.lastAppliedReconcileCompletedAt = completedAt;
      this.summary.lastAppliedReconcileId = reconcileId;
      if (input.taskId) {
        this.summary.lastAppliedReconcileTaskId = input.taskId;
      } else {
        delete this.summary.lastAppliedReconcileTaskId;
      }
      this.summary.lastAppliedReconcileDurationMs = operation.durationMs;
      this.summary.lastAppliedReconcileMutationCount = mutations.length;
      this.summary.lastAppliedReconcileRebuiltIssueArtifacts = rebuiltIssueArtifacts;
      this.summary.lastAppliedReconcileDeletedOrphanArtifacts = deletedOrphanArtifacts;
      this.summary.lastAppliedReconcileArtifactId = retention?.artifactId ?? artifact.id;
      this.summary.lastAppliedReconcileLinks = persistedDetail.links;
    }
    await this.persistLedgerReconcile(persistedDetail, artifactRetention);

    return persistedDetail;
  }

  async runNow(
    options: Partial<GatewayIssueAuditExecutionOptions> = {}
  ): Promise<GatewayIssueAuditStoredRunDetail | undefined> {
    if (this.inflight) {
      return this.inflight;
    }

    const executionOptions: GatewayIssueAuditExecutionOptions = {
      trigger: options.trigger ?? "interval",
      scope: options.scope ?? "all",
      ...(options.taskId ? { taskId: options.taskId } : {}),
      ...(options.reason ? { reason: options.reason } : {}),
      failWhenMissingTask: options.failWhenMissingTask ?? false
    };

    this.inflight = this.runCycle(executionOptions).finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  start() {
    if (this.timer) {
      return;
    }

    this.started = true;
    void this.runNow({
      trigger: "startup",
      scope: "all"
    });
    if (this.intervalMs <= 0) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runNow({
        trigger: "interval",
        scope: "all"
      });
    }, this.intervalMs);
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.started = false;
    if (this.inflight) {
      await this.inflight;
    }
  }

  inspect(): GatewayIssueAuditStateSummary {
    return {
      ...this.summary,
      pendingTaskCount: this.dirtyTaskIds.size
    };
  }

  isStarted(): boolean {
    return this.started;
  }

  setEventHub(eventHub: GatewayTaskEventHub) {
    this.eventHub = eventHub;
  }

  private async refreshIssueDossierArtifacts(issueIds: Iterable<string>): Promise<void> {
    if (!this.eventHub) {
      return;
    }

    const uniqueIssueIds = new Set(issueIds);
    for (const issueId of uniqueIssueIds) {
      const detail = await getGatewayIssueDetail(this.env, this.eventHub, issueId, {
        visibility: {
          scope: "all",
          admin: true
        }
      });
      if (detail) {
        await persistGatewayIssueDossierArtifact(this.env, detail);
      }
    }
  }

  private async flushPendingRepairDossiers(): Promise<void> {
    if (this.pendingRepairDossierIssueIds.size === 0) {
      return;
    }

    const issueIds = [...this.pendingRepairDossierIssueIds];
    await this.refreshIssueDossierArtifacts(issueIds);
    for (const issueId of issueIds) {
      this.pendingRepairDossierIssueIds.delete(issueId);
    }
  }

  private async runCycle(
    options: GatewayIssueAuditExecutionOptions
  ): Promise<GatewayIssueAuditStoredRunDetail | undefined> {
    const runId = this.env.ids.next("issue_audit_run");
    const startedAt = this.env.clock.now();
    this.summary.running = true;
    this.summary.lastRunStartedAt = startedAt;
    try {
      const tasks = await this.selectTasksForRun(options);
      if (options.scope === "task" && options.taskId) {
        this.dirtyTaskIds.delete(options.taskId);
      }
      if (!tasks) {
        this.summary.pendingTaskCount = this.dirtyTaskIds.size;
        return undefined;
      }

      const taskIds = tasks.map((task) => task.id);
      await this.preservePendingRepairCoverage(tasks);
      const refreshedTasks = (
        await Promise.all(taskIds.map(async (taskId) => this.env.sessionStore.getTask(taskId)))
      ).flatMap((task): TaskState[] => (task ? [task] : []));
      const result = await this.auditTasksInternal(refreshedTasks, {
        runId,
        trigger: options.trigger,
        scope: options.scope,
        trailLimit: this.provenanceTrailEntries,
        rollupLimit: this.provenanceRollupBuckets,
        rollupHistoryLimit: this.provenanceRollupHistorySegments
      });

      for (const taskId of taskIds) {
        this.dirtyTaskIds.delete(taskId);
      }

      const completedAt = this.env.clock.now();
      await this.refreshSummaryCounts();
      const runRecord: GatewayIssueAuditRunRecord = {
        runId,
        trigger: options.trigger,
        scope: options.scope,
        ...(options.taskId ? { requestedTaskId: options.taskId } : {}),
        ...(options.reason ? { reason: options.reason } : {}),
        startedAt,
        completedAt,
        durationMs: resolveDurationMs(startedAt, completedAt),
        scannedTaskCount: result.scannedTaskCount,
        updatedTaskCount: result.updatedTaskCount,
        affectedTaskCount: result.tasks.filter((entry) => entry.issueCount > 0).length,
        scannedIssueCount: result.summary.total,
        scannedCurrentlyDetectedCount: result.summary.currentlyDetectedCount,
        scannedHistoricalCount: result.summary.historicalCount,
        introducedIssueCount: result.introduced.length,
        archivedIssueCount: result.archived.length,
        currentlyDetectedCount: this.summary.currentlyDetectedCount,
        historicalCount: this.summary.historicalCount,
        topIssueCodes: result.summary.byCode.slice(0, 5),
        coldHistory: {
          affectedIssueCount: result.coldHistory.affectedIssueCount,
          artifactUpsertCount: result.coldHistory.artifactUpsertCount,
          archivedSegmentCount: result.coldHistory.archivedSegmentCount,
          archivedEntryCount: result.coldHistory.archivedEntryCount,
          integrityStatus: this.summary.coldHistory.status,
          links: {
            integrity: "/api/admin/issue-audit/cold-history/integrity",
            integrityV1: "/api/v1/admin/issue-audit/cold-history/integrity",
            ...(options.taskId ? { requestedTaskIntegrity: `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(options.taskId)}` } : {}),
            ...(options.taskId ? { requestedTaskIntegrityV1: `/api/v1/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(options.taskId)}` } : {})
          }
        },
        artifactId: buildGatewayIssueAuditRunArtifactId(runId),
        links: buildGatewayIssueAuditRunLinks({
          runId,
          ...(options.taskId ? { requestedTaskId: options.taskId } : {})
        })
      };
      let detail: GatewayIssueAuditStoredRunDetail = {
        run: runRecord,
        summary: result.summary,
        tasks: result.tasks,
        changes: {
          introduced: result.introduced,
          archived: result.archived
        },
        codes: summarizeIssueCodes(result.issues),
        links: runRecord.links
      };
      const artifact = await persistGatewayIssueAuditRunArtifact(this.env, detail);
      const artifactRetention = await applyGatewayIssueAuditRunArtifactRetention(
        this.env,
        this.artifactRetentionRuns,
        this.artifactHistoryRuns
      );
      const retentionState = artifactRetention.byRunId.get(runId)?.retentionState;
      if (retentionState) {
        runRecord.artifactRetentionState = retentionState;
      }
      detail = {
        ...detail,
        run: {
          ...detail.run,
          ...(retentionState ? { artifactRetentionState: retentionState } : {})
        },
        artifact: {
          artifactId: artifact.id,
          createdAt: artifact.createdAt,
          ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {})
        }
      };

      this.summary.runCount += 1;
      this.summary.lastRunCompletedAt = completedAt;
      this.summary.lastScannedTaskCount = result.scannedTaskCount;
      this.summary.lastUpdatedTaskCount = result.updatedTaskCount;
      this.summary.pendingTaskCount = this.dirtyTaskIds.size;
      this.summary.lastRunId = runRecord.runId;
      this.summary.lastRunTrigger = runRecord.trigger;
      this.summary.lastRunScope = runRecord.scope;
      this.summary.lastRunDurationMs = runRecord.durationMs;
      this.summary.lastIntroducedIssueCount = runRecord.introducedIssueCount;
      this.summary.lastArchivedIssueCount = runRecord.archivedIssueCount;
      if (runRecord.requestedTaskId) {
        this.summary.lastRequestedTaskId = runRecord.requestedTaskId;
      } else {
        delete this.summary.lastRequestedTaskId;
      }
      this.summary.lastRunArtifactId = artifact.id;
      this.summary.lastRunLinks = runRecord.links;
      this.summary.artifactRetentionRuns = artifactRetention.retentionRuns;
      this.summary.artifactHistoryRuns = artifactRetention.historyRuns;
      this.summary.retainedArtifactCount = artifactRetention.retainedCount;
      this.summary.archivedArtifactCount = artifactRetention.archivedCount;
      this.summary.prunedArtifactCount += artifactRetention.prunedCount;
      this.summary.lastPrunedArtifactCount = artifactRetention.prunedCount;
      await this.persistLedgerRun(detail, artifactRetention);
      await this.refreshIssueDossierArtifacts(result.issues.map((issue) => issue.id));

      return detail;
    } finally {
      this.summary.running = false;
      this.summary.pendingTaskCount = this.dirtyTaskIds.size;
    }
  }

  private async selectTasksForRun(
    options: GatewayIssueAuditExecutionOptions
  ): Promise<TaskState[] | undefined> {
    if (options.scope === "task") {
      if (!options.taskId) {
        throw new Error("taskId is required for task-scoped issue audit runs");
      }

      const task = await this.env.sessionStore.getTask(options.taskId);
      if (!task) {
        if (options.failWhenMissingTask) {
          throw new Error(`Task ${options.taskId} not found`);
        }
        return undefined;
      }

      return [task];
    }

    const allTasks = await this.env.sessionStore.listTasks();
    if (options.trigger === "manual") {
      return allTasks;
    }

    const activeTasks = allTasks.filter((task) => !isTerminalTaskStatus(task.status));
    const dirtyTasks = allTasks.filter((task) => this.dirtyTaskIds.has(task.id));
    const taskMap = new Map<string, TaskState>();
    const initialTasks = this.summary.runCount === 0 ? allTasks : [...activeTasks, ...dirtyTasks];
    for (const task of initialTasks) {
      taskMap.set(task.id, task);
    }

    return [...taskMap.values()];
  }

  private async auditTasksInternal(
    tasks: TaskState[],
    context: {
      runId: string;
      trigger: GatewayIssueAuditRunTrigger;
      scope: GatewayIssueAuditRunScope;
      trailLimit: number;
      rollupLimit: number;
      rollupHistoryLimit: number;
    }
  ): Promise<{
    scannedTaskCount: number;
    updatedTaskCount: number;
    introduced: GatewayIssueAuditChangeRecord[];
    archived: GatewayIssueAuditChangeRecord[];
    issues: GatewayIssueRecord[];
    summary: GatewayIssueSummary;
    tasks: GatewayIssueAuditTaskRecord[];
    coldHistory: {
      affectedIssueCount: number;
      artifactUpsertCount: number;
      archivedSegmentCount: number;
      archivedEntryCount: number;
    };
  }> {
    let updatedTaskCount = 0;
    const introduced: GatewayIssueAuditChangeRecord[] = [];
    const archived: GatewayIssueAuditChangeRecord[] = [];
    const issues: GatewayIssueRecord[] = [];
    const taskResults: GatewayIssueAuditTaskRecord[] = [];
    let coldHistoryAffectedIssueCount = 0;
    let coldHistoryArtifactUpsertCount = 0;
    let coldHistoryArchivedSegmentCount = 0;
    let coldHistoryArchivedEntryCount = 0;

    for (const task of tasks) {
      const previousMetadata = stringifyMetadata(task);
      const previousIssues = new Map(
        listStoredGatewayIssueRecords(task).map((issue) => [issue.id, issue] as const)
      );
      const currentIssues = await collectGatewayCurrentIssuesForTask(this.env, task);
      const observed = observeGatewayIssues(task, currentIssues, context);
      const metadataUpdated = stringifyMetadata(observed.task) !== previousMetadata;
      if (metadataUpdated) {
        await this.persistTaskState(observed.task);
        updatedTaskCount += 1;
      }
      const storedIssues = listStoredGatewayIssueRecords(observed.task);
      const nextIssues = new Map(storedIssues.map((issue) => [issue.id, issue] as const));
      for (const issue of nextIssues.values()) {
        const previous = previousIssues.get(issue.id);
        if (!previous?.currentlyDetected && issue.currentlyDetected) {
          introduced.push(createIssueChange(issue));
        }
      }
      for (const issue of previousIssues.values()) {
        const next = nextIssues.get(issue.id);
        if (issue.currentlyDetected && !next?.currentlyDetected) {
          archived.push(createIssueChange(next ?? issue));
        }
      }
      issues.push(...storedIssues);
      const taskColdHistoryIssueIds = new Set<string>();
      let taskColdHistoryArtifactUpserts = 0;
      let taskColdHistoryArchivedSegments = 0;
      let taskColdHistoryArchivedEntries = 0;
      for (const archive of observed.coldHistoryArchives) {
        const issue = nextIssues.get(archive.issueId) ?? previousIssues.get(archive.issueId);
        if (!issue) {
          continue;
        }
        taskColdHistoryIssueIds.add(archive.issueId);
        taskColdHistoryArchivedSegments += archive.rollups.length;
        taskColdHistoryArchivedEntries += archive.rollups.reduce((count, rollup) => count + rollup.totalEntries, 0);
        const persistedArtifact = await persistGatewayIssueAuditColdHistoryArtifact(
          this.env,
          observed.task,
          issue,
          toColdHistoryRecords(archive.rollups),
          {
            visibleRollupLimit: this.provenanceRollupBuckets,
            visibleHistoryLimit: this.provenanceRollupHistorySegments
          }
        );
        if (persistedArtifact) {
          taskColdHistoryArtifactUpserts += 1;
        }
      }
      coldHistoryAffectedIssueCount += taskColdHistoryIssueIds.size;
      coldHistoryArtifactUpsertCount += taskColdHistoryArtifactUpserts;
      coldHistoryArchivedSegmentCount += taskColdHistoryArchivedSegments;
      coldHistoryArchivedEntryCount += taskColdHistoryArchivedEntries;
      taskResults.push(buildTaskRecordWithColdHistory(observed.task, storedIssues, metadataUpdated, {
        affectedIssueCount: taskColdHistoryIssueIds.size,
        artifactUpsertCount: taskColdHistoryArtifactUpserts,
        archivedSegmentCount: taskColdHistoryArchivedSegments,
        archivedEntryCount: taskColdHistoryArchivedEntries
      }));
      if (this.eventHub) {
        for (const issue of storedIssues) {
          const detail = await getGatewayIssueDetail(this.env, this.eventHub, issue.id, {
            visibility: {
              scope: "all",
              admin: true
            }
          });
          if (detail) {
            await persistGatewayIssueDossierArtifact(this.env, detail);
          }
        }
      }
    }

    return {
      scannedTaskCount: tasks.length,
      updatedTaskCount,
      introduced,
      archived,
      issues,
      summary: summarizeIssues(issues),
      tasks: taskResults,
      coldHistory: {
        affectedIssueCount: coldHistoryAffectedIssueCount,
        artifactUpsertCount: coldHistoryArtifactUpsertCount,
        archivedSegmentCount: coldHistoryArchivedSegmentCount,
        archivedEntryCount: coldHistoryArchivedEntryCount
      }
    };
  }

  private async refreshSummaryCounts(): Promise<void> {
    const tasks = await this.env.sessionStore.listTasks();
    this.summary.artifactSourceInventory = await this.reconcileArtifactSourceInventory(tasks);
    const preservation = this.summary.repairCoverage.preservation ?? createEmptyRepairCoveragePreservationSummary();
    let currentlyDetectedCount = 0;
    let historicalCount = 0;
    for (const task of tasks) {
      for (const issue of listStoredGatewayIssueRecords(task)) {
        if (issue.currentlyDetected) {
          currentlyDetectedCount += 1;
        } else {
          historicalCount += 1;
        }
      }
    }

    this.summary.currentlyDetectedCount = currentlyDetectedCount;
    this.summary.historicalCount = historicalCount;
    this.summary.coldHistory = await summarizeColdHistoryState(this.env, tasks);
    this.summary.repairSummary = summarizeGatewayIssueAuditRepairFleet(tasks);
    this.summary.repairCoverage = {
      ...await summarizeGatewayIssueAuditRepairCoverageFleet(this.env, tasks),
      preservation
    };
  }

  private async reconcileArtifactSourceInventory(
    tasks: TaskState[]
  ): Promise<GatewayIssueAuditArtifactSourceInventorySummary> {
    const artifacts = await this.env.artifactStore.list();
    const expected = new Map<string, {
      artifactId: string;
      taskId: string;
      issueId: string;
      source: "issue_dossier" | "cold_history_artifact";
      updatedAt: string;
    }>();
    for (const artifact of artifacts) {
      const identity = resolveArtifactSourceIdentityFromArtifact(artifact);
      if (!identity) {
        continue;
      }
      expected.set(identity.artifactId, {
        ...identity,
        updatedAt: artifact.updatedAt ?? artifact.createdAt
      });
    }

    if (expected.size === 0) {
      return createEmptyArtifactSourceInventorySummary();
    }

    const persistedLedger = await readGatewayIssueAuditLedger(this.env);
    const ledgerSources = persistedLedger?.artifactSources ?? {};
    const taskById = new Map(tasks.map((task) => [task.id, task] as const));
    let reconciledLedgerCount = 0;
    let reconciledTaskShadowCount = 0;

    for (const record of expected.values()) {
      const ledgerRecord = ledgerSources[record.artifactId];
      if (
        !ledgerRecord
        || ledgerRecord.taskId !== record.taskId
        || ledgerRecord.issueId !== record.issueId
        || ledgerRecord.source !== record.source
      ) {
        reconciledLedgerCount += 1;
        await upsertGatewayIssueAuditArtifactSourceRecord(this.env, record);
      }

      const task = taskById.get(record.taskId);
      if (!task) {
        continue;
      }
      const shadowRecord = readGatewayIssueArtifactSourceRegistry(task)[record.artifactId];
      if (
        !shadowRecord
        || shadowRecord.issueId !== record.issueId
        || shadowRecord.source !== record.source
      ) {
        const nextTask = upsertGatewayIssueArtifactSourceShadow(task, record);
        await this.persistTaskState(nextTask);
        taskById.set(record.taskId, nextTask);
        reconciledTaskShadowCount += 1;
      }
    }

    const finalLedger = await readGatewayIssueAuditLedger(this.env);
    const finalLedgerCount = Object.keys(finalLedger?.artifactSources ?? {}).length;
    let finalTaskShadowCount = 0;
    for (const task of taskById.values()) {
      finalTaskShadowCount += Object.keys(readGatewayIssueArtifactSourceRegistry(task)).length;
    }

    return {
      status: "healthy",
      artifactBackedCount: expected.size,
      ledgerRecordCount: finalLedgerCount,
      taskShadowRecordCount: finalTaskShadowCount,
      missingLedgerCount: 0,
      missingTaskShadowCount: 0,
      reconciledLedgerCount,
      reconciledTaskShadowCount,
      ...(reconciledLedgerCount > 0 || reconciledTaskShadowCount > 0
        ? { lastReconciledAt: this.env.clock.now() }
        : {})
    };
  }

  private async persistSummaryOnly(): Promise<void> {
    const existing = await readGatewayIssueAuditLedger(this.env);
    if (!existing) {
      return;
    }

    await writeGatewayIssueAuditLedger(this.env, {
      ...existing,
      summary: {
        ...existing.summary,
        ...this.summary
      }
    });
  }

  private async persistLedgerRun(
    detail: GatewayIssueAuditStoredRunDetail,
    artifactRetention: GatewayIssueAuditArtifactRetentionResult
  ): Promise<void> {
    const existing = await readGatewayIssueAuditLedger(this.env);
    const decorateRun = (run: GatewayIssueAuditRunRecord): GatewayIssueAuditRunRecord => {
      const retention = artifactRetention.byRunId.get(run.runId);
      return {
        ...run,
        ...(retention ? { artifactId: retention.artifactId } : {}),
        ...(retention ? { artifactRetentionState: retention.retentionState } : {})
      };
    };

    const recentRuns = [
      decorateRun(detail.run),
      ...(existing?.recentRuns ?? []).filter((run) => run.runId !== detail.run.runId)
        .map((run) => decorateRun(run))
    ].slice(0, artifactRetention.historyRuns);
    const retainedRunIds = new Set(recentRuns.map((run) => run.runId));
    const runDetails = {
      ...(existing?.runDetails ?? {}),
      [detail.run.runId]: {
        ...detail,
        run: decorateRun(detail.run)
      }
    } as Record<string, GatewayIssueAuditStoredRunDetail>;

    for (const [runId, storedDetail] of Object.entries(runDetails)) {
      if (runId === detail.run.runId) {
        continue;
      }
      runDetails[runId] = {
        ...storedDetail,
        run: decorateRun(storedDetail.run)
      };
    }

    for (const runId of Object.keys(runDetails)) {
      if (!retainedRunIds.has(runId)) {
        delete runDetails[runId];
      }
    }

    await writeGatewayIssueAuditLedger(this.env, {
      version: 1,
      summary: this.inspect(),
      recentRuns,
      runDetails,
      ...(existing?.recentReconciles ? { recentReconciles: existing.recentReconciles } : {}),
      ...(existing?.reconcileDetails ? { reconcileDetails: existing.reconcileDetails } : {}),
      ...(existing?.artifactSources ? { artifactSources: existing.artifactSources } : {})
    });
  }

  private async persistLedgerReconcile(
    detail: GatewayIssueAuditStoredColdHistoryReconcileDetail,
    artifactRetention: GatewayIssueAuditColdHistoryReconcileArtifactRetentionResult
  ): Promise<void> {
    const existing = await readGatewayIssueAuditLedger(this.env);
    const decorateReconcile = (
      operation: GatewayIssueAuditColdHistoryReconcileRecord
    ): GatewayIssueAuditColdHistoryReconcileRecord => {
      const retention = artifactRetention.byReconcileId.get(operation.reconcileId);
      return {
        ...operation,
        ...(retention ? { artifactId: retention.artifactId } : {}),
        ...(retention ? { artifactRetentionState: retention.retentionState } : {})
      };
    };

    const recentReconciles = [
      decorateReconcile(detail.operation),
      ...((existing?.recentReconciles ?? []).filter((entry) => entry.reconcileId !== detail.operation.reconcileId)
        .map((entry) => decorateReconcile(entry)))
    ].filter((entry) => artifactRetention.byReconcileId.has(entry.reconcileId))
      .slice(0, artifactRetention.historyEntryCapacity);
    const retainedReconcileIds = new Set(recentReconciles.map((entry) => entry.reconcileId));
    await this.guardPendingRepairCoverageBeforeReconcileDetailPrune(existing, retainedReconcileIds);
    const reconcileDetails = {
      ...(existing?.reconcileDetails ?? {}),
      [detail.operation.reconcileId]: {
        ...detail,
        operation: decorateReconcile(detail.operation)
      }
    } as Record<string, GatewayIssueAuditStoredColdHistoryReconcileDetail>;

    for (const [reconcileId, storedDetail] of Object.entries(reconcileDetails)) {
      if (reconcileId === detail.operation.reconcileId) {
        continue;
      }
      reconcileDetails[reconcileId] = {
        ...storedDetail,
        operation: decorateReconcile(storedDetail.operation)
      };
    }

    for (const reconcileId of Object.keys(reconcileDetails)) {
      if (!retainedReconcileIds.has(reconcileId)) {
        delete reconcileDetails[reconcileId];
      }
    }

    await writeGatewayIssueAuditLedger(this.env, {
      version: 1,
      summary: this.inspect(),
      recentRuns: existing?.recentRuns ?? [],
      recentReconciles,
      ...(existing?.runDetails ? { runDetails: existing.runDetails } : {}),
      reconcileDetails,
      ...(existing?.artifactSources ? { artifactSources: existing.artifactSources } : {})
    });
  }
}
