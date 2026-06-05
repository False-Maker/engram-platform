import type { Artifact } from "@engram/shared-types";

import type { GatewayIssueDetailResponse } from "./gateway-api-types.js";
import { buildGatewayIssueAuditColdHistoryReconcileArtifactId } from "./gateway-issue-audit-cold-history-reconcile-artifact.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayIssueDossierArtifactPayload = {
  version: 1;
  generatedAt: string;
  currentlyDetected: boolean;
  issue: GatewayIssueDetailResponse["issue"];
  history: GatewayIssueDetailResponse["history"];
  task: GatewayIssueDetailResponse["task"];
  executionRun?: GatewayIssueDetailResponse["executionRun"];
  evidence: GatewayIssueDetailResponse["evidence"];
  audit?: GatewayIssueDetailResponse["audit"];
  links: GatewayIssueDetailResponse["links"];
};

export function buildGatewayIssueDossierArtifactId(
  taskId: string,
  issueId: string
): string {
  return `${taskId}:issue-dossier:${Buffer.from(issueId, "utf8").toString("base64url")}`;
}

export function parseGatewayIssueDossierArtifactId(
  artifactId: string
): {
  taskId: string;
  issueId: string;
} | undefined {
  const separator = ":issue-dossier:";
  const separatorIndex = artifactId.indexOf(separator);
  if (separatorIndex <= 0) {
    return undefined;
  }

  const taskId = artifactId.slice(0, separatorIndex).trim();
  const encodedIssueId = artifactId.slice(separatorIndex + separator.length).trim();
  if (!taskId || !encodedIssueId) {
    return undefined;
  }

  try {
    const issueId = Buffer.from(encodedIssueId, "base64url").toString("utf8").trim();
    return issueId.length > 0
      ? {
          taskId,
          issueId
        }
      : undefined;
  } catch {
    return undefined;
  }
}

export async function persistGatewayIssueDossierArtifact(
  env: GatewayEnvironment,
  detail: GatewayIssueDetailResponse
): Promise<Artifact> {
  const artifactId = buildGatewayIssueDossierArtifactId(detail.task.id, detail.issue.id);
  const existing = await env.artifactStore.get(artifactId);
  const now = env.clock.now();
  const payload: GatewayIssueDossierArtifactPayload = {
    version: 1,
    generatedAt: now,
    currentlyDetected: detail.currentlyDetected,
    issue: detail.issue,
    history: detail.history,
    task: detail.task,
    ...(detail.executionRun ? { executionRun: detail.executionRun } : {}),
    evidence: detail.evidence,
    ...(detail.audit ? { audit: detail.audit } : {}),
    links: detail.links
  };

  const artifact: Artifact = {
    id: artifactId,
    kind: "structured_output",
    scope: "task",
    label: `gateway issue dossier (${detail.issue.code})`,
    description: "Persisted gateway admin issue dossier.",
    taskId: detail.task.id,
    sessionId: detail.task.sessionId,
    ...(detail.task.threadId ? { threadId: detail.task.threadId } : {}),
    ...(detail.task.workspaceId ? { workspaceId: detail.task.workspaceId } : {}),
    ...(detail.executionRun?.runId ? { executionRunId: detail.executionRun.runId } : {}),
    mimeType: "application/json",
    content: JSON.stringify(payload, null, 2),
    metadata: {
      gatewayIssueDossier: true,
      issueId: detail.issue.id,
      issueCode: detail.issue.code,
      issueScope: detail.issue.scope,
      issueStatus: detail.issue.triage.status,
      currentlyDetected: detail.currentlyDetected,
      occurrenceCount: detail.issue.occurrenceCount,
      ...(detail.audit?.lastAuditRunId ? { lastAuditRunId: detail.audit.lastAuditRunId } : {}),
      ...(detail.audit?.lastDetectedByRunId ? { lastDetectedByRunId: detail.audit.lastDetectedByRunId } : {}),
      ...(detail.audit?.lastArchivedByRunId ? { lastArchivedByRunId: detail.audit.lastArchivedByRunId } : {}),
      ...(detail.audit?.trail.length ? { auditTrailEntries: detail.audit.trail.length } : {}),
      ...(typeof detail.audit?.trailDroppedCount === "number" ? { auditTrailDroppedCount: detail.audit.trailDroppedCount } : {}),
      ...(detail.audit?.coldHistory?.artifact?.artifactId ? { coldHistoryArtifactId: detail.audit.coldHistory.artifact.artifactId } : {}),
      ...(detail.audit?.repair?.lastReconcileId ? { coldHistoryReconcileId: detail.audit.repair.lastReconcileId } : {}),
      ...(detail.audit?.repair?.lastReconcileArtifactId
        ? { coldHistoryReconcileArtifactId: detail.audit.repair.lastReconcileArtifactId }
        : detail.audit?.repair?.lastReconcileId
        ? { coldHistoryReconcileArtifactId: buildGatewayIssueAuditColdHistoryReconcileArtifactId(detail.audit.repair.lastReconcileId) }
        : {}),
      ...(detail.audit?.repair?.count ? { coldHistoryRepairCount: detail.audit.repair.count } : {}),
      ...(detail.audit?.repair?.lastReason ? { coldHistoryLastReconcileReason: detail.audit.repair.lastReason } : {}),
      ...(detail.audit?.coldHistory?.summary.totalRollups ? { coldHistorySegmentCount: detail.audit.coldHistory.summary.totalRollups } : {}),
      ...(detail.audit?.coldHistory?.summary.totalEntries ? { coldHistoryEntryCount: detail.audit.coldHistory.summary.totalEntries } : {})
    },
    createdAt: existing?.createdAt ?? detail.issue.firstObservedAt,
    updatedAt: now
  };

  await env.artifactStore.upsert(artifact);
  return artifact;
}
