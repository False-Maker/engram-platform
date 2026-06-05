import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { createPlatformInspector, buildTaskMemoryWriteRecords, type PlatformServices } from "@engram/core-platform";
import { createRoutingDecision, HeuristicTaskRouter } from "@engram/core-routing";
import { PreferredExecutionRouter } from "@engram/core-execution";
import { InMemorySessionStore } from "@engram/core-sessions";
import { createFilesystemWorkspaceResolver } from "@engram/core-workspace";
import type { ExecutionResult, MemoryRecord, TaskState } from "@engram/shared-types";

import {
  buildGatewayAnalysisTaskRequest,
  buildGatewayCodingTaskRequest,
  buildGatewayHybridTaskRequest,
  createGatewayEnvironment,
  runGatewayTask
} from "./main.js";

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }

  return value;
}

function assertSuccessfulTask(result: Awaited<ReturnType<typeof runGatewayTask>>) {
  const executionRun = required(
    result.task.executionRuns?.[0],
    "Expected an execution run to be attached to the task state"
  );
  assert.equal(executionRun.status, "completed", "Expected the execution run to complete");

  const executionResult = required(
    result.task.lastExecutionResult,
    "Expected an execution result to be attached to the task state"
  );
  assert(executionResult.fileChanges.length > 0, "Expected at least one file change from the local execution path");
  assert(executionResult.artifacts.length > 0, "Expected at least one artifact from the local execution path");

  const taskResult = required(result.task.result, "Expected a task result to be attached to the task state");
  assert.equal(taskResult.status, "success", "Expected the task result to report success");
  assert(taskResult.artifactIds.length > 0, "Expected the task result to reference persisted artifact ids");
  assert(taskResult.memoryRecordIds.length >= 4, "Expected the task result to reference stable policy memory ids");

  return {
    executionRun,
    executionResult,
    taskResult
  };
}

function assertPlannerOnlyTask(result: Awaited<ReturnType<typeof runGatewayTask>>) {
  assert.equal(
    result.task.executionRuns?.length ?? 0,
    0,
    "Expected planner-only tasks to avoid execution runs"
  );

  const plan = required(result.task.plan, "Expected a planner-generated task plan");
  assert.equal(plan.mode, "planner", "Expected analysis tasks to stay in planner mode");
  assert.equal(plan.status, "completed", "Expected planner-only plans to complete");
  assert(plan.steps.length >= 3, "Expected planner-only plans to contain multiple steps");
  assert(
    plan.steps.every((step) => step.status === "completed"),
    "Expected planner-only plan steps to complete"
  );

  const taskResult = required(result.task.result, "Expected planner-only tasks to publish a task result");
  assert.equal(taskResult.status, "success", "Expected planner-only task results to report success");
  assert(taskResult.summary.length > 0, "Expected planner-only tasks to publish a summary");
  assert(taskResult.finalResponse?.length, "Expected planner-only tasks to publish a final response");
  assert(
    taskResult.artifactIds.length >= 3,
    "Expected planner-only tasks to emit planner artifacts"
  );
  assert.equal(
    result.task.artifactIds.length,
    taskResult.artifactIds.length,
    "Expected taskState and taskResult to agree on planner artifact ids"
  );
  assert(
    taskResult.memoryRecordIds.length >= 3,
    "Expected planner-only tasks to persist memory write policy records"
  );
  assert.equal(
    result.task.progress?.completedSteps,
    plan.steps.length,
    "Expected planner-only progress to match completed plan steps"
  );

  return {
    plan,
    taskResult
  };
}

function assertHybridTask(result: Awaited<ReturnType<typeof runGatewayTask>>) {
  const successful = assertSuccessfulTask(result);
  const plan = required(result.task.plan, "Expected hybrid tasks to attach a task plan");
  assert.equal(plan.mode, "planner_then_execute", "Expected hybrid tasks to use planner_then_execute mode");
  assert.equal(plan.status, "completed", "Expected hybrid task plans to complete after execution");
  assert.equal(plan.steps.length, 4, "Expected hybrid plans to contain analysis, memory, execution, and review steps");
  assert.deepEqual(
    plan.steps.map((step) => step.kind),
    ["analysis", "memory", "execution", "review"],
    "Expected hybrid plans to expose the memory-aware orchestration path"
  );
  assert.deepEqual(
    plan.steps.map((step) => step.status),
    ["completed", "completed", "completed", "completed"],
    "Expected hybrid plan steps to complete in order"
  );
  assert.equal(
    result.task.progress?.completedSteps,
    plan.steps.length,
    "Expected hybrid progress to match completed plan steps"
  );
  assert.equal(result.task.activeStepId, undefined, "Expected hybrid tasks to clear activeStepId when complete");
  assert(
    result.task.artifactIds.length > successful.executionResult.artifacts.length,
    "Expected hybrid tasks to retain planner artifacts in addition to execution artifacts"
  );
  assert.equal(
    (result.task.result?.outputs as { orchestration?: { decision?: { memory?: { used?: boolean } } } } | undefined)?.orchestration?.decision?.memory?.used,
    true,
    "Expected hybrid task outputs to expose memory-aware orchestration decisions"
  );

  return {
    ...successful,
    plan
  };
}

async function assertExecutionLiveAuditArtifact(
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>,
  taskId: string,
  runId: string
) {
  const artifacts = await env.artifactStore.listByTask(taskId);
  const liveArtifact = required(
    artifacts.find((artifact) => artifact.id === `${runId}:execution-live-log`),
    `Expected task ${taskId} to persist a live execution audit artifact for run ${runId}`
  );
  assert.equal(liveArtifact.kind, "log", "Expected execution live audit artifacts to use kind=log");
  assert.equal(liveArtifact.executionRunId, runId, "Expected execution live audit artifacts to remain run-scoped");
  return {
    artifacts,
    liveArtifact
  };
}

function sharedValues(left: string[], right: string[]): string[] {
  const rightSet = new Set(right);
  return left.filter((value) => rightSet.has(value));
}

async function readStructuredReport(result: Awaited<ReturnType<typeof runGatewayTask>>) {
  const executionResult = required(
    result.task.lastExecutionResult,
    "Expected an execution result to be attached to the task state"
  );
  const reportArtifact = required(
    executionResult.artifacts.find((artifact) => artifact.kind === "report" && artifact.path),
    "Expected a report artifact with a concrete path"
  );

  return JSON.parse(await readFile(reportArtifact.path, "utf8")) as {
    system?: string;
    prompt?: string;
    writes?: Array<{ path?: string }>;
  };
}

function requiredNumber(value: unknown, message: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(message);
  }

  return value;
}

function requiredRecord(records: MemoryRecord[], message: string): MemoryRecord {
  return required(records[0], message);
}

function createPolicyServices(
  memoryStore: NonNullable<PlatformServices["memoryStore"]>,
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>
): PlatformServices {
  return {
    clock: env.clock,
    ids: env.ids,
    taskRouter: new HeuristicTaskRouter(),
    executionRouter: new PreferredExecutionRouter(),
    execution: {
      targets: [],
      adapters: {}
    },
    sessionStore: new InMemorySessionStore(),
    workspaceResolver: createFilesystemWorkspaceResolver({
      defaultRootDir: env.workspaceRoot
    }),
    memoryStore
  };
}

function createSyntheticTaskState(params: {
  env: Awaited<ReturnType<typeof createGatewayEnvironment>>;
  sessionId: string;
  index: number;
}): TaskState {
  const request = buildGatewayCodingTaskRequest(params.env, {
    sessionId: params.sessionId,
    threadId: `${params.sessionId}-thread`,
    title: `Synthetic rollup task ${params.index}`,
    instruction: `Synthetic rollup task ${params.index}`,
    objective: "Exercise session rollup compression limits with stable aggregate ids."
  });

  const task: TaskState = {
    id: request.id,
    sessionId: request.sessionId,
    taskType: "coding",
    title: required(request.title, "Expected synthetic task title"),
    status: "completed",
    priority: request.priority,
    request,
    routing: createRoutingDecision("coding"),
    executionTarget: "opencode",
    artifactIds: [],
    createdAt: request.createdAt,
    updatedAt: request.createdAt
  };

  if (request.threadId) {
    task.threadId = request.threadId;
  }

  if (request.workspace?.workspaceId) {
    task.workspaceId = request.workspace.workspaceId;
  }

  return task;
}

function createSyntheticExecutionResult(task: TaskState, index: number): ExecutionResult {
  return {
    runId: `run_synthetic_rollup_${index}`,
    status: "success",
    summary: `Synthetic session summary ${index}`,
    finalResponse: `Synthetic final response ${index}`,
    fileChanges: [
      {
        path: `engram-platform/apps/gateway/.engram-opencode/synthetic-${index}.ts`,
        kind: "update"
      }
    ],
    artifacts: [],
    events: [],
    completedAt: task.updatedAt
  };
}

const env = await createGatewayEnvironment();

const firstRequest = buildGatewayCodingTaskRequest(env, {
  suffix: "mainline"
});
const firstResult = await runGatewayTask(env, firstRequest);
const firstTask = assertSuccessfulTask(firstResult);
const firstArtifactState = await assertExecutionLiveAuditArtifact(env, firstRequest.id, firstTask.executionRun.id);

const firstFileArtifact = required(
  firstTask.executionResult.artifacts.find((artifact) => artifact.kind === "file" && artifact.path),
  "Expected a workspace file artifact with a concrete path"
);
const firstFileContent = await readFile(firstFileArtifact.path, "utf8");
assert(firstFileContent.includes("gatewayOpencodeMainline"), "Expected the generated file to contain the mainline marker");

const firstMemorySearch = await env.memoryStore.search({
  sessionId: firstRequest.sessionId,
  scopes: ["session"],
  types: ["summary"]
});
assert((firstMemorySearch.total ?? 0) > 0, "Expected the first task to persist session summary memory");

const secondRequest = buildGatewayCodingTaskRequest(env, {
  suffix: "memory-readback",
  title: "Gateway memory readback coding task",
  instruction:
    "Create or update a second gateway marker file and persist an execution report that reflects the injected memory context.",
  objective:
    "Prove the second coding task receives memory written back from the first task through the main execution path."
});
const secondResult = await runGatewayTask(env, secondRequest);
const secondTask = assertSuccessfulTask(secondResult);
const secondReport = await readStructuredReport(secondResult);
const secondArtifactState = await assertExecutionLiveAuditArtifact(env, secondRequest.id, secondTask.executionRun.id);

assert(
  Array.isArray(secondReport.writes) && secondReport.writes.length > 0,
  "Expected the execution report to list written files"
);
assert(
  secondReport.system?.includes(firstTask.taskResult.summary),
  "Expected the second task report to include memory injected from the first task summary"
);
assert(
  secondReport.system?.includes("Workspace Facts:"),
  "Expected the second task report to include workspace facts from memory"
);
assert(
  secondReport.system?.includes("Learning Highlights:"),
  "Expected the second task report to include explicit learning recall injection"
);

const secondMemorySearch = await env.memoryStore.search({
  sessionId: secondRequest.sessionId,
  scopes: ["session", "workspace"]
});
assert((secondMemorySearch.total ?? 0) >= 2, "Expected session/workspace memory records to accumulate across tasks");

const sharedAggregateIds = sharedValues(
  firstTask.taskResult.memoryRecordIds,
  secondTask.taskResult.memoryRecordIds
);
assert.equal(sharedAggregateIds.length, 3, "Expected aggregate memory ids to stay stable across tasks");

const secondTaskRecordsBeforeReplay = await env.memoryStore.search({
  taskId: secondRequest.id,
  includeExpired: true
});
assert.equal(
  secondTaskRecordsBeforeReplay.total,
  1,
  "Expected taskId queries to return only immutable task-scoped memory records"
);
const secondTaskSnapshotRecord = requiredRecord(
  secondTaskRecordsBeforeReplay.records,
  "Expected the second task to persist a task snapshot record"
);
assert.equal(
  secondTaskSnapshotRecord.metadata?.recordClass,
  "task_snapshot",
  "Expected task-scoped memory records to be marked as task snapshots"
);
const retentionTtlMs = requiredNumber(
  secondTaskSnapshotRecord.metadata?.retentionTtlMs,
  "Expected task snapshots to publish their retention TTL"
);
assert.equal(
  Date.parse(required(secondTaskSnapshotRecord.expiresAt, "Expected task snapshots to carry an expiry timestamp")) -
    Date.parse(secondTaskSnapshotRecord.createdAt),
  retentionTtlMs,
  "Expected task snapshot expiry to match the published retention TTL"
);

const expiredTaskSnapshotId = "task:expired-retention-check:task_execution_fact";
await env.memoryStore.upsert({
  ...secondTaskSnapshotRecord,
  id: expiredTaskSnapshotId,
  scopeId: "expired-retention-check",
  taskId: "expired-retention-check",
  sourceRef: {
    ...secondTaskSnapshotRecord.sourceRef,
    sourceId: expiredTaskSnapshotId,
    taskId: "expired-retention-check"
  },
  createdAt: "2000-01-01T00:00:00.000Z",
  updatedAt: "2000-01-01T00:00:00.000Z",
  expiresAt: "2000-01-02T00:00:00.000Z"
});
const expiredTaskRecords = await env.memoryStore.search({
  taskId: "expired-retention-check"
});
assert.equal(expiredTaskRecords.total, 0, "Expected expired task snapshots to be hidden from default searches");
const expiredTaskRecordsIncludingExpired = await env.memoryStore.search({
  taskId: "expired-retention-check",
  includeExpired: true
});
assert.equal(
  expiredTaskRecordsIncludingExpired.total,
  1,
  "Expected includeExpired queries to surface expired task snapshots"
);
const expiredTaskBundle = await env.memoryStore.bundle({
  taskId: "expired-retention-check"
});
assert.equal(
  expiredTaskBundle.sourceRefs.length,
  0,
  "Expected expired task snapshots to stay out of generated memory bundles"
);

const rollupSessionId = "session_rollup_cap_validation";
const policyServices = createPolicyServices(env.memoryStore, env);
for (let index = 0; index < 24; index += 1) {
  const syntheticTask = createSyntheticTaskState({
    env,
    sessionId: rollupSessionId,
    index
  });
  const syntheticExecutionResult = createSyntheticExecutionResult(syntheticTask, index);
  const syntheticRecords = await buildTaskMemoryWriteRecords({
    services: policyServices,
    task: syntheticTask,
    executionResult: syntheticExecutionResult
  });
  await env.memoryStore.batchUpsert(syntheticRecords);
}
const rollupSessionRecords = await env.memoryStore.search({
  sessionId: rollupSessionId,
  scopes: ["session"],
  types: ["summary"]
});
const rollupSessionRecord = requiredRecord(
  rollupSessionRecords.records,
  "Expected a session summary rollup record for synthetic validation tasks"
);
assert.deepEqual(
  rollupSessionRecord.metadata?.recentSummaries,
  ["Synthetic session summary 23", "Synthetic session summary 22", "Synthetic session summary 21"],
  "Expected session rollups to keep only the newest summaries at the configured limit"
);
assert.equal(
  rollupSessionRecord.metadata?.rollupCompressedCount,
  rollupSessionRecord.metadata?.rollupCompressionCap,
  "Expected session rollups to stop compressing once the configured cap is reached"
);
assert.equal(
  rollupSessionRecord.metadata?.rollupCompressionCapReached,
  true,
  "Expected session rollups to mark when the compression cap has been reached"
);
assert(
  rollupSessionRecord.content.includes("cap reached"),
  "Expected rollup content to surface that older summaries were capped"
);

const replayResult = await runGatewayTask(env, secondRequest);
const replayTask = assertSuccessfulTask(replayResult);
const secondTaskRecordsAfterReplay = await env.memoryStore.search({
  taskId: secondRequest.id
});
assert.equal(
  secondTaskRecordsAfterReplay.total,
  secondTaskRecordsBeforeReplay.total,
  "Expected replaying the same task request to avoid duplicating memory records"
);
assert.deepEqual(
  replayTask.taskResult.memoryRecordIds,
  secondTask.taskResult.memoryRecordIds,
  "Expected replaying the same task request to keep stable memory record ids"
);

const analysisRequest = buildGatewayAnalysisTaskRequest(env, {
  sessionId: "session_gateway_analysis",
  threadId: "thread_gateway_analysis",
  title: "Gateway analysis planner task",
  instruction: "Analyze the gateway mainline path and summarize how platform routing, planner, memory, and execution relate.",
  objective: "Exercise the planner-only task path without dispatching a coding runtime."
});
const analysisResult = await runGatewayTask(env, analysisRequest);
const analysisTask = assertPlannerOnlyTask(analysisResult);
assert(
  analysisTask.taskResult.finalResponse?.includes("Gateway mainline uses the local opencode runtime."),
  "Expected analysis planner responses to include injected memory context"
);
const analysisArtifacts = await env.artifactStore.listByTask(analysisRequest.id);
assert.equal(
  analysisArtifacts.length,
  analysisTask.taskResult.artifactIds.length,
  "Expected planner artifacts to be queryable from the artifact store"
);
assert(
  analysisArtifacts.some((artifact) => artifact.kind === "report"),
  "Expected planner artifact store entries to include a planner report"
);
assert(
  analysisArtifacts.some((artifact) => artifact.kind === "structured_output"),
  "Expected planner artifact store entries to include a structured task plan"
);

const hybridRequest = buildGatewayHybridTaskRequest(env, {
  sessionId: "session_gateway_hybrid",
  threadId: "thread_gateway_hybrid",
  suffix: "hybrid",
  title: "Gateway hybrid task",
  instruction:
    "Analyze the gateway platform path, then create or update a hybrid marker source file and persist a JSON execution report.",
  objective:
    "Exercise the planner_then_execute path through gateway -> platform -> opencode adapter -> local execution-opencode service."
});
const hybridResult = await runGatewayTask(env, hybridRequest);
const hybridTask = assertHybridTask(hybridResult);
const hybridArtifactState = await assertExecutionLiveAuditArtifact(env, hybridRequest.id, hybridTask.executionRun.id);
const hybridFileArtifact = required(
  hybridTask.executionResult.artifacts.find((artifact) => artifact.kind === "file" && artifact.path),
  "Expected the hybrid task to persist a workspace file artifact"
);
const hybridFilePath = required(
  hybridFileArtifact.path,
  "Expected the hybrid task file artifact to include a concrete path"
);
assert(
  hybridFilePath.includes("mainline-output-hybrid.ts"),
  "Expected the hybrid task to write the hybrid marker file"
);
const hybridArtifacts = hybridArtifactState.artifacts;
assert.equal(
  hybridArtifacts.length,
  hybridTask.taskResult.artifactIds.length + 1,
  "Expected hybrid task artifacts to include one persisted live execution audit artifact"
);
assert(
  hybridArtifacts.some((artifact) => artifact.kind === "report"),
  "Expected hybrid artifact store entries to retain the planner report"
);
assert(
  hybridArtifacts.some((artifact) => artifact.kind === "file"),
  "Expected hybrid artifact store entries to retain execution file artifacts"
);
assert(
  hybridArtifacts.some((artifact) => artifact.kind === "log" && artifact.id === `${hybridTask.executionRun.id}:execution-live-log`),
  "Expected hybrid artifact store entries to retain the persisted live execution audit artifact"
);
const sessionArtifacts = await env.artifactStore.listBySession(firstRequest.sessionId);
assert(
  sessionArtifacts.length >= firstTask.taskResult.artifactIds.length + secondTask.taskResult.artifactIds.length,
  "Expected session artifact queries to aggregate artifacts across gateway tasks"
);

const childAnalysisRequest = buildGatewayAnalysisTaskRequest(env, {
  sessionId: analysisRequest.sessionId,
  threadId: "thread_gateway_analysis_child",
  parentTaskId: analysisRequest.id,
  title: "Gateway child analysis task",
  instruction: "Summarize the parent analysis task in one shorter follow-up plan.",
  objective: "Exercise task registry parent/child queries."
});
const childAnalysisResult = await runGatewayTask(env, childAnalysisRequest);
const childAnalysisTask = assertPlannerOnlyTask(childAnalysisResult);

const storedAnalysisTask = required(
  await env.sessionStore.getTask(analysisRequest.id),
  "Expected the session store to return persisted task state by id"
);
assert.equal(storedAnalysisTask.id, analysisRequest.id, "Expected task lookup by id to return the correct task");

const analysisSessionTasks = await env.sessionStore.listTasksBySession(analysisRequest.sessionId);
assert(
  analysisSessionTasks.length >= 2,
  "Expected session task queries to include both analysis tasks"
);
assert(
  analysisSessionTasks.some((task) => task.id === analysisRequest.id),
  "Expected session task queries to include the root analysis task"
);
assert(
  analysisSessionTasks.some((task) => task.id === childAnalysisRequest.id),
  "Expected session task queries to include the child analysis task"
);

const workspaceTasks = await env.sessionStore.listTasksByWorkspace("workspace_main");
assert(
  workspaceTasks.length >= 5,
  "Expected workspace task queries to aggregate tasks across gateway flows"
);
assert(
  workspaceTasks.some((task) => task.id === firstRequest.id),
  "Expected workspace task queries to include the first coding task"
);
assert(
  workspaceTasks.some((task) => task.id === secondRequest.id),
  "Expected workspace task queries to include the replayed coding task id"
);
assert(
  workspaceTasks.some((task) => task.id === analysisRequest.id),
  "Expected workspace task queries to include the analysis task"
);
assert(
  workspaceTasks.some((task) => task.id === hybridRequest.id),
  "Expected workspace task queries to include the hybrid task"
);

const childTasks = await env.sessionStore.listTasksByParent(analysisRequest.id);
assert.equal(childTasks.length, 1, "Expected parent task queries to return the child analysis task");
assert.equal(
  childTasks[0]?.id,
  childAnalysisRequest.id,
  "Expected parent task queries to return the correct child task"
);

const analysisBindings = await env.sessionStore.listBindings(analysisRequest.sessionId);
assert(
  analysisBindings.length >= 2,
  "Expected session bindings to be recorded for analysis session tasks"
);

const analysisTimeline = await env.sessionStore.listTimeline({
  taskId: analysisRequest.id
});
assert.deepEqual(
  analysisTimeline.map((event) => event.eventType),
  [
    "task_created",
    "planner_started",
    "planner_completed",
    "planner_completed",
    "artifacts_persisted",
    "memory_persisted",
    "task_completed",
    "learning_recorded"
  ],
  "Expected planner-only tasks to emit planner and orchestration decision timeline events"
);

const hybridTimeline = await env.sessionStore.listTimeline({
  taskId: hybridRequest.id
});
assert(
  hybridTimeline.some((event) => event.eventType === "execution_started"),
  "Expected hybrid task timeline to include execution_started"
);
assert(
  hybridTimeline.some((event) => event.eventType === "execution_completed"),
  "Expected hybrid task timeline to include execution_completed"
);

const hybridExecutionTimeline = await env.sessionStore.listTimeline({
  taskId: hybridRequest.id,
  eventTypes: ["execution_started", "execution_completed"]
});
assert.equal(
  hybridExecutionTimeline.length,
  2,
  "Expected hybrid execution timeline filtering to return exactly two execution events"
);

const inspector = createPlatformInspector(env.services);
const analysisSnapshot = required(
  await inspector.inspectSession(analysisRequest.sessionId),
  "Expected the platform inspector to return a session snapshot"
);
assert.equal(
  analysisSnapshot.summary.taskCount,
  2,
  "Expected analysis session snapshots to include both root and child tasks"
);
assert.equal(
  analysisSnapshot.taskTree.length,
  1,
  "Expected analysis session snapshots to collapse tasks into a single root tree"
);
assert.equal(
  analysisSnapshot.taskTree[0]?.children.length,
  1,
  "Expected analysis session snapshots to include the child analysis task"
);
assert.equal(
  analysisSnapshot.summary.artifactCount,
  analysisArtifacts.length + childAnalysisTask.taskResult.artifactIds.length,
  "Expected analysis session snapshots to aggregate planner artifacts across parent and child tasks"
);
assert.equal(
  analysisSnapshot.summary.timelineEventCount,
  analysisTimeline.length + (await env.sessionStore.listTimeline({ taskId: childAnalysisRequest.id })).length,
  "Expected analysis session snapshots to aggregate timeline events across session tasks"
);

const workspaceSnapshot = await inspector.inspectWorkspace("workspace_main");
assert.equal(
  workspaceSnapshot.summary.taskCount,
  workspaceTasks.length,
  "Expected workspace snapshots to agree with workspace task registry queries"
);
assert.equal(
  workspaceSnapshot.summary.artifactCount,
  (await env.artifactStore.listByWorkspace("workspace_main")).length,
  "Expected workspace snapshots to agree with workspace artifact queries"
);
assert.equal(
  workspaceSnapshot.summary.timelineEventCount,
  (await env.sessionStore.listTimeline({ workspaceId: "workspace_main" })).length,
  "Expected workspace snapshots to agree with workspace timeline queries"
);
assert(
  workspaceSnapshot.sessionSnapshots.length >= 3,
  "Expected workspace snapshots to include session-level diagnostic snapshots"
);

console.log(
  JSON.stringify(
    {
      verified: true,
      firstRunId: firstTask.executionRun.id,
      secondRunId: secondTask.executionRun.id,
      replayRunId: replayTask.executionRun.id,
      firstLiveAuditArtifactId: firstArtifactState.liveArtifact.id,
      secondLiveAuditArtifactId: secondArtifactState.liveArtifact.id,
      firstMemoryRecordIds: firstTask.taskResult.memoryRecordIds,
      secondMemoryRecordIds: secondTask.taskResult.memoryRecordIds,
      sharedAggregateMemoryRecordIds: sharedAggregateIds,
      taskSnapshotRetentionTtlMs: retentionTtlMs,
      rollupCompressionCap: rollupSessionRecord.metadata?.rollupCompressionCap,
      rollupCompressedCount: rollupSessionRecord.metadata?.rollupCompressedCount,
      analysisPlanStepCount: analysisTask.plan.steps.length,
      analysisSummary: analysisTask.taskResult.summary,
      analysisArtifactIds: analysisTask.taskResult.artifactIds,
      analysisArtifactKinds: analysisArtifacts.map((artifact) => artifact.kind),
      analysisMemoryRecordIds: analysisTask.taskResult.memoryRecordIds,
      analysisTimelineEventTypes: analysisTimeline.map((event) => event.eventType),
      analysisSnapshotTaskTreeDepth: analysisSnapshot.taskTree[0]?.children.length ?? 0,
      analysisSessionTaskCount: analysisSessionTasks.length,
      analysisChildTaskId: childAnalysisTask.taskResult.taskId,
      hybridPlanStepStatuses: hybridTask.plan.steps.map((step) => step.status),
      hybridRunId: hybridTask.executionRun.id,
      hybridArtifactCount: hybridTask.taskResult.artifactIds.length,
      hybridArtifactKinds: hybridArtifacts.map((artifact) => artifact.kind),
      hybridTimelineEventTypes: hybridTimeline.map((event) => event.eventType),
      gatewaySessionArtifactCount: sessionArtifacts.length,
      workspaceSnapshotSummary: workspaceSnapshot.summary,
      workspaceTaskCount: workspaceTasks.length,
      secondTaskFileChanges: secondTask.executionResult.fileChanges,
      secondTaskMemoryContext: secondReport.system
    },
    null,
    2
  )
);
