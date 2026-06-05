import type { TaskTimelineEvent } from "@engram/core-sessions";
import type {
  Artifact,
  ExecutionRun,
  ExecutionRunStatus,
  ExecutionTargetKind,
  TaskState
} from "@engram/shared-types";

import {
  readGatewayTaskPrincipalId,
  readGatewayTaskRequestAuditContext
} from "./gateway-auth.js";
import {
  resolveGatewayExecutionEventSource,
  resolveGatewayExecutionRunLiveState,
  summarizeGatewayExecutionRunLiveSummary
} from "./execution-live-audit.js";
import type {
  GatewayExecutionRunDetailResponse,
  GatewayExecutionHealthPolicy,
  GatewayExecutionRunHealth,
  GatewayExecutionRunHealthReason,
  GatewayExecutionRunQuery,
  GatewayExecutionRunRecord,
  GatewayExecutionRunSummary
} from "./gateway-api-types.js";
import type { GatewayEnvironment } from "./main.js";

function normalizeLimit(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.trunc(value);
  return normalized >= 0 ? normalized : undefined;
}

function parseTimestampMs(value: string | undefined): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function resolveGatewayExecutionRunHealth(
  run: ExecutionRun,
  live: ReturnType<typeof resolveGatewayExecutionRunLiveState>,
  observedAt: string,
  policy: GatewayExecutionHealthPolicy
): {
  health: GatewayExecutionRunHealth;
  reason: GatewayExecutionRunHealthReason;
  observedAt: string;
  thresholdMs?: number;
  liveLagMs?: number;
} {
  if (
    run.status === "completed"
    || run.status === "failed"
    || run.status === "cancelled"
    || run.status === "timed_out"
  ) {
    return {
      health: "terminal",
      reason: "terminal",
      observedAt
    };
  }

  const nowMs = parseTimestampMs(observedAt);
  const lastLiveTimestamp = live?.lastEventAt ?? run.startedAt ?? run.updatedAt;
  const lagMs = nowMs !== undefined ? (
    Math.max(0, nowMs - (parseTimestampMs(lastLiveTimestamp) ?? nowMs))
  ) : undefined;

  if (!live) {
    if (typeof lagMs === "number" && lagMs > policy.firstLiveEventGraceMs) {
      return {
        health: "stale",
        reason: "missing_initial_live_event",
        observedAt,
        thresholdMs: policy.firstLiveEventGraceMs,
        liveLagMs: lagMs
      };
    }

    return {
      health: "waiting_for_live",
      reason: "awaiting_first_live_event",
      observedAt,
      thresholdMs: policy.firstLiveEventGraceMs,
      ...(typeof lagMs === "number" ? { liveLagMs: lagMs } : {})
    };
  }

  if (typeof lagMs === "number" && lagMs > policy.staleLiveEventThresholdMs) {
    return {
      health: "stale",
      reason: "live_event_stale",
      observedAt,
      thresholdMs: policy.staleLiveEventThresholdMs,
      liveLagMs: lagMs
    };
  }

  return {
    health: "healthy",
    reason: "live_recently_updated",
    observedAt,
    thresholdMs: policy.staleLiveEventThresholdMs,
    ...(typeof lagMs === "number" ? { liveLagMs: lagMs } : {})
  };
}

function createRunRecord(
  task: TaskState,
  run: ExecutionRun,
  policy: GatewayExecutionHealthPolicy,
  live = resolveGatewayExecutionRunLiveState(run),
  observedAt = new Date().toISOString()
): GatewayExecutionRunRecord {
  const requestAudit = readGatewayTaskRequestAuditContext(task);
  const result = run.result;
  const eventSource = resolveGatewayExecutionEventSource(run, live);
  const liveEventCount = live?.capturedEventCount ?? 0;
  const liveSummary = live ? summarizeGatewayExecutionRunLiveSummary(live) : undefined;
  const liveHealth = resolveGatewayExecutionRunHealth(run, live, observedAt, policy);

  return {
    runId: run.id,
    taskId: task.id,
    sessionId: task.sessionId,
    ...(task.threadId ? { threadId: task.threadId } : {}),
    ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
    taskType: task.taskType,
    taskTitle: task.title,
    taskStatus: task.status,
    ...(requestAudit?.principal.id ? { principalId: requestAudit.principal.id } : {}),
    ...(requestAudit?.principal.displayName ? { principalDisplayName: requestAudit.principal.displayName } : {}),
    target: {
      id: run.target.id,
      kind: run.target.kind,
      displayName: run.target.displayName
    },
    status: run.status,
    approvalMode: run.approvalMode,
    retryCount: run.retryCount,
    ...(run.runtimeSessionId ? { runtimeSessionId: run.runtimeSessionId } : {}),
    ...(run.runtimeRunId ? { runtimeRunId: run.runtimeRunId } : {}),
    ...(run.workingDirectory ? { workingDirectory: run.workingDirectory } : {}),
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    updatedAt: run.updatedAt,
    ...(result?.summary ? { summary: result.summary } : {}),
    ...(result?.status ? { resultStatus: result.status } : {}),
    artifactCount: result?.artifacts.length ?? 0,
    fileChangeCount: result?.fileChanges.length ?? 0,
    eventCount: result?.events.length ?? liveEventCount,
    eventSource,
    health: liveHealth.health,
    healthReason: liveHealth.reason,
    healthObservedAt: liveHealth.observedAt,
    ...(typeof liveHealth.thresholdMs === "number" ? { healthThresholdMs: liveHealth.thresholdMs } : {}),
    ...(typeof liveHealth.liveLagMs === "number" ? { liveLagMs: liveHealth.liveLagMs } : {}),
    ...(liveSummary ? { live: liveSummary } : {})
  };
}

function matchesRunQuery(
  task: TaskState,
  run: ExecutionRun,
  query: GatewayExecutionRunQuery
): boolean {
  if (query.taskId && task.id !== query.taskId) {
    return false;
  }
  if (query.sessionId && task.sessionId !== query.sessionId) {
    return false;
  }
  if (query.workspaceId && task.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.principalId && readGatewayTaskPrincipalId(task) !== query.principalId) {
    return false;
  }
  if (query.status && run.status !== query.status) {
    return false;
  }
  if (query.target && run.target.kind !== query.target) {
    return false;
  }

  return true;
}

function matchesRunRecordQuery(
  record: GatewayExecutionRunRecord,
  query: GatewayExecutionRunQuery
): boolean {
  if (query.health && record.health !== query.health) {
    return false;
  }
  if (query.eventSource && record.eventSource !== query.eventSource) {
    return false;
  }
  if (query.activeOnly === true && !isActiveGatewayExecutionRunStatus(record.status)) {
    return false;
  }
  if (query.activeOnly === false && isActiveGatewayExecutionRunStatus(record.status)) {
    return false;
  }

  return true;
}

function sortRunRecords(runs: GatewayExecutionRunRecord[]): GatewayExecutionRunRecord[] {
  return [...runs].sort((left, right) => {
    const leftValue = left.completedAt ?? left.startedAt ?? left.updatedAt;
    const rightValue = right.completedAt ?? right.startedAt ?? right.updatedAt;
    return rightValue.localeCompare(leftValue);
  });
}

export function isActiveGatewayExecutionRunStatus(
  status: GatewayExecutionRunRecord["status"]
): boolean {
  return status === "starting" || status === "running" || status === "waiting_approval";
}

export function selectActiveGatewayExecutionRuns(
  runs: GatewayExecutionRunRecord[]
): GatewayExecutionRunRecord[] {
  return runs.filter((run) => isActiveGatewayExecutionRunStatus(run.status));
}

function summarizeExecutionRuns(records: GatewayExecutionRunRecord[]): GatewayExecutionRunSummary {
  const byTarget = new Map<ExecutionTargetKind, number>();
  const summary: GatewayExecutionRunSummary = {
    total: records.length,
    queued: 0,
    starting: 0,
    running: 0,
    waitingApproval: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    timedOut: 0,
    liveTracked: 0,
    liveTruncated: 0,
    liveBufferedEventCount: 0,
    runningWithoutLive: 0,
    healthyActive: 0,
    waitingForLiveActive: 0,
    staleActive: 0,
    healthPolicy: {
      firstLiveEventGraceMs: 0,
      staleLiveEventThresholdMs: 0
    },
    byTarget: []
  };

  for (const record of records) {
    switch (record.status) {
      case "queued":
        summary.queued += 1;
        break;
      case "starting":
        summary.starting += 1;
        break;
      case "running":
        summary.running += 1;
        break;
      case "waiting_approval":
        summary.waitingApproval += 1;
        break;
      case "completed":
        summary.completed += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
      case "cancelled":
        summary.cancelled += 1;
        break;
      case "timed_out":
        summary.timedOut += 1;
        break;
    }

    if (record.live) {
      summary.liveTracked += 1;
      summary.liveBufferedEventCount += record.live.bufferedEventCount;
      if (record.live.truncated) {
        summary.liveTruncated += 1;
      }
      if (
        record.live.lastEventAt
        && (!summary.latestLiveEventAt || record.live.lastEventAt > summary.latestLiveEventAt)
      ) {
        summary.latestLiveEventAt = record.live.lastEventAt;
      }
    } else if (
      record.status === "starting" ||
      record.status === "running" ||
      record.status === "waiting_approval"
    ) {
      summary.runningWithoutLive += 1;
    }

    switch (record.health) {
      case "healthy":
        summary.healthyActive += 1;
        break;
      case "waiting_for_live":
        summary.waitingForLiveActive += 1;
        break;
      case "stale":
        summary.staleActive += 1;
        break;
    }

    if (
      typeof record.liveLagMs === "number"
      && (summary.maxActiveLiveLagMs === undefined || record.liveLagMs > summary.maxActiveLiveLagMs)
    ) {
      summary.maxActiveLiveLagMs = record.liveLagMs;
    }

    byTarget.set(record.target.kind, (byTarget.get(record.target.kind) ?? 0) + 1);
  }

  summary.byTarget = [...byTarget.entries()]
    .map(([target, count]) => ({
      target,
      count
    }))
    .sort((left, right) => left.target.localeCompare(right.target));

  return summary;
}

async function collectRunArtifacts(
  env: GatewayEnvironment,
  task: TaskState,
  run: ExecutionRun
): Promise<Artifact[]> {
  const taskArtifacts = env.artifactStore
    ? await env.artifactStore.listByTask(task.id)
    : [];
  const persistedArtifacts = taskArtifacts.filter((artifact) => artifact.executionRunId === run.id);
  if (persistedArtifacts.length > 0) {
    return persistedArtifacts;
  }

  const runArtifactIds = new Set(run.result?.artifacts.map((artifact) => artifact.id) ?? []);
  return taskArtifacts.filter((artifact) => runArtifactIds.has(artifact.id));
}

function filterRunTimeline(
  timeline: TaskTimelineEvent[],
  runId: string
): TaskTimelineEvent[] {
  return timeline.filter((event) => event.metadata?.runId === runId);
}

async function findRun(
  env: GatewayEnvironment,
  runId: string
): Promise<{
  task: TaskState;
  run: ExecutionRun;
} | undefined> {
  const tasks = await env.sessionStore.listTasks();
  for (const task of tasks) {
    const run = task.executionRuns?.find((entry) => entry.id === runId);
    if (run) {
      return {
        task,
        run
      };
    }
  }

  return undefined;
}

export async function listGatewayExecutionRuns(
  env: GatewayEnvironment,
  query: GatewayExecutionRunQuery = {},
  options: {
    canAccessTask?: (task: TaskState) => boolean;
  } = {}
): Promise<{
  runs: GatewayExecutionRunRecord[];
  summary: GatewayExecutionRunSummary;
}> {
  const taskStoreQuery: {
    sessionId?: string;
    workspaceId?: string;
  } = {};
  if (query.sessionId) {
    taskStoreQuery.sessionId = query.sessionId;
  }
  if (query.workspaceId) {
    taskStoreQuery.workspaceId = query.workspaceId;
  }

  const tasks = await env.sessionStore.listTasks(taskStoreQuery);
  const observedAt = env.clock.now();
  const records: GatewayExecutionRunRecord[] = [];
  for (const task of tasks) {
    if (options.canAccessTask && !options.canAccessTask(task)) {
      continue;
    }

    const taskArtifacts = env.artifactStore
      ? await env.artifactStore.listByTask(task.id)
      : [];
    for (const run of task.executionRuns ?? []) {
      if (!matchesRunQuery(task, run, query)) {
        continue;
      }

      const record = createRunRecord(
        task,
        run,
        env.executionHealthPolicy,
        resolveGatewayExecutionRunLiveState(run, taskArtifacts),
        observedAt
      );
      if (!matchesRunRecordQuery(record, query)) {
        continue;
      }

      records.push(record);
    }
  }

  const sorted = sortRunRecords(records);
  const limit = normalizeLimit(query.limit);
  const runs = typeof limit === "number" ? sorted.slice(0, limit) : sorted;
  const summary = summarizeExecutionRuns(runs);
  summary.healthPolicy = env.executionHealthPolicy;

  return {
    runs,
    summary
  };
}

export async function getGatewayExecutionRunDetail(
  env: GatewayEnvironment,
  runId: string
): Promise<GatewayExecutionRunDetailResponse | undefined> {
  const resolved = await findRun(env, runId);
  if (!resolved) {
    return undefined;
  }

  const { task, run } = resolved;
  const requestAudit = readGatewayTaskRequestAuditContext(task);
  const artifacts = await collectRunArtifacts(env, task, run);
  const timeline = filterRunTimeline(
    await env.sessionStore.listTimeline({
      taskId: task.id
    }),
    run.id
  );
  const result = run.result ?? (task.lastExecutionResult?.runId === run.id ? task.lastExecutionResult : undefined);
  const live = resolveGatewayExecutionRunLiveState(run, artifacts);
  const eventSource = resolveGatewayExecutionEventSource(run, live);
  const executionEvents = eventSource === "result"
    ? (result?.events ?? [])
    : eventSource === "live"
      ? live?.events ?? []
      : [];

  return {
    visibility: {
      scope: "all",
      admin: true
    },
    run: createRunRecord(task, run, env.executionHealthPolicy, live, env.clock.now()),
    task: {
      id: task.id,
      sessionId: task.sessionId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      title: task.title,
      taskType: task.taskType,
      status: task.status,
      ...(requestAudit?.principal.id ? { principalId: requestAudit.principal.id } : {}),
      ...(requestAudit?.principal.displayName ? { principalDisplayName: requestAudit.principal.displayName } : {})
    },
    execution: {
      run,
      ...(result ? { result } : {}),
      events: executionEvents,
      eventSource,
      ...(live ? { live } : {})
    },
    artifacts: artifacts.map((artifact) => ({
      id: artifact.id,
      kind: artifact.kind,
      label: artifact.label,
      ...(artifact.path ? { path: artifact.path } : {}),
      createdAt: artifact.createdAt,
      ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {})
    })),
    timeline
  };
}
