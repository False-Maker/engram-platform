import assert from "node:assert/strict";

import { createPlatformInspector } from "@engram/core-platform";
import type { Artifact, JsonObject, SessionContext } from "@engram/shared-types";

import { createGatewaySessionAuditMetadata } from "./gateway-auth.js";
import {
  getGatewayExecutionRunDetail,
  listGatewayExecutionRuns
} from "./execution-audit-registry.js";
import {
  getGatewayExecutionRunDebugSnapshot,
  getGatewayIssueAuditTrailRollupColdHistory,
  getGatewayIssueAuditTrailRollupHistory,
  getGatewayIssueAuditTrailRollups,
  getGatewayIssueDetail,
  getGatewayTaskDebugSnapshot,
  listGatewayIssues,
  triageGatewayIssue
} from "./gateway-debug-registry.js";
import {
  getGatewayIssueAuditColdHistoryReconcileDetail,
  listGatewayIssueAuditColdHistoryReconciles,
  getGatewayIssueAuditRunDetail,
  readGatewayIssueAuditLedger,
  writeGatewayIssueAuditLedger
} from "./gateway-issue-audit-ledger.js";
import { inspectGatewayIssueAuditColdHistory } from "./gateway-issue-auditor.js";
import { buildGatewayIssueDossierArtifactId } from "./gateway-issue-dossier-artifact.js";
import type { GatewayRequestAuditContext } from "./gateway-api-types.js";
import {
  buildGatewayAnalysisTaskRequest,
  buildGatewayCodingTaskRequest,
  createGatewayEnvironment,
  runGatewayTask
} from "./main.js";
import { GatewayTaskEventHub } from "./task-event-hub.js";
import { GatewayTaskControlPlane } from "./task-control-plane.js";

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForTask(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  taskId: string,
  predicate: (task: { status: string; result?: { status: string } }) => boolean,
  description: string
) {
  for (let attempt = 0; attempt < 800; attempt += 1) {
    const task = await env.sessionStore.getTask(taskId);
    if (task && predicate(task)) {
      return task;
    }

    await sleep(25);
  }

  throw new Error(`Timed out waiting for ${description}`);
}

async function waitForTaskRecord(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  taskId: string,
  description: string
) {
  return waitForTask(
    env,
    taskId,
    () => true,
    description
  );
}

function assertAsyncLifecycleMetadata(
  task: {
    status?: string;
    error?: {
      retryable?: boolean;
    };
    metadata?: {
      gatewayControl?: {
        mode?: string;
        status?: string;
        attempt?: number;
        finishedAt?: string;
        retryOfTaskId?: string;
        recoveredAt?: string;
        recoveryReason?: string;
      };
    };
  } | null | undefined,
  options: {
    label: string;
    status: "completed" | "failed" | "cancelled";
    retryable?: boolean;
    attempt?: number;
    retryOfTaskId?: string;
    recoveryReason?: string;
  }
) {
  assert(task, `Expected ${options.label} task to exist`);
  assert.equal(task?.status, options.status, `Expected ${options.label} task to be terminal with status ${options.status}`);
  const control = task?.metadata?.gatewayControl;
  assert(control, `Expected ${options.label} task to persist gatewayControl metadata`);
  assert.equal(control?.mode, "async", `Expected ${options.label} task to retain async gateway control mode`);
  assert.equal(control?.status, options.status, `Expected ${options.label} task to retain async gateway control status`);
  assert.equal(typeof control?.finishedAt, "string", `Expected ${options.label} task to persist gateway control finishedAt`);

  if (typeof options.retryable === "boolean") {
    assert.equal(
      task?.error?.retryable,
      options.retryable,
      `Expected ${options.label} task to keep retryable=${String(options.retryable)}`
    );
  }

  if (typeof options.attempt === "number") {
    assert.equal(control?.attempt, options.attempt, `Expected ${options.label} task to retain async attempt metadata`);
  }

  if (options.retryOfTaskId) {
    assert.equal(control?.retryOfTaskId, options.retryOfTaskId, `Expected ${options.label} task to retain retryOfTaskId`);
  }

  if (options.recoveryReason) {
    assert.equal(typeof control?.recoveredAt, "string", `Expected ${options.label} task to persist recoveredAt metadata`);
    assert.equal(control?.recoveryReason, options.recoveryReason, `Expected ${options.label} task to retain the recovery reason`);
    assert.equal(control?.finishedAt, control?.recoveredAt, `Expected ${options.label} task recovery to close with recoveredAt as finishedAt`);
  }
}

async function waitForIssueDetail(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  eventHub: GatewayTaskEventHub,
  issueId: string,
  predicate: (detail: NonNullable<Awaited<ReturnType<typeof getGatewayIssueDetail>>>) => boolean,
  description: string
) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const detail = await getGatewayIssueDetail(
      env,
      eventHub,
      issueId,
      {
        visibility: {
          scope: "all",
          admin: true
        }
      }
    );
    if (detail && predicate(detail)) {
      return detail;
    }

    await sleep(25);
  }

  throw new Error(`Timed out waiting for ${description}`);
}

async function runIssueAuditBurst(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  taskId: string,
  count: number,
  reason: string
) {
  for (let index = 0; index < count; index += 1) {
    await env.issueAuditor.runManual({
      scope: "task",
      taskId,
      reason: `${reason} #${index + 1}`
    });
  }
}

async function clearIssueLevelRepairSummary(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  taskId: string,
  issueId: string,
  options: {
    dropReconcileDetails?: boolean;
  } = {}
) {
  const task = await env.sessionStore.getTask(taskId);
  if (!task) {
    throw new Error("Expected task state to exist while downgrading persisted repair summaries");
  }
  const metadata = JSON.parse(JSON.stringify(task.metadata ?? {})) as JsonObject;
  const observations = (
    typeof metadata.gatewayIssueObservations === "object"
    && metadata.gatewayIssueObservations !== null
  ) ? metadata.gatewayIssueObservations as Record<string, Record<string, unknown>> : {};
  const observation = (
    typeof observations[issueId] === "object"
    && observations[issueId] !== null
  ) ? observations[issueId]! : undefined;
  if (observation && "repairSummary" in observation) {
    delete observation.repairSummary;
  }
  metadata.gatewayIssueObservations = observations as unknown as JsonObject;
  await (env.issueAuditor as unknown as {
    persistTaskState: (task: unknown) => Promise<void>;
  }).persistTaskState({
    ...task,
    metadata,
    updatedAt: env.clock.now()
  });

  const ledger = await readGatewayIssueAuditLedger(env);
  if (!ledger) {
    return;
  }

  const removedReconcileIds = new Set<string>();
  const reconcileDetails = Object.fromEntries(
    Object.entries(ledger.reconcileDetails ?? {}).filter(([reconcileId, detail]) => {
      const remove = options.dropReconcileDetails === true
        && detail.result.mutations.some((mutation) =>
          mutation.kind === "rebuild_issue_artifact" && mutation.issue.issueId === issueId
        );
      if (remove) {
        removedReconcileIds.add(reconcileId);
      }
      return !remove;
    })
  );

  await writeGatewayIssueAuditLedger(env, {
    ...ledger,
    summary: {
      ...ledger.summary,
      repairSummary: {
        issueCount: 0,
        repairCount: 0,
        applyCount: 0,
        dryRunCount: 0,
        links: ledger.summary.repairSummary.links
      }
    },
    recentReconciles: (ledger.recentReconciles ?? []).filter((entry) => !removedReconcileIds.has(entry.reconcileId)),
    reconcileDetails
  });
}

async function dropIssueReconcileDetails(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  issueId: string
) {
  const ledger = await readGatewayIssueAuditLedger(env);
  if (!ledger) {
    return;
  }

  const removedReconcileIds = new Set<string>();
  const reconcileDetails = Object.fromEntries(
    Object.entries(ledger.reconcileDetails ?? {}).filter(([reconcileId, detail]) => {
      const remove = detail.result.mutations.some((mutation) =>
        mutation.kind === "rebuild_issue_artifact" && mutation.issue.issueId === issueId
      );
      if (remove) {
        removedReconcileIds.add(reconcileId);
      }
      return !remove;
    })
  );

  await writeGatewayIssueAuditLedger(env, {
    ...ledger,
    recentReconciles: (ledger.recentReconciles ?? []).filter((entry) => !removedReconcileIds.has(entry.reconcileId)),
    reconcileDetails
  });
}

async function restoreIssueReconcileDetail(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  detail: {
    operation: { reconcileId: string };
    result: unknown;
  }
) {
  const ledger = await readGatewayIssueAuditLedger(env);
  if (!ledger) {
    throw new Error("Expected issue-audit ledger to exist while restoring reconcile details");
  }

  await writeGatewayIssueAuditLedger(env, {
    ...ledger,
    reconcileDetails: {
      ...(ledger.reconcileDetails ?? {}),
      [detail.operation.reconcileId]: detail as never
    }
  });
}

async function removeArtifactSourceLedgerRecord(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  artifactId: string
) {
  const ledger = await readGatewayIssueAuditLedger(env);
  if (!ledger?.artifactSources?.[artifactId]) {
    return;
  }

  const artifactSources = {
    ...ledger.artifactSources
  };
  delete artifactSources[artifactId];

  await writeGatewayIssueAuditLedger(env, {
    version: 1,
    summary: ledger.summary,
    recentRuns: ledger.recentRuns,
    ...(ledger.runDetails ? { runDetails: ledger.runDetails } : {}),
    ...(ledger.recentReconciles ? { recentReconciles: ledger.recentReconciles } : {}),
    ...(ledger.reconcileDetails ? { reconcileDetails: ledger.reconcileDetails } : {}),
    ...(Object.keys(artifactSources).length > 0 ? { artifactSources } : {})
  });
}

async function removeTaskArtifactSourceShadowRecord(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  taskId: string,
  artifactId: string
) {
  const task = await env.sessionStore.getTask(taskId);
  if (!task) {
    return;
  }

  const metadata = JSON.parse(JSON.stringify(task.metadata ?? {})) as JsonObject;
  const artifactSources = (
    typeof metadata.gatewayIssueArtifactSources === "object"
    && metadata.gatewayIssueArtifactSources !== null
  ) ? metadata.gatewayIssueArtifactSources as Record<string, unknown> : {};
  if (!(artifactId in artifactSources)) {
    return;
  }

  delete artifactSources[artifactId];
  if (Object.keys(artifactSources).length > 0) {
    metadata.gatewayIssueArtifactSources = artifactSources as unknown as JsonObject;
  } else {
    delete metadata.gatewayIssueArtifactSources;
  }

  await (env.issueAuditor as unknown as {
    persistTaskState: (task: unknown) => Promise<void>;
  }).persistTaskState({
    ...task,
    metadata,
    updatedAt: env.clock.now()
  });
}

function createAudit(
  principalId: string,
  displayName: string,
  requestId: string,
  receivedAt: string,
  role: "operator" | "admin" = "operator"
): GatewayRequestAuditContext {
  const permissions = [
    "state.read",
    "task.submit",
    "task.read",
    "task.control",
    "task.events.read",
    "artifact.read",
    "session.read",
    "workspace.read"
  ] as const;

  return {
    requestId,
    receivedAt,
    principal: {
      id: principalId,
      displayName,
      roles: [role],
      permissions: role === "admin"
        ? [...permissions, "admin.read", "admin.write"]
        : [...permissions],
      authMode: "api_key"
    },
    remoteAddress: "127.0.0.1",
    userAgent: "verify-persistent-state"
  };
}

async function ensureSessionAudit(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  request: {
    sessionId: string;
    threadId?: string;
    createdAt: string;
    requester: {
      userId?: string;
      channelId?: string;
    };
    workspace?: {
      workspaceId?: string;
      rootDir?: string;
      cwd?: string;
    };
    memoryScopeHints?: SessionContext["memoryScopeOrder"];
    constraints?: {
      approvalMode?: SessionContext["approvalMode"];
    };
  },
  audit: GatewayRequestAuditContext
) {
  const existingSession = await env.sessionStore.get(request.sessionId);
  const session: SessionContext = existingSession ?? {
    id: request.sessionId,
    threadId: request.threadId ?? env.ids.next("thread"),
    source: "gateway",
    memoryScopeOrder: request.memoryScopeHints ?? ["task", "session", "workspace", "user"],
    approvalMode: request.constraints?.approvalMode ?? "inherit",
    createdAt: request.createdAt,
    updatedAt: request.createdAt
  };

  if (request.requester.userId) {
    session.userId = request.requester.userId;
  }
  if (request.requester.channelId) {
    session.channelId = request.requester.channelId;
  }
  if (request.workspace?.workspaceId) {
    session.workspaceId = request.workspace.workspaceId;
  }
  if (request.workspace?.rootDir) {
    session.rootDir = request.workspace.rootDir;
  }
  if (request.workspace?.cwd) {
    session.cwd = request.workspace.cwd;
  }

  session.metadata = createGatewaySessionAuditMetadata(session.metadata, audit);
  session.updatedAt = request.createdAt;
  await env.sessionStore.upsert(session);
}

const stateFile = `/tmp/engram-platform-state-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;

process.env.ENGRAM_PLATFORM_STATE_BACKEND = "local";
process.env.ENGRAM_PLATFORM_STATE_FILE = stateFile;
process.env.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS = "3";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS = "2";

const firstEnv = await createGatewayEnvironment();
const firstEventHub = new GatewayTaskEventHub(firstEnv);
const firstController = new GatewayTaskControlPlane(firstEnv, {
  eventHub: firstEventHub
});
await firstController.initialize();

const operatorAudit = createAudit(
  "gateway-operator",
  "Gateway Operator",
  "req_persistent_operator",
  firstEnv.clock.now()
);
const firstCodingRequest = buildGatewayCodingTaskRequest(firstEnv, {
  sessionId: "session_gateway_persistent_sync",
  threadId: "thread_gateway_persistent_sync",
  suffix: "persistent-sync-coding",
  title: "Persistent sync coding task",
  requestAudit: operatorAudit
});
await ensureSessionAudit(firstEnv, firstCodingRequest, operatorAudit);
await runGatewayTask(firstEnv, firstCodingRequest);
const secondOperatorAudit = createAudit(
  "gateway-operator-2",
  "Gateway Operator 2",
  "req_persistent_operator_2",
  firstEnv.clock.now()
);
await ensureSessionAudit(firstEnv, firstCodingRequest, secondOperatorAudit);

const firstAsyncRequest = buildGatewayAnalysisTaskRequest(firstEnv, {
  sessionId: "session_gateway_persistent_async",
  threadId: "thread_gateway_persistent_async",
  title: "Persistent async analysis task",
  requestAudit: operatorAudit
});
await ensureSessionAudit(firstEnv, firstAsyncRequest, operatorAudit);
const firstAsyncAccepted = await firstController.submitTask(firstAsyncRequest, {
  actor: operatorAudit
});
const completedAsyncTask = await waitForTask(
  firstEnv,
  firstAsyncAccepted.task.id,
  (task) => task.status === "completed",
  "completed async persistent task"
);
assert.equal(completedAsyncTask.result?.status, "success", "Expected async persistent task to complete successfully");
assertAsyncLifecycleMetadata(completedAsyncTask, {
  label: "completed async persistent task",
  status: "completed",
  attempt: 1
});
const firstAsyncEvents = await firstEventHub.list(firstAsyncAccepted.task.id);
assert.equal(firstAsyncEvents.persisted, true, "Expected first boot async task to persist an event log");
assert(
  firstAsyncEvents.events.some((event) => event.source === "timeline" && event.type === "timeline.task_completed"),
  "Expected first boot async task event log to include timeline.task_completed"
);

const firstInspector = createPlatformInspector(firstEnv.services);
const firstWorkspaceSnapshot = await firstInspector.inspectWorkspace("workspace_main");

assert.equal(firstWorkspaceSnapshot.summary.sessionCount, 2, "Expected first boot to persist two sessions");
assert.equal(firstWorkspaceSnapshot.summary.taskCount, 2, "Expected first boot to persist two tasks");
assert(
  firstWorkspaceSnapshot.summary.artifactCount >= 6,
  "Expected first boot to persist sync and async task artifacts"
);

process.env.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT = "0";

const secondEnv = await createGatewayEnvironment();
const secondEventHub = new GatewayTaskEventHub(secondEnv);
const secondController = new GatewayTaskControlPlane(secondEnv, {
  eventHub: secondEventHub
});
await secondController.initialize();
const secondInspector = createPlatformInspector(secondEnv.services);
const restoredWorkspaceSnapshot = await secondInspector.inspectWorkspace("workspace_main");

assert.equal(
  restoredWorkspaceSnapshot.summary.taskCount,
  firstWorkspaceSnapshot.summary.taskCount,
  "Expected restarted environment to restore persisted task count"
);
assert.equal(
  restoredWorkspaceSnapshot.summary.artifactCount,
  firstWorkspaceSnapshot.summary.artifactCount,
  "Expected restarted environment to restore persisted artifact count"
);
assert.equal(
  restoredWorkspaceSnapshot.summary.timelineEventCount,
  firstWorkspaceSnapshot.summary.timelineEventCount,
  "Expected restarted environment to restore persisted timeline events"
);

const restoredAsyncTask = await secondEnv.sessionStore.getTask(firstAsyncRequest.id);
assert(restoredAsyncTask, "Expected restarted environment to restore the async task");
assert.equal(restoredAsyncTask?.status, "completed", "Expected restored async task to remain completed");
assert.equal(restoredAsyncTask?.taskType, "analysis", "Expected restored async task to preserve taskType");
assert.equal(restoredAsyncTask?.routing.executionTarget, "none", "Expected restored async task to preserve execution target");
const restoredGatewayRequest = restoredAsyncTask?.request.metadata?.gatewayRequest as {
  principal?: { id?: string };
} | undefined;
assert.equal(
  restoredGatewayRequest?.principal?.id,
  "gateway-operator",
  "Expected restored async task to preserve the submitting gateway principal"
);
assertAsyncLifecycleMetadata(restoredAsyncTask, {
  label: "restored async",
  status: "completed",
  attempt: 1
});
const restoredSyncSession = await secondEnv.sessionStore.get(firstCodingRequest.sessionId);
const restoredSyncSessionAudit = restoredSyncSession?.metadata?.gatewayAuth as {
  principal?: { id?: string };
  requestCount?: number;
  principalIds?: string[];
  principalRequestCounts?: Record<string, number>;
} | undefined;
assert.equal(
  restoredSyncSessionAudit?.principal?.id,
  "gateway-operator-2",
  "Expected restarted environment to restore the most recent session gateway identity metadata"
);
assert(
  (restoredSyncSessionAudit?.requestCount ?? 0) >= 2,
  "Expected restarted environment to preserve cumulative session gateway request counts"
);
assert(
  restoredSyncSessionAudit?.principalIds?.includes("gateway-operator") &&
  restoredSyncSessionAudit?.principalIds?.includes("gateway-operator-2"),
  "Expected restarted environment to preserve the session principal registry"
);
assert(
  (restoredSyncSessionAudit?.principalRequestCounts?.["gateway-operator"] ?? 0) >= 1 &&
  (restoredSyncSessionAudit?.principalRequestCounts?.["gateway-operator-2"] ?? 0) >= 1,
  "Expected restarted environment to preserve per-principal session request counts"
);
const restoredAsyncArtifacts = await secondEnv.artifactStore.listByTask(firstAsyncRequest.id);
assert(
  restoredAsyncArtifacts.some((artifact) => artifact.kind === "log"),
  "Expected restarted environment to restore the persisted async task event log artifact"
);
const restoredAsyncEvents = await secondEventHub.list(firstAsyncRequest.id);
assert.equal(restoredAsyncEvents.persisted, true, "Expected restarted event hub to reload the persisted event log");
assert(
  restoredAsyncEvents.events.some((event) => event.source === "task_result" && event.type === "task.result"),
  "Expected restarted event hub to replay final task-result events"
);
const restoredExecutionRuns = await listGatewayExecutionRuns(secondEnv, {
  sessionId: firstCodingRequest.sessionId
});
assert.equal(
  restoredExecutionRuns.summary.total,
  1,
  "Expected restarted environment to rebuild execution-run registry from persisted task state"
);
assert.equal(
  restoredExecutionRuns.summary.liveTracked,
  1,
  "Expected restarted environment to preserve one persisted live execution audit capture"
);
const restoredRunId = restoredExecutionRuns.runs[0]?.runId;
assert(restoredRunId, "Expected restarted environment to expose the persisted coding execution run id");
const restoredExecutionRunDetail = await getGatewayExecutionRunDetail(secondEnv, restoredRunId!);
assert(restoredExecutionRunDetail, "Expected restarted environment to expose execution-run detail after restart");
assert.equal(
  restoredExecutionRunDetail?.run.runId,
  restoredRunId,
  "Expected restarted environment to return execution-run detail for the persisted run"
);
assert(
  restoredExecutionRunDetail?.execution.events.length,
  "Expected restarted environment to preserve execution events in run detail"
);
assert(
  (restoredExecutionRunDetail?.execution.live?.capturedEventCount ?? 0) > 0,
  "Expected restarted environment to preserve persisted live execution audit summaries in run detail"
);
assert(
  restoredExecutionRunDetail?.artifacts.some((artifact) => artifact.kind === "file"),
  "Expected restarted environment to preserve run-scoped file artifacts in execution-run detail"
);
assert(
  restoredExecutionRunDetail?.artifacts.some((artifact) => artifact.id === `${restoredRunId}:execution-live-log`),
  "Expected restarted environment to preserve the execution live audit artifact"
);
const restoredTaskDebug = await getGatewayTaskDebugSnapshot(
  secondEnv,
  secondEventHub,
  firstCodingRequest.id,
  {
    scope: "all",
    admin: true
  }
);
assert(restoredTaskDebug, "Expected restarted environment to expose task debug snapshots after restart");
assert.equal(
  restoredTaskDebug?.executionRuns.length,
  1,
  "Expected restarted environment to expose the persisted execution run in task debug snapshots"
);
assert.equal(
  restoredTaskDebug?.anomalies.length,
  0,
  "Expected healthy restored task debug snapshots to expose zero anomalies"
);
const restoredRunDebug = await getGatewayExecutionRunDebugSnapshot(
  secondEnv,
  secondEventHub,
  restoredRunId!,
  {
    scope: "all",
    admin: true
  }
);
assert(restoredRunDebug, "Expected restarted environment to expose execution-run debug snapshots after restart");
assert.equal(
  restoredRunDebug?.detail.run.runId,
  restoredRunId,
  "Expected restarted environment to return execution-run debug snapshots for the persisted run"
);
assert.equal(
  restoredRunDebug?.anomalies.length,
  0,
  "Expected healthy restored execution-run debug snapshots to expose zero anomalies"
);

const pausedEnv = await createGatewayEnvironment();
const pausedEventHub = new GatewayTaskEventHub(pausedEnv);
const pausedController = new GatewayTaskControlPlane(pausedEnv, {
  autostart: false,
  workerId: "gateway_worker_paused",
  eventHub: pausedEventHub
});
await pausedController.initialize();

const orphanRequest = buildGatewayCodingTaskRequest(pausedEnv, {
  sessionId: "session_gateway_persistent_orphan",
  threadId: "thread_gateway_persistent_orphan",
  suffix: "persistent-orphan",
  title: "Persistent orphan async task",
  control: {
    dispatchDelayMs: 500
  }
});
const orphanAccepted = await pausedController.submitTask(orphanRequest);
const queuedOrphanTask = await pausedEnv.sessionStore.getTask(orphanAccepted.task.id);
assert.equal(queuedOrphanTask?.status, "queued", "Expected paused controller to persist a queued orphan task");

const recoveryEnv = await createGatewayEnvironment();
const recoveryEventHub = new GatewayTaskEventHub(recoveryEnv);
const recoveryController = new GatewayTaskControlPlane(recoveryEnv, {
  eventHub: recoveryEventHub
});
await recoveryController.initialize();
const recoveryInspector = createPlatformInspector(recoveryEnv.services);
const recoveredOrphanTask = await waitForTaskRecord(recoveryEnv, orphanRequest.id, "restarted controller to surface the orphan task");

assert(recoveredOrphanTask, "Expected restarted controller to see the orphan task");
assert.equal(recoveredOrphanTask?.taskType, "coding", "Expected recovered orphan task to preserve taskType");
assert.equal(recoveredOrphanTask?.routing.executionTarget, "opencode", "Expected recovered orphan task to preserve execution target");
assertAsyncLifecycleMetadata(recoveredOrphanTask, {
  label: "recovered orphan",
  status: "failed",
  attempt: 1,
  retryable: true,
  recoveryReason: "gateway_worker_restart"
});
const recoveredIssueRegistry = recoveredOrphanTask?.metadata?.gatewayIssueRegistry as Record<string, unknown> | undefined;
assert(
  recoveredIssueRegistry
  && Object.keys(recoveredIssueRegistry).some((issueId) => issueId.includes("task_recovered_after_restart")),
  "Expected recovered orphan tasks to auto-register issue snapshots before any issue-list reads"
);

const recoveredTimeline = await recoveryEnv.sessionStore.listTimeline({
  taskId: orphanRequest.id
});
assert(
  recoveredTimeline.some((event) => event.eventType === "task_created"),
  "Expected orphan task timeline to retain task_created after restart"
);
assert(
  recoveredTimeline.some((event) => event.eventType === "task_recovered"),
  "Expected orphan task timeline to include task_recovered after restart"
);
const recoveredEventLog = await recoveryEventHub.list(orphanRequest.id);
assert.equal(recoveredEventLog.persisted, true, "Expected recovered orphan task to persist an event log");
assert(
  recoveredEventLog.events.some((event) => event.source === "gateway" && event.type === "task.recovered"),
  "Expected recovered orphan task event log to include task.recovered"
);
const recoveredIssues = await listGatewayIssues(recoveryEnv, recoveryEventHub, {
  scope: "task"
}, {
  visibility: {
    scope: "all",
    admin: true
  }
});
assert(
  recoveredIssues.issues.some((issue) => issue.code === "task_recovered_after_restart" && issue.taskId === orphanRequest.id),
  "Expected recovered state to expose a task_recovered_after_restart issue"
);
const recoveredIssueId = recoveredIssues.issues.find((issue) => issue.code === "task_recovered_after_restart" && issue.taskId === orphanRequest.id)?.id;
assert(recoveredIssueId, "Expected recovered state to expose an id for the recovery issue");
const recoveryAdminAudit = createAudit(
  "gateway-admin",
  "Gateway Admin",
  "req_persistent_recovery_admin",
  recoveryEnv.clock.now(),
  "admin"
);
const acknowledgedRecoveredIssue = await triageGatewayIssue(
  recoveryEnv,
  recoveryEventHub,
  recoveredIssueId!,
  {
    status: "acknowledged",
    note: "Recovered task is under review after worker restart."
  },
  recoveryAdminAudit,
  {
    scope: "all",
    admin: true
  }
);
assert.equal(acknowledgedRecoveredIssue.issue.id, recoveredIssueId, "Expected recovery issue triage to retain the issue id");
assert.equal(acknowledgedRecoveredIssue.issue.triage.status, "acknowledged", "Expected recovery issue triage to mark the issue acknowledged");
assert.equal(acknowledgedRecoveredIssue.issue.triage.actorPrincipalId, "gateway-admin", "Expected recovery issue triage to record the acting admin");
const acknowledgedRecoveredIssueDetail = await getGatewayIssueDetail(
  recoveryEnv,
  recoveryEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(acknowledgedRecoveredIssueDetail, "Expected recovered state to expose an issue dossier after triage");
assert.equal(acknowledgedRecoveredIssueDetail?.currentlyDetected, true, "Expected recovered issue dossiers to report current detection");
assert.equal(acknowledgedRecoveredIssueDetail?.issue.id, recoveredIssueId, "Expected recovered issue dossiers to retain the issue id");
assert.equal(acknowledgedRecoveredIssueDetail?.issue.triage.status, "acknowledged", "Expected recovered issue dossiers to expose acknowledged triage state");
assert(acknowledgedRecoveredIssueDetail?.history.length === 2, "Expected recovered issue dossiers to expose observation and triage history");
assert.equal(acknowledgedRecoveredIssueDetail?.task.id, orphanRequest.id, "Expected recovered issue dossiers to retain the task id");
assert(acknowledgedRecoveredIssueDetail?.audit?.lastAuditRunId, "Expected recovered issue dossiers to expose latest audit provenance");
assert(acknowledgedRecoveredIssueDetail?.audit?.lastDetectedByRunId, "Expected recovered issue dossiers to expose detection audit provenance");
assert(acknowledgedRecoveredIssueDetail?.audit?.firstDetected?.runId, "Expected recovered issue dossiers to expose first-detected audit snapshots");
assert(acknowledgedRecoveredIssueDetail?.audit?.lastDetected?.runId, "Expected recovered issue dossiers to expose last-detected audit snapshots");
assert.equal(acknowledgedRecoveredIssueDetail?.audit?.lastAudit?.runId, acknowledgedRecoveredIssueDetail?.audit?.lastAuditRunId, "Expected recovered issue dossiers to align latest audit snapshots with top-level provenance");
assert((acknowledgedRecoveredIssueDetail?.audit?.trail.length ?? 0) >= 1, "Expected recovered issue dossiers to expose compact audit trail entries");
assert(acknowledgedRecoveredIssueDetail?.audit?.trail.some((entry) => entry.runId === acknowledgedRecoveredIssueDetail?.audit?.lastAuditRunId), "Expected recovered issue dossier compact audit trail to include the latest audit run");
assert((acknowledgedRecoveredIssueDetail?.audit?.trailSummary?.totalEntries ?? 0) >= (acknowledgedRecoveredIssueDetail?.audit?.trail.length ?? 0), "Expected recovered issue dossier trail summaries to cover at least the visible compact trail");
assert(acknowledgedRecoveredIssueDetail?.audit?.links.lastAuditRun, "Expected recovered issue dossiers to expose audit-run links");
assert(acknowledgedRecoveredIssueDetail?.audit?.links.lastAuditArtifact, "Expected recovered issue dossiers to expose audit artifact links");
assert(
  acknowledgedRecoveredIssueDetail?.evidence.timeline.recentEvents.some((event) => event.eventType === "issue_triaged"),
  "Expected recovered issue dossiers to expose issue triage timeline evidence"
);
const acknowledgedRecoveredDossierArtifactId = buildGatewayIssueDossierArtifactId(orphanRequest.id, recoveredIssueId!);
assert.equal(acknowledgedRecoveredIssueDetail?.evidence.dossierArtifact?.artifactId, acknowledgedRecoveredDossierArtifactId, "Expected recovered issue dossiers to expose the dossier artifact id");
const acknowledgedRecoveredDossierArtifact = await recoveryEnv.artifactStore.get(acknowledgedRecoveredDossierArtifactId);
assert(acknowledgedRecoveredDossierArtifact, "Expected recovered issue dossier artifacts to be persisted after triage");
assert.equal(acknowledgedRecoveredDossierArtifact?.kind, "structured_output", "Expected recovered issue dossier artifacts to use kind=structured_output");
assert.equal(acknowledgedRecoveredDossierArtifact?.metadata?.gatewayIssueDossier, true, "Expected recovered issue dossier artifacts to be explicitly marked");
assert.equal(acknowledgedRecoveredDossierArtifact?.metadata?.lastAuditRunId, acknowledgedRecoveredIssueDetail?.audit?.lastAuditRunId, "Expected recovered issue dossier artifacts to retain latest audit provenance");
await removeArtifactSourceLedgerRecord(recoveryEnv, acknowledgedRecoveredDossierArtifactId);
await removeTaskArtifactSourceShadowRecord(recoveryEnv, orphanRequest.id, acknowledgedRecoveredDossierArtifactId);
assert(
  acknowledgedRecoveredIssueDetail?.actions.some((action) => action.id === "task.retry" && action.enabled),
  "Expected recovered issue dossiers to surface retry as an enabled remediation"
);
const filteredRecoveredIssues = await listGatewayIssues(recoveryEnv, recoveryEventHub, {
  code: "task_recovered_after_restart",
  taskId: orphanRequest.id,
  activeOnly: false,
  status: "acknowledged"
}, {
  visibility: {
    scope: "all",
    admin: true
  }
});
assert.equal(filteredRecoveredIssues.summary.total, 1, "Expected recovered state issue filtering by code/taskId/activeOnly to retain the recovered orphan task issue");
assert.equal(filteredRecoveredIssues.summary.acknowledgedCount, 1, "Expected recovered state issue filtering to retain acknowledged triage counts");
assert.equal(filteredRecoveredIssues.issues[0]?.taskId, orphanRequest.id, "Expected filtered recovered issues to retain the orphan task id");
assert.equal(filteredRecoveredIssues.issues[0]?.triage.actorPrincipalId, "gateway-admin", "Expected filtered recovered issues to retain triage audit actors");
const recoveredTaskDebug = await getGatewayTaskDebugSnapshot(
  recoveryEnv,
  recoveryEventHub,
  orphanRequest.id,
  {
    scope: "all",
    admin: true
  }
);
assert(recoveredTaskDebug, "Expected recovered state to expose task debug snapshots for the orphan task");
assert(
  recoveredTaskDebug?.anomalies.some((issue) =>
    issue.code === "task_recovered_after_restart"
    && issue.triage.status === "acknowledged"
    && issue.triage.actorPrincipalId === "gateway-admin"
  ),
  "Expected recovered orphan task debug snapshots to expose the triaged recovery anomaly"
);
assert(
  recoveredTaskDebug?.timeline.some((event) => event.eventType === "issue_triaged"),
  "Expected recovered orphan task timelines to persist issue triage events"
);

const triageReloadEnv = await createGatewayEnvironment();
const triageReloadEventHub = new GatewayTaskEventHub(triageReloadEnv);
const triageReloadArtifactSourceInventory = triageReloadEnv.issueAuditor.inspect().artifactSourceInventory;
assert.equal(triageReloadArtifactSourceInventory.status, "healthy", "Expected restarted local state to self-heal artifact source inventory on startup");
const triageReloadLedger = await readGatewayIssueAuditLedger(triageReloadEnv);
assert(triageReloadLedger?.artifactSources?.[acknowledgedRecoveredDossierArtifactId], "Expected restarted local state to restore artifact source ledger records on startup");
const triageReloadTaskState = await triageReloadEnv.sessionStore.getTask(orphanRequest.id);
assert((triageReloadTaskState?.metadata?.gatewayIssueArtifactSources as Record<string, unknown> | undefined)?.[acknowledgedRecoveredDossierArtifactId], "Expected restarted local state to restore task metadata shadow records on startup");
const reloadedRecoveredIssues = await listGatewayIssues(triageReloadEnv, triageReloadEventHub, {
  code: "task_recovered_after_restart",
  taskId: orphanRequest.id,
  status: "acknowledged"
}, {
  visibility: {
    scope: "all",
    admin: true
  }
});
assert.equal(reloadedRecoveredIssues.summary.total, 1, "Expected restarted local state to restore triaged recovery issues");
assert.equal(reloadedRecoveredIssues.issues[0]?.id, recoveredIssueId, "Expected restarted local state to retain the triaged issue id");
assert.equal(reloadedRecoveredIssues.issues[0]?.triage.status, "acknowledged", "Expected restarted local state to retain triaged issue status");
assert.equal(reloadedRecoveredIssues.issues[0]?.triage.actorPrincipalId, "gateway-admin", "Expected restarted local state to retain triage audit actors");
await runIssueAuditBurst(triageReloadEnv, orphanRequest.id, 7, "persistent-state local rollup coverage");
const reloadedRecoveredIssueDetail = await waitForIssueDetail(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  (detail) => Boolean(detail.audit?.lastAuditRunId),
  "restarted local issue dossier audit links"
);
assert(reloadedRecoveredIssueDetail, "Expected restarted local state to expose issue dossiers for triaged recovery issues");
assert.equal(reloadedRecoveredIssueDetail?.currentlyDetected, true, "Expected restarted local issue dossiers to preserve current detection");
assert.equal(reloadedRecoveredIssueDetail?.issue.triage.status, "acknowledged", "Expected restarted local issue dossiers to preserve triage status");
assert.equal(reloadedRecoveredIssueDetail?.history.length, 2, "Expected restarted local issue dossiers to preserve issue history");
assert.equal(reloadedRecoveredIssueDetail?.task.id, orphanRequest.id, "Expected restarted local issue dossiers to retain the task id");
assert(reloadedRecoveredIssueDetail?.audit?.lastAuditRunId, "Expected restarted local issue dossiers to preserve latest audit provenance");
assert(reloadedRecoveredIssueDetail?.audit?.lastDetectedByRunId, "Expected restarted local issue dossiers to preserve detection audit provenance");
assert(reloadedRecoveredIssueDetail?.audit?.firstDetected?.runId, "Expected restarted local issue dossiers to preserve first-detected audit snapshots");
assert((reloadedRecoveredIssueDetail?.audit?.trail.length ?? 0) >= 1, "Expected restarted local issue dossiers to preserve compact audit trail entries");
assert((reloadedRecoveredIssueDetail?.audit?.trailSummary?.totalEntries ?? 0) >= (reloadedRecoveredIssueDetail?.audit?.trail.length ?? 0), "Expected restarted local issue dossier trail summaries to cover at least the visible compact trail");
assert((reloadedRecoveredIssueDetail?.audit?.rollupSummary?.totalEntries ?? 0) >= 1, "Expected restarted local issue dossiers to preserve compact audit trail rollup summaries after additional audits");
assert((reloadedRecoveredIssueDetail?.audit?.rollupHistorySummary?.totalEntries ?? 0) >= 1, "Expected restarted local issue dossiers to preserve compacted rollup history summaries after additional audits");
assert((reloadedRecoveredIssueDetail?.audit?.rollupHistoryCompactedSummary?.totalEntries ?? 0) >= 1, "Expected restarted local issue dossiers to preserve aggregate history beyond retained rollup-history segments");
assert.equal(reloadedRecoveredIssueDetail?.audit?.rollupSummary?.totalEntries, reloadedRecoveredIssueDetail?.audit?.trailSummary?.droppedEntries, "Expected restarted local issue dossier rollup summaries to mirror dropped trail counts");
const localRecoveredTrailRollups = await getGatewayIssueAuditTrailRollups(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(localRecoveredTrailRollups, "Expected restarted local state to expose audit-trail rollup queries for recovered issues");
assert((localRecoveredTrailRollups?.page.returned ?? 0) >= 1, "Expected restarted local state audit-trail rollup queries to return compacted history buckets");
assert.equal(localRecoveredTrailRollups?.page.total, 1, "Expected restarted local state audit-trail rollup queries to retain only the configured visible rollup bucket window");
assert.equal(localRecoveredTrailRollups?.summary?.totalEntries, localRecoveredTrailRollups?.trailSummary?.droppedEntries, "Expected restarted local state audit-trail rollup summaries to mirror dropped trail counts");
assert((localRecoveredTrailRollups?.historySummary?.totalEntries ?? 0) >= 1, "Expected restarted local state audit-trail rollup queries to preserve further-compacted rollup history");
assert((localRecoveredTrailRollups?.compactedSummary?.totalEntries ?? 0) >= 1, "Expected restarted local state audit-trail rollup queries to preserve aggregate history beyond retained rollup-history segments");
const localRecoveredTrailRollupHistory = await getGatewayIssueAuditTrailRollupHistory(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(localRecoveredTrailRollupHistory, "Expected restarted local state to expose audit-trail rollup-history queries for recovered issues");
assert.equal(localRecoveredTrailRollupHistory?.page.total, 2, "Expected restarted local state audit-trail rollup-history queries to retain the configured visible history segment window");
assert((localRecoveredTrailRollupHistory?.compactedSummary?.totalEntries ?? 0) >= 1, "Expected restarted local state audit-trail rollup-history queries to preserve aggregate history beyond retained history segments");
const localRecoveredTrailRollupColdHistory = await getGatewayIssueAuditTrailRollupColdHistory(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(localRecoveredTrailRollupColdHistory, "Expected restarted local state to expose audit-trail cold-history queries for recovered issues");
assert((localRecoveredTrailRollupColdHistory?.page.returned ?? 0) >= 1, "Expected restarted local state audit-trail cold-history queries to preserve archived cold-history buckets");
assert.equal(localRecoveredTrailRollupColdHistory?.summary?.totalEntries, reloadedRecoveredIssueDetail?.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected restarted local state audit-trail cold-history summaries to align with compacted history totals");
assert(localRecoveredTrailRollupColdHistory?.artifact?.artifactId, "Expected restarted local state audit-trail cold-history queries to expose archive artifact metadata");
assert.equal(localRecoveredTrailRollupColdHistory?.archive?.summary?.totalEntries, localRecoveredTrailRollupColdHistory?.summary?.totalEntries, "Expected restarted local state cold-history archive views to reuse the top-level summary");
assert.equal(localRecoveredTrailRollupColdHistory?.archive?.artifact?.artifactId, localRecoveredTrailRollupColdHistory?.artifact?.artifactId, "Expected restarted local state cold-history archive views to reuse artifact metadata");
assert.equal(localRecoveredTrailRollupColdHistory?.archive?.links.query, reloadedRecoveredIssueDetail?.links.auditTrailRollupColdHistory, "Expected restarted local state cold-history archive views to retain the query link");
assert.equal(localRecoveredTrailRollupColdHistory?.archive?.links.artifact, reloadedRecoveredIssueDetail?.links.auditTrailRollupColdHistoryArtifact, "Expected restarted local state cold-history archive views to retain the artifact link");
const localColdHistoryArtifact = await triageReloadEnv.artifactStore.get(localRecoveredTrailRollupColdHistory!.artifact!.artifactId);
assert(localColdHistoryArtifact, "Expected restarted local state to retain persisted cold-history artifacts");
assert.equal(localColdHistoryArtifact?.metadata?.gatewayIssueAuditColdHistory, true, "Expected restarted local state cold-history artifacts to be explicitly marked");
assert.equal(localColdHistoryArtifact?.metadata?.segmentCount, localRecoveredTrailRollupColdHistory?.summary?.totalRollups, "Expected restarted local state cold-history artifacts to retain archived segment counts");
assert.equal(localColdHistoryArtifact?.metadata?.totalEntries, localRecoveredTrailRollupColdHistory?.summary?.totalEntries, "Expected restarted local state cold-history artifacts to retain archived entry counts");
assert.equal(localColdHistoryArtifact?.metadata?.visibleRollupLimit, 1, "Expected restarted local state cold-history artifacts to retain the visible rollup limit");
assert.equal(localColdHistoryArtifact?.metadata?.visibleHistoryLimit, 2, "Expected restarted local state cold-history artifacts to retain the visible history limit");
const localRecoveredTrailRollupColdHistoryPage1 = await getGatewayIssueAuditTrailRollupColdHistory(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    limit: 1
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert((localRecoveredTrailRollupColdHistoryPage1?.page.total ?? 0) >= 2, "Expected restarted local state cold-history pagination to span multiple archived segments");
assert.equal(localRecoveredTrailRollupColdHistoryPage1?.page.offset, 0, "Expected restarted local state cold-history pagination to expose a starting offset");
assert(localRecoveredTrailRollupColdHistoryPage1?.page.nextCursor, "Expected restarted local state cold-history pagination to expose nextCursor for additional archived segments");
const localRecoveredTrailRollupColdHistoryPage2 = await getGatewayIssueAuditTrailRollupColdHistory(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    limit: 1,
    ...(localRecoveredTrailRollupColdHistoryPage1?.page.nextCursor
      ? { cursor: localRecoveredTrailRollupColdHistoryPage1.page.nextCursor }
      : {})
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(localRecoveredTrailRollupColdHistoryPage2?.page.offset, 1, "Expected restarted local state cold-history pagination to advance the offset");
assert(localRecoveredTrailRollupColdHistoryPage2?.page.previousCursor, "Expected restarted local state cold-history pagination to expose previousCursor on later pages");
const localIssueAuditLedger = await readGatewayIssueAuditLedger(triageReloadEnv);
assert(localIssueAuditLedger, "Expected restarted local state to restore the persisted issue-audit ledger");
assert((localIssueAuditLedger?.summary.runCount ?? 0) >= 1, "Expected restarted local state to retain issue-audit run counts");
assert((localIssueAuditLedger?.recentRuns.length ?? 0) >= 1, "Expected restarted local state to retain recent issue-audit runs");
assert((localIssueAuditLedger?.summary.coldHistory.issueCount ?? 0) >= 1, "Expected restarted local state to retain cold-history issue counts in the issue-audit ledger");
assert((localIssueAuditLedger?.summary.coldHistory.artifactCount ?? 0) >= 1, "Expected restarted local state to retain cold-history artifact counts in the issue-audit ledger");
assert((localIssueAuditLedger?.summary.coldHistory.archivedSegmentCount ?? 0) >= 1, "Expected restarted local state to retain cold-history archived segment totals in the issue-audit ledger");
assert.equal(localIssueAuditLedger?.summary.coldHistory.missingArtifactCount, 0, "Expected restarted local state to retain zero missing cold-history artifacts in the issue-audit ledger");
assert.equal(localIssueAuditLedger?.summary.coldHistory.mismatchedArtifactCount, 0, "Expected restarted local state to retain zero mismatched cold-history artifacts in the issue-audit ledger");
assert.equal(localIssueAuditLedger?.summary.coldHistory.status, "healthy", "Expected restarted local state to retain healthy cold-history coverage in the issue-audit ledger");
assert.equal(localIssueAuditLedger?.summary.coldHistory.sampleIssues.length, 0, "Expected restarted local state to retain zero sampled cold-history issue anomalies in the issue-audit ledger");
assert.equal(localIssueAuditLedger?.summary.coldHistory.sampleArtifacts.length, 0, "Expected restarted local state to retain zero sampled orphan cold-history artifacts in the issue-audit ledger");
const localIssueAuditRunId = localIssueAuditLedger?.recentRuns[0]?.runId;
assert(localIssueAuditRunId, "Expected restarted local state to retain a recent issue-audit run id");
const localIssueAuditRunDetail = await getGatewayIssueAuditRunDetail(
  triageReloadEnv,
  localIssueAuditRunId!,
  {
    scope: "all",
    admin: true
  }
);
assert(localIssueAuditRunDetail, "Expected restarted local state to restore persisted issue-audit run detail");
assert.equal(localIssueAuditRunDetail?.run.runId, localIssueAuditRunId, "Expected restarted local state to retain the issue-audit run id in detail views");
assert((localIssueAuditRunDetail?.run.scannedTaskCount ?? 0) >= 1, "Expected restarted local state to retain scanned-task counts in issue-audit run detail");
assert((localIssueAuditRunDetail?.run.coldHistory.archivedSegmentCount ?? 0) >= 1, "Expected restarted local state issue-audit run detail to expose cold-history archived segment deltas");
assert.equal(localIssueAuditRunDetail?.run.coldHistory.links.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected restarted local state issue-audit run detail to expose a cold-history integrity link");
assert((localIssueAuditRunDetail?.tasks.length ?? 0) >= 1, "Expected restarted local state to retain scanned task records in issue-audit run detail");
assert.equal(localIssueAuditRunDetail?.tasks[0]?.coldHistory.links.integrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(orphanRequest.id)}`, "Expected restarted local state issue-audit task records to expose task-scoped cold-history integrity links");
assert(localIssueAuditRunDetail?.artifact?.artifactId, "Expected restarted local state issue-audit run detail to expose a dossier artifact id");
const localIssueAuditArtifact = await triageReloadEnv.artifactStore.get(localIssueAuditRunDetail!.artifact!.artifactId);
assert(localIssueAuditArtifact, "Expected restarted local state to retain persisted issue-audit run dossier artifacts");
assert(localIssueAuditRunDetail?.run.artifactRetentionState === "retained" || localIssueAuditRunDetail?.run.artifactRetentionState === "archived", "Expected restarted local state issue-audit run detail to expose artifact retention state");
assert(localIssueAuditArtifact?.metadata?.retentionState === localIssueAuditRunDetail?.run.artifactRetentionState, "Expected restarted local issue-audit run dossier artifacts to align with run retention state");
const localIssueAuditArtifacts = (await triageReloadEnv.artifactStore.listBySession("session_gateway_issue_audit"))
  .filter((artifact) => artifact.metadata?.gatewayIssueAuditRunDossier === true);
assert(localIssueAuditArtifacts.length <= 2, "Expected restarted local state to physically prune issue-audit dossier artifacts beyond the configured history window");
const localArchivedIssueAuditRunId = localIssueAuditLedger?.recentRuns[1]?.runId;
if (localArchivedIssueAuditRunId) {
  const localArchivedIssueAuditRunDetail = await getGatewayIssueAuditRunDetail(
    triageReloadEnv,
    localArchivedIssueAuditRunId,
    {
      scope: "all",
      admin: true
    }
  );
  assert(localArchivedIssueAuditRunDetail, "Expected restarted local state to expose older issue-audit runs");
  assert.equal(localArchivedIssueAuditRunDetail?.run.artifactRetentionState, "archived", "Expected restarted local state to mark older issue-audit runs archived under retention=1");
}
if (reloadedRecoveredIssueDetail?.audit?.firstDetected?.artifactRetentionState === "pruned") {
  assert.equal(reloadedRecoveredIssueDetail.audit.firstDetected.links.run, undefined, "Expected restarted local issue dossiers to drop links for pruned first-detected audit snapshots");
}
await writeGatewayIssueAuditLedger(triageReloadEnv, {
  version: 1,
  summary: localIssueAuditLedger!.summary,
  recentRuns: localIssueAuditLedger!.recentRuns.filter((run) => run.runId !== localIssueAuditRunId),
  runDetails: Object.fromEntries(
    Object.entries(localIssueAuditLedger!.runDetails ?? {}).filter(([runId]) => runId !== localIssueAuditRunId)
  )
});
const localFallbackIssueAuditRunDetail = await getGatewayIssueAuditRunDetail(
  triageReloadEnv,
  localIssueAuditRunId!,
  {
    scope: "all",
    admin: true
  }
);
assert(localFallbackIssueAuditRunDetail, "Expected restarted local state to reconstruct issue-audit run detail from the persisted artifact when ledger detail is absent");
assert.equal(localFallbackIssueAuditRunDetail?.run.runId, localIssueAuditRunId, "Expected restarted local fallback issue-audit run detail to retain the run id");
assert.equal(localFallbackIssueAuditRunDetail?.artifact?.artifactId, localIssueAuditRunDetail?.artifact?.artifactId, "Expected restarted local fallback issue-audit run detail to reuse the persisted dossier artifact");
assert.equal(reloadedRecoveredIssueDetail?.evidence.dossierArtifact?.artifactId, acknowledgedRecoveredDossierArtifactId, "Expected restarted local issue dossiers to retain the dossier artifact id");
const reloadedRecoveredDossierArtifact = await triageReloadEnv.artifactStore.get(acknowledgedRecoveredDossierArtifactId);
assert(reloadedRecoveredDossierArtifact, "Expected restarted local state to retain persisted dossier artifacts");

const retryAccepted = await recoveryController.retryTask(orphanRequest.id);
assert.equal(retryAccepted.control.retryOfTaskId, orphanRequest.id, "Expected retry to point back to the recovered task");
const retriedTask = await waitForTask(
  recoveryEnv,
  retryAccepted.task.id,
  (task) => task.status === "completed",
  "retried recovered task completion"
);
assert.equal(retriedTask.result?.status, "success", "Expected retried recovered task to complete successfully");
assert.equal(retriedTask.taskType, "coding", "Expected retried recovered task to preserve taskType");
assert.equal(retriedTask.routing.executionTarget, "opencode", "Expected retried recovered task to preserve execution target");
assertAsyncLifecycleMetadata(retriedTask, {
  label: "retried recovered",
  status: "completed",
  attempt: 2,
  retryOfTaskId: orphanRequest.id
});
const retriedEventLog = await recoveryEventHub.list(retryAccepted.task.id);
assert(
  retriedEventLog.events.some((event) => event.source === "timeline" && event.type === "timeline.task_completed"),
  "Expected retried task event log to include timeline.task_completed"
);

const finalWorkspaceSnapshot = await recoveryInspector.inspectWorkspace("workspace_main");

assert.equal(
  finalWorkspaceSnapshot.summary.sessionCount,
  3,
  "Expected recovered state to retain three sessions after retrying the orphan task"
);
assert.equal(
  finalWorkspaceSnapshot.summary.taskCount,
  4,
  "Expected recovered state to persist the original orphan task and its retry"
);
assert(
  finalWorkspaceSnapshot.summary.artifactCount > restoredWorkspaceSnapshot.summary.artifactCount,
  "Expected recovered state to accumulate artifacts after the retry completed"
);
const localColdHistoryArtifactRecord = await triageReloadEnv.artifactStore.get(localRecoveredTrailRollupColdHistory!.artifact!.artifactId);
assert(localColdHistoryArtifactRecord, "Expected local degraded-telemetry checks to start from a persisted cold-history artifact");
const baseLocalColdHistoryArtifact = localColdHistoryArtifactRecord!;
const orphanLocalColdHistoryArtifactId = `${localRecoveredTrailRollupColdHistory!.artifact!.artifactId}:orphan-check`;
const orphanLocalColdHistoryArtifact: Artifact = {
  id: orphanLocalColdHistoryArtifactId,
  kind: baseLocalColdHistoryArtifact.kind,
  scope: baseLocalColdHistoryArtifact.scope,
  label: baseLocalColdHistoryArtifact.label,
  ...(baseLocalColdHistoryArtifact.description ? { description: baseLocalColdHistoryArtifact.description } : {}),
  taskId: baseLocalColdHistoryArtifact.taskId,
  ...(baseLocalColdHistoryArtifact.sessionId ? { sessionId: baseLocalColdHistoryArtifact.sessionId } : {}),
  ...(baseLocalColdHistoryArtifact.threadId ? { threadId: baseLocalColdHistoryArtifact.threadId } : {}),
  ...(baseLocalColdHistoryArtifact.workspaceId ? { workspaceId: baseLocalColdHistoryArtifact.workspaceId } : {}),
  ...(baseLocalColdHistoryArtifact.executionRunId ? { executionRunId: baseLocalColdHistoryArtifact.executionRunId } : {}),
  ...(baseLocalColdHistoryArtifact.mimeType ? { mimeType: baseLocalColdHistoryArtifact.mimeType } : {}),
  ...(baseLocalColdHistoryArtifact.path ? { path: baseLocalColdHistoryArtifact.path } : {}),
  ...(baseLocalColdHistoryArtifact.uri ? { uri: baseLocalColdHistoryArtifact.uri } : {}),
  ...(baseLocalColdHistoryArtifact.content ? { content: baseLocalColdHistoryArtifact.content } : {}),
  ...(baseLocalColdHistoryArtifact.checksum ? { checksum: baseLocalColdHistoryArtifact.checksum } : {}),
  ...(typeof baseLocalColdHistoryArtifact.sizeBytes === "number" ? { sizeBytes: baseLocalColdHistoryArtifact.sizeBytes } : {}),
  ...(baseLocalColdHistoryArtifact.metadata ? { metadata: baseLocalColdHistoryArtifact.metadata } : {}),
  createdAt: baseLocalColdHistoryArtifact.createdAt,
  updatedAt: triageReloadEnv.clock.now()
};
await triageReloadEnv.artifactStore.upsert(orphanLocalColdHistoryArtifact);
await triageReloadEnv.issueAuditor.runManual({
  scope: "task",
  taskId: orphanRequest.id,
  reason: "persistent-state local cold-history orphan telemetry"
});
const degradedLocalIssueAuditLedger = await readGatewayIssueAuditLedger(triageReloadEnv);
assert.equal(degradedLocalIssueAuditLedger?.summary.coldHistory.status, "degraded", "Expected local degraded-telemetry checks to mark cold-history coverage degraded after orphan artifacts appear");
assert((degradedLocalIssueAuditLedger?.summary.coldHistory.orphanArtifactCount ?? 0) >= 1, "Expected local degraded-telemetry checks to surface orphan cold-history artifacts");
assert(
  degradedLocalIssueAuditLedger?.summary.coldHistory.sampleArtifacts.some((entry) =>
    entry.artifactId === orphanLocalColdHistoryArtifactId
    && entry.reason === "orphan_artifact"
    && entry.issueId === recoveredIssueId
    && entry.taskId === orphanRequest.id
    && entry.links.artifact === `/api/v1/artifacts/${encodeURIComponent(orphanLocalColdHistoryArtifactId)}`
    && entry.links.issue === `/api/admin/issues/${encodeURIComponent(recoveredIssueId!)}`
  ),
  "Expected local degraded-telemetry checks to expose sampled orphan-artifact diagnostics"
);
const degradedLocalColdHistoryInspection = await inspectGatewayIssueAuditColdHistory(triageReloadEnv, {
  kind: "artifact",
  reason: "orphan_artifact",
  taskId: orphanRequest.id
});
assert.equal(degradedLocalColdHistoryInspection.summary.status, "degraded", "Expected local degraded-telemetry inspection helper to mark degraded cold-history coverage");
assert(
  degradedLocalColdHistoryInspection.items.some((entry) =>
    entry.kind === "artifact"
    && entry.artifactId === orphanLocalColdHistoryArtifactId
    && entry.reason === "orphan_artifact"
  ),
  "Expected local degraded-telemetry inspection helper to return the orphan artifact anomaly"
);
const reconciledOrphanLocalColdHistory = await triageReloadEnv.issueAuditor.reconcileColdHistory({
  taskId: orphanRequest.id
});
assert(reconciledOrphanLocalColdHistory.operation.reconcileId, "Expected local cold-history reconcile to expose an operation id for orphan cleanup");
assert.equal(reconciledOrphanLocalColdHistory.result.deletedOrphanArtifacts, 1, "Expected local cold-history reconcile to delete the orphan artifact");
assert.equal(reconciledOrphanLocalColdHistory.result.rebuiltIssueArtifacts, 0, "Expected local cold-history reconcile to skip issue rebuilds when only orphan artifacts exist");
assert.equal(reconciledOrphanLocalColdHistory.after.status, "healthy", "Expected local cold-history reconcile to restore healthy status after orphan cleanup");
const deletedPrimaryLocalColdHistoryArtifact = await triageReloadEnv.artifactStore.delete(localRecoveredTrailRollupColdHistory!.artifact!.artifactId);
assert.equal(deletedPrimaryLocalColdHistoryArtifact.status, "deleted", "Expected local cold-history rebuild checks to delete the primary cold-history artifact");
const reconciledMissingLocalColdHistory = await triageReloadEnv.issueAuditor.reconcileColdHistory({
  taskId: orphanRequest.id
});
const rebuiltPrimaryLocalColdHistoryArtifact = await triageReloadEnv.artifactStore.get(localRecoveredTrailRollupColdHistory!.artifact!.artifactId);
assert.equal(reconciledMissingLocalColdHistory.result.rebuiltIssueArtifacts, 1, "Expected local cold-history reconcile to rebuild the missing issue artifact");
assert.equal(reconciledMissingLocalColdHistory.result.deletedOrphanArtifacts, 0, "Expected local cold-history reconcile to avoid orphan deletions once the orphan artifact is gone");
assert.equal(reconciledMissingLocalColdHistory.after.status, "healthy", "Expected local cold-history reconcile to restore healthy status after rebuilding the missing artifact");
assert.equal(reconciledMissingLocalColdHistory.after.mismatchedArtifactCount, 0, "Expected local cold-history reconcile to clear mismatched-artifact diagnoses after rebuilding the missing artifact");
assert(rebuiltPrimaryLocalColdHistoryArtifact, "Expected local cold-history reconcile to recreate the missing cold-history artifact");
assert.equal(rebuiltPrimaryLocalColdHistoryArtifact?.metadata?.reconciledFromSummary, true, "Expected local cold-history reconcile rebuilds to mark reconstructed artifacts");
assert.equal(rebuiltPrimaryLocalColdHistoryArtifact?.metadata?.reconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local cold-history reconcile rebuilds to retain reconcile ids on rebuilt artifacts");
assert.equal(rebuiltPrimaryLocalColdHistoryArtifact?.metadata?.reconcileArtifactId, reconciledMissingLocalColdHistory.operation.artifactId, "Expected local cold-history reconcile rebuilds to retain reconcile artifact ids on rebuilt artifacts");
assert.equal(reconciledMissingLocalColdHistory.operation.result.rebuiltIssueArtifacts, 1, "Expected local cold-history reconcile operation records to summarize rebuilt artifacts");
assert.equal(reconciledMissingLocalColdHistory.artifact?.artifactId, reconciledMissingLocalColdHistory.operation.artifactId, "Expected local cold-history reconcile responses to expose operation report artifacts");
const rebuiltLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.coldHistory?.artifact?.reconcile?.reconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local rebuilt issue detail to expose cold-history reconcile provenance");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.coldHistory?.artifact?.repair?.count, 1, "Expected local rebuilt issue detail to expose cold-history repair counts");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.coldHistory?.artifact?.repair?.lastReason, "missing_artifact", "Expected local rebuilt issue detail to expose the latest cold-history repair reason");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.repair?.count, 1, "Expected local rebuilt issue detail to expose issue-level repair counts");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.repair?.applyCount, 1, "Expected local rebuilt issue detail to expose issue-level apply repair counts");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.repair?.dryRunCount, 0, "Expected local rebuilt issue detail to expose zero issue-level dry-run repair counts");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.repair?.lastReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local rebuilt issue detail to expose issue-level reconcile ids");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.repair?.lastReconcileArtifactId, reconciledMissingLocalColdHistory.operation.artifactId, "Expected local rebuilt issue detail to expose issue-level reconcile artifact ids");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.repair?.lastReason, "missing_artifact", "Expected local rebuilt issue detail to expose issue-level repair reasons");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.coldHistory?.links.reconcile, reconciledMissingLocalColdHistory.operation.links.self, "Expected local rebuilt issue detail to expose cold-history reconcile detail links");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.coldHistory?.links.reconcileArtifact, reconciledMissingLocalColdHistory.operation.links.artifact, "Expected local rebuilt issue detail to expose cold-history reconcile artifact links");
assert.equal(rebuiltLocalRecoveredIssueDetail?.audit?.coldHistory?.links.reconciles, `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(recoveredIssueId!)}`, "Expected local rebuilt issue detail to expose issue-scoped reconcile history links");
const rebuiltLocalRecoveredTrailRollupColdHistory = await getGatewayIssueAuditTrailRollupColdHistory(
  triageReloadEnv,
  triageReloadEventHub,
  recoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(rebuiltLocalRecoveredTrailRollupColdHistory?.archive?.artifact?.reconcile?.reconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local rebuilt cold-history archive queries to expose reconcile provenance");
assert.equal(rebuiltLocalRecoveredTrailRollupColdHistory?.archive?.links.reconcile, reconciledMissingLocalColdHistory.operation.links.self, "Expected local rebuilt cold-history archive queries to expose reconcile detail links");
assert.equal(rebuiltLocalRecoveredTrailRollupColdHistory?.archive?.links.reconcileArtifact, reconciledMissingLocalColdHistory.operation.links.artifact, "Expected local rebuilt cold-history archive queries to expose reconcile artifact links");
assert.equal(rebuiltLocalRecoveredTrailRollupColdHistory?.archive?.links.reconciles, `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(recoveredIssueId!)}`, "Expected local rebuilt cold-history archive queries to expose issue-scoped reconcile history links");
const rebuiltLocalIssueScopedReconciles = await listGatewayIssueAuditColdHistoryReconciles(
  triageReloadEnv,
  {
    issueId: recoveredIssueId!
  },
  {
    scope: "all",
    admin: true
  }
);
assert(rebuiltLocalIssueScopedReconciles.items.some((entry) => entry.reconcileId === reconciledMissingLocalColdHistory.operation.reconcileId && entry.dryRun === false), "Expected local issue-scoped reconcile history queries to include the applied rebuild operation");
const localColdHistoryReconcileLedger = await readGatewayIssueAuditLedger(triageReloadEnv);
assert.equal(localColdHistoryReconcileLedger?.recentReconciles?.[0]?.reconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local issue-audit ledgers to retain the latest cold-history reconcile first");
assert.equal(localColdHistoryReconcileLedger?.recentReconciles?.[1]?.reconcileId, reconciledOrphanLocalColdHistory.operation.reconcileId, "Expected local issue-audit ledgers to retain prior cold-history reconcile history");
assert.equal(localColdHistoryReconcileLedger?.reconcileDetails?.[reconciledMissingLocalColdHistory.operation.reconcileId]?.result.rebuiltIssueArtifacts, 1, "Expected local issue-audit ledgers to persist cold-history reconcile detail payloads");
const localColdHistoryReconcileReloadEnv = await createGatewayEnvironment();
const reloadedLocalColdHistoryReconcileLedger = await readGatewayIssueAuditLedger(localColdHistoryReconcileReloadEnv);
assert.equal(reloadedLocalColdHistoryReconcileLedger?.recentReconciles?.[0]?.reconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local environments to recover the latest cold-history reconcile history");
const reloadedLocalColdHistoryReconcileDetail = await getGatewayIssueAuditColdHistoryReconcileDetail(
  localColdHistoryReconcileReloadEnv,
  reconciledMissingLocalColdHistory.operation.reconcileId,
  {
    scope: "all",
    admin: true
  }
);
assert.equal(reloadedLocalColdHistoryReconcileDetail?.operation.reconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local environments to recover cold-history reconcile detail records");
assert.equal(reloadedLocalColdHistoryReconcileDetail?.result.rebuiltIssueArtifacts, 1, "Expected restarted local environments to retain rebuilt-artifact reconcile outcomes");
assert.equal(reloadedLocalColdHistoryReconcileDetail?.artifact?.artifactId, reconciledMissingLocalColdHistory.operation.artifactId, "Expected restarted local environments to retain cold-history reconcile report artifact ids");
const reloadedLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  new GatewayTaskEventHub(localColdHistoryReconcileReloadEnv),
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(reloadedLocalRecoveredIssueDetail?.audit?.repair?.count, 1, "Expected restarted local environments to recover issue-level repair counts");
assert.equal(reloadedLocalRecoveredIssueDetail?.audit?.repair?.lastReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local environments to recover issue-level repair reconcile ids");
const deletedReloadedLocalColdHistoryArtifact = await localColdHistoryReconcileReloadEnv.artifactStore.delete(reloadedLocalRecoveredIssueDetail!.audit!.coldHistory!.artifact!.artifactId);
assert.equal(deletedReloadedLocalColdHistoryArtifact.status, "deleted", "Expected restarted local environments to allow rebuilt cold-history artifacts to be pruned again");
const postPruneReloadedLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  new GatewayTaskEventHub(localColdHistoryReconcileReloadEnv),
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(postPruneReloadedLocalRecoveredIssueDetail?.audit?.coldHistory, undefined, "Expected restarted local environments to drop cold-history archive views after pruning rebuilt artifacts again");
assert.equal(postPruneReloadedLocalRecoveredIssueDetail?.audit?.repair?.count, 1, "Expected restarted local environments to retain issue-level repair counts after pruning rebuilt artifacts again");
assert.equal(postPruneReloadedLocalRecoveredIssueDetail?.audit?.repair?.lastReconcileArtifactId, reconciledMissingLocalColdHistory.operation.artifactId, "Expected restarted local environments to retain issue-level repair reconcile artifact ids after pruning rebuilt artifacts again");
let latestLocalColdHistoryReconcile = reconciledMissingLocalColdHistory;
for (let extraLocalReconcileIndex = 0; extraLocalReconcileIndex < 3; extraLocalReconcileIndex += 1) {
  latestLocalColdHistoryReconcile = await triageReloadEnv.issueAuditor.reconcileColdHistory({
    taskId: orphanRequest.id,
    dryRun: true
  });
}
const localColdHistoryReconcileSummary = triageReloadEnv.issueAuditor.inspect();
assert.equal(localColdHistoryReconcileSummary.reconcileArtifactRetentionRuns, 2, "Expected local issue-auditor summaries to expose the configured cold-history reconcile retention window");
assert.equal(localColdHistoryReconcileSummary.reconcileArtifactHistoryRuns, 3, "Expected local issue-auditor summaries to expose the configured cold-history reconcile history window");
assert.equal(localColdHistoryReconcileSummary.reconcileDryRunArtifactRetentionRuns, 1, "Expected local issue-auditor summaries to expose the configured cold-history dry-run reconcile retention window");
assert.equal(localColdHistoryReconcileSummary.reconcileDryRunArtifactHistoryRuns, 2, "Expected local issue-auditor summaries to expose the configured cold-history dry-run reconcile history window");
assert.equal(localColdHistoryReconcileSummary.reconcileCount, 5, "Expected local issue-auditor summaries to count cold-history reconcile operations");
assert.equal(localColdHistoryReconcileSummary.reconcileApplyCount, 2, "Expected local issue-auditor summaries to count applied cold-history reconcile operations separately");
assert.equal(localColdHistoryReconcileSummary.reconcileDryRunCount, 3, "Expected local issue-auditor summaries to count dry-run cold-history reconcile operations separately");
assert.equal(localColdHistoryReconcileSummary.reconcileRetainedArtifactCount, 3, "Expected local issue-auditor summaries to retain applied reconcile artifacts separately from dry-run artifacts");
assert.equal(localColdHistoryReconcileSummary.reconcileArchivedArtifactCount, 1, "Expected local issue-auditor summaries to archive reconcile artifacts inside the history window");
assert.equal(localColdHistoryReconcileSummary.reconcilePrunedArtifactCount, 1, "Expected local issue-auditor summaries to prune reconcile artifacts beyond the history window");
assert.equal(localColdHistoryReconcileSummary.reconcileApplyRetainedArtifactCount, 2, "Expected local issue-auditor summaries to retain applied reconcile artifacts across dry-run overflow");
assert.equal(localColdHistoryReconcileSummary.reconcileDryRunRetainedArtifactCount, 1, "Expected local issue-auditor summaries to retain only the latest dry-run reconcile artifact");
assert.equal(localColdHistoryReconcileSummary.reconcileDryRunArchivedArtifactCount, 1, "Expected local issue-auditor summaries to archive one dry-run reconcile artifact");
assert.equal(localColdHistoryReconcileSummary.reconcileDryRunPrunedArtifactCount, 1, "Expected local issue-auditor summaries to prune one dry-run reconcile artifact");
assert.equal(localColdHistoryReconcileSummary.lastReconcileId, latestLocalColdHistoryReconcile.operation.reconcileId, "Expected local issue-auditor summaries to expose the latest reconcile operation id");
assert.equal(localColdHistoryReconcileSummary.lastReconcileDryRun, true, "Expected local issue-auditor summaries to expose the latest reconcile dryRun flag");
assert.equal(localColdHistoryReconcileSummary.lastReconcileArtifactId, latestLocalColdHistoryReconcile.operation.artifactId, "Expected local issue-auditor summaries to expose the latest reconcile artifact id");
assert.equal(localColdHistoryReconcileSummary.lastReconcileLinks?.self, latestLocalColdHistoryReconcile.operation.links.self, "Expected local issue-auditor summaries to expose the latest reconcile detail link");
assert.equal(localColdHistoryReconcileSummary.lastAppliedReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local issue-auditor summaries to retain the latest applied reconcile id separately from later dry-runs");
assert.equal(localColdHistoryReconcileSummary.lastAppliedReconcileArtifactId, reconciledMissingLocalColdHistory.operation.artifactId, "Expected local issue-auditor summaries to retain the latest applied reconcile artifact id after dry-run overflow");
assert.equal(localColdHistoryReconcileSummary.lastAppliedReconcileLinks?.self, reconciledMissingLocalColdHistory.operation.links.self, "Expected local issue-auditor summaries to retain the latest applied reconcile detail link after dry-run overflow");
assert.equal(localColdHistoryReconcileSummary.repairSummary.issueCount, 1, "Expected local issue-auditor summaries to expose one repaired issue");
assert.equal(localColdHistoryReconcileSummary.repairSummary.repairCount, 1, "Expected local issue-auditor summaries to expose one total repair");
assert.equal(localColdHistoryReconcileSummary.repairSummary.lastIssueId, recoveredIssueId, "Expected local issue-auditor summaries to retain the repaired issue id");
assert.equal(localColdHistoryReconcileSummary.repairSummary.lastReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local issue-auditor summaries to retain the latest applied repair reconcile id");
const localColdHistoryReconcileLedgerAfterRetention = await readGatewayIssueAuditLedger(triageReloadEnv);
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.recentReconciles?.length, 4, "Expected local issue-audit ledgers to keep applied and dry-run reconcile histories within their separate windows");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.recentReconciles?.[0]?.reconcileId, latestLocalColdHistoryReconcile.operation.reconcileId, "Expected local issue-audit ledgers to order reconcile history newest-first");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.summary.reconcileRetainedArtifactCount, 3, "Expected local issue-audit ledgers to persist retained reconcile artifact counts");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.summary.reconcileArchivedArtifactCount, 1, "Expected local issue-audit ledgers to persist archived reconcile artifact counts");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.summary.reconcilePrunedArtifactCount, 1, "Expected local issue-audit ledgers to persist pruned reconcile artifact counts");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.summary.lastAppliedReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected local issue-audit ledgers to persist the latest applied reconcile id");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.summary.repairSummary.issueCount, 1, "Expected local issue-audit ledgers to persist repaired issue counts");
assert.equal(localColdHistoryReconcileLedgerAfterRetention?.summary.repairSummary.repairCount, 1, "Expected local issue-audit ledgers to persist repair totals");
const localColdHistoryReconcileReloadEnvAfterRetention = await createGatewayEnvironment();
const reloadedLocalColdHistoryReconcileLedgerAfterRetention = await readGatewayIssueAuditLedger(localColdHistoryReconcileReloadEnvAfterRetention);
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.reconcileCount, 5, "Expected restarted local environments to recover cold-history reconcile operation counts");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.reconcileRetainedArtifactCount, 3, "Expected restarted local environments to recover retained reconcile artifact counts");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.reconcileArchivedArtifactCount, 1, "Expected restarted local environments to recover archived reconcile artifact counts");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.reconcilePrunedArtifactCount, 1, "Expected restarted local environments to recover pruned reconcile artifact counts");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.lastReconcileId, latestLocalColdHistoryReconcile.operation.reconcileId, "Expected restarted local environments to recover the latest reconcile operation id");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.lastAppliedReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local environments to recover the latest applied reconcile operation id");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.repairSummary.issueCount, 1, "Expected restarted local environments to recover repaired issue counts");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.repairSummary.lastReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local environments to recover the latest applied repair reconcile id");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.repairCoverage.durableIssueCount, 1, "Expected restarted local environments to recover durable repair coverage counts");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.repairCoverage.backfillPendingIssueCount, 0, "Expected restarted local environments to recover zero pending repair backfills");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.repairCoverage.status, "healthy", "Expected restarted local environments to recover healthy repair-coverage state");
assert.equal(reloadedLocalColdHistoryReconcileLedgerAfterRetention?.summary.repairCoverage.sampleLimit, 5, "Expected restarted local environments to recover the repair-coverage sample cap");
await clearIssueLevelRepairSummary(localColdHistoryReconcileReloadEnv, orphanRequest.id, recoveredIssueId!, {
  dropReconcileDetails: true
});
const legacyLocalHydrationEventHub = new GatewayTaskEventHub(localColdHistoryReconcileReloadEnv);
await (localColdHistoryReconcileReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const pendingLocalRepairCoverage = localColdHistoryReconcileReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(pendingLocalRepairCoverage.durableIssueCount, 0, "Expected restarted local environments to clear durable repair coverage while legacy backfill is pending");
assert.equal(pendingLocalRepairCoverage.backfillPendingIssueCount, 1, "Expected restarted local environments to expose one pending repair backfill");
assert.equal(pendingLocalRepairCoverage.status, "critical", "Expected restarted local environments to escalate single-source pending repair coverage to critical");
assert.equal(pendingLocalRepairCoverage.criticalIssueCount, 1, "Expected restarted local environments to expose one critical pending repair issue");
assert.equal(pendingLocalRepairCoverage.backfillPendingSamples[0]?.issueId, recoveredIssueId, "Expected restarted local environments to expose the pending repair sample issue id");
assert.deepEqual(pendingLocalRepairCoverage.backfillPendingSamples[0]?.sources, ["issue_dossier"], "Expected restarted local environments to expose dossier-backed pending repair sources");
assert.equal(pendingLocalRepairCoverage.criticalSamples[0]?.health, "critical", "Expected restarted local environments to expose critical health on pending repair samples");
await localColdHistoryReconcileReloadEnv.issueAuditor.runManual({
  reason: "preserve_critical_repair_coverage"
});
const preservedLocalRepairCoverage = localColdHistoryReconcileReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(preservedLocalRepairCoverage.status, "healthy", "Expected restarted local environments to restore healthy repair coverage after automatic critical preservation");
assert.equal(preservedLocalRepairCoverage.durableIssueCount, 1, "Expected restarted local environments to restore durable repair coverage after automatic critical preservation");
assert.equal(preservedLocalRepairCoverage.preservation.lastCriticalIssueCount, 1, "Expected restarted local environments to record one critical issue in the last automatic preservation run");
assert.equal(preservedLocalRepairCoverage.preservation.lastHydratedIssueCount, 1, "Expected restarted local environments to record one hydrated issue in the last automatic preservation run");
assert.equal(preservedLocalRepairCoverage.preservation.lastHydratedSamples[0]?.issueId, recoveredIssueId, "Expected restarted local environments to record the preserved issue id");
assert.deepEqual(preservedLocalRepairCoverage.preservation.lastHydratedSamples[0]?.sources, ["issue_dossier"], "Expected restarted local environments to record dossier-backed preservation inputs");
assert.equal(preservedLocalRepairCoverage.preservation.sourceCounts.issueDossierCount, 1, "Expected restarted local environments to accumulate dossier-backed automatic preservation counts");
const preservedLocalRepairLedger = await readGatewayIssueAuditLedger(localColdHistoryReconcileReloadEnv);
assert.equal(preservedLocalRepairLedger?.summary.repairCoverage.preservation.lastHydratedIssueCount, 1, "Expected restarted local environments to persist automatic repair preservation hydration counts");
assert.equal(preservedLocalRepairLedger?.summary.repairCoverage.preservation.sourceCounts.issueDossierCount, 1, "Expected restarted local environments to persist dossier-backed automatic preservation counts");
const hydratedLegacyLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  legacyLocalHydrationEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(hydratedLegacyLocalRecoveredIssueDetail?.audit?.repair?.count, 1, "Expected restarted local legacy-hydration coverage to restore issue-level repair counts from legacy dossier data");
assert.equal(hydratedLegacyLocalRecoveredIssueDetail?.audit?.repair?.lastReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local legacy-hydration coverage to restore issue-level reconcile ids from legacy dossier data");
assert.equal(hydratedLegacyLocalRecoveredIssueDetail?.audit?.repairCoverage?.status, "durable", "Expected restarted local legacy-hydration coverage to restore durable repair coverage");
assert.equal(hydratedLegacyLocalRecoveredIssueDetail?.audit?.repairCoverage?.health, "healthy", "Expected restarted local legacy-hydration coverage to restore healthy repair-coverage state");
const hydratedLegacyLocalDossierArtifact = await localColdHistoryReconcileReloadEnv.artifactStore.get(hydratedLegacyLocalRecoveredIssueDetail!.evidence.dossierArtifact!.artifactId);
assert.equal(hydratedLegacyLocalDossierArtifact?.metadata?.coldHistoryRepairCount, 1, "Expected restarted local legacy-hydration coverage to restore dossier repair counts from legacy data");
assert.equal(hydratedLegacyLocalDossierArtifact?.metadata?.coldHistoryReconcileId, reconciledMissingLocalColdHistory.operation.reconcileId, "Expected restarted local legacy-hydration coverage to restore dossier reconcile ids from legacy data");
await restoreIssueReconcileDetail(localColdHistoryReconcileReloadEnv, reconciledMissingLocalColdHistory);
await clearIssueLevelRepairSummary(localColdHistoryReconcileReloadEnv, orphanRequest.id, recoveredIssueId!);
await (localColdHistoryReconcileReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const degradedLocalRepairCoverage = localColdHistoryReconcileReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(degradedLocalRepairCoverage.status, "degraded", "Expected restarted local environments to classify multi-source pending repair coverage as degraded");
assert.equal(degradedLocalRepairCoverage.degradedIssueCount, 1, "Expected restarted local environments to expose one degraded pending repair issue");
assert.equal(degradedLocalRepairCoverage.criticalIssueCount, 0, "Expected restarted local environments to expose zero critical pending repair issues once reconcile-ledger evidence remains");
assert.deepEqual([...(degradedLocalRepairCoverage.degradedSamples[0]?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected restarted local environments to expose dossier and reconcile-ledger sources on degraded repair samples");
await localColdHistoryReconcileReloadEnv.issueAuditor.runManual({
  reason: "preserve_degraded_repair_coverage"
});
const preservedDegradedLocalRepairCoverage = localColdHistoryReconcileReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(preservedDegradedLocalRepairCoverage.status, "healthy", "Expected restarted local environments to restore healthy repair coverage after degraded proactive preservation");
assert.equal(preservedDegradedLocalRepairCoverage.durableIssueCount, 1, "Expected restarted local environments to restore durable repair coverage after degraded proactive preservation");
assert.equal(preservedDegradedLocalRepairCoverage.preservation.lastDegradedIssueCount, 1, "Expected restarted local environments to record one degraded issue in the last proactive preservation run");
assert.equal(preservedDegradedLocalRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected restarted local environments to record the degraded proactive preservation policy on samples");
assert.equal(preservedDegradedLocalRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.trigger, "issue_audit_cycle", "Expected restarted local environments to record issue-audit-cycle trigger metadata on degraded proactive preservation samples");
assert.deepEqual([...(preservedDegradedLocalRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected restarted local environments to retain all preserved legacy sources on degraded proactive preservation samples");
assert.equal(preservedDegradedLocalRepairCoverage.preservation.policyCounts.degradedMultiSourceCount, 1, "Expected restarted local environments to accumulate degraded proactive preservation policy counts");
assert.equal(preservedDegradedLocalRepairCoverage.preservation.triggerCounts.issueAuditCycleCount, 2, "Expected restarted local environments to count both critical and degraded issue-audit-cycle preservations");
const preservedDegradedLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  legacyLocalHydrationEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(preservedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected restarted local environments to expose the degraded proactive preservation policy on issue detail");
assert.equal(preservedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "issue_audit_cycle", "Expected restarted local environments to expose issue-audit-cycle trigger metadata on degraded proactive preservation details");
assert.deepEqual([...(preservedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected restarted local environments to retain the degraded proactive preservation source snapshot on issue detail");
await restoreIssueReconcileDetail(localColdHistoryReconcileReloadEnv, reconciledMissingLocalColdHistory);
await clearIssueLevelRepairSummary(localColdHistoryReconcileReloadEnv, orphanRequest.id, recoveredIssueId!);
await (localColdHistoryReconcileReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const sourceLossGuardPendingLocalRepairCoverage = localColdHistoryReconcileReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(sourceLossGuardPendingLocalRepairCoverage.status, "degraded", "Expected restarted local environments to classify pending repair coverage degraded before reconcile-detail source loss");
const sourceLossGuardLocalTriggerCount = sourceLossGuardPendingLocalRepairCoverage.preservation.triggerCounts.sourceLossGuardCount;
for (let sourceLossGuardLocalIndex = 0; sourceLossGuardLocalIndex < 12; sourceLossGuardLocalIndex += 1) {
  await localColdHistoryReconcileReloadEnv.issueAuditor.reconcileColdHistory({
    taskId: orphanRequest.id,
    dryRun: true
  });
  const sourceLossGuardLocalLedger = await readGatewayIssueAuditLedger(localColdHistoryReconcileReloadEnv);
  if (!sourceLossGuardLocalLedger?.reconcileDetails?.[reconciledMissingLocalColdHistory.operation.reconcileId]) {
    break;
  }
}
const sourceLossGuardLocalLedger = await readGatewayIssueAuditLedger(localColdHistoryReconcileReloadEnv);
assert.equal(sourceLossGuardLocalLedger?.reconcileDetails?.[reconciledMissingLocalColdHistory.operation.reconcileId], undefined, "Expected restarted local environments to prune the original reconcile detail after dry-run history overflow");
const sourceLossGuardLocalRepairCoverage = localColdHistoryReconcileReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(sourceLossGuardLocalRepairCoverage.status, "healthy", "Expected restarted local environments to restore healthy repair coverage before reconcile-detail source loss lands");
assert.equal(sourceLossGuardLocalRepairCoverage.durableIssueCount, 1, "Expected restarted local environments to restore durable repair coverage through source-loss guard preservation");
assert.equal(sourceLossGuardLocalRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.trigger, "source_loss_guard", "Expected restarted local environments to record source-loss-guard trigger metadata on preservation samples");
assert((sourceLossGuardLocalRepairCoverage.preservation.triggerCounts.sourceLossGuardCount ?? 0) >= sourceLossGuardLocalTriggerCount + 1, "Expected restarted local environments to increment source-loss-guard preservation counts when reconcile details are pruned");
const sourceLossGuardLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  legacyLocalHydrationEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(sourceLossGuardLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected restarted local environments to expose source-loss-guard trigger metadata on issue detail after reconcile-detail pruning");
await clearIssueLevelRepairSummary(localColdHistoryReconcileReloadEnv, orphanRequest.id, recoveredIssueId!);
await (localColdHistoryReconcileReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const metadataPoorLocalPendingIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  legacyLocalHydrationEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(metadataPoorLocalPendingIssueDetail?.audit?.repairCoverage?.status, "backfill_pending", "Expected restarted local environments to re-enter pending repair coverage before metadata-poor dossier deletion");
assert.equal(metadataPoorLocalPendingIssueDetail?.audit?.repairCoverage?.health, "critical", "Expected restarted local environments to classify dossier-only pending repair coverage as critical before metadata-poor dossier deletion");
const metadataPoorLocalDossierArtifact = await localColdHistoryReconcileReloadEnv.artifactStore.get(
  metadataPoorLocalPendingIssueDetail!.evidence.dossierArtifact!.artifactId
);
assert(metadataPoorLocalDossierArtifact, "Expected restarted local environments to expose a dossier artifact before metadata-poor deletion");
await localColdHistoryReconcileReloadEnv.artifactStore.upsert({
  ...metadataPoorLocalDossierArtifact!,
  taskId: "",
  metadata: {},
  updatedAt: localColdHistoryReconcileReloadEnv.clock.now()
});
await removeArtifactSourceLedgerRecord(
  localColdHistoryReconcileReloadEnv,
  metadataPoorLocalPendingIssueDetail!.evidence.dossierArtifact!.artifactId
);
const deletedMetadataPoorLocalDossierArtifact = await localColdHistoryReconcileReloadEnv.artifactStore.delete(
  metadataPoorLocalPendingIssueDetail!.evidence.dossierArtifact!.artifactId
);
assert.equal(deletedMetadataPoorLocalDossierArtifact.status, "deleted", "Expected restarted local environments to delete metadata-poor dossier artifacts while exercising source-loss guard fallback");
const metadataPoorLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  localColdHistoryReconcileReloadEnv,
  legacyLocalHydrationEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(metadataPoorLocalRecoveredIssueDetail?.audit?.repairCoverage?.status, "durable", "Expected restarted local environments to preserve durable repair coverage after metadata-poor dossier deletion");
assert.equal(metadataPoorLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected restarted local environments to record source-loss-guard trigger metadata after metadata-poor dossier deletion");
assert.equal(metadataPoorLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.fallbackSource, "task_metadata_shadow", "Expected restarted local environments to record task-metadata-shadow fallback metadata after metadata-poor dossier deletion");
await localColdHistoryReconcileReloadEnv.issueAuditor.stop();
const degradedLocalPreservationReloadEnv = await createGatewayEnvironment();
await (degradedLocalPreservationReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const degradedLocalPreservationReloadEventHub = new GatewayTaskEventHub(degradedLocalPreservationReloadEnv);
const reloadedDegradedLocalRepairCoverage = degradedLocalPreservationReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(reloadedDegradedLocalRepairCoverage.status, "healthy", "Expected restarted local environments to retain healthy repair coverage after preserved legacy reconcile details are later pruned");
assert.equal(reloadedDegradedLocalRepairCoverage.durableIssueCount, 1, "Expected restarted local environments to retain durable repair coverage after preserved legacy reconcile details are later pruned");
const reloadedDegradedLocalRecoveredIssueDetail = await getGatewayIssueDetail(
  degradedLocalPreservationReloadEnv,
  degradedLocalPreservationReloadEventHub,
  recoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(reloadedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.policy, "critical_single_source_pending_repair", "Expected restarted local environments to retain critical source-loss-guard policy metadata after metadata-poor dossier deletion and reload");
assert.equal(reloadedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected restarted local environments to retain source-loss-guard trigger metadata after source loss and reload");
assert.deepEqual(reloadedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.sources, ["issue_dossier"], "Expected restarted local environments to retain dossier-only source snapshots after metadata-poor dossier deletion and reload");
assert.equal(reloadedDegradedLocalRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.fallbackSource, "task_metadata_shadow", "Expected restarted local environments to retain task-metadata-shadow fallback metadata after metadata-poor dossier deletion and reload");

const localSummary = {
  backend: "local",
  stateFile,
  restoredTaskCount: restoredWorkspaceSnapshot.summary.taskCount,
  restoredArtifactCount: restoredWorkspaceSnapshot.summary.artifactCount,
  restoredEventLogSequence: restoredAsyncEvents.latestSequence,
  recoveredTaskStatus: recoveredOrphanTask?.status,
  recoveredEventLogSequence: recoveredEventLog.latestSequence,
  retriedTaskId: retryAccepted.task.id,
  finalTaskCount: finalWorkspaceSnapshot.summary.taskCount,
  finalArtifactCount: finalWorkspaceSnapshot.summary.artifactCount
};

await recoveryController.shutdown();
await secondController.shutdown();
await firstController.shutdown();

const sqliteStateFile = `/tmp/engram-platform-state-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`;

process.env.ENGRAM_PLATFORM_STATE_BACKEND = "sqlite";
process.env.ENGRAM_PLATFORM_STATE_FILE = sqliteStateFile;
process.env.ENGRAM_PLATFORM_STATE_SQLITE_FILE = sqliteStateFile;
process.env.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT = "1";

const sqliteFirstEnv = await createGatewayEnvironment();
const sqliteFirstEventHub = new GatewayTaskEventHub(sqliteFirstEnv);
const sqliteFirstController = new GatewayTaskControlPlane(sqliteFirstEnv, {
  eventHub: sqliteFirstEventHub
});
await sqliteFirstController.initialize();

const sqliteAudit = createAudit(
  "gateway-sqlite-operator",
  "Gateway SQLite Operator",
  "req_persistent_sqlite_operator",
  sqliteFirstEnv.clock.now()
);
const sqliteCodingRequest = buildGatewayCodingTaskRequest(sqliteFirstEnv, {
  sessionId: "session_gateway_sqlite_sync",
  threadId: "thread_gateway_sqlite_sync",
  suffix: "sqlite-sync-coding",
  title: "SQLite sync coding task",
  requestAudit: sqliteAudit
});
await ensureSessionAudit(sqliteFirstEnv, sqliteCodingRequest, sqliteAudit);
await runGatewayTask(sqliteFirstEnv, sqliteCodingRequest);

const sqliteAsyncRequest = buildGatewayAnalysisTaskRequest(sqliteFirstEnv, {
  sessionId: "session_gateway_sqlite_async",
  threadId: "thread_gateway_sqlite_async",
  title: "SQLite async analysis task",
  requestAudit: sqliteAudit
});
await ensureSessionAudit(sqliteFirstEnv, sqliteAsyncRequest, sqliteAudit);
const sqliteAsyncAccepted = await sqliteFirstController.submitTask(sqliteAsyncRequest, {
  actor: sqliteAudit
});
const sqliteCompletedAsyncTask = await waitForTask(
  sqliteFirstEnv,
  sqliteAsyncAccepted.task.id,
  (task) => task.status === "completed",
  "completed async sqlite task"
);
assert.equal(sqliteCompletedAsyncTask.result?.status, "success", "Expected sqlite async task to complete successfully");
assertAsyncLifecycleMetadata(sqliteCompletedAsyncTask, {
  label: "completed async sqlite task",
  status: "completed",
  attempt: 1
});
const sqliteInitialIssues = await listGatewayIssues(sqliteFirstEnv, sqliteFirstEventHub, {}, {
  visibility: {
    scope: "all",
    admin: true
  }
});
assert.equal(sqliteInitialIssues.summary.total, 0, "Expected healthy sqlite state to expose zero issues before restart");

process.env.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT = "0";

const sqliteSecondEnv = await createGatewayEnvironment();
const sqliteSecondEventHub = new GatewayTaskEventHub(sqliteSecondEnv);
const sqliteSecondController = new GatewayTaskControlPlane(sqliteSecondEnv, {
  eventHub: sqliteSecondEventHub
});
await sqliteSecondController.initialize();
const sqliteSecondInspector = createPlatformInspector(sqliteSecondEnv.services);
const sqliteRestoredWorkspaceSnapshot = await sqliteSecondInspector.inspectWorkspace("workspace_main");
assert.equal(sqliteRestoredWorkspaceSnapshot.summary.taskCount, 2, "Expected sqlite restart to restore two persisted tasks");
assert(
  sqliteRestoredWorkspaceSnapshot.summary.artifactCount >= 6,
  "Expected sqlite restart to restore persisted artifacts"
);
const sqliteRestoredAsyncTask = await sqliteSecondEnv.sessionStore.getTask(sqliteAsyncAccepted.task.id);
assertAsyncLifecycleMetadata(sqliteRestoredAsyncTask, {
  label: "sqlite restored async",
  status: "completed",
  attempt: 1
});
const sqliteExecutionRuns = await listGatewayExecutionRuns(sqliteSecondEnv, {
  sessionId: sqliteCodingRequest.sessionId
});
assert.equal(sqliteExecutionRuns.summary.total, 1, "Expected sqlite restart to rebuild one execution run");
assert.equal(sqliteExecutionRuns.summary.liveTracked, 1, "Expected sqlite restart to preserve one persisted live execution audit capture");
const sqliteRunId = sqliteExecutionRuns.runs[0]?.runId;
assert(sqliteRunId, "Expected sqlite restart to expose the persisted execution run id");
const sqliteExecutionRunDetail = await getGatewayExecutionRunDetail(sqliteSecondEnv, sqliteRunId!);
assert(sqliteExecutionRunDetail, "Expected sqlite restart to expose execution-run detail");
assert(
  (sqliteExecutionRunDetail?.execution.live?.capturedEventCount ?? 0) > 0,
  "Expected sqlite restart to preserve persisted live execution audit summaries"
);
assert(
  sqliteExecutionRunDetail?.artifacts.some((artifact) => artifact.id === `${sqliteRunId}:execution-live-log`),
  "Expected sqlite restart to preserve the execution live audit artifact"
);
const sqliteTaskDebug = await getGatewayTaskDebugSnapshot(
  sqliteSecondEnv,
  sqliteSecondEventHub,
  sqliteCodingRequest.id,
  {
    scope: "all",
    admin: true
  }
);
assert(sqliteTaskDebug, "Expected sqlite restart to expose task debug snapshots");
assert.equal(sqliteTaskDebug?.anomalies.length, 0, "Expected healthy sqlite task debug snapshots to expose zero anomalies");
const sqliteRunDebug = await getGatewayExecutionRunDebugSnapshot(
  sqliteSecondEnv,
  sqliteSecondEventHub,
  sqliteRunId!,
  {
    scope: "all",
    admin: true
  }
);
assert(sqliteRunDebug, "Expected sqlite restart to expose execution-run debug snapshots");
assert.equal(sqliteRunDebug?.anomalies.length, 0, "Expected healthy sqlite execution-run debug snapshots to expose zero anomalies");

const sqlitePausedEnv = await createGatewayEnvironment();
const sqlitePausedEventHub = new GatewayTaskEventHub(sqlitePausedEnv);
const sqlitePausedController = new GatewayTaskControlPlane(sqlitePausedEnv, {
  autostart: false,
  workerId: "gateway_worker_sqlite_paused",
  eventHub: sqlitePausedEventHub
});
await sqlitePausedController.initialize();
const sqliteOrphanRequest = buildGatewayCodingTaskRequest(sqlitePausedEnv, {
  sessionId: "session_gateway_sqlite_orphan",
  threadId: "thread_gateway_sqlite_orphan",
  suffix: "sqlite-orphan",
  title: "SQLite orphan async task",
  control: {
    dispatchDelayMs: 500
  },
  requestAudit: sqliteAudit
});
await ensureSessionAudit(sqlitePausedEnv, sqliteOrphanRequest, sqliteAudit);
const sqliteOrphanAccepted = await sqlitePausedController.submitTask(sqliteOrphanRequest, {
  actor: sqliteAudit
});
const sqliteQueuedOrphanTask = await sqlitePausedEnv.sessionStore.getTask(sqliteOrphanAccepted.task.id);
assert.equal(sqliteQueuedOrphanTask?.status, "queued", "Expected sqlite paused controller to persist a queued orphan task");

const sqliteRecoveryEnv = await createGatewayEnvironment();
const sqliteRecoveryEventHub = new GatewayTaskEventHub(sqliteRecoveryEnv);
const sqliteRecoveryController = new GatewayTaskControlPlane(sqliteRecoveryEnv, {
  eventHub: sqliteRecoveryEventHub
});
await sqliteRecoveryController.initialize();
const sqliteRecoveredOrphanTask = await waitForTaskRecord(sqliteRecoveryEnv, sqliteOrphanRequest.id, "sqlite restart to surface the orphan task");
assert(sqliteRecoveredOrphanTask, "Expected sqlite restart to recover the orphan task");
assert.equal(sqliteRecoveredOrphanTask?.taskType, "coding", "Expected sqlite recovered orphan task to preserve taskType");
assert.equal(sqliteRecoveredOrphanTask?.routing.executionTarget, "opencode", "Expected sqlite recovered orphan task to preserve execution target");
assertAsyncLifecycleMetadata(sqliteRecoveredOrphanTask, {
  label: "sqlite recovered orphan",
  status: "failed",
  attempt: 1,
  retryable: true,
  recoveryReason: "gateway_worker_restart"
});
const sqliteRecoveredIssueRegistry = sqliteRecoveredOrphanTask?.metadata?.gatewayIssueRegistry as Record<string, unknown> | undefined;
assert(
  sqliteRecoveredIssueRegistry
  && Object.keys(sqliteRecoveredIssueRegistry).some((issueId) => issueId.includes("task_recovered_after_restart")),
  "Expected sqlite recovered orphan tasks to auto-register issue snapshots before any issue-list reads"
);
const sqliteRecoveredIssues = await listGatewayIssues(sqliteRecoveryEnv, sqliteRecoveryEventHub, {}, {
  visibility: {
    scope: "all",
    admin: true
  }
});
assert(
  sqliteRecoveredIssues.issues.some((issue) => issue.code === "task_recovered_after_restart" && issue.taskId === sqliteOrphanRequest.id),
  "Expected sqlite recovered state to expose a task_recovered_after_restart issue"
);
const sqliteRecoveredIssueId = sqliteRecoveredIssues.issues.find((issue) => issue.code === "task_recovered_after_restart" && issue.taskId === sqliteOrphanRequest.id)?.id;
assert(sqliteRecoveredIssueId, "Expected sqlite recovered state to expose an id for the recovery issue");
const sqliteRecoveryAdminAudit = createAudit(
  "gateway-sqlite-admin",
  "Gateway SQLite Admin",
  "req_persistent_sqlite_admin",
  sqliteRecoveryEnv.clock.now(),
  "admin"
);
const resolvedSqliteIssue = await triageGatewayIssue(
  sqliteRecoveryEnv,
  sqliteRecoveryEventHub,
  sqliteRecoveredIssueId!,
  {
    status: "resolved",
    note: "SQLite recovery issue resolved after restart audit."
  },
  sqliteRecoveryAdminAudit,
  {
    scope: "all",
    admin: true
  }
);
assert.equal(resolvedSqliteIssue.issue.id, sqliteRecoveredIssueId, "Expected sqlite issue triage to retain the recovery issue id");
assert.equal(resolvedSqliteIssue.issue.triage.status, "resolved", "Expected sqlite issue triage to mark the recovery issue resolved");
assert.equal(resolvedSqliteIssue.issue.triage.actorPrincipalId, "gateway-sqlite-admin", "Expected sqlite issue triage to record the acting admin");
const resolvedSqliteIssueDetail = await getGatewayIssueDetail(
  sqliteRecoveryEnv,
  sqliteRecoveryEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(resolvedSqliteIssueDetail, "Expected sqlite recovered state to expose issue dossiers after triage");
assert.equal(resolvedSqliteIssueDetail?.currentlyDetected, true, "Expected sqlite issue dossiers to report current detection");
assert.equal(resolvedSqliteIssueDetail?.issue.id, sqliteRecoveredIssueId, "Expected sqlite issue dossiers to retain the issue id");
assert.equal(resolvedSqliteIssueDetail?.issue.triage.status, "resolved", "Expected sqlite issue dossiers to expose resolved triage state");
assert(resolvedSqliteIssueDetail?.history.length === 2, "Expected sqlite issue dossiers to expose observation and triage history");
assert.equal(resolvedSqliteIssueDetail?.task.id, sqliteOrphanRequest.id, "Expected sqlite issue dossiers to retain the task id");
assert(resolvedSqliteIssueDetail?.audit?.lastAuditRunId, "Expected sqlite issue dossiers to expose latest audit provenance");
assert(resolvedSqliteIssueDetail?.audit?.lastDetectedByRunId, "Expected sqlite issue dossiers to expose detection audit provenance");
assert(resolvedSqliteIssueDetail?.audit?.firstDetected?.runId, "Expected sqlite issue dossiers to expose first-detected audit snapshots");
assert.equal(resolvedSqliteIssueDetail?.audit?.lastAudit?.runId, resolvedSqliteIssueDetail?.audit?.lastAuditRunId, "Expected sqlite issue dossiers to align latest audit snapshots with top-level provenance");
assert((resolvedSqliteIssueDetail?.audit?.trail.length ?? 0) >= 1, "Expected sqlite issue dossiers to expose compact audit trail entries");
assert((resolvedSqliteIssueDetail?.audit?.trailSummary?.totalEntries ?? 0) >= (resolvedSqliteIssueDetail?.audit?.trail.length ?? 0), "Expected sqlite issue dossier trail summaries to cover at least the visible compact trail");
assert(resolvedSqliteIssueDetail?.audit?.links.lastAuditRun, "Expected sqlite issue dossiers to expose audit-run links");
assert(resolvedSqliteIssueDetail?.audit?.links.lastAuditArtifact, "Expected sqlite issue dossiers to expose audit artifact links");
const resolvedSqliteDossierArtifactId = buildGatewayIssueDossierArtifactId(sqliteOrphanRequest.id, sqliteRecoveredIssueId!);
assert.equal(resolvedSqliteIssueDetail?.evidence.dossierArtifact?.artifactId, resolvedSqliteDossierArtifactId, "Expected sqlite issue dossiers to expose the dossier artifact id");
const resolvedSqliteDossierArtifact = await sqliteRecoveryEnv.artifactStore.get(resolvedSqliteDossierArtifactId);
assert(resolvedSqliteDossierArtifact, "Expected sqlite issue dossier artifacts to be persisted after triage");
assert.equal(resolvedSqliteDossierArtifact?.kind, "structured_output", "Expected sqlite issue dossier artifacts to use kind=structured_output");
assert.equal(resolvedSqliteDossierArtifact?.metadata?.lastAuditRunId, resolvedSqliteIssueDetail?.audit?.lastAuditRunId, "Expected sqlite issue dossier artifacts to retain latest audit provenance");
await removeArtifactSourceLedgerRecord(sqliteRecoveryEnv, resolvedSqliteDossierArtifactId);
await removeTaskArtifactSourceShadowRecord(sqliteRecoveryEnv, sqliteOrphanRequest.id, resolvedSqliteDossierArtifactId);
assert(
  resolvedSqliteIssueDetail?.actions.some((action) => action.id === "task.retry" && action.enabled),
  "Expected sqlite issue dossiers to surface retry as an enabled remediation"
);
const sqliteRecoveredTaskDebug = await getGatewayTaskDebugSnapshot(
  sqliteRecoveryEnv,
  sqliteRecoveryEventHub,
  sqliteOrphanRequest.id,
  {
    scope: "all",
    admin: true
  }
);
assert(sqliteRecoveredTaskDebug, "Expected sqlite recovered state to expose task debug snapshots");
assert(
  sqliteRecoveredTaskDebug?.anomalies.some((issue) =>
    issue.code === "task_recovered_after_restart"
    && issue.triage.status === "resolved"
    && issue.triage.actorPrincipalId === "gateway-sqlite-admin"
  ),
  "Expected sqlite recovered task debug snapshots to expose the triaged recovery anomaly"
);
assert(
  sqliteRecoveredTaskDebug?.timeline.some((event) => event.eventType === "issue_triaged"),
  "Expected sqlite recovered task timelines to persist issue triage events"
);

const sqliteTriageReloadEnv = await createGatewayEnvironment();
const sqliteTriageReloadEventHub = new GatewayTaskEventHub(sqliteTriageReloadEnv);
const sqliteTriageReloadArtifactSourceInventory = sqliteTriageReloadEnv.issueAuditor.inspect().artifactSourceInventory;
assert.equal(sqliteTriageReloadArtifactSourceInventory.status, "healthy", "Expected restarted sqlite state to self-heal artifact source inventory on startup");
const sqliteTriageReloadLedger = await readGatewayIssueAuditLedger(sqliteTriageReloadEnv);
assert(sqliteTriageReloadLedger?.artifactSources?.[resolvedSqliteDossierArtifactId], "Expected restarted sqlite state to restore artifact source ledger records on startup");
const sqliteTriageReloadTaskState = await sqliteTriageReloadEnv.sessionStore.getTask(sqliteOrphanRequest.id);
assert((sqliteTriageReloadTaskState?.metadata?.gatewayIssueArtifactSources as Record<string, unknown> | undefined)?.[resolvedSqliteDossierArtifactId], "Expected restarted sqlite state to restore task metadata shadow records on startup");
const sqliteReloadedRecoveredIssues = await listGatewayIssues(sqliteTriageReloadEnv, sqliteTriageReloadEventHub, {
  code: "task_recovered_after_restart",
  taskId: sqliteOrphanRequest.id,
  status: "resolved"
}, {
  visibility: {
    scope: "all",
    admin: true
  }
});
assert.equal(sqliteReloadedRecoveredIssues.summary.total, 1, "Expected sqlite restart to restore triaged recovery issues");
assert.equal(sqliteReloadedRecoveredIssues.issues[0]?.id, sqliteRecoveredIssueId, "Expected sqlite restart to retain the triaged issue id");
assert.equal(sqliteReloadedRecoveredIssues.issues[0]?.triage.status, "resolved", "Expected sqlite restart to retain resolved triage status");
assert.equal(sqliteReloadedRecoveredIssues.issues[0]?.triage.actorPrincipalId, "gateway-sqlite-admin", "Expected sqlite restart to retain triage audit actors");
await runIssueAuditBurst(sqliteTriageReloadEnv, sqliteOrphanRequest.id, 7, "persistent-state sqlite rollup coverage");
const sqliteReloadedIssueDetail = await waitForIssueDetail(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  (detail) => Boolean(detail.audit?.lastAuditRunId),
  "sqlite restarted issue dossier audit links"
);
assert(sqliteReloadedIssueDetail, "Expected sqlite restart to expose issue dossiers for triaged recovery issues");
assert.equal(sqliteReloadedIssueDetail?.currentlyDetected, true, "Expected sqlite reloaded issue dossiers to preserve current detection");
assert.equal(sqliteReloadedIssueDetail?.issue.triage.status, "resolved", "Expected sqlite reloaded issue dossiers to preserve triage state");
assert.equal(sqliteReloadedIssueDetail?.history.length, 2, "Expected sqlite reloaded issue dossiers to preserve issue history");
assert.equal(sqliteReloadedIssueDetail?.task.id, sqliteOrphanRequest.id, "Expected sqlite reloaded issue dossiers to retain the task id");
assert(sqliteReloadedIssueDetail?.audit?.lastAuditRunId, "Expected sqlite reloaded issue dossiers to preserve latest audit provenance");
assert(sqliteReloadedIssueDetail?.audit?.lastDetectedByRunId, "Expected sqlite reloaded issue dossiers to preserve detection audit provenance");
assert(sqliteReloadedIssueDetail?.audit?.firstDetected?.runId, "Expected sqlite reloaded issue dossiers to preserve first-detected audit snapshots");
assert((sqliteReloadedIssueDetail?.audit?.trail.length ?? 0) >= 1, "Expected sqlite reloaded issue dossiers to preserve compact audit trail entries");
assert((sqliteReloadedIssueDetail?.audit?.trailSummary?.totalEntries ?? 0) >= (sqliteReloadedIssueDetail?.audit?.trail.length ?? 0), "Expected sqlite reloaded issue dossier trail summaries to cover at least the visible compact trail");
assert((sqliteReloadedIssueDetail?.audit?.rollupSummary?.totalEntries ?? 0) >= 1, "Expected sqlite reloaded issue dossiers to preserve compact audit trail rollup summaries after additional audits");
assert((sqliteReloadedIssueDetail?.audit?.rollupHistorySummary?.totalEntries ?? 0) >= 1, "Expected sqlite reloaded issue dossiers to preserve compacted rollup history summaries after additional audits");
assert((sqliteReloadedIssueDetail?.audit?.rollupHistoryCompactedSummary?.totalEntries ?? 0) >= 1, "Expected sqlite reloaded issue dossiers to preserve aggregate history beyond retained rollup-history segments");
assert.equal(sqliteReloadedIssueDetail?.audit?.rollupSummary?.totalEntries, sqliteReloadedIssueDetail?.audit?.trailSummary?.droppedEntries, "Expected sqlite reloaded issue dossier rollup summaries to mirror dropped trail counts");
const sqliteRecoveredTrailRollups = await getGatewayIssueAuditTrailRollups(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(sqliteRecoveredTrailRollups, "Expected sqlite restart to expose audit-trail rollup queries for recovered issues");
assert((sqliteRecoveredTrailRollups?.page.returned ?? 0) >= 1, "Expected sqlite restart audit-trail rollup queries to return compacted history buckets");
assert.equal(sqliteRecoveredTrailRollups?.page.total, 1, "Expected sqlite restart audit-trail rollup queries to retain only the configured visible rollup bucket window");
assert.equal(sqliteRecoveredTrailRollups?.summary?.totalEntries, sqliteRecoveredTrailRollups?.trailSummary?.droppedEntries, "Expected sqlite restart audit-trail rollup summaries to mirror dropped trail counts");
assert((sqliteRecoveredTrailRollups?.historySummary?.totalEntries ?? 0) >= 1, "Expected sqlite restart audit-trail rollup queries to preserve further-compacted rollup history");
assert((sqliteRecoveredTrailRollups?.compactedSummary?.totalEntries ?? 0) >= 1, "Expected sqlite restart audit-trail rollup queries to preserve aggregate history beyond retained rollup-history segments");
const sqliteRecoveredTrailRollupHistory = await getGatewayIssueAuditTrailRollupHistory(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(sqliteRecoveredTrailRollupHistory, "Expected sqlite restart to expose audit-trail rollup-history queries for recovered issues");
assert.equal(sqliteRecoveredTrailRollupHistory?.page.total, 2, "Expected sqlite restart audit-trail rollup-history queries to retain the configured visible history segment window");
assert((sqliteRecoveredTrailRollupHistory?.compactedSummary?.totalEntries ?? 0) >= 1, "Expected sqlite restart audit-trail rollup-history queries to preserve aggregate history beyond retained history segments");
const sqliteRecoveredTrailRollupColdHistory = await getGatewayIssueAuditTrailRollupColdHistory(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    limit: 10
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert(sqliteRecoveredTrailRollupColdHistory, "Expected sqlite restart to expose audit-trail cold-history queries for recovered issues");
assert((sqliteRecoveredTrailRollupColdHistory?.page.returned ?? 0) >= 1, "Expected sqlite restart audit-trail cold-history queries to preserve archived cold-history buckets");
assert.equal(sqliteRecoveredTrailRollupColdHistory?.summary?.totalEntries, sqliteReloadedIssueDetail?.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected sqlite restart audit-trail cold-history summaries to align with compacted history totals");
assert(sqliteRecoveredTrailRollupColdHistory?.artifact?.artifactId, "Expected sqlite restart audit-trail cold-history queries to expose archive artifact metadata");
assert.equal(sqliteRecoveredTrailRollupColdHistory?.archive?.summary?.totalEntries, sqliteRecoveredTrailRollupColdHistory?.summary?.totalEntries, "Expected sqlite restart cold-history archive views to reuse the top-level summary");
assert.equal(sqliteRecoveredTrailRollupColdHistory?.archive?.artifact?.artifactId, sqliteRecoveredTrailRollupColdHistory?.artifact?.artifactId, "Expected sqlite restart cold-history archive views to reuse artifact metadata");
assert.equal(sqliteRecoveredTrailRollupColdHistory?.archive?.links.query, sqliteReloadedIssueDetail?.links.auditTrailRollupColdHistory, "Expected sqlite restart cold-history archive views to retain the query link");
assert.equal(sqliteRecoveredTrailRollupColdHistory?.archive?.links.artifact, sqliteReloadedIssueDetail?.links.auditTrailRollupColdHistoryArtifact, "Expected sqlite restart cold-history archive views to retain the artifact link");
const sqliteColdHistoryArtifact = await sqliteTriageReloadEnv.artifactStore.get(sqliteRecoveredTrailRollupColdHistory!.artifact!.artifactId);
assert(sqliteColdHistoryArtifact, "Expected sqlite restart to retain persisted cold-history artifacts");
assert.equal(sqliteColdHistoryArtifact?.metadata?.gatewayIssueAuditColdHistory, true, "Expected sqlite restart cold-history artifacts to be explicitly marked");
assert.equal(sqliteColdHistoryArtifact?.metadata?.segmentCount, sqliteRecoveredTrailRollupColdHistory?.summary?.totalRollups, "Expected sqlite restart cold-history artifacts to retain archived segment counts");
assert.equal(sqliteColdHistoryArtifact?.metadata?.totalEntries, sqliteRecoveredTrailRollupColdHistory?.summary?.totalEntries, "Expected sqlite restart cold-history artifacts to retain archived entry counts");
assert.equal(sqliteColdHistoryArtifact?.metadata?.visibleRollupLimit, 1, "Expected sqlite restart cold-history artifacts to retain the visible rollup limit");
assert.equal(sqliteColdHistoryArtifact?.metadata?.visibleHistoryLimit, 2, "Expected sqlite restart cold-history artifacts to retain the visible history limit");
const sqliteRecoveredTrailRollupColdHistoryPage1 = await getGatewayIssueAuditTrailRollupColdHistory(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    limit: 1
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert((sqliteRecoveredTrailRollupColdHistoryPage1?.page.total ?? 0) >= 2, "Expected sqlite restart cold-history pagination to span multiple archived segments");
assert.equal(sqliteRecoveredTrailRollupColdHistoryPage1?.page.offset, 0, "Expected sqlite restart cold-history pagination to expose a starting offset");
assert(sqliteRecoveredTrailRollupColdHistoryPage1?.page.nextCursor, "Expected sqlite restart cold-history pagination to expose nextCursor for additional archived segments");
const sqliteRecoveredTrailRollupColdHistoryPage2 = await getGatewayIssueAuditTrailRollupColdHistory(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    limit: 1,
    ...(sqliteRecoveredTrailRollupColdHistoryPage1?.page.nextCursor
      ? { cursor: sqliteRecoveredTrailRollupColdHistoryPage1.page.nextCursor }
      : {})
  },
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(sqliteRecoveredTrailRollupColdHistoryPage2?.page.offset, 1, "Expected sqlite restart cold-history pagination to advance the offset");
assert(sqliteRecoveredTrailRollupColdHistoryPage2?.page.previousCursor, "Expected sqlite restart cold-history pagination to expose previousCursor on later pages");
const deletedSqliteColdHistoryArtifact = await sqliteTriageReloadEnv.artifactStore.delete(sqliteRecoveredTrailRollupColdHistory!.artifact!.artifactId);
assert.equal(deletedSqliteColdHistoryArtifact.status, "deleted", "Expected sqlite restart coverage to delete the cold-history artifact before rebuild");
const reconciledMissingSqliteColdHistory = await sqliteTriageReloadEnv.issueAuditor.reconcileColdHistory({
  taskId: sqliteOrphanRequest.id
});
assert.equal(reconciledMissingSqliteColdHistory.result.rebuiltIssueArtifacts, 1, "Expected sqlite cold-history reconcile to rebuild the missing issue artifact");
assert.equal(reconciledMissingSqliteColdHistory.result.deletedOrphanArtifacts, 0, "Expected sqlite cold-history reconcile to avoid orphan deletions when only the issue artifact is missing");
const rebuiltSqliteRecoveredIssueDetail = await getGatewayIssueDetail(
  sqliteTriageReloadEnv,
  sqliteTriageReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(rebuiltSqliteRecoveredIssueDetail?.audit?.coldHistory?.artifact?.reconcile?.reconcileId, reconciledMissingSqliteColdHistory.operation.reconcileId, "Expected sqlite rebuilt issue detail to expose cold-history reconcile provenance");
assert.equal(rebuiltSqliteRecoveredIssueDetail?.audit?.repair?.count, 1, "Expected sqlite rebuilt issue detail to expose issue-level repair counts");
assert.equal(rebuiltSqliteRecoveredIssueDetail?.audit?.repair?.applyCount, 1, "Expected sqlite rebuilt issue detail to expose issue-level apply repair counts");
assert.equal(rebuiltSqliteRecoveredIssueDetail?.audit?.repair?.dryRunCount, 0, "Expected sqlite rebuilt issue detail to expose zero issue-level dry-run repair counts");
assert.equal(rebuiltSqliteRecoveredIssueDetail?.audit?.repair?.lastReconcileId, reconciledMissingSqliteColdHistory.operation.reconcileId, "Expected sqlite rebuilt issue detail to expose issue-level reconcile ids");
assert.equal(rebuiltSqliteRecoveredIssueDetail?.audit?.repair?.lastReconcileArtifactId, reconciledMissingSqliteColdHistory.operation.artifactId, "Expected sqlite rebuilt issue detail to expose issue-level reconcile artifact ids");
const sqliteRepairReloadEnv = await createGatewayEnvironment();
const sqliteRepairReloadEventHub = new GatewayTaskEventHub(sqliteRepairReloadEnv);
const reloadedSqliteRepairIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  sqliteRepairReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(reloadedSqliteRepairIssueDetail?.audit?.repair?.count, 1, "Expected restarted sqlite environments to recover issue-level repair counts");
assert.equal(reloadedSqliteRepairIssueDetail?.audit?.repair?.lastReconcileId, reconciledMissingSqliteColdHistory.operation.reconcileId, "Expected restarted sqlite environments to recover issue-level repair reconcile ids");
const deletedReloadedSqliteColdHistoryArtifact = await sqliteRepairReloadEnv.artifactStore.delete(reloadedSqliteRepairIssueDetail!.audit!.coldHistory!.artifact!.artifactId);
assert.equal(deletedReloadedSqliteColdHistoryArtifact.status, "deleted", "Expected restarted sqlite environments to allow rebuilt cold-history artifacts to be pruned again");
const postPruneReloadedSqliteRepairIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  sqliteRepairReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(postPruneReloadedSqliteRepairIssueDetail?.audit?.coldHistory, undefined, "Expected restarted sqlite environments to drop cold-history archive views after pruning rebuilt artifacts again");
assert.equal(postPruneReloadedSqliteRepairIssueDetail?.audit?.repair?.count, 1, "Expected restarted sqlite environments to retain issue-level repair counts after pruning rebuilt artifacts again");
assert.equal(postPruneReloadedSqliteRepairIssueDetail?.audit?.repair?.lastReconcileArtifactId, reconciledMissingSqliteColdHistory.operation.artifactId, "Expected restarted sqlite environments to retain issue-level reconcile artifact ids after pruning rebuilt artifacts again");
const sqliteIssueAuditLedger = await readGatewayIssueAuditLedger(sqliteTriageReloadEnv);
assert(sqliteIssueAuditLedger, "Expected sqlite restart to restore the persisted issue-audit ledger");
assert((sqliteIssueAuditLedger?.summary.runCount ?? 0) >= 1, "Expected sqlite restart to retain issue-audit run counts");
assert((sqliteIssueAuditLedger?.recentRuns.length ?? 0) >= 1, "Expected sqlite restart to retain recent issue-audit runs");
assert((sqliteIssueAuditLedger?.summary.coldHistory.issueCount ?? 0) >= 1, "Expected sqlite restart to retain cold-history issue counts in the issue-audit ledger");
assert((sqliteIssueAuditLedger?.summary.coldHistory.artifactCount ?? 0) >= 1, "Expected sqlite restart to retain cold-history artifact counts in the issue-audit ledger");
assert((sqliteIssueAuditLedger?.summary.coldHistory.archivedSegmentCount ?? 0) >= 1, "Expected sqlite restart to retain cold-history archived segment totals in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.coldHistory.missingArtifactCount, 0, "Expected sqlite restart to retain zero missing cold-history artifacts in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.coldHistory.mismatchedArtifactCount, 0, "Expected sqlite restart to retain zero mismatched cold-history artifacts in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.coldHistory.status, "healthy", "Expected sqlite restart to retain healthy cold-history coverage in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.coldHistory.sampleIssues.length, 0, "Expected sqlite restart to retain zero sampled cold-history issue anomalies in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.coldHistory.sampleArtifacts.length, 0, "Expected sqlite restart to retain zero sampled orphan cold-history artifacts in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairSummary.issueCount, 1, "Expected sqlite restart to retain repaired issue counts in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairSummary.repairCount, 1, "Expected sqlite restart to retain repair totals in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairSummary.lastIssueId, sqliteRecoveredIssueId, "Expected sqlite restart to retain the repaired issue id in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairSummary.lastReconcileId, reconciledMissingSqliteColdHistory.operation.reconcileId, "Expected sqlite restart to retain the latest repair reconcile id in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairCoverage.durableIssueCount, 1, "Expected sqlite restart to retain durable repair coverage counts in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairCoverage.backfillPendingIssueCount, 0, "Expected sqlite restart to retain zero pending repair backfills in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairCoverage.status, "healthy", "Expected sqlite restart to retain healthy repair-coverage state in the issue-audit ledger");
assert.equal(sqliteIssueAuditLedger?.summary.repairCoverage.sampleLimit, 5, "Expected sqlite restart to retain the repair-coverage sample cap in the issue-audit ledger");
const sqliteIssueAuditRunId = sqliteIssueAuditLedger?.recentRuns[0]?.runId;
assert(sqliteIssueAuditRunId, "Expected sqlite restart to retain a recent issue-audit run id");
const sqliteIssueAuditRunDetail = await getGatewayIssueAuditRunDetail(
  sqliteTriageReloadEnv,
  sqliteIssueAuditRunId!,
  {
    scope: "all",
    admin: true
  }
);
assert(sqliteIssueAuditRunDetail, "Expected sqlite restart to restore persisted issue-audit run detail");
assert.equal(sqliteIssueAuditRunDetail?.run.runId, sqliteIssueAuditRunId, "Expected sqlite restart to retain the issue-audit run id in detail views");
assert((sqliteIssueAuditRunDetail?.run.scannedTaskCount ?? 0) >= 1, "Expected sqlite restart to retain scanned-task counts in issue-audit run detail");
assert((sqliteIssueAuditRunDetail?.run.coldHistory.archivedSegmentCount ?? 0) >= 1, "Expected sqlite restart issue-audit run detail to expose cold-history archived segment deltas");
assert.equal(sqliteIssueAuditRunDetail?.run.coldHistory.links.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected sqlite restart issue-audit run detail to expose a cold-history integrity link");
assert((sqliteIssueAuditRunDetail?.tasks.length ?? 0) >= 1, "Expected sqlite restart to retain scanned task records in issue-audit run detail");
assert.equal(sqliteIssueAuditRunDetail?.tasks[0]?.coldHistory.links.integrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(sqliteOrphanRequest.id)}`, "Expected sqlite restart issue-audit task records to expose task-scoped cold-history integrity links");
assert(sqliteIssueAuditRunDetail?.artifact?.artifactId, "Expected sqlite restart issue-audit run detail to expose a dossier artifact id");
const sqliteIssueAuditArtifact = await sqliteTriageReloadEnv.artifactStore.get(sqliteIssueAuditRunDetail!.artifact!.artifactId);
assert(sqliteIssueAuditArtifact, "Expected sqlite restart to retain persisted issue-audit run dossier artifacts");
assert(sqliteIssueAuditRunDetail?.run.artifactRetentionState === "retained" || sqliteIssueAuditRunDetail?.run.artifactRetentionState === "archived", "Expected sqlite restart issue-audit run detail to expose artifact retention state");
assert(sqliteIssueAuditArtifact?.metadata?.retentionState === sqliteIssueAuditRunDetail?.run.artifactRetentionState, "Expected sqlite issue-audit run dossier artifacts to align with run retention state");
const sqliteIssueAuditArtifacts = (await sqliteTriageReloadEnv.artifactStore.listBySession("session_gateway_issue_audit"))
  .filter((artifact) => artifact.metadata?.gatewayIssueAuditRunDossier === true);
assert(sqliteIssueAuditArtifacts.length <= 2, "Expected sqlite restart to physically prune issue-audit dossier artifacts beyond the configured history window");
const sqliteArchivedIssueAuditRunId = sqliteIssueAuditLedger?.recentRuns[1]?.runId;
if (sqliteArchivedIssueAuditRunId) {
  const sqliteArchivedIssueAuditRunDetail = await getGatewayIssueAuditRunDetail(
    sqliteTriageReloadEnv,
    sqliteArchivedIssueAuditRunId,
    {
      scope: "all",
      admin: true
    }
  );
  assert(sqliteArchivedIssueAuditRunDetail, "Expected sqlite restart to expose older issue-audit runs");
  assert.equal(sqliteArchivedIssueAuditRunDetail?.run.artifactRetentionState, "archived", "Expected sqlite restart to mark older issue-audit runs archived under retention=1");
}
if (sqliteReloadedIssueDetail?.audit?.firstDetected?.artifactRetentionState === "pruned") {
  assert.equal(sqliteReloadedIssueDetail.audit.firstDetected.links.run, undefined, "Expected sqlite reloaded issue dossiers to drop links for pruned first-detected audit snapshots");
}
await writeGatewayIssueAuditLedger(sqliteTriageReloadEnv, {
  version: 1,
  summary: sqliteIssueAuditLedger!.summary,
  recentRuns: sqliteIssueAuditLedger!.recentRuns.filter((run) => run.runId !== sqliteIssueAuditRunId),
  runDetails: Object.fromEntries(
    Object.entries(sqliteIssueAuditLedger!.runDetails ?? {}).filter(([runId]) => runId !== sqliteIssueAuditRunId)
  )
});
const sqliteFallbackIssueAuditRunDetail = await getGatewayIssueAuditRunDetail(
  sqliteTriageReloadEnv,
  sqliteIssueAuditRunId!,
  {
    scope: "all",
    admin: true
  }
);
assert(sqliteFallbackIssueAuditRunDetail, "Expected sqlite restart to reconstruct issue-audit run detail from the persisted artifact when ledger detail is absent");
assert.equal(sqliteFallbackIssueAuditRunDetail?.run.runId, sqliteIssueAuditRunId, "Expected sqlite fallback issue-audit run detail to retain the run id");
assert.equal(sqliteFallbackIssueAuditRunDetail?.artifact?.artifactId, sqliteIssueAuditRunDetail?.artifact?.artifactId, "Expected sqlite fallback issue-audit run detail to reuse the persisted dossier artifact");
assert.equal(sqliteReloadedIssueDetail?.evidence.dossierArtifact?.artifactId, resolvedSqliteDossierArtifactId, "Expected sqlite reloaded issue dossiers to retain the dossier artifact id");
const sqliteReloadedDossierArtifact = await sqliteTriageReloadEnv.artifactStore.get(resolvedSqliteDossierArtifactId);
assert(sqliteReloadedDossierArtifact, "Expected sqlite restart to retain persisted dossier artifacts");
await clearIssueLevelRepairSummary(sqliteRepairReloadEnv, sqliteOrphanRequest.id, sqliteRecoveredIssueId!, {
  dropReconcileDetails: true
});
const legacySqliteHydrationEventHub = new GatewayTaskEventHub(sqliteRepairReloadEnv);
await (sqliteRepairReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const pendingSqliteRepairCoverage = sqliteRepairReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(pendingSqliteRepairCoverage.durableIssueCount, 0, "Expected restarted sqlite environments to clear durable repair coverage while legacy backfill is pending");
assert.equal(pendingSqliteRepairCoverage.backfillPendingIssueCount, 1, "Expected restarted sqlite environments to expose one pending repair backfill");
assert.equal(pendingSqliteRepairCoverage.status, "critical", "Expected restarted sqlite environments to escalate single-source pending repair coverage to critical");
assert.equal(pendingSqliteRepairCoverage.criticalIssueCount, 1, "Expected restarted sqlite environments to expose one critical pending repair issue");
assert.equal(pendingSqliteRepairCoverage.backfillPendingSamples[0]?.issueId, sqliteRecoveredIssueId, "Expected restarted sqlite environments to expose the pending repair sample issue id");
assert.deepEqual(pendingSqliteRepairCoverage.backfillPendingSamples[0]?.sources, ["issue_dossier"], "Expected restarted sqlite environments to expose dossier-backed pending repair sources");
assert.equal(pendingSqliteRepairCoverage.criticalSamples[0]?.health, "critical", "Expected restarted sqlite environments to expose critical health on pending repair samples");
await sqliteRepairReloadEnv.issueAuditor.runManual({
  reason: "preserve_critical_repair_coverage"
});
const preservedSqliteRepairCoverage = sqliteRepairReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(preservedSqliteRepairCoverage.status, "healthy", "Expected restarted sqlite environments to restore healthy repair coverage after automatic critical preservation");
assert.equal(preservedSqliteRepairCoverage.durableIssueCount, 1, "Expected restarted sqlite environments to restore durable repair coverage after automatic critical preservation");
assert.equal(preservedSqliteRepairCoverage.preservation.lastCriticalIssueCount, 1, "Expected restarted sqlite environments to record one critical issue in the last automatic preservation run");
assert.equal(preservedSqliteRepairCoverage.preservation.lastHydratedIssueCount, 1, "Expected restarted sqlite environments to record one hydrated issue in the last automatic preservation run");
assert.equal(preservedSqliteRepairCoverage.preservation.lastHydratedSamples[0]?.issueId, sqliteRecoveredIssueId, "Expected restarted sqlite environments to record the preserved issue id");
assert.deepEqual(preservedSqliteRepairCoverage.preservation.lastHydratedSamples[0]?.sources, ["issue_dossier"], "Expected restarted sqlite environments to record dossier-backed preservation inputs");
assert.equal(preservedSqliteRepairCoverage.preservation.sourceCounts.issueDossierCount, 1, "Expected restarted sqlite environments to accumulate dossier-backed automatic preservation counts");
const preservedSqliteRepairLedger = await readGatewayIssueAuditLedger(sqliteRepairReloadEnv);
assert.equal(preservedSqliteRepairLedger?.summary.repairCoverage.preservation.lastHydratedIssueCount, 1, "Expected restarted sqlite environments to persist automatic repair preservation hydration counts");
assert.equal(preservedSqliteRepairLedger?.summary.repairCoverage.preservation.sourceCounts.issueDossierCount, 1, "Expected restarted sqlite environments to persist dossier-backed automatic preservation counts");
const hydratedLegacySqliteRecoveredIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  legacySqliteHydrationEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(hydratedLegacySqliteRecoveredIssueDetail?.audit?.repair?.count, 1, "Expected restarted sqlite legacy-hydration coverage to restore issue-level repair counts from legacy dossier data");
assert.equal(hydratedLegacySqliteRecoveredIssueDetail?.audit?.repair?.lastReconcileId, reconciledMissingSqliteColdHistory.operation.reconcileId, "Expected restarted sqlite legacy-hydration coverage to restore issue-level reconcile ids from legacy dossier data");
assert.equal(hydratedLegacySqliteRecoveredIssueDetail?.audit?.repairCoverage?.status, "durable", "Expected restarted sqlite legacy-hydration coverage to restore durable repair coverage");
assert.equal(hydratedLegacySqliteRecoveredIssueDetail?.audit?.repairCoverage?.health, "healthy", "Expected restarted sqlite legacy-hydration coverage to restore healthy repair-coverage state");
const hydratedLegacySqliteDossierArtifact = await sqliteRepairReloadEnv.artifactStore.get(hydratedLegacySqliteRecoveredIssueDetail!.evidence.dossierArtifact!.artifactId);
assert.equal(hydratedLegacySqliteDossierArtifact?.metadata?.coldHistoryRepairCount, 1, "Expected restarted sqlite legacy-hydration coverage to restore dossier repair counts from legacy data");
assert.equal(hydratedLegacySqliteDossierArtifact?.metadata?.coldHistoryReconcileId, reconciledMissingSqliteColdHistory.operation.reconcileId, "Expected restarted sqlite legacy-hydration coverage to restore dossier reconcile ids from legacy data");
await restoreIssueReconcileDetail(sqliteRepairReloadEnv, reconciledMissingSqliteColdHistory);
await clearIssueLevelRepairSummary(sqliteRepairReloadEnv, sqliteOrphanRequest.id, sqliteRecoveredIssueId!);
await (sqliteRepairReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const degradedSqliteRepairCoverage = sqliteRepairReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(degradedSqliteRepairCoverage.status, "degraded", "Expected restarted sqlite environments to classify multi-source pending repair coverage as degraded");
assert.equal(degradedSqliteRepairCoverage.degradedIssueCount, 1, "Expected restarted sqlite environments to expose one degraded pending repair issue");
assert.equal(degradedSqliteRepairCoverage.criticalIssueCount, 0, "Expected restarted sqlite environments to expose zero critical pending repair issues once reconcile-ledger evidence remains");
assert.deepEqual([...(degradedSqliteRepairCoverage.degradedSamples[0]?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected restarted sqlite environments to expose dossier and reconcile-ledger sources on degraded repair samples");
await sqliteRepairReloadEnv.issueAuditor.runManual({
  reason: "preserve_degraded_repair_coverage"
});
const preservedDegradedSqliteRepairCoverage = sqliteRepairReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(preservedDegradedSqliteRepairCoverage.status, "healthy", "Expected restarted sqlite environments to restore healthy repair coverage after degraded proactive preservation");
assert.equal(preservedDegradedSqliteRepairCoverage.durableIssueCount, 1, "Expected restarted sqlite environments to restore durable repair coverage after degraded proactive preservation");
assert.equal(preservedDegradedSqliteRepairCoverage.preservation.lastDegradedIssueCount, 1, "Expected restarted sqlite environments to record one degraded issue in the last proactive preservation run");
assert.equal(preservedDegradedSqliteRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected restarted sqlite environments to record the degraded proactive preservation policy on samples");
assert.equal(preservedDegradedSqliteRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.trigger, "issue_audit_cycle", "Expected restarted sqlite environments to record issue-audit-cycle trigger metadata on degraded proactive preservation samples");
assert.deepEqual([...(preservedDegradedSqliteRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected restarted sqlite environments to retain all preserved legacy sources on degraded proactive preservation samples");
assert.equal(preservedDegradedSqliteRepairCoverage.preservation.policyCounts.degradedMultiSourceCount, 1, "Expected restarted sqlite environments to accumulate degraded proactive preservation policy counts");
assert.equal(preservedDegradedSqliteRepairCoverage.preservation.triggerCounts.issueAuditCycleCount, 2, "Expected restarted sqlite environments to count both critical and degraded issue-audit-cycle preservations");
const preservedDegradedSqliteRecoveredIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  legacySqliteHydrationEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(preservedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected restarted sqlite environments to expose the degraded proactive preservation policy on issue detail");
assert.equal(preservedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "issue_audit_cycle", "Expected restarted sqlite environments to expose issue-audit-cycle trigger metadata on degraded proactive preservation details");
assert.deepEqual([...(preservedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected restarted sqlite environments to retain the degraded proactive preservation source snapshot on issue detail");
await restoreIssueReconcileDetail(sqliteRepairReloadEnv, reconciledMissingSqliteColdHistory);
await clearIssueLevelRepairSummary(sqliteRepairReloadEnv, sqliteOrphanRequest.id, sqliteRecoveredIssueId!);
await (sqliteRepairReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const sourceLossGuardPendingSqliteRepairCoverage = sqliteRepairReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(sourceLossGuardPendingSqliteRepairCoverage.status, "degraded", "Expected restarted sqlite environments to classify pending repair coverage degraded before reconcile-detail source loss");
const sourceLossGuardSqliteTriggerCount = sourceLossGuardPendingSqliteRepairCoverage.preservation.triggerCounts.sourceLossGuardCount;
for (let sourceLossGuardSqliteIndex = 0; sourceLossGuardSqliteIndex < 12; sourceLossGuardSqliteIndex += 1) {
  await sqliteRepairReloadEnv.issueAuditor.reconcileColdHistory({
    taskId: sqliteOrphanRequest.id,
    dryRun: true
  });
  const sourceLossGuardSqliteLedger = await readGatewayIssueAuditLedger(sqliteRepairReloadEnv);
  if (!sourceLossGuardSqliteLedger?.reconcileDetails?.[reconciledMissingSqliteColdHistory.operation.reconcileId]) {
    break;
  }
}
const sourceLossGuardSqliteLedger = await readGatewayIssueAuditLedger(sqliteRepairReloadEnv);
assert.equal(sourceLossGuardSqliteLedger?.reconcileDetails?.[reconciledMissingSqliteColdHistory.operation.reconcileId], undefined, "Expected restarted sqlite environments to prune the original reconcile detail after dry-run history overflow");
const sourceLossGuardSqliteRepairCoverage = sqliteRepairReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(sourceLossGuardSqliteRepairCoverage.status, "healthy", "Expected restarted sqlite environments to restore healthy repair coverage before reconcile-detail source loss lands");
assert.equal(sourceLossGuardSqliteRepairCoverage.durableIssueCount, 1, "Expected restarted sqlite environments to restore durable repair coverage through source-loss guard preservation");
assert.equal(sourceLossGuardSqliteRepairCoverage.preservation.lastHydratedSamples[0]?.preservation?.trigger, "source_loss_guard", "Expected restarted sqlite environments to record source-loss-guard trigger metadata on preservation samples");
assert((sourceLossGuardSqliteRepairCoverage.preservation.triggerCounts.sourceLossGuardCount ?? 0) >= sourceLossGuardSqliteTriggerCount + 1, "Expected restarted sqlite environments to increment source-loss-guard preservation counts when reconcile details are pruned");
const sourceLossGuardSqliteRecoveredIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  legacySqliteHydrationEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(sourceLossGuardSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected restarted sqlite environments to expose source-loss-guard trigger metadata on issue detail after reconcile-detail pruning");
await clearIssueLevelRepairSummary(sqliteRepairReloadEnv, sqliteOrphanRequest.id, sqliteRecoveredIssueId!);
await (sqliteRepairReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const metadataPoorSqlitePendingIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  legacySqliteHydrationEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(metadataPoorSqlitePendingIssueDetail?.audit?.repairCoverage?.status, "backfill_pending", "Expected restarted sqlite environments to re-enter pending repair coverage before metadata-poor dossier deletion");
assert.equal(metadataPoorSqlitePendingIssueDetail?.audit?.repairCoverage?.health, "critical", "Expected restarted sqlite environments to classify dossier-only pending repair coverage as critical before metadata-poor dossier deletion");
const metadataPoorSqliteDossierArtifact = await sqliteRepairReloadEnv.artifactStore.get(
  metadataPoorSqlitePendingIssueDetail!.evidence.dossierArtifact!.artifactId
);
assert(metadataPoorSqliteDossierArtifact, "Expected restarted sqlite environments to expose a dossier artifact before metadata-poor deletion");
await sqliteRepairReloadEnv.artifactStore.upsert({
  ...metadataPoorSqliteDossierArtifact!,
  taskId: "",
  metadata: {},
  updatedAt: sqliteRepairReloadEnv.clock.now()
});
await removeArtifactSourceLedgerRecord(
  sqliteRepairReloadEnv,
  metadataPoorSqlitePendingIssueDetail!.evidence.dossierArtifact!.artifactId
);
const deletedMetadataPoorSqliteDossierArtifact = await sqliteRepairReloadEnv.artifactStore.delete(
  metadataPoorSqlitePendingIssueDetail!.evidence.dossierArtifact!.artifactId
);
assert.equal(deletedMetadataPoorSqliteDossierArtifact.status, "deleted", "Expected restarted sqlite environments to delete metadata-poor dossier artifacts while exercising source-loss guard fallback");
const metadataPoorSqliteRecoveredIssueDetail = await getGatewayIssueDetail(
  sqliteRepairReloadEnv,
  legacySqliteHydrationEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(metadataPoorSqliteRecoveredIssueDetail?.audit?.repairCoverage?.status, "durable", "Expected restarted sqlite environments to preserve durable repair coverage after metadata-poor dossier deletion");
assert.equal(metadataPoorSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected restarted sqlite environments to record source-loss-guard trigger metadata after metadata-poor dossier deletion");
assert.equal(metadataPoorSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.fallbackSource, "task_metadata_shadow", "Expected restarted sqlite environments to record task-metadata-shadow fallback metadata after metadata-poor dossier deletion");
await sqliteRepairReloadEnv.issueAuditor.stop();
const degradedSqlitePreservationReloadEnv = await createGatewayEnvironment();
await (degradedSqlitePreservationReloadEnv.issueAuditor as unknown as {
  refreshSummaryCounts: () => Promise<void>;
}).refreshSummaryCounts();
const degradedSqlitePreservationReloadEventHub = new GatewayTaskEventHub(degradedSqlitePreservationReloadEnv);
const reloadedDegradedSqliteRepairCoverage = degradedSqlitePreservationReloadEnv.issueAuditor.inspect().repairCoverage;
assert.equal(reloadedDegradedSqliteRepairCoverage.status, "healthy", "Expected restarted sqlite environments to retain healthy repair coverage after preserved legacy reconcile details are later pruned");
assert.equal(reloadedDegradedSqliteRepairCoverage.durableIssueCount, 1, "Expected restarted sqlite environments to retain durable repair coverage after preserved legacy reconcile details are later pruned");
const reloadedDegradedSqliteRecoveredIssueDetail = await getGatewayIssueDetail(
  degradedSqlitePreservationReloadEnv,
  degradedSqlitePreservationReloadEventHub,
  sqliteRecoveredIssueId!,
  {
    visibility: {
      scope: "all",
      admin: true
    }
  }
);
assert.equal(reloadedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.policy, "critical_single_source_pending_repair", "Expected restarted sqlite environments to retain critical source-loss-guard policy metadata after metadata-poor dossier deletion and reload");
assert.equal(reloadedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected restarted sqlite environments to retain source-loss-guard trigger metadata after source loss and reload");
assert.deepEqual(reloadedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.sources, ["issue_dossier"], "Expected restarted sqlite environments to retain dossier-only source snapshots after metadata-poor dossier deletion and reload");
assert.equal(reloadedDegradedSqliteRecoveredIssueDetail?.audit?.repairCoverage?.preservation?.fallbackSource, "task_metadata_shadow", "Expected restarted sqlite environments to retain task-metadata-shadow fallback metadata after metadata-poor dossier deletion and reload");

const sqliteSummary = {
  backend: "sqlite",
  stateFile: sqliteStateFile,
  restoredTaskCount: sqliteRestoredWorkspaceSnapshot.summary.taskCount,
  restoredArtifactCount: sqliteRestoredWorkspaceSnapshot.summary.artifactCount,
  restoredRunId: sqliteRunId,
  recoveredTaskStatus: sqliteRecoveredOrphanTask?.status,
  recoveredIssueCount: sqliteRecoveredIssues.summary.total
};

await sqliteRecoveryController.shutdown();
await sqlitePausedController.shutdown();
await sqliteSecondController.shutdown();
await sqliteFirstController.shutdown();

console.log(
  JSON.stringify(
    {
      verified: true,
      local: localSummary,
      sqlite: sqliteSummary
    },
    null,
    2
  )
);
