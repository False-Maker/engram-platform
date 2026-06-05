import type { TaskTimelineEvent } from "@engram/core-sessions";
import type {
  Artifact,
  ExecutionResult,
  ExecutionRun,
  JsonObject,
  MemoryRecord,
  TaskState
} from "@engram/shared-types";

import {
  getGatewayExecutionRunDetail,
  resolveGatewayExecutionRunHealth,
  listGatewayExecutionRuns,
  isActiveGatewayExecutionRunStatus
} from "./execution-audit-registry.js";
import { resolveGatewayExecutionRunLiveState } from "./execution-live-audit.js";
import { buildGatewayIssueAuditColdHistoryArtifactId, loadGatewayIssueAuditColdHistoryArtifact } from "./gateway-issue-audit-cold-history-artifact.js";
import { readGatewayIssueAuditLedger } from "./gateway-issue-audit-ledger.js";
import {
  hasGatewayIssueAuditRepairCoveragePreservationSource,
  hasGatewayIssueAuditRepairCoverageSource,
  resolveGatewayIssueAuditRepairCoverage
} from "./gateway-issue-audit-repair-coverage.js";
import { buildGatewayIssueDossierArtifactId, persistGatewayIssueDossierArtifact } from "./gateway-issue-dossier-artifact.js";
import {
  applyGatewayIssueTriageState,
  listStoredGatewayIssueRecords,
  resolveGatewayIssueAuditRepairSummary,
  resolveGatewayIssueAuditProvenance,
  resolveGatewayIssueAuditTrailRollupHistory,
  resolveGatewayIssueAuditTrailRollups,
  resolveGatewayIssueRecordState,
  resolveStoredGatewayIssueRecord
} from "./gateway-issue-triage.js";
import {
  readGatewayTaskRequestAuditContext
} from "./gateway-auth.js";
import type {
  GatewayIssueAuditColdHistoryArchive,
  GatewayIssueAuditTrailQuery,
  GatewayIssueAuditTrailRollupColdHistoryResponse,
  GatewayIssueAuditTrailRollupHistoryResponse,
  GatewayIssueAuditTrailRollupResponse,
  GatewayIssueAuditTrailResponse,
  GatewayIssueAvailableAction,
  GatewayIssueDetailResponse,
  GatewayIssueHistoryEntry,
  GatewayIssueAuditRepairCoverage,
  GatewayExecutionRunDebugSnapshot,
  GatewayIssueListResponse,
  GatewayListPage,
  GatewayIssueLinkSet,
  GatewayIssueQuery,
  GatewayIssueRecord,
  GatewayIssueSummary,
  GatewayIssueTriageInput,
  GatewayIssueTriageResponse,
  GatewayRequestAuditContext,
  GatewayTaskDebugSnapshot,
  GatewayVisibilitySummary
} from "./gateway-api-types.js";
import type { GatewayEnvironment } from "./main.js";
import { readGatewayTaskOrchestrationSummary } from "./gateway-orchestration-surface.js";
import { GatewayTaskEventHub } from "./task-event-hub.js";
import { readGatewayControl } from "./task-control-plane.js";

type DebugAccessOptions = {
  canAccessTask?: (task: TaskState) => boolean;
  visibility: GatewayVisibilitySummary;
};

function isTerminalTaskStatus(status: TaskState["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function summarizeArtifacts(artifacts: Artifact[]): GatewayTaskDebugSnapshot["artifacts"] {
  return artifacts.map((artifact) => ({
    id: artifact.id,
    kind: artifact.kind,
    label: artifact.label,
    ...(artifact.path ? { path: artifact.path } : {}),
    createdAt: artifact.createdAt,
    ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {})
  }));
}

function compatibleTaskResultStatus(task: TaskState): boolean {
  const resultStatus = task.result?.status;
  if (!resultStatus) {
    return false;
  }

  switch (task.status) {
    case "completed":
      return resultStatus === "success" || resultStatus === "partial";
    case "failed":
      return resultStatus === "failed";
    case "cancelled":
      return resultStatus === "cancelled";
    default:
      return true;
  }
}

function compatibleRunResultStatus(run: ExecutionRun, result: ExecutionResult): boolean {
  switch (run.status) {
    case "completed":
      return result.status === "success" || result.status === "partial";
    case "failed":
      return result.status === "failed";
    case "cancelled":
      return result.status === "cancelled";
    case "timed_out":
      return result.status === "timed_out";
    default:
      return true;
  }
}

function createIssue(
  input: Omit<
    GatewayIssueRecord,
    "id" | "triage" | "currentlyDetected" | "firstObservedAt" | "lastObservedAt" | "occurrenceCount"
  >
): GatewayIssueRecord {
  return {
    ...input,
    id: [
      input.scope,
      input.taskId ?? "none",
      input.runId ?? "none",
      input.code
    ].join(":"),
    currentlyDetected: true,
    firstObservedAt: input.createdAt,
    lastObservedAt: input.createdAt,
    occurrenceCount: 1,
    triage: {
      status: "open",
      observedAt: input.createdAt,
      updatedAt: input.createdAt
    }
  };
}

function withIssueTriage(
  task: TaskState,
  issue: GatewayIssueRecord
): GatewayIssueRecord {
  return resolveGatewayIssueRecordState(task, issue);
}

function sortIssues(issues: GatewayIssueRecord[]): GatewayIssueRecord[] {
  return [...issues].sort((left, right) => {
    const rightKey = `${right.triage.updatedAt}:${right.createdAt}:${right.id}`;
    const leftKey = `${left.triage.updatedAt}:${left.createdAt}:${left.id}`;
    return rightKey.localeCompare(leftKey);
  });
}

export async function collectGatewayCurrentIssuesForTask(
  env: GatewayEnvironment,
  task: TaskState
): Promise<GatewayIssueRecord[]> {
  const timeline = await env.sessionStore.listTimeline({
    taskId: task.id
  });
  const taskArtifacts = env.artifactStore
    ? await env.artifactStore.listByTask(task.id)
    : [];
  const issues = taskIssues(task, timeline).map((issue) => withIssueTriage(task, issue));

  for (const run of task.executionRuns ?? []) {
    const runTimeline = timeline.filter((event) => event.metadata?.runId === run.id);
    const persistedArtifacts = taskArtifacts.filter((artifact) => artifact.executionRunId === run.id);
    issues.push(...runIssues(env, task, run, persistedArtifacts, runTimeline).map((issue) => withIssueTriage(task, issue)));
  }

  return issues;
}

function buildIssueAuditMetadata(
  task: TaskState,
  actor: GatewayRequestAuditContext | undefined,
  data: Record<string, string | boolean>
): JsonObject {
  const requestAudit = readGatewayTaskRequestAuditContext(task);
  return {
    ...(requestAudit?.principal.id ? { submitPrincipalId: requestAudit.principal.id } : {}),
    ...(requestAudit?.principal.authMode ? { submitPrincipalAuthMode: requestAudit.principal.authMode } : {}),
    ...(requestAudit?.requestId ? { submitRequestId: requestAudit.requestId } : {}),
    ...(requestAudit?.principal.displayName
      ? { submitPrincipalDisplayName: requestAudit.principal.displayName }
      : {}),
    ...(actor?.principal.id ? { actorPrincipalId: actor.principal.id } : {}),
    ...(actor?.principal.authMode ? { actorPrincipalAuthMode: actor.principal.authMode } : {}),
    ...(actor?.requestId ? { actorRequestId: actor.requestId } : {}),
    ...(actor?.principal.displayName ? { actorPrincipalDisplayName: actor.principal.displayName } : {}),
    ...data
  };
}

function readIssueStatus(value: unknown): GatewayIssueRecord["triage"]["status"] | undefined {
  return value === "open" || value === "acknowledged" || value === "resolved"
    ? value
    : undefined;
}

function buildGatewayIssueLinks(issue: GatewayIssueRecord, task: TaskState): GatewayIssueLinkSet {
  const encodedIssueId = encodeURIComponent(issue.id);
  const dossierArtifactId = buildGatewayIssueDossierArtifactId(task.id, issue.id);
  const links: GatewayIssueLinkSet = {
    issue: `/api/admin/issues/${encodedIssueId}`,
    auditTrail: `/api/admin/issues/${encodedIssueId}/audit-trail`,
    auditTrailRollups: `/api/admin/issues/${encodedIssueId}/audit-trail/rollups`,
    auditTrailRollupHistory: `/api/admin/issues/${encodedIssueId}/audit-trail/rollups/history`,
    auditTrailRollupColdHistory: `/api/admin/issues/${encodedIssueId}/audit-trail/rollups/cold-history`,
    auditTrailRollupColdHistoryArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditColdHistoryArtifactId(task.id, issue.id))}`,
    triage: `/api/admin/issues/${encodedIssueId}/triage`,
    task: `/api/tasks/${task.id}`,
    taskDebug: `/api/tasks/${task.id}/debug`,
    taskEvents: `/api/tasks/${task.id}/events`,
    taskTimeline: `/api/tasks/${task.id}/timeline`,
    taskArtifacts: `/api/tasks/${task.id}/artifacts`,
    dossierArtifact: `/api/v1/artifacts/${encodeURIComponent(dossierArtifactId)}`
  };

  if (issue.runId) {
    links.executionRun = `/api/execution-runs/${issue.runId}`;
    links.executionRunDebug = `/api/execution-runs/${issue.runId}/debug`;
  }

  return links;
}

function encodeAuditCursor(offset: number): string {
  return Buffer.from(JSON.stringify({
    offset
  }), "utf8").toString("base64url");
}

function decodeAuditCursor(cursor: string | undefined): number {
  if (typeof cursor !== "string" || cursor.length === 0) {
    return 0;
  }

  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      offset?: unknown;
    };
    if (typeof decoded.offset === "number" && Number.isFinite(decoded.offset)) {
      return Math.max(0, Math.trunc(decoded.offset));
    }
  } catch {
    // Fall through to support the previous cursor encoding.
  }

  const legacyOffset = Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8"), 10);
  return Number.isFinite(legacyOffset) && legacyOffset >= 0
    ? legacyOffset
    : 0;
}

function paginateAuditItems<T>(
  items: T[],
  query: GatewayIssueAuditTrailQuery
): {
  items: T[];
  page: GatewayListPage;
} {
  const offset = decodeAuditCursor(query.cursor);
  const limit = typeof query.limit === "number" && query.limit >= 0
    ? query.limit
    : items.length;
  const pageItems = items.slice(offset, offset + limit);
  const nextOffset = offset + pageItems.length;
  const cursorStep = limit > 0 ? limit : 0;

  return {
    items: pageItems,
    page: {
      returned: pageItems.length,
      total: items.length,
      limit,
      offset,
      ...(nextOffset < items.length && limit > 0 ? { nextCursor: encodeAuditCursor(nextOffset) } : {}),
      ...(offset > 0 && cursorStep > 0 ? { previousCursor: encodeAuditCursor(Math.max(0, offset - cursorStep)) } : {})
    }
  };
}

function buildColdHistoryArchive(
  audit: GatewayIssueDetailResponse["audit"] | undefined,
  coldHistory: Awaited<ReturnType<typeof loadGatewayIssueAuditColdHistoryArtifact>> | undefined,
  issueId: string,
  links: Pick<GatewayIssueLinkSet, "auditTrailRollupColdHistory" | "auditTrailRollupColdHistoryArtifact">,
  options: {
    visibleRollupLimit?: number;
    visibleHistoryLimit?: number;
  }
): GatewayIssueAuditColdHistoryArchive | undefined {
  if (!audit || !coldHistory?.summary || !links.auditTrailRollupColdHistory) {
    return undefined;
  }

  const archivedSegments = coldHistory.summary.totalRollups;
  const archivedEntries = coldHistory.summary.totalEntries;
  const retainedHistorySegments = audit.rollupHistorySummary?.totalRollups ?? 0;
  const retainedHistoryEntries = audit.rollupHistorySummary?.totalEntries ?? 0;
  const visibleRollupSegments = Math.max(
    0,
    (audit.rollupSummary?.totalRollups ?? 0) - retainedHistorySegments - archivedSegments
  );
  const visibleRollupEntries = Math.max(
    0,
    (audit.rollupSummary?.totalEntries ?? 0) - retainedHistoryEntries - archivedEntries
  );
  const visibleRollupLimit = coldHistory.retention?.visibleRollupLimit ?? options.visibleRollupLimit;
  const visibleHistoryLimit = coldHistory.retention?.visibleHistoryLimit ?? options.visibleHistoryLimit;

  return {
    summary: coldHistory.summary,
    retention: {
      ...(visibleRollupLimit !== undefined ? { visibleRollupLimit } : {}),
      visibleRollupSegments,
      visibleRollupEntries,
      ...(visibleHistoryLimit !== undefined ? { visibleHistoryLimit } : {}),
      retainedHistorySegments,
      retainedHistoryEntries,
      archivedSegments,
      archivedEntries,
      totalSegments: visibleRollupSegments + retainedHistorySegments + archivedSegments,
      totalEntries: visibleRollupEntries + retainedHistoryEntries + archivedEntries
    },
    ...(coldHistory.artifact ? { artifact: coldHistory.artifact } : {}),
    links: {
      query: links.auditTrailRollupColdHistory,
      ...(links.auditTrailRollupColdHistoryArtifact ? { artifact: links.auditTrailRollupColdHistoryArtifact } : {}),
      ...(coldHistory.artifact?.reconcile?.links.self ? { reconcile: coldHistory.artifact.reconcile.links.self } : {}),
      ...(coldHistory.artifact?.reconcile?.links.artifact ? { reconcileArtifact: coldHistory.artifact.reconcile.links.artifact } : {}),
      reconciles: `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issueId)}`,
      reconcilesV1: `/api/v1/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issueId)}`,
      reconcileMutations: `/api/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(issueId)}`,
      reconcileMutationsV1: `/api/v1/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(issueId)}`
    }
  };
}

async function listIssueAuditArtifactRunIds(env: GatewayEnvironment): Promise<Set<string>> {
  if (!env.artifactStore) {
    return new Set<string>();
  }

  const issueAuditArtifacts = await env.artifactStore.listBySession("session_gateway_issue_audit");
  return new Set(
    issueAuditArtifacts.flatMap((artifact) => {
      const runId = typeof artifact.metadata?.runId === "string" ? artifact.metadata.runId : undefined;
      return runId ? [runId] : [];
    })
  );
}

function buildGatewayIssueActions(issue: GatewayIssueRecord, task: TaskState): GatewayIssueAvailableAction[] {
  const links = buildGatewayIssueLinks(issue, task);
  const canCancel = !isTerminalTaskStatus(task.status);
  const canRetry = Boolean(readGatewayControl(task)) && isTerminalTaskStatus(task.status);

  return [
    {
      id: "triage.open",
      label: "Reopen issue",
      method: "POST",
      path: links.triage,
      enabled: issue.triage.status !== "open",
      ...(issue.triage.status === "open" ? { reason: "Issue is already open." } : {})
    },
    {
      id: "triage.acknowledge",
      label: "Acknowledge issue",
      method: "POST",
      path: links.triage,
      enabled: issue.triage.status !== "acknowledged",
      ...(issue.triage.status === "acknowledged" ? { reason: "Issue is already acknowledged." } : {})
    },
    {
      id: "triage.resolve",
      label: "Resolve issue",
      method: "POST",
      path: links.triage,
      enabled: issue.triage.status !== "resolved",
      ...(issue.triage.status === "resolved" ? { reason: "Issue is already resolved." } : {})
    },
    {
      id: "task.cancel",
      label: "Cancel task",
      method: "POST",
      path: `/api/tasks/${task.id}/cancel`,
      enabled: canCancel,
      ...(!canCancel ? { reason: "Task is already terminal." } : {})
    },
    {
      id: "task.retry",
      label: "Retry task",
      method: "POST",
      path: `/api/tasks/${task.id}/retry`,
      enabled: canRetry,
      ...(!canRetry ? { reason: "Task is not a terminal async task." } : {})
    }
  ];
}

function buildGatewayIssueHistory(
  issue: GatewayIssueRecord,
  timeline: TaskTimelineEvent[]
): GatewayIssueHistoryEntry[] {
  const history: GatewayIssueHistoryEntry[] = [{
    at: issue.createdAt,
    type: "observed",
    status: "open",
    message: issue.message
  }];

  for (const event of timeline) {
    if (event.eventType !== "issue_triaged" || event.metadata?.issueId !== issue.id) {
      continue;
    }

    const status = readIssueStatus(event.metadata?.issueStatus);
    if (!status) {
      continue;
    }

    history.push({
      at: event.createdAt,
      type: "triaged",
      status,
      message: event.message,
      ...(typeof event.metadata?.note === "string" ? { note: event.metadata.note } : {}),
      ...(typeof event.metadata?.actorPrincipalId === "string"
        ? { actorPrincipalId: event.metadata.actorPrincipalId }
        : {}),
      ...(typeof event.metadata?.actorPrincipalDisplayName === "string"
        ? { actorPrincipalDisplayName: event.metadata.actorPrincipalDisplayName }
        : {}),
      ...(typeof event.metadata?.actorRequestId === "string"
        ? { actorRequestId: event.metadata.actorRequestId }
        : {})
    });
  }

  return history.sort((left, right) => left.at.localeCompare(right.at));
}

function taskIssues(
  task: TaskState,
  timeline: TaskTimelineEvent[]
): GatewayIssueRecord[] {
  const issues: GatewayIssueRecord[] = [];
  const requestAudit = readGatewayTaskRequestAuditContext(task);
  const principalId = requestAudit?.principal.id;
  const terminal = task.status === "completed" || task.status === "failed" || task.status === "cancelled";
  const createdAt = task.updatedAt;

  if (terminal && !task.result) {
    issues.push(createIssue({
      scope: "task",
      severity: "error",
      code: "task_missing_result",
      title: "Task missing result",
      message: `Task ${task.id} is terminal but has no task result.`,
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (terminal && task.result && !compatibleTaskResultStatus(task)) {
    issues.push(createIssue({
      scope: "task",
      severity: "error",
      code: "task_result_status_mismatch",
      title: "Task/result status mismatch",
      message: `Task ${task.id} has status ${task.status} but result status ${task.result.status}.`,
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (terminal && !timeline.some((event) => event.eventType === "task_completed")) {
    issues.push(createIssue({
      scope: "task",
      severity: "warning",
      code: "task_timeline_missing_completion",
      title: "Task completion timeline missing",
      message: `Task ${task.id} is terminal but has no task_completed timeline event.`,
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (task.executionTarget && (task.executionRuns?.length ?? 0) === 0) {
    issues.push(createIssue({
      scope: "task",
      severity: "error",
      code: "task_execution_runs_missing",
      title: "Execution task missing execution run",
      message: `Task ${task.id} expected execution runs for target ${task.executionTarget} but none were recorded.`,
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (task.currentExecutionRunId && !(task.executionRuns ?? []).some((run) => run.id === task.currentExecutionRunId)) {
    issues.push(createIssue({
      scope: "task",
      severity: "error",
      code: "task_current_run_reference_missing",
      title: "Task currentExecutionRunId missing",
      message: `Task ${task.id} references current execution run ${task.currentExecutionRunId} but it is not present in executionRuns.`,
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  const control = readGatewayControl(task);
  if (control?.recoveredAt) {
    issues.push(createIssue({
      scope: "task",
      severity: "warning",
      code: "task_recovered_after_restart",
      title: "Task recovered after worker restart",
      message: `Task ${task.id} was recovered after a gateway worker restart.`,
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt: control.recoveredAt
    }));
  }

  return issues;
}

function runIssues(
  env: GatewayEnvironment,
  task: TaskState,
  run: ExecutionRun,
  persistedArtifacts: Artifact[],
  timeline: TaskTimelineEvent[]
): GatewayIssueRecord[] {
  const issues: GatewayIssueRecord[] = [];
  const requestAudit = readGatewayTaskRequestAuditContext(task);
  const principalId = requestAudit?.principal.id;
  const result = run.result ?? (task.lastExecutionResult?.runId === run.id ? task.lastExecutionResult : undefined);
  const live = resolveGatewayExecutionRunLiveState(run, persistedArtifacts);
  const terminal = run.status === "completed" || run.status === "failed" || run.status === "cancelled" || run.status === "timed_out";
  const createdAt = run.updatedAt;

  if (terminal && !result) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "error",
      code: "execution_run_missing_result",
      title: "Execution run missing result",
      message: `Execution run ${run.id} is terminal but has no execution result.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (result && !compatibleRunResultStatus(run, result)) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "error",
      code: "execution_run_result_status_mismatch",
      title: "Execution run/result status mismatch",
      message: `Execution run ${run.id} has status ${run.status} but result status ${result.status}.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (terminal && !timeline.some((event) => event.eventType === "execution_completed")) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "warning",
      code: "execution_run_timeline_missing_completion",
      title: "Execution completion timeline missing",
      message: `Execution run ${run.id} is terminal but has no execution_completed timeline event.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (result && persistedArtifacts.length < result.artifacts.length) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "warning",
      code: "execution_run_artifact_persistence_gap",
      title: "Execution artifact persistence gap",
      message: `Execution run ${run.id} produced ${result.artifacts.length} artifact(s) but only ${persistedArtifacts.length} are persisted in the artifact store.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (terminal && run.live) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "warning",
      code: "execution_run_live_state_stale",
      title: "Execution live state left on terminal run",
      message: `Execution run ${run.id} is terminal but still retains an in-memory live execution buffer.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (live?.truncated) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "warning",
      code: "execution_run_live_events_truncated",
      title: "Execution live events truncated",
      message: `Execution run ${run.id} truncated its live event buffer after capturing ${live.capturedEventCount} events.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if ((result?.events.length ?? 0) === 0 && !live) {
    issues.push(createIssue({
      scope: "execution_run",
      severity: "warning",
      code: "execution_run_missing_events",
      title: "Execution events missing",
      message: `Execution run ${run.id} completed without execution events.`,
      taskId: task.id,
      runId: run.id,
      sessionId: task.sessionId,
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      ...(principalId ? { principalId } : {}),
      createdAt
    }));
  }

  if (isActiveGatewayExecutionRunStatus(run.status)) {
    const observedHealth = resolveGatewayExecutionRunHealth(
      run,
      live,
      new Date().toISOString(),
      env.executionHealthPolicy
    );
    if (observedHealth.health === "stale") {
      issues.push(createIssue({
        scope: "execution_run",
        severity: "warning",
        code: "execution_run_active_stale",
        title: "Execution run appears stale",
        message: `Execution run ${run.id} is still active but its live telemetry appears stale (${observedHealth.reason}).`,
        taskId: task.id,
        runId: run.id,
        sessionId: task.sessionId,
        ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
        ...(principalId ? { principalId } : {}),
        createdAt
      }));
    }
  }

  return issues;
}

function summarizeIssues(issues: GatewayIssueRecord[]): GatewayIssueSummary {
  const byCode = new Map<string, number>();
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
    byCode: []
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

    byCode.set(issue.code, (byCode.get(issue.code) ?? 0) + 1);
  }

  summary.byCode = [...byCode.entries()]
    .map(([code, count]) => ({
      code,
      count
    }))
    .sort((left, right) => {
      if (right.count !== left.count) {
        return right.count - left.count;
      }
      return left.code.localeCompare(right.code);
    });

  return summary;
}

function filterIssues(
  issues: GatewayIssueRecord[],
  query: GatewayIssueQuery = {},
  context: {
    activeTaskIds: Set<string>;
    activeRunIds: Set<string>;
    repairedIssueIds: Set<string>;
    repairCoverageByIssueId?: Map<string, GatewayIssueAuditRepairCoverage>;
  }
): GatewayIssueRecord[] {
  return issues.filter((issue) => {
    if (query.principalId && issue.principalId !== query.principalId) {
      return false;
    }
    if (query.scope && issue.scope !== query.scope) {
      return false;
    }
    if (query.severity && issue.severity !== query.severity) {
      return false;
    }
    if (query.status && issue.triage.status !== query.status) {
      return false;
    }
    if (query.code && issue.code !== query.code) {
      return false;
    }
    if (query.taskId && issue.taskId !== query.taskId) {
      return false;
    }
    if (query.runId && issue.runId !== query.runId) {
      return false;
    }
    if (typeof query.currentlyDetected === "boolean" && issue.currentlyDetected !== query.currentlyDetected) {
      return false;
    }
    if (typeof query.repaired === "boolean" && context.repairedIssueIds.has(issue.id) !== query.repaired) {
      return false;
    }
    const repairCoverage = context.repairCoverageByIssueId?.get(issue.id);
    if (query.repairCoverage && repairCoverage?.status !== query.repairCoverage) {
      return false;
    }
    if (query.repairCoverageHealth && repairCoverage?.health !== query.repairCoverageHealth) {
      return false;
    }
    if (query.repairCoverageSource && (!repairCoverage || !hasGatewayIssueAuditRepairCoverageSource(repairCoverage, query.repairCoverageSource))) {
      return false;
    }
    if (typeof query.repairCoveragePreserved === "boolean" && Boolean(repairCoverage?.preservation) !== query.repairCoveragePreserved) {
      return false;
    }
    if (query.repairCoveragePreservationPolicy && repairCoverage?.preservation?.policy !== query.repairCoveragePreservationPolicy) {
      return false;
    }
    if (query.repairCoveragePreservationTrigger && repairCoverage?.preservation?.trigger !== query.repairCoveragePreservationTrigger) {
      return false;
    }
    if (query.repairCoveragePreservationFallbackSource && repairCoverage?.preservation?.fallbackSource !== query.repairCoveragePreservationFallbackSource) {
      return false;
    }
    if (
      query.repairCoveragePreservationSource
      && (!repairCoverage?.preservation || !hasGatewayIssueAuditRepairCoveragePreservationSource(
        repairCoverage.preservation,
        query.repairCoveragePreservationSource
      ))
    ) {
      return false;
    }
    if (
      query.currentlyDetected === undefined
      && query.repaired === undefined
      && query.repairCoverage === undefined
      && query.repairCoverageHealth === undefined
      && query.repairCoverageSource === undefined
      && query.repairCoveragePreserved === undefined
      && query.repairCoveragePreservationPolicy === undefined
      && query.repairCoveragePreservationTrigger === undefined
      && query.repairCoveragePreservationFallbackSource === undefined
      && query.repairCoveragePreservationSource === undefined
      && !issue.currentlyDetected
    ) {
      return false;
    }
    if (query.activeOnly === true) {
      if (issue.scope === "task") {
        return typeof issue.taskId === "string" && context.activeTaskIds.has(issue.taskId);
      }
      return typeof issue.runId === "string" && context.activeRunIds.has(issue.runId);
    }
    if (query.activeOnly === false) {
      if (issue.scope === "task") {
        return typeof issue.taskId === "string" && !context.activeTaskIds.has(issue.taskId);
      }
      return typeof issue.runId === "string" && !context.activeRunIds.has(issue.runId);
    }

    return true;
  });
}

async function collectTaskMemoryRecords(
  env: GatewayEnvironment,
  taskId: string
): Promise<MemoryRecord[]> {
  if (!env.memoryStore) {
    return [];
  }

  const result = await env.memoryStore.search({
    taskId,
    includeExpired: true
  });

  return result.records;
}

export async function getGatewayTaskDebugSnapshot(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  taskId: string,
  visibility: GatewayVisibilitySummary
): Promise<GatewayTaskDebugSnapshot | undefined> {
  const task = await env.sessionStore.getTask(taskId);
  if (!task) {
    return undefined;
  }

  const eventLog = await taskEventHub.list(task.id);
  const timeline = await env.sessionStore.listTimeline({
    taskId: task.id
  });
  const artifacts = env.artifactStore
    ? await env.artifactStore.listByTask(task.id)
    : [];
  const memoryRecords = await collectTaskMemoryRecords(env, task.id);
  const executionRuns = await listGatewayExecutionRuns(env, {
    taskId: task.id
  });
  const sessionTasks = await env.sessionStore.listTasksBySession(task.sessionId);
  const anomalies: GatewayIssueRecord[] = [
    ...taskIssues(task, timeline).map((issue) => withIssueTriage(task, issue))
  ];
  for (const run of task.executionRuns ?? []) {
    const runTimeline = timeline.filter((event) => event.metadata?.runId === run.id);
    const persistedRunArtifacts = artifacts.filter((artifact) => artifact.executionRunId === run.id);
    anomalies.push(
      ...runIssues(env, task, run, persistedRunArtifacts, runTimeline).map((issue) => withIssueTriage(task, issue))
    );
  }

  const workspaceSummary = task.workspaceId
    ? {
        id: task.workspaceId,
        sessionCount: (await env.sessionStore.listByWorkspace(task.workspaceId)).length,
        taskCount: (await env.sessionStore.listTasksByWorkspace(task.workspaceId)).length
      }
    : undefined;

  const orchestration = readGatewayTaskOrchestrationSummary(task);

  return {
    visibility,
    task,
    ...(orchestration ? { orchestration } : {}),
    ...(readGatewayControl(task) ? { control: readGatewayControl(task)! } : {}),
    eventLog,
    timeline,
    artifacts: summarizeArtifacts(artifacts),
    memoryRecords,
    executionRuns: executionRuns.runs,
    anomalies,
    related: {
      session: {
        id: task.sessionId,
        ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
        taskCount: sessionTasks.length
      },
      ...(workspaceSummary ? { workspace: workspaceSummary } : {})
    }
  };
}

export async function getGatewayExecutionRunDebugSnapshot(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  runId: string,
  visibility: GatewayVisibilitySummary
): Promise<GatewayExecutionRunDebugSnapshot | undefined> {
  const detail = await getGatewayExecutionRunDetail(env, runId);
  if (!detail) {
    return undefined;
  }

  const task = await env.sessionStore.getTask(detail.task.id);
  if (!task) {
    return undefined;
  }

  const eventLog = await taskEventHub.list(task.id);
  const memoryRecords = await collectTaskMemoryRecords(env, task.id);
  const persistedArtifacts = env.artifactStore
    ? await env.artifactStore.listByTask(task.id)
    : [];
  const anomalies = runIssues(
    env,
    task,
    detail.execution.run,
    persistedArtifacts.filter((artifact) => artifact.executionRunId === runId),
    detail.timeline
  ).map((issue) => withIssueTriage(task, issue));

  return {
    visibility,
    detail: {
      ...detail,
      visibility
    },
    eventLog,
    memoryRecords,
    anomalies
  };
}

export async function listGatewayIssues(
  env: GatewayEnvironment,
  _taskEventHub: GatewayTaskEventHub,
  query: GatewayIssueQuery = {},
  options: DebugAccessOptions
): Promise<GatewayIssueListResponse> {
  const tasks = await env.sessionStore.listTasks();
  const collected: GatewayIssueRecord[] = [];
  const activeTaskIds = new Set<string>();
  const activeRunIds = new Set<string>();
  const repairedIssueIds = new Set<string>();
  const repairCoverageByIssueId = (
    query.repairCoverage
    || query.repairCoverageHealth
    || query.repairCoverageSource
    || query.repairCoveragePreserved !== undefined
    || query.repairCoveragePreservationPolicy
    || query.repairCoveragePreservationTrigger
    || query.repairCoveragePreservationFallbackSource
    || query.repairCoveragePreservationSource
  )
    ? new Map<string, GatewayIssueAuditRepairCoverage>()
    : undefined;
  const persistedLedger = repairCoverageByIssueId
    ? await readGatewayIssueAuditLedger(env)
    : undefined;

  for (const task of tasks) {
    if (options.canAccessTask && !options.canAccessTask(task)) {
      continue;
    }

    if (task.status !== "completed" && task.status !== "failed" && task.status !== "cancelled") {
      activeTaskIds.add(task.id);
    }

    for (const run of task.executionRuns ?? []) {
      if (isActiveGatewayExecutionRunStatus(run.status)) {
        activeRunIds.add(run.id);
      }
    }

    const currentIssues = await collectGatewayCurrentIssuesForTask(env, task);
    for (const issue of currentIssues) {
      if (resolveGatewayIssueAuditRepairSummary(task, issue.id)) {
        repairedIssueIds.add(issue.id);
      }
    }
    const storedIssues = listStoredGatewayIssueRecords(task);
    for (const issue of storedIssues) {
      if (resolveGatewayIssueAuditRepairSummary(task, issue.id)) {
        repairedIssueIds.add(issue.id);
      }
    }
    const knownIssueIds = new Set<string>();
    for (const issue of currentIssues) {
      knownIssueIds.add(issue.id);
      if (repairCoverageByIssueId && !repairCoverageByIssueId.has(issue.id)) {
        repairCoverageByIssueId.set(issue.id, await resolveGatewayIssueAuditRepairCoverage(env, task, issue.id, {
          persistedLedger
        }));
      }
      collected.push(issue);
    }
    const historicalIssues = storedIssues.filter((issue) => !knownIssueIds.has(issue.id));
    for (const issue of historicalIssues) {
      if (repairCoverageByIssueId && !repairCoverageByIssueId.has(issue.id)) {
        repairCoverageByIssueId.set(issue.id, await resolveGatewayIssueAuditRepairCoverage(env, task, issue.id, {
          persistedLedger
        }));
      }
    }
    collected.push(...historicalIssues);
  }

  const filtered = sortIssues(filterIssues(collected, query, {
    activeTaskIds,
    activeRunIds,
    repairedIssueIds,
    ...(repairCoverageByIssueId ? { repairCoverageByIssueId } : {})
  }));
  const limit = typeof query.limit === "number" && query.limit >= 0 ? query.limit : undefined;
  const issues = typeof limit === "number" ? filtered.slice(0, limit) : filtered;

  return {
    visibility: options.visibility,
    summary: summarizeIssues(issues),
    issues
  };
}

export async function getGatewayIssueDetail(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  issueId: string,
  options: DebugAccessOptions
): Promise<GatewayIssueDetailResponse | undefined> {
  const listed = await listGatewayIssues(env, taskEventHub, {}, options);
  const tasks = await env.sessionStore.listTasks();
  let issue = listed.issues.find((entry) => entry.id === issueId);
  let task = issue?.taskId
    ? tasks.find((candidate) => candidate.id === issue?.taskId)
    : undefined;
  let currentlyDetected = Boolean(issue?.currentlyDetected);

  if (!issue || !task) {
    for (const candidate of tasks) {
      if (options.canAccessTask && !options.canAccessTask(candidate)) {
        continue;
      }

      const storedIssue = resolveStoredGatewayIssueRecord(candidate, issueId);
      if (storedIssue) {
        issue = storedIssue;
        task = candidate;
        currentlyDetected = storedIssue.currentlyDetected;
        break;
      }
    }
  }

  if (!issue || !task) {
    return undefined;
  }

  const timeline = await env.sessionStore.listTimeline({
    taskId: task.id
  });
  const taskEventLog = await taskEventHub.list(task.id);
  const taskArtifacts = env.artifactStore
    ? await env.artifactStore.listByTask(task.id)
    : [];
  const memoryRecords = await collectTaskMemoryRecords(env, task.id);
  const requestAudit = readGatewayTaskRequestAuditContext(task);
  const runDetail = issue.runId
    ? await getGatewayExecutionRunDetail(env, issue.runId)
    : undefined;
  const issueAuditState = env.issueAuditor.inspect();
  const issueAuditArtifactRunIds = await listIssueAuditArtifactRunIds(env);
  const persistedLedger = await readGatewayIssueAuditLedger(env);
  const baseAudit = resolveGatewayIssueAuditProvenance(task, issue.id, {
    hasArtifactForRunId: (runId) => issueAuditArtifactRunIds.has(runId),
    rollupLimit: issueAuditState.provenanceRollupBuckets,
    rollupHistoryLimit: issueAuditState.provenanceRollupHistorySegments
  });
  const links = buildGatewayIssueLinks(issue, task);
  const coldHistory = await loadGatewayIssueAuditColdHistoryArtifact(env, task.id, issue.id, {
    hasArtifactForRunId: (runId) => issueAuditArtifactRunIds.has(runId)
  });
  const coldHistoryArchive = buildColdHistoryArchive(baseAudit, coldHistory, issue.id, links, {
    visibleRollupLimit: issueAuditState.provenanceRollupBuckets,
    visibleHistoryLimit: issueAuditState.provenanceRollupHistorySegments
  });
  const audit = baseAudit
    ? {
        ...baseAudit,
        repairCoverage: await resolveGatewayIssueAuditRepairCoverage(env, task, issue.id, {
          persistedLedger
        }),
        ...(coldHistoryArchive ? { coldHistory: coldHistoryArchive } : {})
      }
    : undefined;
  const executionScopedArtifactCount = issue.runId
    ? taskArtifacts.filter((artifact) => artifact.executionRunId === issue!.runId).length
    : 0;
  const dossierArtifactId = buildGatewayIssueDossierArtifactId(task.id, issue.id);
  const dossierArtifact = await env.artifactStore.get(dossierArtifactId);

  return {
    visibility: options.visibility,
    currentlyDetected,
    issue,
    history: buildGatewayIssueHistory(issue, timeline),
    task: {
      id: task.id,
      sessionId: task.sessionId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      title: task.title,
      taskType: task.taskType,
      status: task.status,
      async: Boolean(readGatewayControl(task)),
      ...(requestAudit?.principal.id ? { principalId: requestAudit.principal.id } : {}),
      ...(requestAudit?.principal.displayName ? { principalDisplayName: requestAudit.principal.displayName } : {})
    },
    ...(runDetail && runDetail.task.id === task.id
      ? {
          executionRun: {
            runId: runDetail.run.runId,
            status: runDetail.run.status,
            health: runDetail.run.health,
            eventSource: runDetail.execution.eventSource,
            target: runDetail.run.target,
            ...(runDetail.run.startedAt ? { startedAt: runDetail.run.startedAt } : {}),
            ...(runDetail.run.completedAt ? { completedAt: runDetail.run.completedAt } : {}),
            updatedAt: runDetail.run.updatedAt,
            ...(runDetail.run.live ? { live: runDetail.run.live } : {})
          }
        }
      : {}),
    evidence: {
      taskEventLog: {
        latestSequence: taskEventLog.latestSequence,
        persisted: taskEventLog.persisted,
        terminal: taskEventLog.terminal,
        ...(taskEventLog.artifactId ? { artifactId: taskEventLog.artifactId } : {}),
        recentEvents: taskEventLog.events.slice(-10).map((event) => ({
          sequence: event.sequence,
          source: event.source,
          type: event.type,
          message: event.message,
          createdAt: event.createdAt
        }))
      },
      timeline: {
        total: timeline.length,
        recentEvents: timeline.slice(-10).map((event) => ({
          eventType: event.eventType,
          message: event.message,
          createdAt: event.createdAt
        }))
      },
      artifacts: {
        total: taskArtifacts.length,
        executionScoped: executionScopedArtifactCount
      },
      memoryRecords: {
        total: memoryRecords.length
      },
      ...(dossierArtifact
        ? {
            dossierArtifact: {
              artifactId: dossierArtifact.id,
              createdAt: dossierArtifact.createdAt,
              ...(dossierArtifact.updatedAt ? { updatedAt: dossierArtifact.updatedAt } : {})
            }
          }
        : {})
    },
    ...(audit ? { audit } : {}),
    actions: buildGatewayIssueActions(issue, task),
    links
  };
}

export async function getGatewayIssueAuditTrail(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  issueId: string,
  query: GatewayIssueAuditTrailQuery,
  options: DebugAccessOptions
): Promise<GatewayIssueAuditTrailResponse | undefined> {
  const detail = await getGatewayIssueDetail(env, taskEventHub, issueId, options);
  if (!detail) {
    return undefined;
  }

  const allItems = detail.audit?.trail ?? [];
  const pagination = paginateAuditItems(allItems, query);

  return {
    visibility: detail.visibility,
    issue: {
      id: detail.issue.id,
      code: detail.issue.code,
      scope: detail.issue.scope,
      severity: detail.issue.severity,
      ...(detail.issue.taskId ? { taskId: detail.issue.taskId } : {}),
      ...(detail.issue.runId ? { runId: detail.issue.runId } : {}),
      currentlyDetected: detail.currentlyDetected,
      triageStatus: detail.issue.triage.status
    },
    query,
    page: pagination.page,
    items: pagination.items,
    ...(detail.audit?.trailSummary ? { summary: detail.audit.trailSummary } : {}),
    ...(detail.audit?.rollupSummary ? { rollups: detail.audit.rollupSummary } : {}),
    links: detail.links
  };
}

export async function getGatewayIssueAuditTrailRollups(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  issueId: string,
  query: GatewayIssueAuditTrailQuery,
  options: DebugAccessOptions
): Promise<GatewayIssueAuditTrailRollupResponse | undefined> {
  const detail = await getGatewayIssueDetail(env, taskEventHub, issueId, options);
  if (!detail) {
    return undefined;
  }

  const task = await env.sessionStore.getTask(detail.task.id);
  if (!task) {
    return undefined;
  }

  const issueAuditArtifactRunIds = await listIssueAuditArtifactRunIds(env);
  const allItems = resolveGatewayIssueAuditTrailRollups(task, issueId, {
    hasArtifactForRunId: (runId) => issueAuditArtifactRunIds.has(runId)
  });
  const pagination = paginateAuditItems(allItems, query);

  return {
    visibility: detail.visibility,
    issue: {
      id: detail.issue.id,
      code: detail.issue.code,
      scope: detail.issue.scope,
      severity: detail.issue.severity,
      ...(detail.issue.taskId ? { taskId: detail.issue.taskId } : {}),
      ...(detail.issue.runId ? { runId: detail.issue.runId } : {}),
      currentlyDetected: detail.currentlyDetected,
      triageStatus: detail.issue.triage.status
    },
    query,
    page: pagination.page,
    items: pagination.items,
    ...(detail.audit?.rollupSummary ? { summary: detail.audit.rollupSummary } : {}),
    ...(detail.audit?.rollupHistorySummary ? { historySummary: detail.audit.rollupHistorySummary } : {}),
    ...(detail.audit?.rollupHistoryCompactedSummary ? { compactedSummary: detail.audit.rollupHistoryCompactedSummary } : {}),
    ...(detail.audit?.trailSummary ? { trailSummary: detail.audit.trailSummary } : {}),
    links: detail.links
  };
}

export async function getGatewayIssueAuditTrailRollupHistory(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  issueId: string,
  query: GatewayIssueAuditTrailQuery,
  options: DebugAccessOptions
): Promise<GatewayIssueAuditTrailRollupHistoryResponse | undefined> {
  const detail = await getGatewayIssueDetail(env, taskEventHub, issueId, options);
  if (!detail) {
    return undefined;
  }

  const task = await env.sessionStore.getTask(detail.task.id);
  if (!task) {
    return undefined;
  }

  const issueAuditArtifactRunIds = await listIssueAuditArtifactRunIds(env);
  const allItems = resolveGatewayIssueAuditTrailRollupHistory(task, issueId, {
    hasArtifactForRunId: (runId) => issueAuditArtifactRunIds.has(runId)
  });
  const pagination = paginateAuditItems(allItems, query);

  return {
    visibility: detail.visibility,
    issue: {
      id: detail.issue.id,
      code: detail.issue.code,
      scope: detail.issue.scope,
      severity: detail.issue.severity,
      ...(detail.issue.taskId ? { taskId: detail.issue.taskId } : {}),
      ...(detail.issue.runId ? { runId: detail.issue.runId } : {}),
      currentlyDetected: detail.currentlyDetected,
      triageStatus: detail.issue.triage.status
    },
    query,
    page: pagination.page,
    items: pagination.items,
    ...(detail.audit?.rollupHistorySummary ? { summary: detail.audit.rollupHistorySummary } : {}),
    ...(detail.audit?.rollupHistoryCompactedSummary ? { compactedSummary: detail.audit.rollupHistoryCompactedSummary } : {}),
    ...(detail.audit?.rollupSummary ? { rollupSummary: detail.audit.rollupSummary } : {}),
    ...(detail.audit?.trailSummary ? { trailSummary: detail.audit.trailSummary } : {}),
    links: detail.links
  };
}

export async function getGatewayIssueAuditTrailRollupColdHistory(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  issueId: string,
  query: GatewayIssueAuditTrailQuery,
  options: DebugAccessOptions
): Promise<GatewayIssueAuditTrailRollupColdHistoryResponse | undefined> {
  const detail = await getGatewayIssueDetail(env, taskEventHub, issueId, options);
  if (!detail) {
    return undefined;
  }

  const issueAuditArtifactRunIds = await listIssueAuditArtifactRunIds(env);
  const coldHistory = await loadGatewayIssueAuditColdHistoryArtifact(env, detail.task.id, issueId, {
    hasArtifactForRunId: (runId) => issueAuditArtifactRunIds.has(runId)
  });
  const allItems = coldHistory?.items ?? [];
  const pagination = paginateAuditItems(allItems, query);

  return {
    visibility: detail.visibility,
    issue: {
      id: detail.issue.id,
      code: detail.issue.code,
      scope: detail.issue.scope,
      severity: detail.issue.severity,
      ...(detail.issue.taskId ? { taskId: detail.issue.taskId } : {}),
      ...(detail.issue.runId ? { runId: detail.issue.runId } : {}),
      currentlyDetected: detail.currentlyDetected,
      triageStatus: detail.issue.triage.status
    },
    query,
    page: pagination.page,
    items: pagination.items,
    ...(coldHistory?.summary ? { summary: coldHistory.summary } : {}),
    ...(detail.audit?.rollupSummary ? { rollupSummary: detail.audit.rollupSummary } : {}),
    ...(detail.audit?.rollupHistorySummary ? { rollupHistorySummary: detail.audit.rollupHistorySummary } : {}),
    ...(detail.audit?.trailSummary ? { trailSummary: detail.audit.trailSummary } : {}),
    ...(detail.audit?.coldHistory ? { archive: detail.audit.coldHistory } : {}),
    ...(coldHistory?.artifact ? { artifact: coldHistory.artifact } : {}),
    links: detail.links
  };
}

export async function triageGatewayIssue(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  issueId: string,
  input: GatewayIssueTriageInput,
  actor: GatewayRequestAuditContext,
  visibility: GatewayVisibilitySummary
): Promise<GatewayIssueTriageResponse> {
  const listed = await listGatewayIssues(env, taskEventHub, {}, {
    visibility
  });
  const issue = listed.issues.find((entry) => entry.id === issueId);
  if (!issue || !issue.taskId) {
    throw new Error(`Issue ${issueId} not found`);
  }

  const task = await env.sessionStore.getTask(issue.taskId);
  if (!task) {
    throw new Error(`Task ${issue.taskId} not found`);
  }

  const updatedAt = env.clock.now();
  const updatedTask = applyGatewayIssueTriageState(task, issue, input, actor, updatedAt);
  await env.sessionStore.attachTaskState(updatedTask);

  const metadata = buildIssueAuditMetadata(updatedTask, actor, {
    issueId: issue.id,
    issueCode: issue.code,
    issueScope: issue.scope,
    issueStatus: input.status,
    ...(issue.runId ? { runId: issue.runId } : {}),
    ...(input.note ? { note: input.note } : {})
  });
  const message = `Issue ${issue.code} marked ${input.status}`;

  await env.sessionStore.appendTimeline({
    id: env.ids.next("timeline"),
    taskId: updatedTask.id,
    sessionId: updatedTask.sessionId,
    eventType: "issue_triaged",
    message,
    createdAt: updatedAt,
    ...(updatedTask.threadId ? { threadId: updatedTask.threadId } : {}),
    ...(updatedTask.workspaceId ? { workspaceId: updatedTask.workspaceId } : {}),
    metadata
  });

  await taskEventHub.emit({
    taskId: updatedTask.id,
    sessionId: updatedTask.sessionId,
    source: "gateway",
    type: "task.issue_triaged",
    message,
    createdAt: updatedAt,
    data: metadata
  });

  const triagedIssue = withIssueTriage(updatedTask, issue);
  const detail = await getGatewayIssueDetail(env, taskEventHub, triagedIssue.id, {
    visibility
  });
  if (detail) {
    await persistGatewayIssueDossierArtifact(env, detail);
  }

  return {
    visibility,
    issue: triagedIssue,
    task: {
      id: updatedTask.id,
      sessionId: updatedTask.sessionId,
      ...(updatedTask.workspaceId ? { workspaceId: updatedTask.workspaceId } : {}),
      title: updatedTask.title
    }
  };
}
