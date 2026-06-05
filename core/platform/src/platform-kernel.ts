import { createHash } from "crypto";
import { createPlannerArtifacts } from "@engram/core-artifacts";
import {
  applyLearningRecallToMemoryBundle,
  buildLearningRecallProfile,
  buildTaskLearningInsightSeed,
  buildTaskLearningMemoryRecords,
  createLearningDomain,
  ensureOperationalLearningStore,
  evaluateLearningAutomation,
  evaluateTaskLearningPolicy,
  renderLearningRecallPrompt,
  type LearningRecallProfile,
  type LearningRecord,
  type LearningWorkflowEvent,
  type SkillCrystallizationOutcomeRecord
} from "@engram/core-learning";
import { selectExecutionTarget } from "@engram/core-execution";
import { runWithToolExecutionContext } from "@engram/core-tools";
import type { MemoryBundleQuery } from "@engram/core-memory";
import {
  HeuristicTaskPlanner,
  PlatformTaskOrchestrator,
  activePlanStepId,
  countCompletedPlanSteps,
  dispatchSubagentRuns,
  finalizePlannedExecution,
  type TaskPlanningInput,
  type TaskPlanningResult,
  type TaskOrchestrationInput,
  type TaskOrchestrationResult
} from "@engram/core-orchestration";
import { createRoutingDecision, resolveTaskType } from "@engram/core-routing";
import { createWorkspaceDescriptor } from "@engram/core-workspace";
import type {
  ExecutionAdapter,
  ExecutionDispatchInput,
  ExecutionRoutingInput
} from "@engram/core-execution";
import type { SessionTaskBinding } from "@engram/core-sessions";
import type {
  Artifact,
  ExecutionResult,
  ExecutionRun,
  ExecutionFileChange,
  ExecutionTarget,
  JsonObject,
  MemoryRecord,
  MemoryScope,
  SessionContext,
  SkillSnapshot,
  SubagentPurpose,
  TaskRequest,
  TaskResult,
  TaskState,
  TaskStep
} from "@engram/shared-types";
import type { TaskTimelineEventType } from "@engram/core-sessions";

import type {
  PlatformHandleTaskInput,
  PlatformRunResult,
  PlatformServices
} from "./platform-types.js";
import {
  attachLearningToTask,
  buildLearningRecord,
  persistLearningRecord,
  type LearningCrystallizationOutcome
} from "./platform-learning.js";
import {
  isPlatformLearningGovernanceSweepTask,
  runPlatformLearningGovernanceSweep
} from "./platform-learning-governance.js";
import { buildTaskMemoryWriteRecords } from "./memory-write-policy.js";
import { runAgentLoop } from "./agent-loop.js";

const RECENT_CONVERSATION_TASK_LIMIT = 12;
const MAX_SUBAGENT_DEPTH = 3;
const MAX_SIBLING_SUBAGENTS = 5;

function inferSubagentPurpose(step: TaskStep): SubagentPurpose {
  const title = step.title.toLowerCase();
  if (title.includes("code") || title.includes("implement") || title.includes("fix") || title.includes("build") || title.includes("write")) {
    return "coding";
  }
  if (title.includes("research") || title.includes("search") || title.includes("find") || title.includes("look")) {
    return "research";
  }
  if (title.includes("memory") || title.includes("remember") || title.includes("store") || title.includes("save")) {
    return "memory_job";
  }
  return "analysis";
}

function toSessionSource(request: TaskRequest): SessionContext["source"] {
  switch (request.requester.source) {
    case "subagent":
      return "subagent";
    case "system":
    case "automation":
      return "system";
    case "user":
    default:
      return "gateway";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasMemoryJobBudget(task: TaskState): boolean {
  return (task.request.constraints?.maxConcurrentMemoryJobs ?? 1) > 0;
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim().length > 0)))];
}

function isLearningRecord(value: unknown): value is LearningRecord {
  return isObject(value)
    && typeof value.id === "string"
    && typeof value.kind === "string"
    && typeof value.title === "string"
    && typeof value.summary === "string"
    && isObject(value.ownership)
    && isObject(value.approval)
    && isObject(value.evidence)
    && "content" in value;
}

function createTaskTitle(request: TaskRequest): string {
  return request.title ?? request.objective ?? request.instruction.slice(0, 80);
}

function canReuseSession(
  session: SessionContext | undefined,
  request: TaskRequest
): session is SessionContext {
  return session !== undefined && session.id === request.sessionId;
}

function canReuseTask(
  task: TaskState | undefined,
  request: TaskRequest
): task is TaskState {
  return task !== undefined && task.id === request.id && task.sessionId === request.sessionId;
}

function cloneExistingSession(session: SessionContext): SessionContext {
  return {
    ...session,
    memoryScopeOrder: [...session.memoryScopeOrder],
    ...(session.metadata ? { metadata: { ...session.metadata } } : {})
  };
}

function cloneExistingTask(task: TaskState): TaskState {
  return {
    ...task,
    routing: { ...task.routing },
    artifactIds: [...task.artifactIds],
    executionRuns: task.executionRuns ? [...task.executionRuns] : [],
    ...(task.plan
      ? {
          plan: {
            ...task.plan,
            steps: task.plan.steps.map((step) => ({
              ...step,
              dependsOn: [...step.dependsOn]
            }))
          }
        }
      : {}),
    ...(task.progress ? { progress: { ...task.progress } } : {}),
    ...(task.error ? { error: { ...task.error } } : {}),
    ...(task.metadata ? { metadata: { ...task.metadata } } : {})
  };
}

function buildGatewayAuditMetadata(
  request: Pick<TaskRequest, "metadata">
): Record<string, string> {
  const raw = isObject(request.metadata) ? request.metadata.gatewayRequest : undefined;
  if (!isObject(raw)) {
    return {};
  }

  const principal = raw.principal;
  if (!isObject(principal) || typeof principal.id !== "string") {
    return {};
  }

  return {
    submitPrincipalId: principal.id,
    ...(typeof principal.displayName === "string" ? { submitPrincipalDisplayName: principal.displayName } : {}),
    ...(typeof principal.authMode === "string" ? { submitPrincipalAuthMode: principal.authMode } : {}),
    ...(typeof raw.requestId === "string" ? { submitRequestId: raw.requestId } : {})
  };
}

function withGatewayAuditMetadata(
  metadata: Record<string, string | number | boolean> | undefined,
  request: Pick<TaskRequest, "metadata">
): Record<string, string | number | boolean> | undefined {
  const auditMetadata = buildGatewayAuditMetadata(request);
  if (Object.keys(auditMetadata).length === 0) {
    return metadata;
  }

  return {
    ...auditMetadata,
    ...(metadata ?? {})
  };
}

function buildExecutionPrompt(request: TaskRequest): string {
  if (request.objective && request.objective !== request.instruction) {
    return `${request.objective}\n\n${request.instruction}`;
  }

  return request.instruction;
}

function mapExecutionStatusToTaskResultStatus(
  executionResult?: ExecutionResult
): TaskResult["status"] {
  if (!executionResult) {
    return "success";
  }

  switch (executionResult.status) {
    case "success":
      return "success";
    case "partial":
      return "partial";
    case "cancelled":
      return "cancelled";
    case "failed":
    case "timed_out":
    default:
      return "failed";
  }
}

function mapExecutionStatusToRunStatus(
  executionResult: ExecutionResult
): ExecutionRun["status"] {
  switch (executionResult.status) {
    case "success":
    case "partial":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "timed_out":
      return "timed_out";
    case "failed":
    default:
      return "failed";
  }
}

function mapExecutionStatusToTaskStatus(
  executionResult?: ExecutionResult
): TaskState["status"] {
  if (!executionResult) {
    return "completed";
  }

  switch (executionResult.status) {
    case "cancelled":
      return "cancelled";
    case "failed":
    case "timed_out":
      return "failed";
    case "success":
    case "partial":
    default:
      return "completed";
  }
}

function createExecutionRun(
  services: PlatformServices,
  task: TaskState,
  target: ExecutionTarget
): ExecutionRun {
  const startedAt = services.clock.now();
  const run: ExecutionRun = {
    id: services.ids.next("run"),
    taskId: task.id,
    sessionId: task.sessionId,
    target,
    status: "running",
    input: {
      prompt: buildExecutionPrompt(task.request),
      inputArtifactIds: task.request.inputArtifactIds,
      memoryBundleInjected: task.routing.requiresMemoryRead
    },
    approvalMode: task.request.constraints?.approvalMode ?? "inherit",
    retryCount: 0,
    startedAt,
    updatedAt: startedAt
  };

  if (task.threadId) {
    run.threadId = task.threadId;
  }

  const workingDirectory = task.request.workspace?.cwd ?? task.request.workspace?.rootDir;
  if (workingDirectory) {
    run.workingDirectory = workingDirectory;
  }

  const metadata: Record<string, string> = {};
  if (task.workspaceId) {
    metadata.workspaceId = task.workspaceId;
  }
  if (workingDirectory) {
    metadata.workspaceRoot = workingDirectory;
  }
  const gatewayAuditMetadata = buildGatewayAuditMetadata(task.request);
  if (gatewayAuditMetadata.submitPrincipalId) {
    metadata.gatewayPrincipalId = gatewayAuditMetadata.submitPrincipalId;
  }
  if (gatewayAuditMetadata.submitRequestId) {
    metadata.gatewayRequestId = gatewayAuditMetadata.submitRequestId;
  }
  if (gatewayAuditMetadata.submitPrincipalAuthMode) {
    metadata.gatewayAuthMode = gatewayAuditMetadata.submitPrincipalAuthMode;
  }

  if (Object.keys(metadata).length > 0) {
    run.metadata = metadata;
  }

  return run;
}

function createTaskResult(
  services: PlatformServices,
  task: TaskState,
  executionResult?: ExecutionResult,
  memoryRecordIds: string[] = [],
  plannerResult?: Pick<TaskPlanningResult, "summary" | "finalResponse" | "taskResultStatus">,
  artifactIds?: string[]
): TaskResult {
  const status = plannerResult?.taskResultStatus ?? mapExecutionStatusToTaskResultStatus(executionResult);
  const result: TaskResult = {
    id: services.ids.next("task_result"),
    taskId: task.id,
    status,
    summary: executionResult?.summary ?? plannerResult?.summary ?? "Task completed without execution runtime",
    artifactIds: artifactIds ?? executionResult?.artifacts.map((artifact) => artifact.id) ?? [],
    executionRunIds: executionResult ? [executionResult.runId] : [],
    memoryRecordIds,
    completedAt: services.clock.now()
  };

  if (executionResult?.finalResponse) {
    result.finalResponse = executionResult.finalResponse;
  } else if (plannerResult?.finalResponse) {
    result.finalResponse = plannerResult.finalResponse;
  }

  return result;
}

function createPlannerCompletionResult(
  task: TaskState,
  plannerResult: TaskPlanningResult,
  artifacts: Artifact[],
  completedAt: string
): ExecutionResult {
  const status = plannerResult.taskResultStatus ?? "success";
  const result: ExecutionResult = {
    runId: `planner:${task.id}`,
    status,
    summary: plannerResult.summary,
    fileChanges: [],
    artifacts,
    events: [],
    completedAt
  };

  if (plannerResult.finalResponse) {
    result.finalResponse = plannerResult.finalResponse;
  }

  return result;
}

async function persistTaskMemoryRecords(
  services: PlatformServices,
  task: TaskState,
  executionResult?: ExecutionResult,
  plannerResult?: TaskPlanningResult,
  plannerArtifacts: Artifact[] = []
): Promise<string[]> {
  if (!task.routing.requiresMemoryWrite || !services.memoryStore || !hasMemoryJobBudget(task)) {
    return [];
  }

  const completionResult = executionResult ?? (
    plannerResult
      ? createPlannerCompletionResult(task, plannerResult, plannerArtifacts, services.clock.now())
      : undefined
  );

  if (!completionResult) {
    return [];
  }

  const records = await buildTaskMemoryWriteRecords({
    services,
    task,
    executionResult: completionResult
  });
  if (records.length === 0) {
    return [];
  }

  const result = await services.memoryStore.batchUpsert(records);
  return result.results
    .filter((entry) => entry.status !== "rejected")
    .map((entry) => entry.recordId);
}

async function persistArtifacts(
  services: PlatformServices,
  artifacts: Artifact[]
): Promise<string[]> {
  if (artifacts.length === 0) {
    return [];
  }

  if (!services.artifactStore) {
    return artifacts.map((artifact) => artifact.id);
  }

  const result = await services.artifactStore.batchUpsert(artifacts);
  return result.results.map((entry) => entry.artifactId);
}

async function syncExecutionFileChanges(
  services: PlatformServices,
  task: TaskState,
  executionResult: ExecutionResult
): Promise<number> {
  if (!services.memoryStore || executionResult.fileChanges.length === 0 || !task.workspaceId || !hasMemoryJobBudget(task)) {
    return 0;
  }

  const workspaceId = task.workspaceId;
  const now = services.clock.now();
  const toSyncRecord = (fileChange: ExecutionFileChange, index: number) => {
    const content = `${fileChange.kind}: ${fileChange.path}`;
    const contentChecksum = `sha256:${createHash("sha256").update(content).digest("hex")}`;
    const clientMutationId = `engram:${createHash("sha256")
      .update(`${executionResult.runId}:${index}:${fileChange.kind}:${fileChange.path}:${now}`)
      .digest("hex")}`;

    return {
      externalId: fileChange.path,
      scope: "workspace" as const,
      scopeId: workspaceId,
      visibility: "system" as const,
      owner: "platform" as const,
      recordType: "workspace_file_change",
      content,
      sourcePath: fileChange.path,
      title: fileChange.path,
      tags: ["workspace_file_change", fileChange.kind],
      contentChecksum,
      externalUpdatedAt: now,
      clientMutationId,
      taskId: task.id,
      ...(task.sessionId ? { sessionId: task.sessionId } : {}),
      ...(task.threadId ? { threadId: task.threadId } : {}),
      summary: `${fileChange.kind}: ${fileChange.path}`,
      confidence: 1,
      freshness: 1,
      pinned: false,
      metadata: {
        taskId: task.id,
        sessionId: task.sessionId,
        workspaceId,
        runId: executionResult.runId,
        changeKind: fileChange.kind,
        ...(task.threadId ? { threadId: task.threadId } : {})
      }
    };
  };

  await services.memoryStore.sync.push(
    {
      sourceSystem: "engram_platform",
      workspaceId,
      clientId: "engram-platform.kernel"
    },
    executionResult.fileChanges.map(toSyncRecord)
  );

  return executionResult.fileChanges.length;
}

async function appendTaskTimeline(
  services: PlatformServices,
  task: TaskState,
  eventType: TaskTimelineEventType,
  message: string,
  metadata?: Record<string, string | number | boolean>
): Promise<void> {
  const nextMetadata = withGatewayAuditMetadata(metadata, task.request);
  await services.sessionStore.appendTimeline({
    id: services.ids.next("timeline"),
    taskId: task.id,
    sessionId: task.sessionId,
    eventType,
    message,
    createdAt: services.clock.now(),
    ...(task.threadId ? { threadId: task.threadId } : {}),
    ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
    ...(nextMetadata ? { metadata: nextMetadata } : {})
  });
}

async function buildConversationHistory(
  services: PlatformServices,
  session: SessionContext,
  currentTaskId: string
): Promise<NonNullable<TaskPlanningInput["conversationHistory"]> | undefined> {
  const timeline = await services.sessionStore.listTimeline({
    sessionId: session.id,
    ...(session.threadId ? { threadId: session.threadId } : {})
  });

  const orderedTaskIds: string[] = [];
  for (const event of timeline) {
    if (event.taskId === currentTaskId || orderedTaskIds.includes(event.taskId)) {
      continue;
    }

    orderedTaskIds.push(event.taskId);
  }

  const recentTaskIds = orderedTaskIds.slice(-RECENT_CONVERSATION_TASK_LIMIT);
  const messages: NonNullable<TaskPlanningInput["conversationHistory"]> = [];

  for (const taskId of recentTaskIds) {
    const historicalTask = await services.sessionStore.getTask(taskId);
    if (!historicalTask) {
      continue;
    }

    messages.push({
      role: "user",
      content: historicalTask.request.instruction
    });

    const assistantContent = historicalTask.result?.finalResponse
      ?? historicalTask.result?.summary;
    if (assistantContent) {
      messages.push({
        role: "assistant",
        content: assistantContent
      });
    }
  }

  return messages.length > 0 ? messages : undefined;
}

function readExecutionMetric(
  executionResult: ExecutionResult | undefined,
  key: "turns" | "toolCallCount"
): number | undefined {
  if (!executionResult) {
    return undefined;
  }

  for (const event of executionResult.events) {
    const raw = event.data?.[key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return Math.max(0, Math.trunc(raw));
    }
  }

  return undefined;
}

function resolveCrystallizationTurns(
  task: TaskState,
  executionResult: ExecutionResult | undefined
): number {
  return readExecutionMetric(executionResult, "turns")
    ?? task.progress?.completedSteps
    ?? 1;
}

function resolveCrystallizationToolCallCount(
  task: TaskState,
  executionResult: ExecutionResult | undefined
): number {
  const explicitMetric = readExecutionMetric(executionResult, "toolCallCount");
  if (explicitMetric !== undefined) {
    return explicitMetric;
  }

  const toolEventCount = executionResult?.events
    .filter((event) => event.type === "tool")
    .length;
  if (toolEventCount && toolEventCount > 0) {
    return toolEventCount;
  }

  return task.executionRuns?.length ?? 0;
}

async function attemptSkillCrystallization(
  services: PlatformServices,
  task: TaskState,
  executionResult?: ExecutionResult
): Promise<LearningCrystallizationOutcome> {
  if (!services.skillStore) {
    return {
      attempted: false,
      crystallized: false,
      reason: "skill store unavailable"
    };
  }

  if (!task.result) {
    return {
      attempted: false,
      crystallized: false,
      reason: "task result unavailable"
    };
  }

  if (task.result.status !== "success") {
    return {
      attempted: false,
      crystallized: false,
      reason: `task result status ${task.result.status}`
    };
  }

  try {
    const { createSkillCrystallizer } = await import("@engram/core-skills") as {
      createSkillCrystallizer: (
        store: NonNullable<PlatformServices["skillStore"]>,
        config?: { publish?: boolean }
      ) => {
        crystallize(input: {
          task: TaskState;
          turns: number;
          toolCallCount: number;
          finalResponse: string;
          timelineEvents: Array<{ eventType: string; message: string; metadata?: JsonObject }>;
        }): Promise<{
          crystallized: boolean;
          skillId?: string;
          reason: string;
          proposedSkill?: SkillSnapshot;
          proposedContent?: string;
        }>;
      };
    };
    const crystallizer = createSkillCrystallizer(services.skillStore, {
      publish: false
    });
    const timeline = await services.sessionStore.listTimeline({ taskId: task.id });
    const crystalResult = await crystallizer.crystallize({
      task,
      turns: resolveCrystallizationTurns(task, executionResult),
      toolCallCount: resolveCrystallizationToolCallCount(task, executionResult),
      finalResponse: task.result.summary,
      timelineEvents: timeline.map((event) => {
        const entry: { eventType: string; message: string; metadata?: JsonObject } = {
          eventType: event.eventType,
          message: event.message
        };
        if (event.metadata) {
          entry.metadata = event.metadata;
        }
        return entry;
      })
    });

    return {
      attempted: true,
      crystallized: crystalResult.crystallized,
      reason: crystalResult.reason,
      ...(crystalResult.skillId ? { skillId: crystalResult.skillId } : {}),
      ...(crystalResult.proposedSkill ? { proposedSkill: crystalResult.proposedSkill } : {}),
      ...(crystalResult.proposedContent ? { proposedContent: crystalResult.proposedContent } : {})
    };
  } catch (error: unknown) {
    return {
      attempted: true,
      crystallized: false,
      reason: error instanceof Error ? error.message : String(error)
    };
  }
}

async function findExistingLearningMemoryRecord(
  services: PlatformServices,
  input: {
    scope: "user" | "workspace";
    scopeId: string;
    tag: string;
    id: string;
  }
) {
  if (!services.memoryStore) {
    return undefined;
  }

  const result = await services.memoryStore.search({
    scopes: [input.scope],
    scopeIds: [input.scopeId],
    tags: [input.tag],
    includeExpired: true,
    limit: 10
  });

  return result.records.find((record) => record.id === input.id);
}

function buildLearningActorRef() {
  return {
    kind: "platform" as const,
    id: "engram-platform",
    displayName: "Engram Platform"
  };
}

function buildOutcomeProposedSkill(
  task: TaskState,
  crystallization: LearningCrystallizationOutcome
): SkillSnapshot | undefined {
  if (!crystallization.proposedSkill) {
    return undefined;
  }

  const metadata: JsonObject = {
    ...(crystallization.proposedSkill.metadata ?? {}),
    taskId: task.id,
    sessionId: task.sessionId,
    candidate: true
  };
  if (task.threadId) {
    metadata.threadId = task.threadId;
  }
  if (task.workspaceId) {
    metadata.workspaceId = task.workspaceId;
  }
  if (crystallization.proposedContent) {
    metadata.generatedContent = crystallization.proposedContent;
  }

  return {
    ...crystallization.proposedSkill,
    enabled: false,
    metadata
  };
}

function buildLearningPolicyActor() {
  return {
    kind: "system" as const,
    id: "engram-learning-policy",
    displayName: "Engram Learning Policy"
  };
}

function cloneLearningOwnership(record: LearningRecord): LearningRecord["ownership"] {
  return {
    ...record.ownership,
    primary: { ...record.ownership.primary },
    timelineEventIds: [...record.ownership.timelineEventIds]
  };
}

async function appendLearningWorkflowEvent(
  services: PlatformServices,
  record: LearningRecord,
  eventType: LearningWorkflowEvent["eventType"],
  now: string,
  input?: {
    actor?: LearningWorkflowEvent["actor"];
    note?: string;
    metadata?: JsonObject;
  }
): Promise<void> {
  const operationalLearningStore = ensureOperationalLearningStore(services.learningStore);
  if (!operationalLearningStore) {
    return;
  }

  const event: LearningWorkflowEvent = {
    id: services.ids.next("learning_event"),
    recordId: record.id,
    recordKind: record.kind,
    eventType,
    toStatus: record.status,
    approvalStatus: record.approval.status,
    ownership: cloneLearningOwnership(record),
    createdAt: now,
    ...(input?.actor ? { actor: input.actor } : {}),
    ...(input?.note ? { note: input.note } : {}),
    ...(input?.metadata ? { metadata: input.metadata } : {})
  };

  await operationalLearningStore.appendEvent(event);
}

function sortSkillsByRecall(
  skills: readonly SkillSnapshot[],
  recallProfile: LearningRecallProfile | undefined
): SkillSnapshot[] {
  if (!recallProfile || recallProfile.recalledSkills.length === 0) {
    return [...skills];
  }

  const preferred = new Set(recallProfile.recalledSkills);
  return [...skills].sort((left, right) => {
    const leftPreferred = preferred.has(left.id) ? 1 : 0;
    const rightPreferred = preferred.has(right.id) ? 1 : 0;
    if (leftPreferred !== rightPreferred) {
      return rightPreferred - leftPreferred;
    }
    return left.name.localeCompare(right.name);
  });
}

async function loadLearningRecallRecords(
  services: PlatformServices,
  task: TaskState,
  session: SessionContext
): Promise<LearningRecord[]> {
  const operationalLearningStore = ensureOperationalLearningStore(services.learningStore);
  if (!operationalLearningStore) {
    return [];
  }

  const recordsById = new Map<string, LearningRecord>();
  const queries = [
    task.workspaceId ? { workspaceId: task.workspaceId, limit: 40 } : undefined,
    session.workspaceId && session.workspaceId !== task.workspaceId
      ? { workspaceId: session.workspaceId, limit: 20 }
      : undefined,
    { sessionId: task.sessionId, limit: 20 },
    task.threadId ? { threadId: task.threadId, limit: 12 } : undefined
  ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  for (const query of queries) {
    const records = await operationalLearningStore.list(query);
    for (const record of records) {
      if (!isLearningRecord(record)) {
        continue;
      }
      if (!recordsById.has(record.id)) {
        recordsById.set(record.id, record);
      }
    }
  }

  return [...recordsById.values()];
}

async function loadLearningRecallMemoryRecords(
  services: PlatformServices,
  task: TaskState,
  session: SessionContext
): Promise<MemoryRecord[]> {
  if (!services.memoryStore) {
    return [];
  }

  const recordsById = new Map<string, MemoryRecord>();
  const queries = [
    session.userId
      ? {
          scopes: ["user"] as MemoryScope[],
          scopeIds: [session.userId],
          tags: ["user_model"],
          includeExpired: false,
          limit: 6
        }
      : undefined,
    (task.workspaceId ?? session.workspaceId)
      ? {
          scopes: ["workspace"] as MemoryScope[],
          scopeIds: [task.workspaceId ?? session.workspaceId ?? ""],
          tags: ["recall_index"],
          includeExpired: false,
          limit: 6
        }
      : undefined,
    {
      scopes: ["session"] as MemoryScope[],
      scopeIds: [task.sessionId],
      tags: ["learning_policy"],
      includeExpired: false,
      limit: 4
    }
  ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  for (const query of queries) {
    const result = await services.memoryStore.search(query);
    for (const record of result.records) {
      if (!recordsById.has(record.id)) {
        recordsById.set(record.id, record);
      }
    }
  }

  return [...recordsById.values()];
}

async function buildTaskLearningRecall(
  services: PlatformServices,
  task: TaskState,
  session: SessionContext,
  memoryBundle: ExecutionDispatchInput["memoryBundle"]
): Promise<{
  memoryBundle: ExecutionDispatchInput["memoryBundle"];
  recallProfile?: LearningRecallProfile;
  prioritizedSkills?: SkillSnapshot[];
}> {
  const [learningRecords, memoryRecords] = await Promise.all([
    loadLearningRecallRecords(services, task, session),
    loadLearningRecallMemoryRecords(services, task, session)
  ]);

  const availableSkills = services.skillStore
    ? services.skillStore.list({ enabled: true })
    : [];
  const recallProfile = buildLearningRecallProfile({
    task,
    session,
    generatedAt: services.clock.now(),
    learningRecords,
    memoryRecords,
    ...(availableSkills.length > 0 ? { availableSkills } : {})
  });

  const hasRecallContext = recallProfile.matchedRecords.length > 0
    || recallProfile.userModelHints.length > 0
    || recallProfile.workspaceRecallHints.length > 0;

  return {
    memoryBundle: hasRecallContext
      ? applyLearningRecallToMemoryBundle(memoryBundle, recallProfile)
      : memoryBundle,
    ...(hasRecallContext ? { recallProfile } : {}),
    ...(availableSkills.length > 0
      ? { prioritizedSkills: sortSkillsByRecall(availableSkills, hasRecallContext ? recallProfile : undefined) }
      : {})
  };
}

function buildRecallMetadata(recallProfile: LearningRecallProfile | undefined): JsonObject | undefined {
  if (!recallProfile) {
    return undefined;
  }

  return {
    matchedRecordIds: recallProfile.matchedRecords.map((record) => record.recordId),
    recalledSkillIds: recallProfile.recalledSkills,
    learningHighlights: recallProfile.learningHighlights,
    learningWarnings: recallProfile.learningWarnings,
    recommendedActions: recallProfile.recommendedActions,
    stats: recallProfile.stats
  };
}

function buildOrchestrationMetadata(
  result: TaskOrchestrationResult | undefined
): JsonObject | undefined {
  if (!result) {
    return undefined;
  }

  return {
    runId: result.runId,
    plannerUsed: result.plannerUsed,
    mode: result.decision.mode,
    decision: JSON.parse(JSON.stringify(result.decision)) as JsonObject,
    diagnostics: JSON.parse(JSON.stringify(result.diagnostics)) as JsonObject,
    subagentRequests: result.subagentRequests.map((request) => ({
      stepId: request.stepId,
      title: request.title,
      purpose: request.purpose,
      mode: request.mode,
      reason: request.reason,
      ...(request.executionTarget ? { executionTarget: request.executionTarget } : {})
    }))
  };
}

function withLearningEffectiveness(
  record: LearningRecord,
  outcome: "helpful" | "needs_review",
  now: string,
  taskId: string
): LearningRecord {
  const existing = record.metadata?.effectiveness as Record<string, unknown> | undefined;
  const usedCount = (typeof existing?.usedCount === "number" ? existing.usedCount : 0) + 1;
  const helpfulCount = (typeof existing?.helpfulCount === "number" ? existing.helpfulCount : 0) + (outcome === "helpful" ? 1 : 0);
  const harmfulCount = (typeof existing?.harmfulCount === "number" ? existing.harmfulCount : 0) + (outcome === "needs_review" ? 1 : 0);

  return {
    ...record,
    updatedAt: now,
    metadata: {
      ...(record.metadata ?? {}),
      effectiveness: {
        usedCount,
        helpfulCount,
        harmfulCount,
        lastEvaluatedAt: now,
        lastTaskId: taskId
      }
    }
  };
}

function withLearningAutomationMetadata(
  record: LearningRecord,
  now: string,
  metadata: JsonObject
): LearningRecord {
  return {
    ...record,
    updatedAt: now,
    metadata: {
      ...(record.metadata ?? {}),
      automation: {
        ...((record.metadata?.automation as JsonObject | undefined) ?? {}),
        ...metadata,
        lastUpdatedAt: now
      }
    }
  };
}

function publishSkillFromLearningRecord(
  services: PlatformServices,
  record: SkillCrystallizationOutcomeRecord,
  now: string
): SkillCrystallizationOutcomeRecord {
  if (!services.skillStore || !record.content.proposedSkill) {
    return record;
  }

  const publishedSkill: SkillSnapshot = {
    ...record.content.proposedSkill,
    enabled: true,
    updatedAt: now,
    metadata: {
      ...(record.content.proposedSkill.metadata ?? {}),
      learningRecordId: record.id,
      learningAppliedAt: now,
      publishedBy: "engram-learning-policy"
    }
  };
  services.skillStore.upsert(publishedSkill);

  return {
    ...record,
    updatedAt: now,
    metadata: {
      ...(record.metadata ?? {}),
      publishedSkillId: publishedSkill.id,
      skillLifecycle: "published"
    },
    content: {
      ...record.content,
      outcome: "published",
      publishedSkillId: publishedSkill.id,
      ...(publishedSkill.version ? { publishedSkillVersion: publishedSkill.version } : {})
    }
  };
}

export class PlatformKernel {
  constructor(private readonly services: PlatformServices) {}

  async handleTask(input: PlatformHandleTaskInput): Promise<PlatformRunResult> {
    const lifecycleOwner = input.lifecycleOwner ?? "kernel";
    const providedTask = canReuseTask(input.existingTask, input.request)
      ? input.existingTask
      : undefined;
    const storedTask = !providedTask && lifecycleOwner === "external"
      ? await this.services.sessionStore.getTask(input.request.id)
      : undefined;
    const existingTask = providedTask ?? (canReuseTask(storedTask, input.request) ? storedTask : undefined);

    const providedSession = canReuseSession(input.existingSession, input.request)
      ? input.existingSession
      : undefined;
    const storedSession = !providedSession
      ? await this.services.sessionStore.get(input.request.sessionId)
      : undefined;
    const existingSession = providedSession ?? (canReuseSession(storedSession, input.request) ? storedSession : undefined);
    const workspaceInput: {
      workspaceId?: string;
      rootDir?: string;
      cwd?: string;
      sandboxProfile?: string;
    } = {};
    if (input.request.workspace?.workspaceId) {
      workspaceInput.workspaceId = input.request.workspace.workspaceId;
    } else if (existingSession?.workspaceId) {
      workspaceInput.workspaceId = existingSession.workspaceId;
    } else if (existingTask?.workspaceId) {
      workspaceInput.workspaceId = existingTask.workspaceId;
    }
    if (input.request.workspace?.rootDir) {
      workspaceInput.rootDir = input.request.workspace.rootDir;
    } else if (existingSession?.rootDir) {
      workspaceInput.rootDir = existingSession.rootDir;
    }
    if (input.request.workspace?.cwd) {
      workspaceInput.cwd = input.request.workspace.cwd;
    } else if (existingSession?.cwd) {
      workspaceInput.cwd = existingSession.cwd;
    }
    if (input.request.constraints?.sandboxProfile) {
      workspaceInput.sandboxProfile = input.request.constraints.sandboxProfile;
    }

    const workspace = await this.services.workspaceResolver.resolve(workspaceInput);

    const session: SessionContext = existingSession
      ? cloneExistingSession(existingSession)
      : {
          id: input.request.sessionId,
          threadId: input.request.threadId ?? existingTask?.threadId ?? this.services.ids.next("thread"),
          source: toSessionSource(input.request),
          memoryScopeOrder: input.request.memoryScopeHints ?? ["task", "session", "workspace", "user"],
          approvalMode: input.request.constraints?.approvalMode ?? "inherit",
          createdAt: this.services.clock.now(),
          updatedAt: this.services.clock.now()
        };

    if (input.request.workspace?.workspaceId) {
      session.workspaceId = input.request.workspace.workspaceId;
    } else if (!session.workspaceId && existingTask?.workspaceId) {
      session.workspaceId = existingTask.workspaceId;
    }

    if (input.request.requester.userId) {
      session.userId = input.request.requester.userId;
    }

    if (input.request.requester.channelId) {
      session.channelId = input.request.requester.channelId;
    }

    if (input.request.workspace?.rootDir) {
      session.rootDir = input.request.workspace.rootDir;
    }

    if (input.request.workspace?.cwd) {
      session.cwd = input.request.workspace.cwd;
    }

    session.updatedAt = this.services.clock.now();
    await this.services.sessionStore.upsert(session);

    const hintedTaskType = existingTask?.taskType ?? resolveTaskType(input.request);
    const routing = input.existingRouting
      ? { ...input.existingRouting }
      : existingTask?.routing
        ? { ...existingTask.routing }
        : await this.services.taskRouter.route({
            request: input.request,
            availableExecutionTargets: this.services.execution.targets.map((target) => target.kind)
          }).catch(() => createRoutingDecision(hintedTaskType));
    const taskType = routing.taskType;

    const task: TaskState = existingTask
      ? (() => {
          const nextTask: TaskState = {
            ...cloneExistingTask(existingTask),
            sessionId: session.id,
            threadId: existingTask.threadId ?? session.threadId,
            taskType,
            title: existingTask.title ?? createTaskTitle(input.request),
            status: "running",
            priority: input.request.priority,
            request: input.request,
            routing,
            updatedAt: this.services.clock.now(),
            ...(existingTask.startedAt ? {} : { startedAt: this.services.clock.now() })
          };

          delete nextTask.result;
          delete nextTask.error;
          delete nextTask.completedAt;
          delete nextTask.currentExecutionRunId;
          delete nextTask.executionTarget;
          delete nextTask.lastExecutionResult;
          nextTask.executionRuns = [];

          return nextTask;
        })()
      : {
          id: input.request.id,
          sessionId: session.id,
          threadId: session.threadId,
          taskType,
          title: createTaskTitle(input.request),
          status: "running",
          priority: input.request.priority,
          request: input.request,
          routing,
          artifactIds: [],
          executionRuns: [],
          createdAt: input.request.createdAt,
          updatedAt: this.services.clock.now(),
          startedAt: this.services.clock.now()
        };

    if (input.request.parentTaskId && !task.parentTaskId) {
      task.parentTaskId = input.request.parentTaskId;
    }

    if (workspace.workspaceId && !task.workspaceId) {
      task.workspaceId = workspace.workspaceId;
    }

    if (!existingTask) {
      await appendTaskTimeline(
        this.services,
        task,
        "task_created",
        `Task "${task.title}" created with routing mode ${routing.orchestrationMode ?? "none"}`,
        {
          taskType,
          requiresPlanner: routing.requiresPlanner,
          executionTarget: routing.executionTarget ?? "none"
        }
      );
    }

    let memoryBundle: ExecutionDispatchInput["memoryBundle"];
    if (routing.requiresMemoryRead && this.services.memoryStore) {
      const memoryQuery: MemoryBundleQuery = {
        objective: input.request.objective ?? input.request.instruction,
        taskId: task.id,
        sessionId: task.sessionId,
        preferredScopes: session.memoryScopeOrder
      };

      if (task.threadId) {
        memoryQuery.threadId = task.threadId;
      }

      if (task.workspaceId) {
        memoryQuery.workspaceId = task.workspaceId;
      }

      if (session.userId) {
        memoryQuery.userId = session.userId;
      }

      memoryBundle = await this.services.memoryStore.bundle(memoryQuery);
    }

    let learningRecallProfile: LearningRecallProfile | undefined;
    let prioritizedSkills = this.services.skillStore
      ? [...this.services.skillStore.list({ enabled: true })]
      : undefined;
    if (routing.requiresMemoryRead) {
      const learningRecall = await buildTaskLearningRecall(
        this.services,
        task,
        session,
        memoryBundle
      );
      memoryBundle = learningRecall.memoryBundle;
      learningRecallProfile = learningRecall.recallProfile;
      if (learningRecall.prioritizedSkills) {
        prioritizedSkills = learningRecall.prioritizedSkills;
      }
      const recallMetadata = buildRecallMetadata(learningRecallProfile);
      if (recallMetadata) {
        task.metadata = {
          ...(task.metadata ?? {}),
          platformLearning: {
            ...((task.metadata?.platformLearning as JsonObject | undefined) ?? {}),
            recall: recallMetadata
          }
        };
      }
    }

    let completionOverride: Pick<TaskPlanningResult, "summary" | "finalResponse" | "taskResultStatus"> | undefined;
    let governanceSweepArtifacts: Artifact[] = [];
    if (isPlatformLearningGovernanceSweepTask(task.request, task.taskType)) {
      const sweep = await runPlatformLearningGovernanceSweep({
        services: this.services,
        task,
        session
      });
      completionOverride = {
        summary: sweep.summary,
        finalResponse: sweep.finalResponse,
        taskResultStatus: "success"
      };
      governanceSweepArtifacts = [sweep.artifact];
      task.metadata = {
        ...(task.metadata ?? {}),
        platformLearning: {
          ...((task.metadata?.platformLearning as JsonObject | undefined) ?? {}),
          governanceSweep: sweep.metrics
        }
      };
    }

    let plannerResult: TaskPlanningResult | undefined;
    let orchestrationResult: TaskOrchestrationResult | undefined;
    if (!completionOverride && routing.requiresPlanner) {
      const conversationHistory = routing.requiresMemoryRead
        ? await buildConversationHistory(this.services, session, task.id)
        : undefined;

      await appendTaskTimeline(
        this.services,
        task,
        "planner_started",
        `Planner started for "${task.title}"`,
        {
          mode: routing.orchestrationMode ?? "planner",
          recalledLearningCount: learningRecallProfile?.matchedRecords.length ?? 0,
          recalledSkillCount: learningRecallProfile?.recalledSkills.length ?? 0
        }
      );

      const orchestrator = this.services.orchestration?.taskOrchestrator
        ?? new PlatformTaskOrchestrator(this.services.orchestration?.taskPlanner ?? new HeuristicTaskPlanner());
      const orchestrationInput: TaskOrchestrationInput = {
        task,
        ...(memoryBundle ? { memoryBundle } : {}),
        ...(conversationHistory ? { conversationHistory } : {}),
        ...(prioritizedSkills && prioritizedSkills.length > 0 ? { availableSkills: prioritizedSkills } : {}),
        ...(this.services.toolRegistry
          ? {
              availableTools: this.services.toolRegistry.listAll().map((tool) => ({
                name: tool.name,
                description: tool.description
              }))
            }
          : {}),
        workspace: {
          ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {}),
          ...(workspace.rootDir ? { rootDir: workspace.rootDir } : {}),
          ...(workspace.cwd ? { cwd: workspace.cwd } : {}),
          ...(workspace.sandboxProfile ? { sandboxProfile: workspace.sandboxProfile } : {}),
          readOnly: Boolean(task.request.constraints?.readOnly),
          hasWritableRoot: workspace.writeRoots.length > 0 && !task.request.constraints?.readOnly
        },
        runtime: {
          availableExecutionTargets: this.services.execution.targets,
          preferredExecutionTarget: routing.executionTarget ?? "none",
          approvalMode: task.request.constraints?.approvalMode ?? session.approvalMode,
          maxPlanDepth: task.request.constraints?.maxPlanDepth ?? MAX_SUBAGENT_DEPTH,
          maxExecutionRuns: task.request.constraints?.maxExecutionRuns ?? 1,
          maxSiblingSubagents: task.request.constraints?.maxSiblingSubagents ?? MAX_SIBLING_SUBAGENTS,
          maxConcurrentExecutionRuns: task.request.constraints?.maxConcurrentExecutionRuns
            ?? task.request.constraints?.maxExecutionRuns
            ?? 1,
          maxConcurrentMemoryJobs: task.request.constraints?.maxConcurrentMemoryJobs ?? 1,
          agentLoopAvailable: Boolean(this.services.agentLoopClient && this.services.toolRegistry)
        },
        ...(learningRecallProfile
          ? {
              recall: {
                matchedRecordIds: learningRecallProfile.matchedRecords.map((record) => record.recordId),
                recalledSkillIds: learningRecallProfile.recalledSkills,
                learningHighlights: learningRecallProfile.learningHighlights,
                learningWarnings: learningRecallProfile.learningWarnings,
                recommendedActions: learningRecallProfile.recommendedActions
              }
            }
          : {}),
        now: this.services.clock.now(),
        nextId: (prefix: string) => this.services.ids.next(prefix)
      };

      orchestrationResult = await orchestrator.orchestrate(orchestrationInput);
      plannerResult = {
        plan: orchestrationResult.plan,
        summary: orchestrationResult.summary,
        plannerUsed: orchestrationResult.plannerUsed,
        ...(orchestrationResult.finalResponse ? { finalResponse: orchestrationResult.finalResponse } : {}),
        ...(orchestrationResult.taskResultStatus ? { taskResultStatus: orchestrationResult.taskResultStatus } : {})
      };

      task.plan = plannerResult.plan;
      const activeStepId = activePlanStepId(plannerResult.plan);
      if (activeStepId) {
        task.activeStepId = activeStepId;
      }
      task.progress = {
        totalSteps: plannerResult.plan.steps.length,
        completedSteps: countCompletedPlanSteps(plannerResult.plan),
        lastMessage: plannerResult.summary
      };
      const orchestrationMetadata = buildOrchestrationMetadata(orchestrationResult);
      if (orchestrationMetadata) {
        task.metadata = {
          ...(task.metadata ?? {}),
          orchestration: orchestrationMetadata
        };
      }

      await appendTaskTimeline(
        this.services,
        task,
        "planner_completed",
        `Planner completed for "${task.title}"`,
        {
          stepCount: plannerResult.plan.steps.length,
          mode: plannerResult.plan.mode,
          status: plannerResult.plan.status,
          plannerUsed: plannerResult.plannerUsed ?? "heuristic",
          executionMode: orchestrationResult?.decision.execution.mode ?? "none",
          subagentRequestCount: orchestrationResult?.subagentRequests.length ?? 0
        }
      );
      if (orchestrationResult) {
        await appendTaskTimeline(
          this.services,
          task,
          "planner_completed",
          `Orchestration decision: ${orchestrationResult.decision.mode} via ${orchestrationResult.decision.execution.mode}`,
          {
            orchestrationRunId: orchestrationResult.runId,
            plannerUsed: orchestrationResult.plannerUsed,
            sandboxDecision: orchestrationResult.decision.sandbox.decision,
            executionMode: orchestrationResult.decision.execution.mode,
            subagentRequestCount: orchestrationResult.subagentRequests.length
          }
        );
      }
    }

    // E1: Subagent execution loop
    const currentDepth = input.depth ?? 0;
    if (plannerResult) {
      const maxSubagentDepth = Math.max(0, orchestrationResult?.decision.subagents.maxDepth
        ?? task.request.constraints?.maxPlanDepth
        ?? MAX_SUBAGENT_DEPTH);
      const maxSiblingSubagents = Math.max(0, orchestrationResult?.decision.subagents.maxSiblingSubagents
        ?? task.request.constraints?.maxSiblingSubagents
        ?? MAX_SIBLING_SUBAGENTS);
      const subagentStepIds = new Set(
        orchestrationResult?.subagentRequests.map((request) => request.stepId) ?? []
      );
      const candidateSubtaskSteps = plannerResult.plan.steps
        .filter((s) => s.kind === "subtask" || subagentStepIds.has(s.id));
      const subtaskSteps = candidateSubtaskSteps.slice(0, maxSiblingSubagents);
      const skippedSiblingCount = Math.max(0, candidateSubtaskSteps.length - subtaskSteps.length);

      if (skippedSiblingCount > 0) {
        await appendTaskTimeline(
          this.services,
          task,
          "subagent_dispatched",
          `Skipped ${skippedSiblingCount} subagent step(s): max sibling limit ${maxSiblingSubagents} reached`,
          {
            skippedSiblingCount,
            maxSiblingSubagents
          }
        );
      }

      if (currentDepth >= maxSubagentDepth) {
        if (subtaskSteps.length > 0) {
          await appendTaskTimeline(
            this.services,
            task,
            "subagent_dispatched",
            `Skipped ${subtaskSteps.length} subagent step(s): max depth ${maxSubagentDepth} reached`,
            { subtaskCount: subtaskSteps.length, depth: currentDepth, maxSubagentDepth }
          );
        }
      } else if (subtaskSteps.length > 0) {
        await appendTaskTimeline(
          this.services,
          task,
          "subagent_dispatched",
          `Dispatching ${subtaskSteps.length} subagent(s) at depth ${currentDepth + 1}`,
          { stepCount: subtaskSteps.length, depth: currentDepth + 1 }
        );

      const dispatchInput: Parameters<typeof dispatchSubagentRuns>[0] = {
          parentTaskId: task.id,
          sessionId: task.sessionId,
          depth: currentDepth + 1,
          now: this.services.clock.now(),
          tasks: subtaskSteps.map((step) => {
            const request = orchestrationResult?.subagentRequests.find((candidate) => candidate.stepId === step.id);
            return {
              purpose: request?.purpose ?? inferSubagentPurpose(step),
              ...(request?.executionTarget ? { executionTarget: request.executionTarget } : {}),
              metadata: {
                stepId: step.id,
                stepTitle: step.title,
                ...(request?.reason ? { orchestrationReason: request.reason } : {})
              }
            };
          }),
          nextId: (prefix) => this.services.ids.next(prefix)
        };
        if (orchestrationResult?.decision.subagents.mode) {
          dispatchInput.mode = orchestrationResult.decision.subagents.mode;
        }
        if (task.threadId) dispatchInput.threadId = task.threadId;
        if (task.workspaceId) dispatchInput.workspaceId = task.workspaceId;
        if (this.services.subagentConfigRegistry) {
          dispatchInput.configRegistry = this.services.subagentConfigRegistry;
        }

        const subagentRuns = await dispatchSubagentRuns(dispatchInput);

        for (let i = 0; i < subagentRuns.length; i++) {
          const run = subagentRuns[i];
          const step = subtaskSteps[i];
          if (!run || !step) continue;

          this.services.subagentRegistry?.register(run);
          step.subtaskId = run.id;
          this.services.subagentRegistry?.updateStatus(run.id, "running");

          const subInstruction = step.title + (step.summary ? `\n\n${step.summary}` : "");
          const subRequest: TaskRequest = {
            id: run.id,
            sessionId: task.sessionId,
            parentTaskId: task.id,
            priority: task.priority,
            title: step.title,
            instruction: subInstruction,
            requester: { source: "subagent", agentId: run.id },
            inputArtifactIds: [],
            createdAt: this.services.clock.now()
          };
          if (task.request.workspace) {
            subRequest.workspace = task.request.workspace;
          }

          try {
            await this.handleTask({ request: subRequest, depth: currentDepth + 1 });
            this.services.subagentRegistry?.updateStatus(run.id, "completed");
          } catch (err: unknown) {
            this.services.subagentRegistry?.updateStatus(run.id, "failed");
            await appendTaskTimeline(
              this.services,
              task,
              "subagent_dispatched",
              `Subagent ${run.id} failed: ${err instanceof Error ? err.message : String(err)}`,
              { runId: run.id, failed: true }
            );
          }
        }
      }
    }

    const plannerArtifacts = plannerResult
      ? createPlannerArtifacts({
          task,
          plannerResult,
          createdAt: this.services.clock.now()
        })
      : [];

    let executionResult: ExecutionResult | undefined;

    // F2: Agent loop — multi-turn LLM + tool-calling execution
    const preferredExecutionMode = orchestrationResult?.decision.execution.mode;
    const shouldExecute = orchestrationResult
      ? orchestrationResult.decision.execution.shouldExecute
      : Boolean(routing.executionTarget && routing.executionTarget !== "none");

    if (!completionOverride
      && shouldExecute
      && preferredExecutionMode === "agent_loop"
      && this.services.agentLoopClient
      && this.services.toolRegistry) {
      const targetKind = orchestrationResult?.decision.execution.targetKind && orchestrationResult.decision.execution.targetKind !== "none"
        ? orchestrationResult.decision.execution.targetKind
        : routing.executionTarget;
      const agentTarget = this.services.execution.targets.find((target) => target.kind === targetKind)
        ?? this.services.execution.targets[0];
      if (!agentTarget) {
        throw new Error("No execution target registered for platform agent loop");
      }

      const run = createExecutionRun(this.services, task, agentTarget);
      task.executionTarget = agentTarget.kind;
      task.currentExecutionRunId = run.id;
      task.executionRuns = [run];

      const skillPrompt = prioritizedSkills && prioritizedSkills.length > 0
        ? prioritizedSkills
            .map((s) => `- ${s.name}: ${s.description}`)
            .join("\n")
        : "";
      const learningRecallPrompt = renderLearningRecallPrompt(learningRecallProfile);

      const systemParts = [
        `You are an AI agent executing a task. Use the provided tools to accomplish the goal.`,
        plannerResult?.summary ? `\nPlan summary: ${plannerResult.summary}` : "",
        skillPrompt ? `\nAvailable skills:\n${skillPrompt}` : "",
        learningRecallPrompt ? `\n${learningRecallPrompt}` : ""
      ].filter(Boolean).join("");

      await appendTaskTimeline(
        this.services,
        task,
        "execution_started",
        `Agent loop started for "${task.title}"`,
        {
          executionTarget: agentTarget.kind,
          runId: run.id,
          mode: "agent_loop",
          recalledLearningCount: learningRecallProfile?.matchedRecords.length ?? 0,
          recalledSkillCount: learningRecallProfile?.recalledSkills.length ?? 0
        }
      );

      const llmClient = this.services.agentLoopClient;
      const toolRegistry = this.services.toolRegistry;
      const toolContext = this.services.toolContextResolver?.({
        task,
        session,
        workspace
      }) ?? {
        taskId: task.id,
        sessionId: session.id,
        taskType: task.taskType,
        approvalMode: task.request.constraints?.approvalMode && task.request.constraints.approvalMode !== "inherit"
          ? task.request.constraints.approvalMode
          : session.approvalMode,
        workspace: {
          ...(workspace.rootDir ? { rootDir: workspace.rootDir } : {}),
          ...(workspace.cwd ? { cwd: workspace.cwd } : {}),
          readRoots: workspace.readRoots,
          writeRoots: workspace.writeRoots,
          ...(workspace.sandboxProfile ? { sandboxProfile: workspace.sandboxProfile } : {}),
          ...(typeof task.request.constraints?.readOnly === "boolean"
            ? { readOnly: task.request.constraints.readOnly }
            : {})
        },
        ...(this.services.policyEngine ? { policyEngine: this.services.policyEngine } : {})
      };

      const agentResult = await runWithToolExecutionContext(toolContext, () => runAgentLoop({
        llmClient,
        toolRegistry,
        systemPrompt: systemParts,
        instruction: task.request.instruction,
        maxTurns: 40,
        timeoutMs: 300_000
      }));

      executionResult = {
        runId: run.id,
        status: agentResult.status === "completed" ? "success" : "partial",
        summary: agentResult.finalResponse || `Agent finished with status: ${agentResult.status}`,
        artifacts: [],
        fileChanges: [],
        events: [{
          type: "status",
          message: `Agent loop completed: ${agentResult.status}`,
          timestamp: this.services.clock.now(),
          data: {
            agentStatus: agentResult.status,
            turns: agentResult.turns,
            toolCallCount: agentResult.toolCallCount
          }
        }],
        completedAt: this.services.clock.now()
      };

      run.status = mapExecutionStatusToRunStatus(executionResult);
      run.result = executionResult;
      run.completedAt = executionResult.completedAt;
      run.updatedAt = this.services.clock.now();
      task.lastExecutionResult = executionResult;

      if (task.plan) {
        task.plan = finalizePlannedExecution(task.plan, {
          now: this.services.clock.now(),
          executionStatus: executionResult.status,
          executionSummary: executionResult.summary
        });
        const activeStepId = activePlanStepId(task.plan);
        if (activeStepId) {
          task.activeStepId = activeStepId;
        } else {
          delete task.activeStepId;
        }
      }

      await appendTaskTimeline(
        this.services,
        task,
        "execution_completed",
        `Agent loop completed: ${agentResult.status} (${agentResult.turns} turns, ${agentResult.toolCallCount} tool calls)`,
        {
          executionTarget: agentTarget.kind,
          runId: run.id,
          agentStatus: agentResult.status,
          turns: agentResult.turns,
          toolCallCount: agentResult.toolCallCount
        }
      );
    } else if (!completionOverride
      && shouldExecute
      && preferredExecutionMode !== "none"
      && (orchestrationResult?.decision.execution.targetKind ?? routing.executionTarget)
      && (orchestrationResult?.decision.execution.targetKind ?? routing.executionTarget) !== "none") {
      const routeInput: ExecutionRoutingInput = {
        task,
        availableTargets: this.services.execution.targets
      };

      if (orchestrationResult?.decision.execution.targetKind && orchestrationResult.decision.execution.targetKind !== "none") {
        routeInput.preferredTarget = orchestrationResult.decision.execution.targetKind;
      } else if (routing.executionTarget) {
        routeInput.preferredTarget = routing.executionTarget;
      }

      const resolvedTarget = await this.services.executionRouter.resolveTarget(routeInput).catch(() =>
        selectExecutionTarget(routeInput)
      );

      const adapter = this.services.execution.adapters[resolvedTarget.kind] as ExecutionAdapter | undefined;
      if (!adapter) {
        throw new Error(`No execution adapter registered for ${resolvedTarget.kind}`);
      }

      const run = createExecutionRun(this.services, task, resolvedTarget);
      task.executionTarget = resolvedTarget.kind;
      task.currentExecutionRunId = run.id;
      task.executionRuns = [run];

      await appendTaskTimeline(
        this.services,
        task,
        "execution_started",
        `Execution started on ${resolvedTarget.displayName}`,
        {
          executionTarget: resolvedTarget.kind,
          runId: run.id,
          recalledLearningCount: learningRecallProfile?.matchedRecords.length ?? 0,
          recalledSkillCount: learningRecallProfile?.recalledSkills.length ?? 0
        }
      );

      const dispatchInput: ExecutionDispatchInput = {
        task,
        run,
        metadata: {
          workspaceRoot: workspace.rootDir ?? ""
        }
      };

      if (task.request.inputArtifactIds.length > 0 && this.services.artifactStore) {
        const inputArtifacts = await Promise.all(
          task.request.inputArtifactIds.map(async (artifactId) => this.services.artifactStore?.get(artifactId))
        );
        (dispatchInput as ExecutionDispatchInput & { resolvedInputArtifacts?: Artifact[] }).resolvedInputArtifacts =
          inputArtifacts.filter((artifact): artifact is Artifact => artifact !== undefined);
      }

      if (memoryBundle) {
        dispatchInput.memoryBundle = memoryBundle;
      }

      executionResult = await adapter.execute(dispatchInput);
      run.status = mapExecutionStatusToRunStatus(executionResult);
      run.result = executionResult;
      run.completedAt = executionResult.completedAt;
      run.updatedAt = this.services.clock.now();

      task.lastExecutionResult = executionResult;

      if (task.plan) {
        task.plan = finalizePlannedExecution(task.plan, {
          now: this.services.clock.now(),
          executionStatus: executionResult.status,
          executionSummary: executionResult.summary
        });
        const activeStepId = activePlanStepId(task.plan);
        if (activeStepId) {
          task.activeStepId = activeStepId;
        } else {
          delete task.activeStepId;
        }
      }

      await appendTaskTimeline(
        this.services,
        task,
        "execution_completed",
        `Execution completed with status ${executionResult.status}`,
        {
          executionTarget: resolvedTarget.kind,
          runId: run.id,
          status: executionResult.status,
          artifactCount: executionResult.artifacts.length,
          fileChangeCount: executionResult.fileChanges.length
        }
      );

      const syncedFileCount = await syncExecutionFileChanges(this.services, task, executionResult);
      if (syncedFileCount > 0) {
        await appendTaskTimeline(
          this.services,
          task,
          "memory_sync_triggered",
          `Triggered memory sync for ${syncedFileCount} workspace file change(s)`,
          {
            runId: run.id,
            fileChangeCount: syncedFileCount
          }
        );
      }
    }

    const taskArtifacts = [...governanceSweepArtifacts, ...plannerArtifacts, ...(executionResult?.artifacts ?? [])];
    task.artifactIds = await persistArtifacts(this.services, taskArtifacts);

    if (task.artifactIds.length > 0) {
      await appendTaskTimeline(
        this.services,
        task,
        "artifacts_persisted",
        `Persisted ${task.artifactIds.length} artifact(s) for "${task.title}"`,
        {
          artifactCount: task.artifactIds.length
        }
      );
    }

    const memoryRecordIds = await persistTaskMemoryRecords(
      this.services,
      task,
      executionResult,
      plannerResult,
      plannerArtifacts
    );

    if (memoryRecordIds.length > 0) {
      await appendTaskTimeline(
        this.services,
        task,
        "memory_persisted",
        `Persisted ${memoryRecordIds.length} memory record(s) for "${task.title}"`,
        {
          memoryRecordCount: memoryRecordIds.length
        }
      );
    }

    task.result = createTaskResult(
      this.services,
      task,
      executionResult,
      memoryRecordIds,
      completionOverride ?? plannerResult,
      task.artifactIds
    );
    if (learningRecallProfile) {
      task.result.outputs = {
        ...(task.result.outputs ?? {}),
        platformLearningRecall: {
          matchedRecordIds: learningRecallProfile.matchedRecords.map((record) => record.recordId),
          recalledSkillIds: learningRecallProfile.recalledSkills,
          recommendedActions: learningRecallProfile.recommendedActions
        }
      };
    }
    if (orchestrationResult) {
      task.result.outputs = {
        ...(task.result.outputs ?? {}),
        orchestration: {
          runId: orchestrationResult.runId,
          plannerUsed: orchestrationResult.plannerUsed,
          summary: orchestrationResult.summary,
          decision: JSON.parse(JSON.stringify(orchestrationResult.decision)) as JsonObject,
          diagnostics: JSON.parse(JSON.stringify(orchestrationResult.diagnostics)) as JsonObject,
          subagentRequests: JSON.parse(JSON.stringify(orchestrationResult.subagentRequests)) as JsonObject
        }
      };
    }
    task.status = mapExecutionStatusToTaskStatus(executionResult);
    task.updatedAt = this.services.clock.now();
    task.completedAt = this.services.clock.now();

    if (completionOverride) {
      task.progress = {
        totalSteps: 1,
        completedSteps: 1,
        lastMessage: task.result.summary
      };
    } else if (task.plan) {
      task.progress = {
        totalSteps: task.plan.steps.length,
        completedSteps: countCompletedPlanSteps(task.plan),
        lastMessage: task.result.summary
      };
    } else {
      task.progress = {
        completedSteps: routing.executionTarget && routing.executionTarget !== "none" ? 1 : 0,
        lastMessage: task.result.summary
      };

      if (!routing.requiresPlanner) {
        task.progress.totalSteps = 1;
      }
    }

    await appendTaskTimeline(
      this.services,
      task,
      "task_completed",
      `Task "${task.title}" completed with status ${task.result.status}`,
      {
        status: task.result.status,
        artifactCount: task.result.artifactIds.length,
        memoryRecordCount: task.result.memoryRecordIds.length
      }
    );

    const crystallization = await attemptSkillCrystallization(
      this.services,
      task,
      executionResult
    );
    if (crystallization.crystallized) {
      await appendTaskTimeline(
        this.services,
        task,
        "skill_crystallized",
        `Skill crystallized: ${crystallization.skillId} (${crystallization.reason})`,
        { skillId: crystallization.skillId ?? "" }
      );
    }

    const learningTimeline = await this.services.sessionStore.listTimeline({ taskId: task.id });
    const learningRecord = buildLearningRecord({
      task,
      session,
      ...(executionResult ? { executionResult } : {}),
      timeline: learningTimeline,
      crystallization,
      generatedAt: this.services.clock.now()
    });
    const learningPersistence = await persistLearningRecord(
      this.services.learningStore,
      learningRecord
    );
    const operationalLearningStore = ensureOperationalLearningStore(this.services.learningStore);
    attachLearningToTask(task, learningRecord, learningPersistence);
    const learningPolicyDecision = evaluateTaskLearningPolicy({
      task,
      session,
      reflection: learningRecord,
      generatedAt: this.services.clock.now()
    });
    if (operationalLearningStore) {
      const learningDomain = createLearningDomain({
        store: operationalLearningStore,
        clock: this.services.clock,
        ids: this.services.ids
      });
      const insightSeed = buildTaskLearningInsightSeed(
        {
          task,
          session,
          reflection: learningRecord,
          generatedAt: this.services.clock.now()
        },
        learningPolicyDecision
      );
      if (insightSeed) {
        const insightRecord = await learningDomain.captureLearning({
          title: insightSeed.title,
          summary: insightSeed.summary,
          ownership: {
            primary: {
              kind: "task",
              id: task.id
            },
            ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
            sessionId: task.sessionId,
            ...(task.threadId ? { threadId: task.threadId } : {}),
            taskId: task.id,
            timelineEventIds: learningTimeline.map((event) => event.id)
          },
          author: buildLearningActorRef(),
          tags: insightSeed.tags,
          evidence: {
            timelineEventIds: learningTimeline.map((event) => event.id),
            artifactIds: [...task.result.artifactIds],
            executionRunIds: [...task.result.executionRunIds],
            memoryRecordIds: [...task.result.memoryRecordIds],
            relatedRecordIds: [learningRecord.id],
            taskResultId: task.result.id
          },
          metadata: insightSeed.metadata,
          content: insightSeed.content
        });
        task.metadata = {
          ...(task.metadata ?? {}),
          platformLearning: {
            ...((task.metadata?.platformLearning as JsonObject | undefined) ?? {}),
            insightRecordId: insightRecord.id,
            policyReasons: learningPolicyDecision.reasons
          }
        };
      }
    }
    if (this.services.memoryStore) {
      const workspaceId = task.workspaceId ?? session.workspaceId;
      const [existingUserModelRecord, existingWorkspaceRecallRecord] = await Promise.all([
        session.userId
          ? findExistingLearningMemoryRecord(this.services, {
              scope: "user",
              scopeId: session.userId,
              tag: "user_model",
              id: `user:${session.userId}:learning_user_model`
            })
          : Promise.resolve(undefined),
        workspaceId
          ? findExistingLearningMemoryRecord(this.services, {
              scope: "workspace",
              scopeId: workspaceId,
              tag: "recall_index",
              id: `workspace:${workspaceId}:learning_recall_index`
            })
          : Promise.resolve(undefined)
      ]);
      const learningMemoryRecords = buildTaskLearningMemoryRecords({
        decision: learningPolicyDecision,
        task,
        session,
        reflection: learningRecord,
        generatedAt: this.services.clock.now(),
        ...(existingUserModelRecord ? { existingUserModelRecord } : {}),
        ...(existingWorkspaceRecallRecord ? { existingWorkspaceRecallRecord } : {})
      });
      if (learningMemoryRecords.length > 0) {
        const result = await this.services.memoryStore.batchUpsert(learningMemoryRecords);
        const memoryIds = result.results
          .filter((entry) => entry.status !== "rejected")
          .map((entry) => entry.recordId);
        task.metadata = {
          ...(task.metadata ?? {}),
          platformLearning: {
            ...((task.metadata?.platformLearning as JsonObject | undefined) ?? {}),
            learningPolicyVersion: "learning_policy_v2",
            learningPolicyMemoryRecordIds: memoryIds
          }
        };
      }
    }
    let skillOutcomeRecord: SkillCrystallizationOutcomeRecord | undefined;
    if (operationalLearningStore && task.result) {
      const learningDomain = createLearningDomain({
        store: operationalLearningStore,
        clock: this.services.clock,
        ids: this.services.ids
      });
      const proposedSkill = buildOutcomeProposedSkill(task, crystallization);
      skillOutcomeRecord = await learningDomain.captureSkillCrystallizationOutcome({
        title: `Skill candidate for ${task.title}`,
        summary: proposedSkill
          ? `Skill candidate ${proposedSkill.id} proposed from task ${task.id}.`
          : `Skill crystallization skipped for task ${task.id}.`,
        ownership: {
          primary: {
            kind: "task",
            id: task.id
          },
          ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
          sessionId: task.sessionId,
          ...(task.threadId ? { threadId: task.threadId } : {}),
          taskId: task.id,
          timelineEventIds: learningTimeline.map((event) => event.id)
        },
        author: buildLearningActorRef(),
        tags: [
          "skill-candidate",
          task.taskType,
          ...(proposedSkill ? ["proposed"] : ["skipped"])
        ],
        evidence: {
          timelineEventIds: learningTimeline.map((event) => event.id),
          artifactIds: [...task.result.artifactIds],
          executionRunIds: [...task.result.executionRunIds],
          memoryRecordIds: [...task.result.memoryRecordIds],
          relatedRecordIds: [learningRecord.id],
          taskResultId: task.result.id
        },
        approvalMode: proposedSkill ? "human_or_policy" : "none",
        autoRequestApproval: Boolean(proposedSkill),
        content: {
          outcome: proposedSkill ? "proposed" : "skipped",
          reason: crystallization.reason,
          sourceLearningRecordIds: [learningRecord.id],
          ...(proposedSkill ? { proposedSkill } : {}),
          blockers: proposedSkill ? [] : [crystallization.reason]
        },
        metadata: {
          taskId: task.id,
          sessionId: task.sessionId,
          ...(task.threadId ? { threadId: task.threadId } : {}),
          ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
          ...(crystallization.skillId ? { skillId: crystallization.skillId } : {}),
          automationPolicy: "repeated_success_auto_promotion_v1"
        }
      });
    }
    if (operationalLearningStore) {
      const relatedRecords = await loadLearningRecallRecords(this.services, task, session);
      const relatedEventsByRecordId = new Map<string, LearningWorkflowEvent[]>();
      await Promise.all(
        relatedRecords.map(async (record) => {
          const events = await operationalLearningStore.listEvents({ recordId: record.id });
          relatedEventsByRecordId.set(record.id, events);
        })
      );
      const automationDecision = evaluateLearningAutomation({
        task,
        session,
        generatedAt: this.services.clock.now(),
        reflection: learningRecord,
        relatedRecords,
        relatedEventsByRecordId,
        ...(learningRecallProfile ? { recallProfile: learningRecallProfile } : {}),
        ...(skillOutcomeRecord ? { currentSkillOutcomeRecord: skillOutcomeRecord } : {})
      });

      for (const recordId of automationDecision.effectEvaluationRecordIds) {
        const record = relatedRecords.find((entry) => entry.id === recordId);
        if (!record) {
          continue;
        }

        const nextRecord = withLearningEffectiveness(
          record,
          automationDecision.effectOutcome,
          this.services.clock.now(),
          task.id
        );
        await operationalLearningStore.upsert(nextRecord);
        await appendLearningWorkflowEvent(
          this.services,
          nextRecord,
          "effect_evaluated",
          this.services.clock.now(),
          {
            actor: buildLearningPolicyActor(),
            note: automationDecision.effectOutcome === "helpful"
              ? `Task ${task.id} succeeded after using recalled learning.`
              : `Task ${task.id} still needs review after using recalled learning.`,
            metadata: {
              taskId: task.id,
              outcome: automationDecision.effectOutcome
            }
          }
        );
      }

      for (const recordId of automationDecision.nudgeRecordIds) {
        const record = relatedRecords.find((entry) => entry.id === recordId);
        if (!record) {
          continue;
        }
        const automationMetadata = record.metadata?.automation as JsonObject | undefined;
        const currentNudgeCount = typeof automationMetadata?.nudgeCount === "number"
          ? automationMetadata.nudgeCount
          : 0;
        const nextRecord = withLearningAutomationMetadata(
          record,
          this.services.clock.now(),
          {
            nudgeCount: currentNudgeCount + 1,
            lastNudgedAt: this.services.clock.now()
          }
        );
        await operationalLearningStore.upsert(nextRecord);
        await appendLearningWorkflowEvent(
          this.services,
          nextRecord,
          "automation_nudged",
          this.services.clock.now(),
          {
            actor: buildLearningPolicyActor(),
            note: "Automation nudged this learning record because it still requires governance follow-up.",
            metadata: {
              taskId: task.id,
              repeatedSuccessCount: automationDecision.repeatedSuccessCount
            }
          }
        );
      }

      let failureRelearningRecordId: string | undefined;
      if (automationDecision.shouldCreateFailureRelearning) {
        const learningDomain = createLearningDomain({
          store: operationalLearningStore,
          clock: this.services.clock,
          ids: this.services.ids
        });
        const failureRelearningRecord = await learningDomain.captureLearning({
          title: `Failure-driven re-learning for ${task.title}`,
          summary: `Task ${task.id} failed or remained partial; capture a re-learning instruction before the next retry.`,
          ownership: {
            primary: {
              kind: "task",
              id: task.id
            },
            ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
            sessionId: task.sessionId,
            ...(task.threadId ? { threadId: task.threadId } : {}),
            taskId: task.id,
            timelineEventIds: learningTimeline.map((event) => event.id)
          },
          author: buildLearningPolicyActor(),
          tags: ["failure-driven", "relearning", task.taskType],
          evidence: {
            timelineEventIds: learningTimeline.map((event) => event.id),
            artifactIds: [...task.result.artifactIds],
            executionRunIds: [...task.result.executionRunIds],
            memoryRecordIds: [...task.result.memoryRecordIds],
            relatedRecordIds: uniqueStrings([
              learningRecord.id,
              ...(learningRecallProfile?.effectEvaluationRecordIds ?? [])
            ]),
            taskResultId: task.result.id
          },
          metadata: {
            taskId: task.id,
            sessionId: task.sessionId,
            ...(task.threadId ? { threadId: task.threadId } : {}),
            ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
            failureDriven: true
          },
          content: {
            statement: `Re-learn the failed ${task.taskType} path before retrying task ${task.id}.`,
            category: task.taskType === "coding" ? "execution" : "coordination",
            applicability: task.workspaceId ? "workspace" : "session",
            confidence: 0.9,
            evidence: [...learningRecord.content.whatFailed],
            recommendedActions: uniqueStrings([
              ...learningRecord.content.followUps,
              "Inspect the recalled learning and compare it with the failed outcome before retrying."
            ]),
            invalidationSignals: ["A future successful run shows this failure-specific guidance is obsolete."]
          }
        });
        failureRelearningRecordId = failureRelearningRecord.id;
        await appendLearningWorkflowEvent(
          this.services,
          learningRecord,
          "relearning_requested",
          this.services.clock.now(),
          {
            actor: buildLearningPolicyActor(),
            note: "Failure-driven re-learning was requested for this task outcome.",
            metadata: {
              taskId: task.id,
              relearningRecordId: failureRelearningRecord.id
            }
          }
        );
      }

      let autoPromotedSkillId: string | undefined;
      if (automationDecision.shouldAutoPromoteSkill && skillOutcomeRecord) {
        const learningDomain = createLearningDomain({
          store: operationalLearningStore,
          clock: this.services.clock,
          ids: this.services.ids
        });
        const approvedTransition = await learningDomain.transitionRecord(skillOutcomeRecord.id, {
          type: "decide_approval",
          decision: {
            decision: "approved",
            actor: buildLearningPolicyActor(),
            note: `Auto-approved after ${automationDecision.repeatedSuccessCount} repeated successful ${task.taskType} runs.`,
            policyReference: "repeated_success_auto_promotion_v1",
            metadata: {
              repeatedSuccessCount: automationDecision.repeatedSuccessCount
            }
          }
        });
        const approvedRecord = publishSkillFromLearningRecord(
          this.services,
          approvedTransition.record as SkillCrystallizationOutcomeRecord,
          this.services.clock.now()
        );
        await operationalLearningStore.upsert(approvedRecord);
        await appendLearningWorkflowEvent(
          this.services,
          approvedRecord,
          "policy_flagged",
          this.services.clock.now(),
          {
            actor: buildLearningPolicyActor(),
            note: "Learning policy flagged this candidate for automatic promotion.",
            metadata: {
              taskId: task.id,
              repeatedSuccessCount: automationDecision.repeatedSuccessCount
            }
          }
        );

        const appliedTransition = await learningDomain.transitionRecord(approvedRecord.id, {
          type: "apply",
          actor: buildLearningPolicyActor(),
          note: "Applied automatically after repeated successful reuse."
        });
        skillOutcomeRecord = publishSkillFromLearningRecord(
          this.services,
          appliedTransition.record as SkillCrystallizationOutcomeRecord,
          this.services.clock.now()
        );
        await operationalLearningStore.upsert(skillOutcomeRecord);
        autoPromotedSkillId = skillOutcomeRecord.content.publishedSkillId;
      }

      task.metadata = {
        ...(task.metadata ?? {}),
        platformLearning: {
          ...((task.metadata?.platformLearning as JsonObject | undefined) ?? {}),
          automation: {
            repeatedSuccessCount: automationDecision.repeatedSuccessCount,
            recentFailureCount: automationDecision.recentFailureCount,
            nudgedRecordIds: automationDecision.nudgeRecordIds,
            effectEvaluationRecordIds: automationDecision.effectEvaluationRecordIds,
            ...(failureRelearningRecordId ? { failureRelearningRecordId } : {}),
            ...(autoPromotedSkillId ? { autoPromotedSkillId } : {}),
            decisionSummary: automationDecision.summary
          }
        }
      };
    }
    await appendTaskTimeline(
      this.services,
      task,
      "learning_recorded",
      `Learning record captured for "${task.title}"`,
      {
        learningRecordId: learningRecord.id,
        learningStatus: learningRecord.status,
        persistenceMode: learningPersistence.mode,
        persistenceStatus: learningPersistence.status,
        recalledLearningCount: learningRecallProfile?.matchedRecords.length ?? 0
      }
    );
    task.updatedAt = this.services.clock.now();

    session.activeTaskId = task.id;
    session.updatedAt = this.services.clock.now();
    await this.services.sessionStore.upsert(session);
    const binding: SessionTaskBinding = {
      sessionId: session.id,
      taskId: task.id
    };

    if (task.threadId) {
      binding.threadId = task.threadId;
    }

    if (lifecycleOwner === "kernel") {
      await this.services.sessionStore.bindTask(binding);
      await this.services.sessionStore.attachTaskState(task);
    }

    return {
      session,
      task
    };
  }
}
