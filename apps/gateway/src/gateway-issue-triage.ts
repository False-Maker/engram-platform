import type { JsonObject, TaskState } from "@engram/shared-types";

import type {
  GatewayIssueAuditArtifactRetentionState,
  GatewayIssueAuditRepairCoverageHealth,
  GatewayIssueAuditRepairCoveragePreservationFallbackSource,
  GatewayIssueAuditRepairCoveragePreservation,
  GatewayIssueAuditRepairCoveragePreservationPolicy,
  GatewayIssueAuditRepairCoveragePreservationTrigger,
  GatewayIssueAuditRepairCoverageSource,
  GatewayIssueAuditRepairCoverageStatus,
  GatewayIssueAuditColdHistoryIntegrityReason,
  GatewayIssueAuditRepairFleetSummary,
  GatewayIssueAuditRepairSummary,
  GatewayIssueAuditReferenceSnapshot,
  GatewayIssueAuditTrailEntry,
  GatewayIssueAuditTrailEvent,
  GatewayIssueAuditTrailRollupRecord,
  GatewayIssueAuditTrailRollupSummary,
  GatewayIssueAuditRunScope,
  GatewayIssueAuditRunTrigger,
  GatewayIssueAuditProvenance,
  GatewayIssueRecord,
  GatewayIssueTriageInput,
  GatewayIssueTriageState,
  GatewayRequestAuditContext
} from "./gateway-api-types.js";
import {
  buildGatewayIssueAuditRunArtifactId,
  buildGatewayIssueAuditRunLinks
} from "./gateway-issue-audit-run-artifact.js";
import { buildGatewayIssueAuditColdHistoryReconcileLinks } from "./gateway-issue-audit-cold-history-reconcile-artifact.js";

type StoredGatewayIssueTriageState = GatewayIssueTriageState;
type StoredGatewayIssueSnapshot = Omit<GatewayIssueRecord, "triage">;
type StoredGatewayIssueAuditReferenceState = {
  runId: string;
  observedAt: string;
  trigger?: GatewayIssueAuditRunTrigger;
  scope?: GatewayIssueAuditRunScope;
};
type StoredGatewayIssueAuditTrailEntry = StoredGatewayIssueAuditReferenceState & {
  event: GatewayIssueAuditTrailEvent;
  currentlyDetected: boolean;
};
type StoredGatewayIssueAuditTrailSummary = {
  totalEntries: number;
  detectedEntries: number;
  archivedEntries: number;
  droppedEntries: number;
  firstObservedAt: string;
  lastObservedAt: string;
  firstRunId: string;
  lastRunId: string;
};
type StoredGatewayIssueAuditTrailRollup = {
  totalEntries: number;
  detectedEntries: number;
  archivedEntries: number;
  firstObservedAt: string;
  lastObservedAt: string;
  firstRunId: string;
  lastRunId: string;
};
export type GatewayIssueAuditColdHistoryRollup = StoredGatewayIssueAuditTrailRollup;
type StoredGatewayIssueAuditTrailRollupHistorySummary = GatewayIssueAuditTrailRollupSummary;
type StoredGatewayIssueRepairCoveragePreservationState = GatewayIssueAuditRepairCoveragePreservation;
type StoredGatewayIssueRepairSummaryState = {
  count: number;
  applyCount: number;
  dryRunCount: number;
  lastReconcileId: string;
  lastReconcileArtifactId?: string;
  lastReason?: GatewayIssueAuditColdHistoryIntegrityReason;
  lastReconciledAt?: string;
  preservation?: StoredGatewayIssueRepairCoveragePreservationState;
};
type StoredGatewayIssueObservationState = {
  firstObservedAt: string;
  lastObservedAt: string;
  occurrenceCount: number;
  currentlyDetected: boolean;
  cycleObservedAt: string;
  lastAuditRunId?: string;
  lastAuditTrigger?: GatewayIssueAuditRunTrigger;
  lastAuditScope?: GatewayIssueAuditRunScope;
  firstDetectedByRunId?: string;
  lastDetectedByRunId?: string;
  lastArchivedByRunId?: string;
  auditTrail?: StoredGatewayIssueAuditTrailEntry[];
  auditTrailRollups?: StoredGatewayIssueAuditTrailRollup[];
  auditTrailRollupHistory?: StoredGatewayIssueAuditTrailRollup[];
  auditTrailRollupHistorySummary?: StoredGatewayIssueAuditTrailRollupHistorySummary;
  auditTrailDroppedCount?: number;
  auditTrailSummary?: StoredGatewayIssueAuditTrailSummary;
  repairSummary?: StoredGatewayIssueRepairSummaryState;
  auditReferences?: {
    firstDetected?: StoredGatewayIssueAuditReferenceState;
    lastDetected?: StoredGatewayIssueAuditReferenceState;
    lastArchived?: StoredGatewayIssueAuditReferenceState;
    lastAudit?: StoredGatewayIssueAuditReferenceState;
  };
};

type StoredGatewayIssueArtifactSourceState = {
  artifactId: string;
  issueId: string;
  source: "issue_dossier" | "cold_history_artifact";
  updatedAt: string;
};

const GATEWAY_ISSUE_TRIAGE_METADATA_KEY = "gatewayIssueTriage";
const GATEWAY_ISSUE_REGISTRY_METADATA_KEY = "gatewayIssueRegistry";
const GATEWAY_ISSUE_OBSERVATION_METADATA_KEY = "gatewayIssueObservations";
const GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY = "gatewayIssueArtifactSources";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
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

function normalizeRepairCoverageStatus(
  value: unknown
): GatewayIssueAuditRepairCoverageStatus | undefined {
  return value === "durable" || value === "backfill_pending" || value === "absent"
    ? value
    : undefined;
}

function normalizeRepairCoverageHealth(
  value: unknown
): GatewayIssueAuditRepairCoverageHealth | undefined {
  return value === "idle" || value === "healthy" || value === "degraded" || value === "critical"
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
  return value === "artifact_id"
    || value === "artifact_payload"
    || value === "artifact_registry"
    || value === "task_metadata_shadow"
    ? value
    : undefined;
}

function readStoredGatewayIssueArtifactSourceState(
  value: unknown
): StoredGatewayIssueArtifactSourceState | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const artifactId = normalizeString(value.artifactId);
  const issueId = normalizeString(value.issueId);
  const updatedAt = normalizeString(value.updatedAt);
  const source = value.source === "issue_dossier" || value.source === "cold_history_artifact"
    ? value.source
    : undefined;
  if (!artifactId || !issueId || !updatedAt || !source) {
    return undefined;
  }

  return {
    artifactId,
    issueId,
    source,
    updatedAt
  };
}

function readStoredGatewayIssueRepairCoveragePreservation(
  value: unknown
): StoredGatewayIssueRepairCoveragePreservationState | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const policy = normalizeRepairCoveragePreservationPolicy(value.policy);
  const trigger = normalizeRepairCoveragePreservationTrigger(value.trigger);
  const fallbackSource = normalizeRepairCoveragePreservationFallbackSource(value.fallbackSource);
  const preservedAt = normalizeString(value.preservedAt);
  const coverageStatus = normalizeRepairCoverageStatus(value.coverageStatus);
  const coverageHealth = normalizeRepairCoverageHealth(value.coverageHealth);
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

function readStoredGatewayIssueTriageState(value: unknown): StoredGatewayIssueTriageState | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const status = value.status;
  if (status !== "open" && status !== "acknowledged" && status !== "resolved") {
    return undefined;
  }

  const observedAt = normalizeString(value.observedAt);
  const updatedAt = normalizeString(value.updatedAt);
  if (!observedAt || !updatedAt) {
    return undefined;
  }

  const note = normalizeString(value.note);
  const actorPrincipalId = normalizeString(value.actorPrincipalId);
  const actorPrincipalDisplayName = normalizeString(value.actorPrincipalDisplayName);
  const actorRequestId = normalizeString(value.actorRequestId);

  return {
    status,
    observedAt,
    updatedAt,
    ...(note ? { note } : {}),
    ...(actorPrincipalId ? { actorPrincipalId } : {}),
    ...(actorPrincipalDisplayName ? { actorPrincipalDisplayName } : {}),
    ...(actorRequestId ? { actorRequestId } : {})
  };
}

function readGatewayIssueTriageMap(task: Pick<TaskState, "metadata">): Record<string, StoredGatewayIssueTriageState> {
  const raw = isObject(task.metadata) ? task.metadata[GATEWAY_ISSUE_TRIAGE_METADATA_KEY] : undefined;
  if (!isObject(raw)) {
    return {};
  }

  const map: Record<string, StoredGatewayIssueTriageState> = {};
  for (const [issueId, value] of Object.entries(raw)) {
    const triage = readStoredGatewayIssueTriageState(value);
    if (triage) {
      map[issueId] = triage;
    }
  }

  return map;
}

function readStoredGatewayIssueSnapshot(value: unknown): StoredGatewayIssueSnapshot | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const id = normalizeString(value.id);
  const scope = value.scope;
  const severity = value.severity;
  const code = normalizeString(value.code);
  const title = normalizeString(value.title);
  const message = normalizeString(value.message);
  const createdAt = normalizeString(value.createdAt);
  if (
    !id
    || (scope !== "task" && scope !== "execution_run")
    || (severity !== "error" && severity !== "warning")
    || !code
    || !title
    || !message
    || !createdAt
  ) {
    return undefined;
  }

  const taskId = normalizeString(value.taskId);
  const runId = normalizeString(value.runId);
  const sessionId = normalizeString(value.sessionId);
  const workspaceId = normalizeString(value.workspaceId);
  const principalId = normalizeString(value.principalId);
  const currentlyDetected = typeof value.currentlyDetected === "boolean" ? value.currentlyDetected : false;
  const firstObservedAt = normalizeString(value.firstObservedAt) ?? createdAt;
  const lastObservedAt = normalizeString(value.lastObservedAt) ?? createdAt;
  const occurrenceCount = typeof value.occurrenceCount === "number" && Number.isFinite(value.occurrenceCount)
    ? Math.max(1, Math.trunc(value.occurrenceCount))
    : 1;

  return {
    id,
    scope,
    severity,
    code,
    title,
    message,
    ...(taskId ? { taskId } : {}),
    ...(runId ? { runId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(principalId ? { principalId } : {}),
    createdAt,
    currentlyDetected,
    firstObservedAt,
    lastObservedAt,
    occurrenceCount
  };
}

function readGatewayIssueSnapshotRegistry(task: Pick<TaskState, "metadata">): Record<string, StoredGatewayIssueSnapshot> {
  const raw = isObject(task.metadata) ? task.metadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY] : undefined;
  if (!isObject(raw)) {
    return {};
  }

  const registry: Record<string, StoredGatewayIssueSnapshot> = {};
  for (const [issueId, value] of Object.entries(raw)) {
    const snapshot = readStoredGatewayIssueSnapshot(value);
    if (snapshot) {
      registry[issueId] = snapshot;
    }
  }

  return registry;
}

function readStoredGatewayIssueObservationState(value: unknown): StoredGatewayIssueObservationState | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const firstObservedAt = normalizeString(value.firstObservedAt);
  const lastObservedAt = normalizeString(value.lastObservedAt);
  const cycleObservedAt = normalizeString(value.cycleObservedAt);
  const occurrenceCount = typeof value.occurrenceCount === "number" && Number.isFinite(value.occurrenceCount)
    ? Math.max(1, Math.trunc(value.occurrenceCount))
    : undefined;
  if (!firstObservedAt || !lastObservedAt || !cycleObservedAt || !occurrenceCount) {
    return undefined;
  }

  const readReference = (referenceValue: unknown): StoredGatewayIssueAuditReferenceState | undefined => {
    if (!isObject(referenceValue)) {
      return undefined;
    }

    const runId = normalizeString(referenceValue.runId);
    const observedAt = normalizeString(referenceValue.observedAt);
    if (!runId || !observedAt) {
      return undefined;
    }

    return {
      runId,
      observedAt,
      ...(referenceValue.trigger === "startup" || referenceValue.trigger === "interval" || referenceValue.trigger === "write_path" || referenceValue.trigger === "manual"
        ? { trigger: referenceValue.trigger }
        : {}),
      ...(referenceValue.scope === "task" || referenceValue.scope === "all"
        ? { scope: referenceValue.scope }
      : {})
    };
  };

  const readTrailEntry = (entryValue: unknown): StoredGatewayIssueAuditTrailEntry | undefined => {
    const reference = readReference(entryValue);
    if (!reference || !isObject(entryValue)) {
      return undefined;
    }

    const event = entryValue.event;
    if (event !== "detected" && event !== "archived") {
      return undefined;
    }

    return {
      ...reference,
      event,
      currentlyDetected: Boolean(entryValue.currentlyDetected)
    };
  };

  const readTrailSummary = (summaryValue: unknown): StoredGatewayIssueAuditTrailSummary | undefined => {
    if (!isObject(summaryValue)) {
      return undefined;
    }

    const totalEntries = normalizeCount(summaryValue.totalEntries);
    const detectedEntries = normalizeCount(summaryValue.detectedEntries);
    const archivedEntries = normalizeCount(summaryValue.archivedEntries);
    const droppedEntries = normalizeCount(summaryValue.droppedEntries);
    const firstObservedAt = normalizeString(summaryValue.firstObservedAt);
    const lastObservedAt = normalizeString(summaryValue.lastObservedAt);
    const firstRunId = normalizeString(summaryValue.firstRunId);
    const lastRunId = normalizeString(summaryValue.lastRunId);
    if (
      totalEntries === undefined
      || detectedEntries === undefined
      || archivedEntries === undefined
      || droppedEntries === undefined
      || !firstObservedAt
      || !lastObservedAt
      || !firstRunId
      || !lastRunId
    ) {
      return undefined;
    }

    return {
      totalEntries,
      detectedEntries,
      archivedEntries,
      droppedEntries,
      firstObservedAt,
      lastObservedAt,
      firstRunId,
      lastRunId
    };
  };

  const readTrailRollup = (rollupValue: unknown): StoredGatewayIssueAuditTrailRollup | undefined => {
    if (!isObject(rollupValue)) {
      return undefined;
    }

    const totalEntries = normalizeCount(rollupValue.totalEntries);
    const detectedEntries = normalizeCount(rollupValue.detectedEntries);
    const archivedEntries = normalizeCount(rollupValue.archivedEntries);
    const firstObservedAt = normalizeString(rollupValue.firstObservedAt);
    const lastObservedAt = normalizeString(rollupValue.lastObservedAt);
    const firstRunId = normalizeString(rollupValue.firstRunId);
    const lastRunId = normalizeString(rollupValue.lastRunId);
    if (
      totalEntries === undefined
      || detectedEntries === undefined
      || archivedEntries === undefined
      || !firstObservedAt
      || !lastObservedAt
      || !firstRunId
      || !lastRunId
    ) {
      return undefined;
    }

    return {
      totalEntries,
      detectedEntries,
      archivedEntries,
      firstObservedAt,
      lastObservedAt,
      firstRunId,
      lastRunId
    };
  };

  const readTrailRollupSummary = (summaryValue: unknown): StoredGatewayIssueAuditTrailRollupHistorySummary | undefined => {
    if (!isObject(summaryValue)) {
      return undefined;
    }

    const totalRollups = normalizeCount(summaryValue.totalRollups);
    const totalEntries = normalizeCount(summaryValue.totalEntries);
    const detectedEntries = normalizeCount(summaryValue.detectedEntries);
    const archivedEntries = normalizeCount(summaryValue.archivedEntries);
    const firstObservedAt = normalizeString(summaryValue.firstObservedAt);
    const lastObservedAt = normalizeString(summaryValue.lastObservedAt);
    const firstRunId = normalizeString(summaryValue.firstRunId);
    const lastRunId = normalizeString(summaryValue.lastRunId);
    if (
      totalRollups === undefined
      || totalEntries === undefined
      || detectedEntries === undefined
      || archivedEntries === undefined
      || !firstObservedAt
      || !lastObservedAt
      || !firstRunId
      || !lastRunId
    ) {
      return undefined;
    }

    return {
      totalRollups,
      totalEntries,
      detectedEntries,
      archivedEntries,
      firstObservedAt,
      lastObservedAt,
      firstRunId,
      lastRunId
    };
  };

  const readRepairSummary = (repairValue: unknown): StoredGatewayIssueRepairSummaryState | undefined => {
    if (!isObject(repairValue)) {
      return undefined;
    }

    const count = normalizeCount(repairValue.count);
    const lastReconcileId = normalizeString(repairValue.lastReconcileId);
    if (count === undefined || !lastReconcileId) {
      return undefined;
    }

    return {
      count,
      applyCount: normalizeCount(repairValue.applyCount) ?? count,
      dryRunCount: normalizeCount(repairValue.dryRunCount) ?? 0,
      lastReconcileId,
      ...(normalizeString(repairValue.lastReconcileArtifactId)
        ? { lastReconcileArtifactId: normalizeString(repairValue.lastReconcileArtifactId)! }
        : {}),
      ...(normalizeRepairReason(repairValue.lastReason)
        ? { lastReason: normalizeRepairReason(repairValue.lastReason)! }
        : {}),
      ...(normalizeString(repairValue.lastReconciledAt)
        ? { lastReconciledAt: normalizeString(repairValue.lastReconciledAt)! }
        : {}),
      ...(readStoredGatewayIssueRepairCoveragePreservation(repairValue.preservation)
        ? { preservation: readStoredGatewayIssueRepairCoveragePreservation(repairValue.preservation)! }
        : {})
    };
  };

  const auditReferences = isObject(value.auditReferences)
    ? {
        ...(readReference(value.auditReferences.firstDetected) ? { firstDetected: readReference(value.auditReferences.firstDetected)! } : {}),
        ...(readReference(value.auditReferences.lastDetected) ? { lastDetected: readReference(value.auditReferences.lastDetected)! } : {}),
        ...(readReference(value.auditReferences.lastArchived) ? { lastArchived: readReference(value.auditReferences.lastArchived)! } : {}),
        ...(readReference(value.auditReferences.lastAudit) ? { lastAudit: readReference(value.auditReferences.lastAudit)! } : {})
      }
    : undefined;

  const auditTrail = Array.isArray(value.auditTrail)
    ? value.auditTrail.flatMap((entry) => {
        const parsed = readTrailEntry(entry);
        return parsed ? [parsed] : [];
      })
    : undefined;
  const auditTrailRollups = Array.isArray(value.auditTrailRollups)
    ? value.auditTrailRollups.flatMap((rollup) => {
        const parsed = readTrailRollup(rollup);
        return parsed ? [parsed] : [];
      })
    : undefined;
  const auditTrailRollupHistory = Array.isArray(value.auditTrailRollupHistory)
    ? value.auditTrailRollupHistory.flatMap((rollup) => {
        const parsed = readTrailRollup(rollup);
        return parsed ? [parsed] : [];
      })
    : undefined;
  const auditTrailRollupHistorySummary = readTrailRollupSummary(value.auditTrailRollupHistorySummary);
  const auditTrailSummary = readTrailSummary(value.auditTrailSummary);
  const repairSummary = readRepairSummary(value.repairSummary);

  return {
    firstObservedAt,
    lastObservedAt,
    occurrenceCount,
    currentlyDetected: Boolean(value.currentlyDetected),
    cycleObservedAt,
    ...(normalizeString(value.lastAuditRunId) ? { lastAuditRunId: normalizeString(value.lastAuditRunId)! } : {}),
    ...(value.lastAuditTrigger === "startup" || value.lastAuditTrigger === "interval" || value.lastAuditTrigger === "write_path" || value.lastAuditTrigger === "manual"
      ? { lastAuditTrigger: value.lastAuditTrigger }
      : {}),
    ...(value.lastAuditScope === "task" || value.lastAuditScope === "all"
      ? { lastAuditScope: value.lastAuditScope }
      : {}),
    ...(normalizeString(value.firstDetectedByRunId) ? { firstDetectedByRunId: normalizeString(value.firstDetectedByRunId)! } : {}),
    ...(normalizeString(value.lastDetectedByRunId) ? { lastDetectedByRunId: normalizeString(value.lastDetectedByRunId)! } : {}),
    ...(normalizeString(value.lastArchivedByRunId) ? { lastArchivedByRunId: normalizeString(value.lastArchivedByRunId)! } : {}),
    ...(auditTrail && auditTrail.length > 0 ? { auditTrail } : {}),
    ...(auditTrailRollups && auditTrailRollups.length > 0 ? { auditTrailRollups } : {}),
    ...(auditTrailRollupHistory && auditTrailRollupHistory.length > 0 ? { auditTrailRollupHistory } : {}),
    ...(auditTrailRollupHistorySummary ? { auditTrailRollupHistorySummary } : {}),
    ...(normalizeCount(value.auditTrailDroppedCount) !== undefined
      ? { auditTrailDroppedCount: normalizeCount(value.auditTrailDroppedCount)! }
      : {}),
    ...(auditTrailSummary ? { auditTrailSummary } : {}),
    ...(repairSummary ? { repairSummary } : {}),
    ...(auditReferences && Object.keys(auditReferences).length > 0 ? { auditReferences } : {})
  };
}

function readGatewayIssueObservationRegistry(
  task: Pick<TaskState, "metadata">
): Record<string, StoredGatewayIssueObservationState> {
  const raw = isObject(task.metadata) ? task.metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] : undefined;
  if (!isObject(raw)) {
    return {};
  }

  const registry: Record<string, StoredGatewayIssueObservationState> = {};
  for (const [issueId, value] of Object.entries(raw)) {
    const observation = readStoredGatewayIssueObservationState(value);
    if (observation) {
      registry[issueId] = observation;
    }
  }

  return registry;
}

export function readGatewayIssueArtifactSourceRegistry(
  task: Pick<TaskState, "metadata">
): Record<string, StoredGatewayIssueArtifactSourceState> {
  const raw = isObject(task.metadata) ? task.metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY] : undefined;
  if (!isObject(raw)) {
    return {};
  }

  const registry: Record<string, StoredGatewayIssueArtifactSourceState> = {};
  for (const [artifactId, value] of Object.entries(raw)) {
    const record = readStoredGatewayIssueArtifactSourceState(value);
    if (record) {
      registry[artifactId] = record;
    }
  }

  return registry;
}

function buildIssueScopedRepairLinks(
  issueId: string,
  summary: Pick<StoredGatewayIssueRepairSummaryState, "lastReconcileId" | "lastReconcileArtifactId">
): GatewayIssueAuditRepairSummary["links"] {
  const reconcileLinks = buildGatewayIssueAuditColdHistoryReconcileLinks({
    reconcileId: summary.lastReconcileId
  });

  return {
    reconcile: reconcileLinks.self,
    ...(summary.lastReconcileArtifactId
      ? { reconcileArtifact: `/api/v1/artifacts/${encodeURIComponent(summary.lastReconcileArtifactId)}` }
      : { reconcileArtifact: reconcileLinks.artifact }),
    reconciles: `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issueId)}`,
    reconcilesV1: `/api/v1/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issueId)}`,
    reconcileMutations: `/api/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(issueId)}`,
    reconcileMutationsV1: `/api/v1/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(issueId)}`
  };
}

function createEmptyGatewayIssueRepairFleetSummary(): GatewayIssueAuditRepairFleetSummary {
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

function cloneMetadata(metadata: TaskState["metadata"]): JsonObject | undefined {
  if (!metadata) {
    return undefined;
  }

  return JSON.parse(JSON.stringify(metadata)) as JsonObject;
}

export function resolveGatewayIssueTriageState(
  task: Pick<TaskState, "metadata">,
  issue: Pick<GatewayIssueRecord, "id" | "createdAt">
): GatewayIssueTriageState {
  const triage = readGatewayIssueTriageMap(task)[issue.id];
  if (!triage || triage.observedAt !== issue.createdAt) {
    return {
      status: "open",
      observedAt: issue.createdAt,
      updatedAt: issue.createdAt
    };
  }

  return triage;
}

export function resolveStoredGatewayIssueRecord(
  task: Pick<TaskState, "metadata">,
  issueId: string
): GatewayIssueRecord | undefined {
  const snapshot = readGatewayIssueSnapshotRegistry(task)[issueId];
  if (!snapshot) {
    return undefined;
  }

  return resolveGatewayIssueRecordState(task, {
    ...snapshot,
    triage: {
      status: "open",
      observedAt: snapshot.createdAt,
      updatedAt: snapshot.createdAt
    }
  });
}

function resolveGatewayIssueObservation(
  task: Pick<TaskState, "metadata">,
  snapshot: Pick<GatewayIssueRecord, "id" | "createdAt" | "currentlyDetected" | "firstObservedAt" | "lastObservedAt" | "occurrenceCount">
): Pick<GatewayIssueRecord, "createdAt" | "currentlyDetected" | "firstObservedAt" | "lastObservedAt" | "occurrenceCount"> {
  const observation = readGatewayIssueObservationRegistry(task)[snapshot.id];
  if (!observation) {
    return {
      createdAt: snapshot.createdAt,
      currentlyDetected: snapshot.currentlyDetected,
      firstObservedAt: snapshot.firstObservedAt,
      lastObservedAt: snapshot.lastObservedAt,
      occurrenceCount: snapshot.occurrenceCount
    };
  }

  return {
    createdAt: observation.cycleObservedAt,
    currentlyDetected: observation.currentlyDetected,
    firstObservedAt: observation.firstObservedAt,
    lastObservedAt: observation.lastObservedAt,
    occurrenceCount: observation.occurrenceCount
  };
}

export function resolveGatewayIssueRecordState(
  task: Pick<TaskState, "metadata">,
  issue: GatewayIssueRecord
): GatewayIssueRecord {
  const observation = resolveGatewayIssueObservation(task, issue);
  return {
    ...issue,
    ...observation,
    triage: resolveGatewayIssueTriageState(task, {
      id: issue.id,
      createdAt: observation.createdAt
    })
  };
}

export function resolveGatewayIssueAuditRepairSummary(
  task: Pick<TaskState, "metadata">,
  issueId: string
): GatewayIssueAuditRepairSummary | undefined {
  const repairSummary = readGatewayIssueObservationRegistry(task)[issueId]?.repairSummary;
  if (!repairSummary) {
    return undefined;
  }

  return {
    count: repairSummary.count,
    applyCount: repairSummary.applyCount,
    dryRunCount: repairSummary.dryRunCount,
    lastReconcileId: repairSummary.lastReconcileId,
    ...(repairSummary.lastReconcileArtifactId
      ? { lastReconcileArtifactId: repairSummary.lastReconcileArtifactId }
      : {}),
    ...(repairSummary.lastReason ? { lastReason: repairSummary.lastReason } : {}),
    ...(repairSummary.lastReconciledAt ? { lastReconciledAt: repairSummary.lastReconciledAt } : {}),
    ...(repairSummary.preservation ? { preservation: repairSummary.preservation } : {}),
    links: buildIssueScopedRepairLinks(issueId, repairSummary)
  };
}

function writeGatewayIssueAuditRepairSummaryState(
  task: TaskState,
  issueId: string,
  repairSummary: StoredGatewayIssueRepairSummaryState,
  updatedAt: string
): {
  task: TaskState;
  repair?: GatewayIssueAuditRepairSummary;
} {
  const observationRegistry = readGatewayIssueObservationRegistry(task);
  const observation = observationRegistry[issueId];
  if (!observation) {
    return {
      task
    };
  }

  observationRegistry[issueId] = {
    ...observation,
    repairSummary
  };

  const metadata = cloneMetadata(task.metadata) ?? {};
  metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] = observationRegistry as unknown as JsonObject;
  const nextTask: TaskState = {
    ...task,
    metadata,
    updatedAt
  };
  const repair = resolveGatewayIssueAuditRepairSummary(nextTask, issueId);

  return {
    task: nextTask,
    ...(repair ? { repair } : {})
  };
}

export function hydrateGatewayIssueAuditRepairSummary(
  task: TaskState,
  issueId: string,
  input: {
    count: number;
    applyCount?: number;
    dryRunCount?: number;
    lastReconcileId: string;
    lastReconcileArtifactId?: string;
    lastReason?: GatewayIssueAuditColdHistoryIntegrityReason;
    lastReconciledAt?: string;
    preservation?: GatewayIssueAuditRepairCoveragePreservation;
    updatedAt?: string;
  }
): {
  task: TaskState;
  repair?: GatewayIssueAuditRepairSummary;
} {
  const count = Math.max(0, Math.trunc(input.count));
  if (!input.lastReconcileId || count <= 0) {
    return {
      task
    };
  }

  return writeGatewayIssueAuditRepairSummaryState(task, issueId, {
    count,
    applyCount: Math.max(0, Math.trunc(input.applyCount ?? count)),
    dryRunCount: Math.max(0, Math.trunc(input.dryRunCount ?? 0)),
    lastReconcileId: input.lastReconcileId,
    ...(input.lastReconcileArtifactId ? { lastReconcileArtifactId: input.lastReconcileArtifactId } : {}),
    ...(input.lastReason ? { lastReason: input.lastReason } : {}),
    ...(input.lastReconciledAt ? { lastReconciledAt: input.lastReconciledAt } : {}),
    ...(input.preservation ? { preservation: input.preservation } : {})
  }, input.updatedAt ?? input.lastReconciledAt ?? task.updatedAt);
}

export function recordGatewayIssueAuditRepair(
  task: TaskState,
  issueId: string,
  input: {
    reconcileId: string;
    reconcileArtifactId?: string;
    reason?: GatewayIssueAuditColdHistoryIntegrityReason;
    reconciledAt: string;
    dryRun?: boolean;
  }
): {
  task: TaskState;
  repair?: GatewayIssueAuditRepairSummary;
} {
  const observationRegistry = readGatewayIssueObservationRegistry(task);
  const observation = observationRegistry[issueId];
  if (!observation) {
    return {
      task
    };
  }

  const existing = observation.repairSummary;
  return writeGatewayIssueAuditRepairSummaryState(task, issueId, {
    count: (existing?.count ?? 0) + 1,
    applyCount: (existing?.applyCount ?? existing?.count ?? 0) + (input.dryRun === true ? 0 : 1),
    dryRunCount: (existing?.dryRunCount ?? 0) + (input.dryRun === true ? 1 : 0),
    lastReconcileId: input.reconcileId,
    ...(input.reconcileArtifactId ? { lastReconcileArtifactId: input.reconcileArtifactId } : {}),
    ...(input.reason ? { lastReason: input.reason } : {}),
    lastReconciledAt: input.reconciledAt,
    ...(existing?.preservation ? { preservation: existing.preservation } : {})
  }, input.reconciledAt);
}

export function summarizeGatewayIssueAuditRepairFleet(
  tasks: Array<Pick<TaskState, "metadata">>
): GatewayIssueAuditRepairFleetSummary {
  const summary = createEmptyGatewayIssueRepairFleetSummary();
  let latestIssueId: string | undefined;
  let latestRepair: GatewayIssueAuditRepairSummary | undefined;

  for (const task of tasks) {
    for (const issueId of Object.keys(readGatewayIssueObservationRegistry(task))) {
      const repair = resolveGatewayIssueAuditRepairSummary(task, issueId);
      if (!repair) {
        continue;
      }

      summary.issueCount += 1;
      summary.repairCount += repair.count;
      summary.applyCount += repair.applyCount;
      summary.dryRunCount += repair.dryRunCount;

      const latestKey = `${latestRepair?.lastReconciledAt ?? ""}:${latestIssueId ?? ""}`;
      const candidateKey = `${repair.lastReconciledAt ?? ""}:${issueId}`;
      if (!latestRepair || candidateKey.localeCompare(latestKey) > 0) {
        latestIssueId = issueId;
        latestRepair = repair;
      }
    }
  }

  if (!latestIssueId || !latestRepair) {
    return summary;
  }

  return {
    ...summary,
    lastIssueId: latestIssueId,
    lastReconcileId: latestRepair.lastReconcileId,
    ...(latestRepair.lastReconcileArtifactId
      ? { lastReconcileArtifactId: latestRepair.lastReconcileArtifactId }
      : {}),
    ...(latestRepair.lastReason ? { lastReason: latestRepair.lastReason } : {}),
    ...(latestRepair.lastReconciledAt ? { lastReconciledAt: latestRepair.lastReconciledAt } : {}),
    links: {
      ...summary.links,
      lastIssue: `/api/admin/issues/${encodeURIComponent(latestIssueId)}`,
      lastReconcile: latestRepair.links.reconcile,
      ...(latestRepair.links.reconcileArtifact
        ? { lastReconcileArtifact: latestRepair.links.reconcileArtifact }
        : {})
    }
  };
}

export function resolveGatewayIssueAuditProvenance(
  task: Pick<TaskState, "metadata">,
  issueId: string,
  options: {
    hasArtifactForRunId?: (runId: string) => boolean;
    rollupLimit?: number;
    rollupHistoryLimit?: number;
  } = {}
): GatewayIssueAuditProvenance | undefined {
  const observation = readGatewayIssueObservationRegistry(task)[issueId];
  if (!observation) {
    return undefined;
  }

  const resolveSnapshot = (
    snapshot: StoredGatewayIssueAuditReferenceState | undefined,
    fallback: {
      runId?: string;
      observedAt: string;
      trigger?: GatewayIssueAuditRunTrigger;
      scope?: GatewayIssueAuditRunScope;
    },
    snapshotOptions: {
      preserveLinksWhenPruned?: boolean;
    } = {}
  ): GatewayIssueAuditReferenceSnapshot | undefined => {
    const runId = snapshot?.runId ?? fallback.runId;
    if (!runId) {
      return undefined;
    }
    const artifactRetentionState: GatewayIssueAuditArtifactRetentionState | "pruned" = options.hasArtifactForRunId?.(runId) === false
      ? "pruned"
      : "retained";

    return {
      runId,
      observedAt: snapshot?.observedAt ?? fallback.observedAt,
      ...(snapshot?.trigger ?? fallback.trigger ? { trigger: snapshot?.trigger ?? fallback.trigger } : {}),
      ...(snapshot?.scope ?? fallback.scope ? { scope: snapshot?.scope ?? fallback.scope } : {}),
      artifactRetentionState,
      links: artifactRetentionState === "pruned" && snapshotOptions.preserveLinksWhenPruned !== true
        ? {}
        : {
            run: buildGatewayIssueAuditRunLinks({
              runId
            }).self,
            artifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(runId))}`
          }
    };
  };

  const firstDetected = resolveSnapshot(observation.auditReferences?.firstDetected, {
    ...(observation.firstDetectedByRunId ? { runId: observation.firstDetectedByRunId } : {}),
    observedAt: observation.firstObservedAt
  });
  const lastDetected = resolveSnapshot(observation.auditReferences?.lastDetected, {
    ...(observation.lastDetectedByRunId ? { runId: observation.lastDetectedByRunId } : {}),
    observedAt: observation.lastObservedAt
  });
  const lastArchived = resolveSnapshot(observation.auditReferences?.lastArchived, {
    ...(observation.lastArchivedByRunId ? { runId: observation.lastArchivedByRunId } : {}),
    observedAt: observation.lastObservedAt
  });
  const lastAudit = resolveSnapshot(observation.auditReferences?.lastAudit, {
    ...(observation.lastAuditRunId ? { runId: observation.lastAuditRunId } : {}),
    observedAt: observation.currentlyDetected ? observation.lastObservedAt : observation.lastObservedAt,
    ...(observation.lastAuditTrigger ? { trigger: observation.lastAuditTrigger } : {}),
    ...(observation.lastAuditScope ? { scope: observation.lastAuditScope } : {})
  }, {
    preserveLinksWhenPruned: true
  });
  const trail = (observation.auditTrail ?? []).map((entry): GatewayIssueAuditTrailEntry => {
    const artifactRetentionState: GatewayIssueAuditArtifactRetentionState | "pruned" = options.hasArtifactForRunId?.(entry.runId) === false
      ? "pruned"
      : "retained";
    return {
      runId: entry.runId,
      observedAt: entry.observedAt,
      ...(entry.trigger ? { trigger: entry.trigger } : {}),
      ...(entry.scope ? { scope: entry.scope } : {}),
      event: entry.event,
      currentlyDetected: entry.currentlyDetected,
      artifactRetentionState,
      links: artifactRetentionState === "pruned"
        ? {}
        : {
            run: buildGatewayIssueAuditRunLinks({
              runId: entry.runId
            }).self,
            artifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(entry.runId))}`
          }
    };
  });
  const rollupSummary = summarizeAuditTrailRollups(
    observation.auditTrailRollups,
    observation.auditTrailRollupHistory,
    observation.auditTrailRollupHistorySummary
  );
  const rollupHistorySummary = summarizeVisibleAuditTrailRollups(observation.auditTrailRollupHistory);

  const links: GatewayIssueAuditProvenance["links"] = {
    ...(lastAudit?.links.run ? { lastAuditRun: lastAudit.links.run } : {}),
    ...(lastAudit?.links.artifact ? { lastAuditArtifact: lastAudit.links.artifact } : {}),
    ...(firstDetected?.links.run ? { firstDetectedByRun: firstDetected.links.run } : {}),
    ...(firstDetected?.links.artifact ? { firstDetectedByArtifact: firstDetected.links.artifact } : {}),
    ...(lastDetected?.links.run ? { lastDetectedByRun: lastDetected.links.run } : {}),
    ...(lastDetected?.links.artifact ? { lastDetectedByArtifact: lastDetected.links.artifact } : {}),
    ...(lastArchived?.links.run ? { lastArchivedByRun: lastArchived.links.run } : {}),
    ...(lastArchived?.links.artifact ? { lastArchivedByArtifact: lastArchived.links.artifact } : {})
  };
  const repair = resolveGatewayIssueAuditRepairSummary(task, issueId);

  return {
    ...(observation.lastAuditRunId ? { lastAuditRunId: observation.lastAuditRunId } : {}),
    ...(observation.lastAuditTrigger ? { lastAuditTrigger: observation.lastAuditTrigger } : {}),
    ...(observation.lastAuditScope ? { lastAuditScope: observation.lastAuditScope } : {}),
    ...(observation.firstDetectedByRunId ? { firstDetectedByRunId: observation.firstDetectedByRunId } : {}),
    ...(observation.lastDetectedByRunId ? { lastDetectedByRunId: observation.lastDetectedByRunId } : {}),
    ...(observation.lastArchivedByRunId ? { lastArchivedByRunId: observation.lastArchivedByRunId } : {}),
    ...(firstDetected ? { firstDetected } : {}),
    ...(lastDetected ? { lastDetected } : {}),
    ...(lastArchived ? { lastArchived } : {}),
    ...(lastAudit ? { lastAudit } : {}),
    trail,
    ...(observation.auditTrailSummary ? { trailSummary: observation.auditTrailSummary } : {}),
    ...(rollupSummary ? { rollupSummary } : {}),
    ...(rollupHistorySummary ? { rollupHistorySummary } : {}),
    ...(observation.auditTrailRollupHistorySummary ? { rollupHistoryCompactedSummary: observation.auditTrailRollupHistorySummary } : {}),
    ...(repair ? { repair } : {}),
    ...(typeof options.rollupLimit === "number" ? { rollupLimit: options.rollupLimit } : {}),
    ...(typeof options.rollupHistoryLimit === "number" ? { rollupHistoryLimit: options.rollupHistoryLimit } : {}),
    ...(typeof observation.auditTrailDroppedCount === "number" ? { trailDroppedCount: observation.auditTrailDroppedCount } : {}),
    links
  };
}

export function listGatewayIssueAuditRunReferenceIds(
  task: Pick<TaskState, "metadata">
): string[] {
  const references = new Set<string>();
  for (const observation of Object.values(readGatewayIssueObservationRegistry(task))) {
    if (observation.lastAuditRunId) {
      references.add(observation.lastAuditRunId);
    }
    if (observation.firstDetectedByRunId) {
      references.add(observation.firstDetectedByRunId);
    }
    if (observation.lastDetectedByRunId) {
      references.add(observation.lastDetectedByRunId);
    }
    if (observation.lastArchivedByRunId) {
      references.add(observation.lastArchivedByRunId);
    }
    for (const entry of observation.auditTrail ?? []) {
      references.add(entry.runId);
    }
    for (const rollup of observation.auditTrailRollups ?? []) {
      references.add(rollup.firstRunId);
      references.add(rollup.lastRunId);
    }
    for (const rollup of observation.auditTrailRollupHistory ?? []) {
      references.add(rollup.firstRunId);
      references.add(rollup.lastRunId);
    }
    if (observation.auditTrailRollupHistorySummary?.firstRunId) {
      references.add(observation.auditTrailRollupHistorySummary.firstRunId);
    }
    if (observation.auditTrailRollupHistorySummary?.lastRunId) {
      references.add(observation.auditTrailRollupHistorySummary.lastRunId);
    }
  }

  return [...references];
}

function summarizeVisibleAuditTrailRollups(
  rollups: StoredGatewayIssueAuditTrailRollup[] | undefined
): GatewayIssueAuditTrailRollupSummary | undefined {
  const items = rollups ?? [];
  if (items.length === 0) {
    return undefined;
  }

  return {
    totalRollups: items.length,
    totalEntries: items.reduce((count, item) => count + item.totalEntries, 0),
    detectedEntries: items.reduce((count, item) => count + item.detectedEntries, 0),
    archivedEntries: items.reduce((count, item) => count + item.archivedEntries, 0),
    firstObservedAt: items[0]!.firstObservedAt,
    lastObservedAt: items[items.length - 1]!.lastObservedAt,
    firstRunId: items[0]!.firstRunId,
    lastRunId: items[items.length - 1]!.lastRunId
  };
}

function summarizeAuditTrailRollups(
  rollups: StoredGatewayIssueAuditTrailRollup[] | undefined,
  historyRollups: StoredGatewayIssueAuditTrailRollup[] | undefined,
  historySummary: StoredGatewayIssueAuditTrailRollupHistorySummary | undefined
): GatewayIssueAuditTrailRollupSummary | undefined {
  const visibleSummary = summarizeVisibleAuditTrailRollups(rollups);
  const retainedHistorySummary = summarizeVisibleAuditTrailRollups(historyRollups);
  const segments = [historySummary, retainedHistorySummary, visibleSummary].filter((summary) => summary !== undefined);
  if (segments.length === 0) {
    return undefined;
  }

  return {
    totalRollups: segments.reduce((count, summary) => count + summary!.totalRollups, 0),
    totalEntries: segments.reduce((count, summary) => count + summary!.totalEntries, 0),
    detectedEntries: segments.reduce((count, summary) => count + summary!.detectedEntries, 0),
    archivedEntries: segments.reduce((count, summary) => count + summary!.archivedEntries, 0),
    firstObservedAt: segments[0]!.firstObservedAt,
    lastObservedAt: segments[segments.length - 1]!.lastObservedAt,
    firstRunId: segments[0]!.firstRunId,
    lastRunId: segments[segments.length - 1]!.lastRunId
  };
}

function summarizeRollupBuckets(
  rollups: StoredGatewayIssueAuditTrailRollup[] | undefined
): StoredGatewayIssueAuditTrailRollupHistorySummary | undefined {
  const summary = summarizeVisibleAuditTrailRollups(rollups);
  return summary ? { ...summary } : undefined;
}

export function resolveGatewayIssueAuditTrailRollups(
  task: Pick<TaskState, "metadata">,
  issueId: string,
  options: {
    hasArtifactForRunId?: (runId: string) => boolean;
  } = {}
): GatewayIssueAuditTrailRollupRecord[] {
  const observation = readGatewayIssueObservationRegistry(task)[issueId];
  if (!observation?.auditTrailRollups?.length) {
    return [];
  }

  return observation.auditTrailRollups.map((rollup) => {
    const firstHasArtifact = options.hasArtifactForRunId?.(rollup.firstRunId) !== false;
    const lastHasArtifact = options.hasArtifactForRunId?.(rollup.lastRunId) !== false;
    return {
      totalEntries: rollup.totalEntries,
      detectedEntries: rollup.detectedEntries,
      archivedEntries: rollup.archivedEntries,
      firstObservedAt: rollup.firstObservedAt,
      lastObservedAt: rollup.lastObservedAt,
      firstRunId: rollup.firstRunId,
      lastRunId: rollup.lastRunId,
      links: {
        ...(firstHasArtifact
          ? {
              firstRun: buildGatewayIssueAuditRunLinks({
                runId: rollup.firstRunId
              }).self,
              firstArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(rollup.firstRunId))}`
            }
          : {}),
        ...(lastHasArtifact
          ? {
              lastRun: buildGatewayIssueAuditRunLinks({
                runId: rollup.lastRunId
              }).self,
              lastArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(rollup.lastRunId))}`
            }
          : {})
      }
    };
  });
}

export function resolveGatewayIssueAuditTrailRollupHistory(
  task: Pick<TaskState, "metadata">,
  issueId: string,
  options: {
    hasArtifactForRunId?: (runId: string) => boolean;
  } = {}
): GatewayIssueAuditTrailRollupRecord[] {
  const observation = readGatewayIssueObservationRegistry(task)[issueId];
  if (!observation?.auditTrailRollupHistory?.length) {
    return [];
  }

  return observation.auditTrailRollupHistory.map((rollup) => {
    const firstHasArtifact = options.hasArtifactForRunId?.(rollup.firstRunId) !== false;
    const lastHasArtifact = options.hasArtifactForRunId?.(rollup.lastRunId) !== false;
    return {
      totalEntries: rollup.totalEntries,
      detectedEntries: rollup.detectedEntries,
      archivedEntries: rollup.archivedEntries,
      firstObservedAt: rollup.firstObservedAt,
      lastObservedAt: rollup.lastObservedAt,
      firstRunId: rollup.firstRunId,
      lastRunId: rollup.lastRunId,
      links: {
        ...(firstHasArtifact
          ? {
              firstRun: buildGatewayIssueAuditRunLinks({
                runId: rollup.firstRunId
              }).self,
              firstArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(rollup.firstRunId))}`
            }
          : {}),
        ...(lastHasArtifact
          ? {
              lastRun: buildGatewayIssueAuditRunLinks({
                runId: rollup.lastRunId
              }).self,
              lastArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(rollup.lastRunId))}`
            }
          : {})
      }
    };
  });
}

function createAuditReference(
  observedAt: string,
  context?: {
    runId?: string;
    trigger?: GatewayIssueAuditRunTrigger;
    scope?: GatewayIssueAuditRunScope;
  }
): StoredGatewayIssueAuditReferenceState | undefined {
  if (!context?.runId) {
    return undefined;
  }

  return {
    runId: context.runId,
    observedAt,
    ...(context.trigger ? { trigger: context.trigger } : {}),
    ...(context.scope ? { scope: context.scope } : {})
  };
}

function appendAuditTrailEntry(
  trail: StoredGatewayIssueAuditTrailEntry[] | undefined,
  entry: StoredGatewayIssueAuditTrailEntry | undefined,
  limit: number | undefined,
  droppedCount = 0
): {
  trail?: StoredGatewayIssueAuditTrailEntry[];
  droppedEntries?: StoredGatewayIssueAuditTrailEntry[];
  droppedCount?: number;
  added: boolean;
} {
  const normalizedLimit = typeof limit === "number" && Number.isFinite(limit)
    ? Math.max(1, Math.trunc(limit))
    : 20;
  const next = [...(trail ?? [])];
  if (entry) {
    const last = next[next.length - 1];
    if (!last || last.runId !== entry.runId || last.event !== entry.event) {
      next.push(entry);
    } else {
      entry = undefined;
    }
  }
  if (next.length <= normalizedLimit) {
    return {
      ...(next.length > 0 ? { trail: next } : {}),
      ...(droppedCount > 0 ? { droppedCount } : {}),
      added: Boolean(entry)
    };
  }

  const overflow = next.length - normalizedLimit;
  const droppedEntries = next.slice(0, overflow);
  return {
    trail: next.slice(overflow),
    ...(droppedEntries.length > 0 ? { droppedEntries } : {}),
    droppedCount: droppedCount + overflow,
    added: Boolean(entry)
  };
}

function createAuditTrailRollup(
  entry: StoredGatewayIssueAuditTrailEntry
): StoredGatewayIssueAuditTrailRollup {
  return {
    totalEntries: 1,
    detectedEntries: entry.event === "detected" ? 1 : 0,
    archivedEntries: entry.event === "archived" ? 1 : 0,
    firstObservedAt: entry.observedAt,
    lastObservedAt: entry.observedAt,
    firstRunId: entry.runId,
    lastRunId: entry.runId
  };
}

function appendAuditTrailRollups(
  rollups: StoredGatewayIssueAuditTrailRollup[] | undefined,
  droppedEntries: StoredGatewayIssueAuditTrailEntry[] | undefined,
  bucketSize: number | undefined
): StoredGatewayIssueAuditTrailRollup[] | undefined {
  if (!droppedEntries || droppedEntries.length === 0) {
    return rollups;
  }

  const normalizedBucketSize = typeof bucketSize === "number" && Number.isFinite(bucketSize)
    ? Math.max(1, Math.trunc(bucketSize))
    : 20;
  const next = [...(rollups ?? [])];
  for (const entry of droppedEntries) {
    const current = next[next.length - 1];
    if (!current || current.totalEntries >= normalizedBucketSize) {
      next.push(createAuditTrailRollup(entry));
      continue;
    }

    current.totalEntries += 1;
    current.detectedEntries += entry.event === "detected" ? 1 : 0;
    current.archivedEntries += entry.event === "archived" ? 1 : 0;
    current.lastObservedAt = entry.observedAt;
    current.lastRunId = entry.runId;
  }

  return next.length > 0 ? next : undefined;
}

function mergeAuditTrailRollupHistorySummary(
  summary: StoredGatewayIssueAuditTrailRollupHistorySummary | undefined,
  compactedRollups: StoredGatewayIssueAuditTrailRollup[] | undefined
): StoredGatewayIssueAuditTrailRollupHistorySummary | undefined {
  const compactedSummary = summarizeRollupBuckets(compactedRollups);
  if (!summary) {
    return compactedSummary;
  }
  if (!compactedSummary) {
    return summary;
  }

  return {
    totalRollups: summary.totalRollups + compactedSummary.totalRollups,
    totalEntries: summary.totalEntries + compactedSummary.totalEntries,
    detectedEntries: summary.detectedEntries + compactedSummary.detectedEntries,
    archivedEntries: summary.archivedEntries + compactedSummary.archivedEntries,
    firstObservedAt: summary.firstObservedAt,
    lastObservedAt: compactedSummary.lastObservedAt,
    firstRunId: summary.firstRunId,
    lastRunId: compactedSummary.lastRunId
  };
}

function applyAuditTrailRollupRetention(
  rollups: StoredGatewayIssueAuditTrailRollup[] | undefined,
  historyRollups: StoredGatewayIssueAuditTrailRollup[] | undefined,
  historySummary: StoredGatewayIssueAuditTrailRollupHistorySummary | undefined,
  limit: number | undefined,
  historyLimit: number | undefined
): {
  rollups?: StoredGatewayIssueAuditTrailRollup[];
  historyRollups?: StoredGatewayIssueAuditTrailRollup[];
  historySummary?: StoredGatewayIssueAuditTrailRollupHistorySummary;
  compactedHistoryRollups?: StoredGatewayIssueAuditTrailRollup[];
} {
  const next = [...(rollups ?? [])];
  const normalizedLimit = typeof limit === "number" && Number.isFinite(limit)
    ? Math.max(1, Math.trunc(limit))
    : 20;
  const normalizedHistoryLimit = typeof historyLimit === "number" && Number.isFinite(historyLimit)
    ? Math.max(1, Math.trunc(historyLimit))
    : 20;
  const nextHistoryRollups = [...(historyRollups ?? [])];
  if (next.length <= normalizedLimit) {
    if (nextHistoryRollups.length <= normalizedHistoryLimit) {
      return {
        ...(next.length > 0 ? { rollups: next } : {}),
        ...(nextHistoryRollups.length > 0 ? { historyRollups: nextHistoryRollups } : {}),
        ...(historySummary ? { historySummary } : {})
      };
    }

    const historyOverflow = nextHistoryRollups.length - normalizedHistoryLimit;
    const compactedHistoryRollups = nextHistoryRollups.slice(0, historyOverflow);
    const retainedHistoryRollups = nextHistoryRollups.slice(historyOverflow);
    const nextHistorySummary = mergeAuditTrailRollupHistorySummary(historySummary, compactedHistoryRollups);
    return {
      ...(next.length > 0 ? { rollups: next } : {}),
      ...(retainedHistoryRollups.length > 0 ? { historyRollups: retainedHistoryRollups } : {}),
      ...(nextHistorySummary ? { historySummary: nextHistorySummary } : {}),
      ...(compactedHistoryRollups.length > 0 ? { compactedHistoryRollups } : {})
    };
  }

  const overflow = next.length - normalizedLimit;
  nextHistoryRollups.push(...next.slice(0, overflow));
  const retainedRollups = next.slice(overflow);
  if (nextHistoryRollups.length <= normalizedHistoryLimit) {
    return {
      ...(retainedRollups.length > 0 ? { rollups: retainedRollups } : {}),
      ...(nextHistoryRollups.length > 0 ? { historyRollups: nextHistoryRollups } : {}),
      ...(historySummary ? { historySummary } : {})
    };
  }

  const historyOverflow = nextHistoryRollups.length - normalizedHistoryLimit;
  const compactedHistoryRollups = nextHistoryRollups.slice(0, historyOverflow);
  const retainedHistoryRollups = nextHistoryRollups.slice(historyOverflow);
  const nextHistorySummary = mergeAuditTrailRollupHistorySummary(historySummary, compactedHistoryRollups);

  return {
    ...(retainedRollups.length > 0 ? { rollups: retainedRollups } : {}),
    ...(retainedHistoryRollups.length > 0 ? { historyRollups: retainedHistoryRollups } : {}),
    ...(nextHistorySummary ? { historySummary: nextHistorySummary } : {}),
    ...(compactedHistoryRollups.length > 0 ? { compactedHistoryRollups } : {})
  };
}

function summarizeAuditTrail(
  trail: StoredGatewayIssueAuditTrailEntry[] | undefined,
  droppedCount = 0
): StoredGatewayIssueAuditTrailSummary | undefined {
  const entries = trail ?? [];
  if (entries.length === 0) {
    return undefined;
  }

  let detectedEntries = 0;
  let archivedEntries = 0;
  for (const entry of entries) {
    if (entry.event === "detected") {
      detectedEntries += 1;
    } else {
      archivedEntries += 1;
    }
  }

  return {
    totalEntries: entries.length + droppedCount,
    detectedEntries,
    archivedEntries,
    droppedEntries: droppedCount,
    firstObservedAt: entries[0]!.observedAt,
    lastObservedAt: entries[entries.length - 1]!.observedAt,
    firstRunId: entries[0]!.runId,
    lastRunId: entries[entries.length - 1]!.runId
  };
}

function extendAuditTrailSummary(
  summary: StoredGatewayIssueAuditTrailSummary | undefined,
  entry: StoredGatewayIssueAuditTrailEntry | undefined,
  droppedCount: number
): StoredGatewayIssueAuditTrailSummary | undefined {
  if (!entry) {
    return summary ? {
      ...summary,
      droppedEntries: droppedCount
    } : undefined;
  }

  if (!summary) {
    return {
      totalEntries: 1 + droppedCount,
      detectedEntries: entry.event === "detected" ? 1 : 0,
      archivedEntries: entry.event === "archived" ? 1 : 0,
      droppedEntries: droppedCount,
      firstObservedAt: entry.observedAt,
      lastObservedAt: entry.observedAt,
      firstRunId: entry.runId,
      lastRunId: entry.runId
    };
  }

  return {
    totalEntries: summary.totalEntries + 1,
    detectedEntries: summary.detectedEntries + (entry.event === "detected" ? 1 : 0),
    archivedEntries: summary.archivedEntries + (entry.event === "archived" ? 1 : 0),
    droppedEntries: droppedCount,
    firstObservedAt: summary.firstObservedAt,
    lastObservedAt: entry.observedAt,
    firstRunId: summary.firstRunId,
    lastRunId: entry.runId
  };
}

export function observeGatewayIssues(
  task: TaskState,
  issues: GatewayIssueRecord[],
  context?: {
    runId?: string;
    trigger?: GatewayIssueAuditRunTrigger;
    scope?: GatewayIssueAuditRunScope;
    trailLimit?: number;
    rollupLimit?: number;
    rollupHistoryLimit?: number;
  }
): {
  task: TaskState;
  issues: GatewayIssueRecord[];
  coldHistoryArchives: Array<{
    issueId: string;
    rollups: GatewayIssueAuditColdHistoryRollup[];
  }>;
} {
  const snapshotRegistry = readGatewayIssueSnapshotRegistry(task);
  const observationRegistry = readGatewayIssueObservationRegistry(task);
  const currentIssueIds = new Set(issues.map((issue) => issue.id));
  const coldHistoryArchives: Array<{
    issueId: string;
    rollups: GatewayIssueAuditColdHistoryRollup[];
  }> = [];

  for (const issue of issues) {
    const existingObservation = observationRegistry[issue.id];
    const auditReference = createAuditReference(issue.createdAt, context);
    const shouldAppendDetectedTrailEntry = !existingObservation
      || !existingObservation.currentlyDetected
      || context?.trigger === "manual"
      || context?.trigger === "startup"
      || context?.scope === "task";
    const trailEntry = shouldAppendDetectedTrailEntry && auditReference
      ? {
          ...auditReference,
          event: "detected" as const,
          currentlyDetected: true
        }
      : undefined;
    const previousTrailSummary = existingObservation?.auditTrailSummary
      ?? summarizeAuditTrail(existingObservation?.auditTrail, existingObservation?.auditTrailDroppedCount ?? 0);
    const nextTrail = appendAuditTrailEntry(
      existingObservation?.auditTrail,
      trailEntry,
      context?.trailLimit,
      existingObservation?.auditTrailDroppedCount ?? 0
    );
    const nextTrailRollups = appendAuditTrailRollups(
      existingObservation?.auditTrailRollups,
      nextTrail.droppedEntries,
      context?.trailLimit
    );
    const nextRollupRetention = applyAuditTrailRollupRetention(
      nextTrailRollups,
      existingObservation?.auditTrailRollupHistory,
      existingObservation?.auditTrailRollupHistorySummary,
      context?.rollupLimit,
      context?.rollupHistoryLimit
    );
    const nextTrailSummary = extendAuditTrailSummary(
      previousTrailSummary,
      nextTrail.added ? trailEntry : undefined,
      nextTrail.droppedCount ?? 0
    );
    if (nextRollupRetention.compactedHistoryRollups?.length) {
      coldHistoryArchives.push({
        issueId: issue.id,
        rollups: nextRollupRetention.compactedHistoryRollups
      });
    }
    const nextObservation: StoredGatewayIssueObservationState = !existingObservation
      ? {
          firstObservedAt: issue.createdAt,
          lastObservedAt: issue.createdAt,
          occurrenceCount: 1,
          currentlyDetected: true,
          cycleObservedAt: issue.createdAt,
          ...(context?.runId ? { lastAuditRunId: context.runId } : {}),
          ...(context?.trigger ? { lastAuditTrigger: context.trigger } : {}),
          ...(context?.scope ? { lastAuditScope: context.scope } : {}),
          ...(context?.runId ? { firstDetectedByRunId: context.runId } : {}),
          ...(context?.runId ? { lastDetectedByRunId: context.runId } : {}),
          ...(auditReference
            ? {
                auditReferences: {
                  firstDetected: auditReference,
                  lastDetected: auditReference,
                  lastAudit: auditReference
                }
              }
            : {}),
          ...(nextTrail.trail ? { auditTrail: nextTrail.trail } : {}),
          ...(nextRollupRetention.rollups ? { auditTrailRollups: nextRollupRetention.rollups } : {}),
          ...(nextRollupRetention.historyRollups ? { auditTrailRollupHistory: nextRollupRetention.historyRollups } : {}),
          ...(nextRollupRetention.historySummary ? { auditTrailRollupHistorySummary: nextRollupRetention.historySummary } : {}),
          ...(typeof nextTrail.droppedCount === "number" ? { auditTrailDroppedCount: nextTrail.droppedCount } : {}),
          ...(nextTrailSummary ? { auditTrailSummary: nextTrailSummary } : {})
        }
      : existingObservation.currentlyDetected
        ? {
            ...existingObservation,
            lastObservedAt: issue.createdAt,
            currentlyDetected: true,
            ...(context?.runId ? { lastAuditRunId: context.runId } : {}),
            ...(context?.trigger ? { lastAuditTrigger: context.trigger } : {}),
            ...(context?.scope ? { lastAuditScope: context.scope } : {}),
            ...(context?.runId ? { lastDetectedByRunId: context.runId } : {}),
            ...((auditReference || existingObservation.auditReferences)
              ? {
                  auditReferences: {
                    ...(existingObservation.auditReferences ?? {}),
                    ...(auditReference
                      ? { lastDetected: auditReference, lastAudit: auditReference }
                      : {})
                  }
                }
              : {})
            ,
            ...(nextTrail.trail ? { auditTrail: nextTrail.trail } : {}),
            ...(nextRollupRetention.rollups ? { auditTrailRollups: nextRollupRetention.rollups } : {}),
            ...(nextRollupRetention.historyRollups ? { auditTrailRollupHistory: nextRollupRetention.historyRollups } : {}),
            ...(nextRollupRetention.historySummary ? { auditTrailRollupHistorySummary: nextRollupRetention.historySummary } : {}),
            ...(typeof nextTrail.droppedCount === "number" ? { auditTrailDroppedCount: nextTrail.droppedCount } : {}),
            ...(nextTrailSummary ? { auditTrailSummary: nextTrailSummary } : {})
          }
        : {
            ...existingObservation,
            lastObservedAt: issue.createdAt,
            occurrenceCount: existingObservation.occurrenceCount + 1,
            currentlyDetected: true,
            cycleObservedAt: issue.createdAt,
            ...(context?.runId ? { lastAuditRunId: context.runId } : {}),
            ...(context?.trigger ? { lastAuditTrigger: context.trigger } : {}),
            ...(context?.scope ? { lastAuditScope: context.scope } : {}),
            ...(context?.runId ? { lastDetectedByRunId: context.runId } : {}),
            ...((auditReference || existingObservation.auditReferences)
              ? {
                  auditReferences: {
                    ...(existingObservation.auditReferences ?? {}),
                    ...(auditReference
                      ? { lastDetected: auditReference, lastAudit: auditReference }
                      : {})
                  }
                }
              : {})
            ,
            ...(nextTrail.trail ? { auditTrail: nextTrail.trail } : {}),
            ...(nextRollupRetention.rollups ? { auditTrailRollups: nextRollupRetention.rollups } : {}),
            ...(nextRollupRetention.historyRollups ? { auditTrailRollupHistory: nextRollupRetention.historyRollups } : {}),
            ...(nextRollupRetention.historySummary ? { auditTrailRollupHistorySummary: nextRollupRetention.historySummary } : {}),
            ...(typeof nextTrail.droppedCount === "number" ? { auditTrailDroppedCount: nextTrail.droppedCount } : {}),
            ...(nextTrailSummary ? { auditTrailSummary: nextTrailSummary } : {})
          };
    observationRegistry[issue.id] = nextObservation;
    snapshotRegistry[issue.id] = {
      id: issue.id,
      scope: issue.scope,
      severity: issue.severity,
      code: issue.code,
      title: issue.title,
      message: issue.message,
      ...(issue.taskId ? { taskId: issue.taskId } : {}),
      ...(issue.runId ? { runId: issue.runId } : {}),
      ...(issue.sessionId ? { sessionId: issue.sessionId } : {}),
      ...(issue.workspaceId ? { workspaceId: issue.workspaceId } : {}),
      ...(issue.principalId ? { principalId: issue.principalId } : {}),
      createdAt: nextObservation.cycleObservedAt,
      currentlyDetected: true,
      firstObservedAt: nextObservation.firstObservedAt,
      lastObservedAt: nextObservation.lastObservedAt,
      occurrenceCount: nextObservation.occurrenceCount
    };
  }

  for (const [issueId, observation] of Object.entries(observationRegistry)) {
    if (!currentIssueIds.has(issueId) && observation.currentlyDetected) {
      const archivedTrail = appendAuditTrailEntry(
        observation.auditTrail,
        createAuditReference(observation.lastObservedAt, context)
          ? {
              ...createAuditReference(observation.lastObservedAt, context)!,
              event: "archived" as const,
              currentlyDetected: false
            }
          : undefined,
        context?.trailLimit,
        observation.auditTrailDroppedCount ?? 0
      );
      const archivedTrailEntry = createAuditReference(observation.lastObservedAt, context)
        ? {
            ...createAuditReference(observation.lastObservedAt, context)!,
            event: "archived" as const,
            currentlyDetected: false
          }
        : undefined;
      const archivedTrailSummary = extendAuditTrailSummary(
        observation.auditTrailSummary ?? summarizeAuditTrail(observation.auditTrail, observation.auditTrailDroppedCount ?? 0),
        archivedTrail.added ? archivedTrailEntry : undefined,
        archivedTrail.droppedCount ?? 0
      );
      const archivedTrailRollups = appendAuditTrailRollups(
        observation.auditTrailRollups,
        archivedTrail.droppedEntries,
        context?.trailLimit
      );
      const archivedRollupRetention = applyAuditTrailRollupRetention(
        archivedTrailRollups,
        observation.auditTrailRollupHistory,
        observation.auditTrailRollupHistorySummary,
        context?.rollupLimit,
        context?.rollupHistoryLimit
      );
      if (archivedRollupRetention.compactedHistoryRollups?.length) {
        coldHistoryArchives.push({
          issueId,
          rollups: archivedRollupRetention.compactedHistoryRollups
        });
      }
      observationRegistry[issueId] = {
        ...observation,
        currentlyDetected: false,
        ...(context?.runId ? { lastAuditRunId: context.runId } : {}),
        ...(context?.trigger ? { lastAuditTrigger: context.trigger } : {}),
        ...(context?.scope ? { lastAuditScope: context.scope } : {}),
        ...(context?.runId ? { lastArchivedByRunId: context.runId } : {}),
        ...((createAuditReference(observation.lastObservedAt, context) || observation.auditReferences)
          ? {
              auditReferences: {
                ...(observation.auditReferences ?? {}),
                ...(createAuditReference(observation.lastObservedAt, context)
                  ? { lastArchived: createAuditReference(observation.lastObservedAt, context)!, lastAudit: createAuditReference(observation.lastObservedAt, context)! }
                  : {})
              }
            }
          : {})
        ,
        ...(archivedTrail.trail ? { auditTrail: archivedTrail.trail } : {}),
        ...(archivedRollupRetention.rollups ? { auditTrailRollups: archivedRollupRetention.rollups } : {}),
        ...(archivedRollupRetention.historyRollups ? { auditTrailRollupHistory: archivedRollupRetention.historyRollups } : {}),
        ...(archivedRollupRetention.historySummary ? { auditTrailRollupHistorySummary: archivedRollupRetention.historySummary } : {}),
        ...(typeof archivedTrail.droppedCount === "number" ? { auditTrailDroppedCount: archivedTrail.droppedCount } : {}),
        ...(archivedTrailSummary ? { auditTrailSummary: archivedTrailSummary } : {})
      };
      const snapshot = snapshotRegistry[issueId];
      if (snapshot) {
        snapshotRegistry[issueId] = {
          ...snapshot,
          currentlyDetected: false,
          lastObservedAt: observation.lastObservedAt,
          occurrenceCount: observation.occurrenceCount
        };
      }
    }
  }

  const metadata = cloneMetadata(task.metadata) ?? {};
  metadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY] = snapshotRegistry as unknown as JsonObject;
  metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] = observationRegistry as unknown as JsonObject;

  const nextTask: TaskState = {
    ...task,
    metadata
  };

  return {
    task: nextTask,
    issues: issues.map((issue) => resolveGatewayIssueRecordState(nextTask, issue)),
    coldHistoryArchives
  };
}

export function listStoredGatewayIssueRecords(
  task: Pick<TaskState, "metadata">
): GatewayIssueRecord[] {
  return Object.keys(readGatewayIssueSnapshotRegistry(task))
    .flatMap((issueId) => {
      const issue = resolveStoredGatewayIssueRecord(task, issueId);
      return issue ? [issue] : [];
    });
}

export function mergeGatewayIssueMetadata(
  source: Pick<TaskState, "metadata">,
  task: TaskState
): TaskState {
  const sourceMetadata = isObject(source.metadata) ? source.metadata : undefined;
  const sourceTriage = isObject(sourceMetadata?.[GATEWAY_ISSUE_TRIAGE_METADATA_KEY])
    ? sourceMetadata[GATEWAY_ISSUE_TRIAGE_METADATA_KEY] as JsonObject
    : undefined;
  const sourceRegistry = isObject(sourceMetadata?.[GATEWAY_ISSUE_REGISTRY_METADATA_KEY])
    ? sourceMetadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY] as JsonObject
    : undefined;

  if (!sourceTriage && !sourceRegistry) {
    return task;
  }

  const metadata = cloneMetadata(task.metadata) ?? {};
  if (sourceTriage) {
    const existing = isObject(metadata[GATEWAY_ISSUE_TRIAGE_METADATA_KEY])
      ? metadata[GATEWAY_ISSUE_TRIAGE_METADATA_KEY] as JsonObject
      : undefined;
    metadata[GATEWAY_ISSUE_TRIAGE_METADATA_KEY] = {
      ...(sourceTriage ?? {}),
      ...(existing ?? {})
    };
  }
  if (sourceRegistry) {
    const existing = isObject(metadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY])
      ? metadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY] as JsonObject
      : undefined;
    metadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY] = {
      ...(sourceRegistry ?? {}),
      ...(existing ?? {})
    };
  }
  const sourceObservations = isObject(sourceMetadata?.[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY])
    ? sourceMetadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] as JsonObject
    : undefined;
  const sourceArtifactSources = isObject(sourceMetadata?.[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY])
    ? sourceMetadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY] as JsonObject
    : undefined;
  if (sourceObservations) {
    const existing = isObject(metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY])
      ? metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] as JsonObject
      : undefined;
    metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] = {
      ...(sourceObservations ?? {}),
      ...(existing ?? {})
    };
  }
  if (sourceArtifactSources) {
    const existing = isObject(metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY])
      ? metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY] as JsonObject
      : undefined;
    metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY] = {
      ...(sourceArtifactSources ?? {}),
      ...(existing ?? {})
    };
  }

  return {
    ...task,
    metadata
  };
}

export function upsertGatewayIssueArtifactSourceShadow(
  task: TaskState,
  record: {
    artifactId: string;
    issueId: string;
    source: "issue_dossier" | "cold_history_artifact";
    updatedAt: string;
  }
): TaskState {
  const registry = readGatewayIssueArtifactSourceRegistry(task);
  registry[record.artifactId] = {
    artifactId: record.artifactId,
    issueId: record.issueId,
    source: record.source,
    updatedAt: record.updatedAt
  };

  const metadata = cloneMetadata(task.metadata) ?? {};
  metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY] = registry as unknown as JsonObject;

  return {
    ...task,
    metadata,
    updatedAt: record.updatedAt
  };
}

export function removeGatewayIssueArtifactSourceShadow(
  task: TaskState,
  artifactId: string,
  updatedAt: string
): TaskState {
  const registry = readGatewayIssueArtifactSourceRegistry(task);
  if (!registry[artifactId]) {
    return task;
  }

  delete registry[artifactId];
  const metadata = cloneMetadata(task.metadata) ?? {};
  if (Object.keys(registry).length > 0) {
    metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY] = registry as unknown as JsonObject;
  } else {
    delete metadata[GATEWAY_ISSUE_ARTIFACT_SOURCE_METADATA_KEY];
  }

  return {
    ...task,
    metadata,
    updatedAt
  };
}

export function applyGatewayIssueTriageState(
  task: TaskState,
  issue: GatewayIssueRecord,
  input: GatewayIssueTriageInput,
  actor: GatewayRequestAuditContext,
  updatedAt: string
): TaskState {
  const triageMap = readGatewayIssueTriageMap(task);
  const snapshotRegistry = readGatewayIssueSnapshotRegistry(task);
  const observationRegistry = readGatewayIssueObservationRegistry(task);
  const note = normalizeString(input.note);
  triageMap[issue.id] = {
    status: input.status,
    observedAt: issue.createdAt,
    updatedAt,
    ...(note ? { note } : {}),
    actorPrincipalId: actor.principal.id,
    ...(actor.principal.displayName ? { actorPrincipalDisplayName: actor.principal.displayName } : {}),
    actorRequestId: actor.requestId
  };
  snapshotRegistry[issue.id] = {
    id: issue.id,
    scope: issue.scope,
    severity: issue.severity,
    code: issue.code,
    title: issue.title,
    message: issue.message,
    ...(issue.taskId ? { taskId: issue.taskId } : {}),
    ...(issue.runId ? { runId: issue.runId } : {}),
    ...(issue.sessionId ? { sessionId: issue.sessionId } : {}),
    ...(issue.workspaceId ? { workspaceId: issue.workspaceId } : {}),
    ...(issue.principalId ? { principalId: issue.principalId } : {}),
    createdAt: issue.createdAt,
    currentlyDetected: issue.currentlyDetected,
    firstObservedAt: issue.firstObservedAt,
    lastObservedAt: issue.lastObservedAt,
    occurrenceCount: issue.occurrenceCount
  };

  const metadata = cloneMetadata(task.metadata) ?? {};
  metadata[GATEWAY_ISSUE_TRIAGE_METADATA_KEY] = triageMap as unknown as JsonObject;
  metadata[GATEWAY_ISSUE_REGISTRY_METADATA_KEY] = snapshotRegistry as unknown as JsonObject;
  metadata[GATEWAY_ISSUE_OBSERVATION_METADATA_KEY] = observationRegistry as unknown as JsonObject;

  return {
    ...task,
    metadata,
    updatedAt
  };
}
