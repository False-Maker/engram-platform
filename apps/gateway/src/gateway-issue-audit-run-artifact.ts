import type { Artifact } from "@engram/shared-types";

import type {
  GatewayIssueAuditArtifactRetentionState,
  GatewayIssueAuditRunDetailResponse,
  GatewayIssueAuditRunLinkSet,
  GatewayVisibilitySummary
} from "./gateway-api-types.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayIssueAuditRunArtifactPayload = {
  version: 1;
  generatedAt: string;
  detail: Omit<GatewayIssueAuditRunDetailResponse, "visibility">;
};

const GATEWAY_ISSUE_AUDIT_RUN_TASK_ID = "task_gateway_issue_audit";
const GATEWAY_ISSUE_AUDIT_RUN_SESSION_ID = "session_gateway_issue_audit";

type GatewayIssueAuditRunArtifactRecord = {
  artifact: Artifact;
  runId: string;
  retentionState: GatewayIssueAuditArtifactRetentionState;
  recordedAt: string;
  recordedSequence: number;
  archivedAt?: string;
};

type GatewayIssueAuditRunArtifactRetentionSummary = {
  retentionRuns: number;
  historyRuns: number;
  retainedCount: number;
  archivedCount: number;
  prunedCount: number;
  byRunId: Map<string, {
    artifactId: string;
    retentionState: GatewayIssueAuditArtifactRetentionState;
  }>;
};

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

let gatewayIssueAuditRunArtifactSequence = 0;

export function buildGatewayIssueAuditRunArtifactId(runId: string): string {
  return `issue-audit-run:${runId}:dossier`;
}

function readGatewayIssueAuditRunArtifactRecord(
  artifact: Artifact
): GatewayIssueAuditRunArtifactRecord | undefined {
  if (!isObject(artifact.metadata) || artifact.metadata.gatewayIssueAuditRunDossier !== true) {
    return undefined;
  }

  const runId = normalizeString(artifact.metadata.runId);
  if (!runId) {
    return undefined;
  }

  const retentionState = artifact.metadata.retentionState === "archived"
    ? "archived"
    : "retained";

  return {
    artifact,
    runId,
    retentionState,
    recordedAt: normalizeString(artifact.metadata.recordedAt) ?? artifact.updatedAt ?? artifact.createdAt,
    recordedSequence: normalizeCount(artifact.metadata.recordedSequence) ?? 0,
    ...(normalizeString(artifact.metadata.archivedAt) ? { archivedAt: normalizeString(artifact.metadata.archivedAt)! } : {})
  };
}

function sortGatewayIssueAuditRunArtifacts(
  records: GatewayIssueAuditRunArtifactRecord[]
): GatewayIssueAuditRunArtifactRecord[] {
  return [...records].sort((left, right) => {
    const leftKey = `${left.recordedAt}:${String(left.recordedSequence).padStart(6, "0")}:${left.artifact.id}`;
    const rightKey = `${right.recordedAt}:${String(right.recordedSequence).padStart(6, "0")}:${right.artifact.id}`;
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
    gatewayIssueAuditRunDossier: true,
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

export function buildGatewayIssueAuditRunLinks(run: {
  runId: string;
  requestedTaskId?: string;
}): GatewayIssueAuditRunLinkSet {
  const coldHistoryIntegrity = "/api/admin/issue-audit/cold-history/integrity";
  const coldHistoryIntegrityV1 = "/api/v1/admin/issue-audit/cold-history/integrity";
  return {
    self: `/api/v1/admin/issue-audit/runs/${encodeURIComponent(run.runId)}`,
    artifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(run.runId))}`,
    coldHistoryIntegrity,
    coldHistoryIntegrityV1,
    ...(run.requestedTaskId ? { requestedTask: `/api/tasks/${run.requestedTaskId}` } : {}),
    ...(run.requestedTaskId ? { requestedTaskDebug: `/api/tasks/${run.requestedTaskId}/debug` } : {}),
    ...(run.requestedTaskId ? { requestedTaskColdHistoryIntegrity: `${coldHistoryIntegrity}?taskId=${encodeURIComponent(run.requestedTaskId)}` } : {}),
    ...(run.requestedTaskId ? { requestedTaskColdHistoryIntegrityV1: `${coldHistoryIntegrityV1}?taskId=${encodeURIComponent(run.requestedTaskId)}` } : {})
  };
}

export async function persistGatewayIssueAuditRunArtifact(
  env: GatewayEnvironment,
  detail: Omit<GatewayIssueAuditRunDetailResponse, "visibility">
): Promise<Artifact> {
  const artifactId = buildGatewayIssueAuditRunArtifactId(detail.run.runId);
  const existing = await env.artifactStore.get(artifactId);
  const now = env.clock.now();
  const recordedAt = normalizeString(existing?.metadata?.recordedAt) ?? now;
  const recordedSequence = normalizeCount(existing?.metadata?.recordedSequence) ?? ++gatewayIssueAuditRunArtifactSequence;
  const payload: GatewayIssueAuditRunArtifactPayload = {
    version: 1,
    generatedAt: now,
    detail
  };

  const artifact: Artifact = {
    id: artifactId,
    kind: "structured_output",
    scope: "session",
    label: `gateway issue-audit run dossier (${detail.run.runId})`,
    description: "Persisted gateway issue-audit run dossier.",
    taskId: GATEWAY_ISSUE_AUDIT_RUN_TASK_ID,
    sessionId: GATEWAY_ISSUE_AUDIT_RUN_SESSION_ID,
    mimeType: "application/json",
    content: JSON.stringify(payload, null, 2),
    metadata: {
      gatewayIssueAuditRunDossier: true,
      runId: detail.run.runId,
      recordedAt,
      recordedSequence,
      retentionState: "retained",
      trigger: detail.run.trigger,
      scope: detail.run.scope,
      runStartedAt: detail.run.startedAt,
      runCompletedAt: detail.run.completedAt,
      scannedTaskCount: detail.run.scannedTaskCount,
      currentlyDetectedCount: detail.run.currentlyDetectedCount,
      historicalCount: detail.run.historicalCount,
      coldHistoryAffectedIssueCount: detail.run.coldHistory.affectedIssueCount,
      coldHistoryArtifactUpsertCount: detail.run.coldHistory.artifactUpsertCount,
      coldHistoryArchivedSegmentCount: detail.run.coldHistory.archivedSegmentCount,
      coldHistoryArchivedEntryCount: detail.run.coldHistory.archivedEntryCount,
      coldHistoryIntegrityStatus: detail.run.coldHistory.integrityStatus
    },
    createdAt: existing?.createdAt ?? detail.run.startedAt,
    updatedAt: now
  };

  await env.artifactStore.upsert(artifact);
  return artifact;
}

export function readGatewayIssueAuditRunArtifactPayload(
  artifact: Pick<Artifact, "content">
): GatewayIssueAuditRunArtifactPayload | undefined {
  if (!artifact.content) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(artifact.content) as unknown;
    if (!isObject(parsed) || parsed.version !== 1 || !isObject(parsed.detail)) {
      return undefined;
    }

    const detail = parsed.detail;
    if (!isObject(detail.run) || !isObject(detail.links)) {
      return undefined;
    }

    const runId = normalizeString(detail.run.runId);
    const self = normalizeString(detail.links.self);
    const artifactLink = normalizeString(detail.links.artifact);
    if (!runId || !self || !artifactLink) {
      return undefined;
    }

    return parsed as GatewayIssueAuditRunArtifactPayload;
  } catch {
    return undefined;
  }
}

export async function loadGatewayIssueAuditRunDetailFromArtifact(
  env: GatewayEnvironment,
  runId: string,
  visibility: GatewayVisibilitySummary
): Promise<GatewayIssueAuditRunDetailResponse | undefined> {
  const artifact = await env.artifactStore.get(buildGatewayIssueAuditRunArtifactId(runId));
  if (!artifact) {
    return undefined;
  }

  const payload = readGatewayIssueAuditRunArtifactPayload(artifact);
  if (!payload || payload.detail.run.runId !== runId) {
    return undefined;
  }

  return {
    visibility,
    ...payload.detail,
    run: {
      ...payload.detail.run,
      ...(readGatewayIssueAuditRunArtifactRecord(artifact)?.retentionState
        ? { artifactRetentionState: readGatewayIssueAuditRunArtifactRecord(artifact)!.retentionState }
        : {})
    },
    artifact: {
      artifactId: artifact.id,
      createdAt: artifact.createdAt,
      ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {})
    }
  };
}

export async function applyGatewayIssueAuditRunArtifactRetention(
  env: GatewayEnvironment,
  retentionRuns: number,
  historyRuns: number,
  protectedRunIds: Set<string> = new Set<string>()
): Promise<GatewayIssueAuditRunArtifactRetentionSummary> {
  const observedAt = env.clock.now();
  const records = sortGatewayIssueAuditRunArtifacts(
    (await env.artifactStore.listBySession(GATEWAY_ISSUE_AUDIT_RUN_SESSION_ID))
      .flatMap((artifact) => {
        const parsed = readGatewayIssueAuditRunArtifactRecord(artifact);
        return parsed ? [parsed] : [];
      })
  );

  const normalizedHistoryRuns = Math.max(retentionRuns, historyRuns);
  const retainedCount = Math.min(retentionRuns, records.length);
  const byRunId = new Map<string, {
    artifactId: string;
    retentionState: GatewayIssueAuditArtifactRetentionState;
  }>();
  let prunedCount = 0;

  for (const [index, record] of records.entries()) {
    const withinRetention = index < retentionRuns;
    const withinHistory = index < normalizedHistoryRuns;
    if (!withinHistory && !protectedRunIds.has(record.runId)) {
      const result = await env.artifactStore.delete(record.artifact.id);
      if (result.status === "deleted") {
        prunedCount += 1;
      }
      continue;
    }

    const desiredState: GatewayIssueAuditArtifactRetentionState = withinRetention
      ? "retained"
      : "archived";
    const nextArtifact = withRetentionState(
      record.artifact,
      desiredState,
      retentionRuns,
      observedAt,
      desiredState === "retained" ? index + 1 : undefined
    );
    if (JSON.stringify(nextArtifact.metadata ?? {}) !== JSON.stringify(record.artifact.metadata ?? {})) {
      await env.artifactStore.upsert(nextArtifact);
    }
    byRunId.set(record.runId, {
      artifactId: record.artifact.id,
      retentionState: desiredState
    });
  }

  return {
    retentionRuns,
    historyRuns: normalizedHistoryRuns,
    retainedCount,
    archivedCount: Math.max(0, byRunId.size - retainedCount),
    prunedCount,
    byRunId
  };
}
