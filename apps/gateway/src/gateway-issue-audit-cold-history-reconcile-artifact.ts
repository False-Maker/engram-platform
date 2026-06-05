import type { Artifact } from "@engram/shared-types";

import type {
  GatewayIssueAuditArtifactRetentionState,
  GatewayIssueAuditColdHistoryReconcileDetailResponse,
  GatewayIssueAuditColdHistoryReconcileLinkSet,
  GatewayVisibilitySummary
} from "./gateway-api-types.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayIssueAuditColdHistoryReconcileArtifactPayload = {
  version: 1;
  generatedAt: string;
  detail: Omit<GatewayIssueAuditColdHistoryReconcileDetailResponse, "visibility">;
};

type GatewayIssueAuditColdHistoryReconcileArtifactRecord = {
  artifact: Artifact;
  reconcileId: string;
  dryRun: boolean;
  retentionState: GatewayIssueAuditArtifactRetentionState;
  archivedAt?: string;
};

type GatewayIssueAuditColdHistoryReconcileArtifactRetentionSummary = {
  retentionRuns: number;
  historyRuns: number;
  dryRunRetentionRuns: number;
  dryRunHistoryRuns: number;
  retainedCount: number;
  archivedCount: number;
  prunedCount: number;
  historyEntryCapacity: number;
  byReconcileId: Map<string, {
    artifactId: string;
    retentionState: GatewayIssueAuditArtifactRetentionState;
  }>;
  apply: {
    retainedCount: number;
    archivedCount: number;
    prunedCount: number;
  };
  dryRun: {
    retainedCount: number;
    archivedCount: number;
    prunedCount: number;
  };
};

const GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_TASK_ID = "task_gateway_issue_audit_cold_history_reconcile";
const GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_SESSION_ID = "session_gateway_issue_audit";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function buildGatewayIssueAuditColdHistoryReconcileArtifactId(reconcileId: string): string {
  return `issue-audit-cold-history-reconcile:${reconcileId}:report`;
}

function readGatewayIssueAuditColdHistoryReconcileArtifactRecord(
  artifact: Artifact
): GatewayIssueAuditColdHistoryReconcileArtifactRecord | undefined {
  if (!isObject(artifact.metadata) || artifact.metadata.gatewayIssueAuditColdHistoryReconcile !== true) {
    return undefined;
  }

  const reconcileId = normalizeString(artifact.metadata.reconcileId);
  if (!reconcileId) {
    return undefined;
  }

  const retentionState = artifact.metadata.retentionState === "archived"
    ? "archived"
    : "retained";

  return {
    artifact,
    reconcileId,
    dryRun: artifact.metadata.dryRun === true,
    retentionState,
    ...(normalizeString(artifact.metadata.archivedAt) ? { archivedAt: normalizeString(artifact.metadata.archivedAt)! } : {})
  };
}

function sortGatewayIssueAuditColdHistoryReconcileArtifacts(
  records: GatewayIssueAuditColdHistoryReconcileArtifactRecord[]
): GatewayIssueAuditColdHistoryReconcileArtifactRecord[] {
  return [...records].sort((left, right) => {
    const leftKey = `${left.artifact.createdAt}:${left.artifact.id}`;
    const rightKey = `${right.artifact.createdAt}:${right.artifact.id}`;
    return rightKey.localeCompare(leftKey);
  });
}

function withRetentionState(
  artifact: Artifact,
  retentionState: GatewayIssueAuditArtifactRetentionState,
  retentionRuns: number,
  observedAt: string,
  retainedIndex?: number
): Artifact {
  const metadata = {
    ...(artifact.metadata ?? {}),
    gatewayIssueAuditColdHistoryReconcile: true,
    retentionState,
    retentionRuns,
    ...(typeof retainedIndex === "number" ? { retainedIndex } : {}),
    ...(retentionState === "archived"
      ? { archivedAt: normalizeString(artifact.metadata?.archivedAt) ?? observedAt }
      : {})
  };

  if (retentionState !== "retained" && "retainedIndex" in metadata) {
    delete metadata.retainedIndex;
  }
  if (retentionState === "retained" && "archivedAt" in metadata) {
    delete metadata.archivedAt;
  }

  return {
    ...artifact,
    metadata,
    updatedAt: observedAt
  };
}

export function buildGatewayIssueAuditColdHistoryReconcileLinks(input: {
  reconcileId: string;
  taskId?: string;
}): GatewayIssueAuditColdHistoryReconcileLinkSet {
  const list = "/api/admin/issue-audit/cold-history/reconciles";
  const listV1 = "/api/v1/admin/issue-audit/cold-history/reconciles";
  const integrity = "/api/admin/issue-audit/cold-history/integrity";
  const integrityV1 = "/api/v1/admin/issue-audit/cold-history/integrity";
  return {
    self: `${listV1}/${encodeURIComponent(input.reconcileId)}`,
    artifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditColdHistoryReconcileArtifactId(input.reconcileId))}`,
    list,
    listV1,
    integrity,
    integrityV1,
    ...(input.taskId ? { requestedTaskIntegrity: `${integrity}?taskId=${encodeURIComponent(input.taskId)}` } : {}),
    ...(input.taskId ? { requestedTaskIntegrityV1: `${integrityV1}?taskId=${encodeURIComponent(input.taskId)}` } : {})
  };
}

export async function persistGatewayIssueAuditColdHistoryReconcileArtifact(
  env: GatewayEnvironment,
  detail: Omit<GatewayIssueAuditColdHistoryReconcileDetailResponse, "visibility">
): Promise<Artifact> {
  const artifactId = buildGatewayIssueAuditColdHistoryReconcileArtifactId(detail.operation.reconcileId);
  const existing = await env.artifactStore.get(artifactId);
  const now = env.clock.now();
  const payload: GatewayIssueAuditColdHistoryReconcileArtifactPayload = {
    version: 1,
    generatedAt: now,
    detail
  };

  const artifact: Artifact = {
    id: artifactId,
    kind: "structured_output",
    scope: "session",
    label: `gateway cold-history reconcile (${detail.operation.reconcileId})`,
    description: "Persisted gateway cold-history reconcile operation report.",
    taskId: GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_TASK_ID,
    sessionId: GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_SESSION_ID,
    mimeType: "application/json",
    content: JSON.stringify(payload, null, 2),
    metadata: {
      gatewayIssueAuditColdHistoryReconcile: true,
      reconcileId: detail.operation.reconcileId,
      retentionState: "retained",
      dryRun: detail.request.dryRun,
      ...(detail.request.taskId ? { taskId: detail.request.taskId } : {}),
      beforeStatus: detail.before.status,
      afterStatus: detail.after.status,
      rebuiltIssueArtifacts: detail.result.rebuiltIssueArtifacts,
      deletedOrphanArtifacts: detail.result.deletedOrphanArtifacts,
      mutationCount: detail.result.mutations.length
    },
    createdAt: existing?.createdAt ?? detail.operation.startedAt,
    updatedAt: now
  };

  await env.artifactStore.upsert(artifact);
  return artifact;
}

export function readGatewayIssueAuditColdHistoryReconcileArtifactPayload(
  artifact: Pick<Artifact, "content">
): GatewayIssueAuditColdHistoryReconcileArtifactPayload | undefined {
  if (!artifact.content) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(artifact.content) as unknown;
    if (!isObject(parsed) || parsed.version !== 1 || !isObject(parsed.detail)) {
      return undefined;
    }

    const detail = parsed.detail;
    if (!isObject(detail.operation) || !isObject(detail.links)) {
      return undefined;
    }

    const reconcileId = normalizeString(detail.operation.reconcileId);
    const self = normalizeString(detail.links.self);
    const artifactLink = normalizeString(detail.links.artifact);
    if (!reconcileId || !self || !artifactLink) {
      return undefined;
    }

    return parsed as GatewayIssueAuditColdHistoryReconcileArtifactPayload;
  } catch {
    return undefined;
  }
}

export async function loadGatewayIssueAuditColdHistoryReconcileDetailFromArtifact(
  env: GatewayEnvironment,
  reconcileId: string,
  visibility: GatewayVisibilitySummary
): Promise<GatewayIssueAuditColdHistoryReconcileDetailResponse | undefined> {
  const artifact = await env.artifactStore.get(buildGatewayIssueAuditColdHistoryReconcileArtifactId(reconcileId));
  if (!artifact) {
    return undefined;
  }

  const payload = readGatewayIssueAuditColdHistoryReconcileArtifactPayload(artifact);
  if (!payload || payload.detail.operation.reconcileId !== reconcileId) {
    return undefined;
  }

  return {
    visibility,
    ...payload.detail,
    operation: {
      ...payload.detail.operation,
      ...(readGatewayIssueAuditColdHistoryReconcileArtifactRecord(artifact)?.retentionState
        ? { artifactRetentionState: readGatewayIssueAuditColdHistoryReconcileArtifactRecord(artifact)!.retentionState }
        : {})
    },
    artifact: {
      artifactId: artifact.id,
      createdAt: artifact.createdAt,
      ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {})
    }
  };
}

export async function applyGatewayIssueAuditColdHistoryReconcileArtifactRetention(
  env: GatewayEnvironment,
  retentionRuns: number,
  historyRuns: number,
  dryRunRetentionRuns: number,
  dryRunHistoryRuns: number,
  protectedReconcileIds: Set<string> = new Set<string>()
): Promise<GatewayIssueAuditColdHistoryReconcileArtifactRetentionSummary> {
  const observedAt = env.clock.now();
  const records = sortGatewayIssueAuditColdHistoryReconcileArtifacts(
    (await env.artifactStore.listBySession(GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_SESSION_ID))
      .flatMap((artifact) => {
        const parsed = readGatewayIssueAuditColdHistoryReconcileArtifactRecord(artifact);
        return parsed ? [parsed] : [];
      })
  );

  const normalizedHistoryRuns = Math.max(retentionRuns, historyRuns);
  const normalizedDryRunHistoryRuns = Math.max(dryRunRetentionRuns, dryRunHistoryRuns);
  const byReconcileId = new Map<string, {
    artifactId: string;
    retentionState: GatewayIssueAuditArtifactRetentionState;
  }>();
  const applyRecords = records.filter((record) => record.dryRun !== true);
  const dryRunRecords = records.filter((record) => record.dryRun === true);

  const applyRetention = await applyGroupRetention(env, applyRecords, {
    retentionRuns,
    historyRuns: normalizedHistoryRuns,
    observedAt,
    protectedReconcileIds
  });
  const dryRunRetention = await applyGroupRetention(env, dryRunRecords, {
    retentionRuns: dryRunRetentionRuns,
    historyRuns: normalizedDryRunHistoryRuns,
    observedAt,
    protectedReconcileIds
  });

  for (const [reconcileId, entry] of applyRetention.byReconcileId.entries()) {
    byReconcileId.set(reconcileId, entry);
  }
  for (const [reconcileId, entry] of dryRunRetention.byReconcileId.entries()) {
    byReconcileId.set(reconcileId, entry);
  }

  return {
    retentionRuns,
    historyRuns: normalizedHistoryRuns,
    dryRunRetentionRuns,
    dryRunHistoryRuns: normalizedDryRunHistoryRuns,
    retainedCount: applyRetention.retainedCount + dryRunRetention.retainedCount,
    archivedCount: applyRetention.archivedCount + dryRunRetention.archivedCount,
    prunedCount: applyRetention.prunedCount + dryRunRetention.prunedCount,
    historyEntryCapacity: normalizedHistoryRuns + normalizedDryRunHistoryRuns,
    byReconcileId,
    apply: {
      retainedCount: applyRetention.retainedCount,
      archivedCount: applyRetention.archivedCount,
      prunedCount: applyRetention.prunedCount
    },
    dryRun: {
      retainedCount: dryRunRetention.retainedCount,
      archivedCount: dryRunRetention.archivedCount,
      prunedCount: dryRunRetention.prunedCount
    }
  };
}

async function applyGroupRetention(
  env: GatewayEnvironment,
  records: GatewayIssueAuditColdHistoryReconcileArtifactRecord[],
  input: {
    retentionRuns: number;
    historyRuns: number;
    observedAt: string;
    protectedReconcileIds: Set<string>;
  }
): Promise<{
  retainedCount: number;
  archivedCount: number;
  prunedCount: number;
  byReconcileId: Map<string, {
    artifactId: string;
    retentionState: GatewayIssueAuditArtifactRetentionState;
  }>;
}> {
  const byReconcileId = new Map<string, {
    artifactId: string;
    retentionState: GatewayIssueAuditArtifactRetentionState;
  }>();
  let prunedCount = 0;
  let retainedCount = 0;
  let archivedCount = 0;

  for (const [index, record] of records.entries()) {
    const withinRetention = index < input.retentionRuns;
    const withinHistory = index < input.historyRuns;
    if (!withinHistory && !input.protectedReconcileIds.has(record.reconcileId)) {
      const result = await env.artifactStore.delete(record.artifact.id);
      if (result.status === "deleted") {
        prunedCount += 1;
      }
      continue;
    }

    const desiredState: GatewayIssueAuditArtifactRetentionState = withinRetention
      ? "retained"
      : "archived";
    const retainedIndex = withinRetention ? index : undefined;
    let artifact = record.artifact;
    if (
      record.retentionState !== desiredState
      || (desiredState === "retained" && artifact.metadata?.retainedIndex !== retainedIndex)
    ) {
      artifact = withRetentionState(artifact, desiredState, input.retentionRuns, input.observedAt, retainedIndex);
      await env.artifactStore.upsert(artifact);
    }

    if (desiredState === "retained") {
      retainedCount += 1;
    } else {
      archivedCount += 1;
    }
    byReconcileId.set(record.reconcileId, {
      artifactId: artifact.id,
      retentionState: desiredState
    });
  }

  return {
    retainedCount,
    archivedCount,
    prunedCount,
    byReconcileId
  };
}
