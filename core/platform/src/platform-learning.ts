import type { TaskTimelineEvent } from "@engram/core-sessions";
import { ensureOperationalLearningStore } from "@engram/core-learning";
import type {
  LearningRecord,
  LearningStore,
  LearningWorkflowEvent,
  ReflectionLearningRecord
} from "@engram/core-learning";
import type {
  ExecutionResult,
  JsonObject,
  SessionContext,
  SkillSnapshot,
  TaskState,
  Timestamp
} from "@engram/shared-types";

export const PLATFORM_LEARNING_SCHEMA_VERSION = "platform_learning_v1";

const MAX_REFLECTION_ITEMS = 6;
const MAX_SUMMARY_LENGTH = 240;
const MAX_EVIDENCE_LENGTH = 180;

export type LearningCrystallizationOutcome = {
  attempted: boolean;
  crystallized: boolean;
  reason: string;
  skillId?: string;
  proposedSkill?: SkillSnapshot;
  proposedContent?: string;
};

export type LearningPersistence = {
  mode: "learning_store" | "embedded_only";
  recordId: string;
  status: "created" | "updated" | "skipped" | "rejected";
  detail?: string;
};

export type BuildLearningRecordInput = {
  task: TaskState;
  session: SessionContext;
  executionResult?: ExecutionResult;
  timeline: TaskTimelineEvent[];
  crystallization: LearningCrystallizationOutcome;
  generatedAt: Timestamp;
};

function truncateText(value: string, limit: number): string {
  const normalized = value.trim();
  if (normalized.length <= limit) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(0, limit - 1)).trimEnd()}...`;
}

function pushUnique(values: string[], value: string | undefined): void {
  if (!value) {
    return;
  }

  const normalized = value.trim();
  if (!normalized || values.includes(normalized)) {
    return;
  }

  values.push(normalized);
}

function cloneJsonObject(value: unknown): JsonObject | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

function buildReflectionSummary(
  task: TaskState,
  crystallization: LearningCrystallizationOutcome
): string {
  const result = task.result;
  if (!result) {
    return truncateText(`Task "${task.title}" completed without a captured result.`, MAX_SUMMARY_LENGTH);
  }

  const fragments = [
    result.finalResponse ?? result.summary,
    crystallization.crystallized
      ? `Skill crystallized as ${crystallization.skillId ?? "unknown"}.`
      : crystallization.attempted
        ? `Skill crystallization outcome: ${crystallization.reason}.`
        : undefined
  ].filter((value): value is string => Boolean(value && value.trim().length > 0));

  return truncateText(
    fragments.length > 0
      ? fragments.join(" ")
      : `Task "${task.title}" finished with status ${result.status}.`,
    MAX_SUMMARY_LENGTH
  );
}

function buildWhatWorked(input: BuildLearningRecordInput): string[] {
  const worked: string[] = [];
  const result = input.task.result;
  if (!result) {
    return worked;
  }

  if (input.task.plan?.steps.length) {
    pushUnique(worked, `Planner produced ${input.task.plan.steps.length} step(s).`);
  }

  if (input.executionResult?.status === "success") {
    pushUnique(
      worked,
      input.task.executionTarget
        ? `Execution succeeded on ${input.task.executionTarget}.`
        : "Execution succeeded."
    );
  }

  if (result.artifactIds.length > 0) {
    pushUnique(worked, `Captured ${result.artifactIds.length} artifact(s).`);
  }

  if (result.memoryRecordIds.length > 0) {
    pushUnique(worked, `Persisted ${result.memoryRecordIds.length} memory-backed record(s).`);
  }

  if (input.crystallization.crystallized) {
    pushUnique(
      worked,
      `Skill crystallized as ${input.crystallization.skillId ?? "unknown"}.`
    );
  }

  if (worked.length === 0) {
    pushUnique(worked, `Task finished with result status ${result.status}.`);
  }

  return worked.slice(0, MAX_REFLECTION_ITEMS);
}

function buildWhatFailed(input: BuildLearningRecordInput): string[] {
  const failed: string[] = [];
  const result = input.task.result;
  if (!result) {
    pushUnique(failed, "Task result is missing from the final task state.");
    return failed;
  }

  if (result.status !== "success") {
    pushUnique(failed, `Task result status is ${result.status}.`);
  }

  if (input.executionResult && input.executionResult.status !== "success") {
    pushUnique(failed, `Execution status is ${input.executionResult.status}.`);
  }

  if (input.task.plan && input.task.plan.status !== "completed") {
    pushUnique(failed, `Plan status is ${input.task.plan.status}.`);
  }

  if (input.crystallization.attempted && !input.crystallization.crystallized) {
    pushUnique(failed, `Skill crystallization skipped: ${input.crystallization.reason}.`);
  }

  if (input.task.routing.requiresMemoryWrite && result.memoryRecordIds.length === 0) {
    pushUnique(failed, "Learning completed without a memory write despite memory-write routing.");
  }

  return failed.slice(0, MAX_REFLECTION_ITEMS);
}

function buildFollowUps(input: BuildLearningRecordInput, whatFailed: string[]): string[] {
  const followUps: string[] = [];
  const result = input.task.result;
  if (!result) {
    pushUnique(followUps, "Re-run the task path once result capture is wired.");
    return followUps;
  }

  if (result.status !== "success") {
    pushUnique(followUps, "Retry or decompose the incomplete portion before reusing this pattern.");
  }

  if (!input.crystallization.crystallized && result.status === "success") {
    pushUnique(followUps, "Reuse this task-level pattern on another successful run before promoting it to a reusable skill.");
  }

  if (input.task.routing.requiresMemoryWrite && result.memoryRecordIds.length === 0) {
    pushUnique(followUps, "Review learning-to-memory handoff coverage for this task shape.");
  }

  if (followUps.length === 0 && whatFailed.length === 0) {
    pushUnique(followUps, `Reuse this ${input.task.taskType} pattern in the same thread when a similar task appears.`);
  }

  return followUps.slice(0, MAX_REFLECTION_ITEMS);
}

function buildObservations(input: BuildLearningRecordInput): string[] {
  const observations = input.timeline
    .filter((event) =>
      [
        "planner_completed",
        "execution_completed",
        "artifacts_persisted",
        "memory_persisted",
        "task_completed",
        "skill_crystallized",
        "learning_recorded"
      ].includes(event.eventType)
    )
    .slice(-MAX_REFLECTION_ITEMS)
    .map((event) => `${event.eventType}: ${truncateText(event.message, MAX_EVIDENCE_LENGTH)}`);

  if (input.crystallization.crystallized) {
    pushUnique(
      observations,
      `skill_crystallized: ${input.crystallization.skillId ?? "unknown"} (${input.crystallization.reason})`
    );
  } else if (input.crystallization.attempted) {
    pushUnique(
      observations,
      `skill_crystallization: ${truncateText(input.crystallization.reason, MAX_EVIDENCE_LENGTH)}`
    );
  }

  if (observations.length === 0 && input.task.result?.summary) {
    pushUnique(
      observations,
      `task_result: ${truncateText(input.task.result.summary, MAX_EVIDENCE_LENGTH)}`
    );
  }

  return observations.slice(0, MAX_REFLECTION_ITEMS);
}

function buildLearningMetadata(input: BuildLearningRecordInput): JsonObject {
  const metadata: JsonObject = {
    platformLearningSchemaVersion: PLATFORM_LEARNING_SCHEMA_VERSION,
    requesterSource: input.task.request.requester.source,
    plannerUsed: Boolean(input.task.plan),
    timelineEventCount: input.timeline.length,
    requiresMemoryRead: input.task.routing.requiresMemoryRead,
    requiresMemoryWrite: input.task.routing.requiresMemoryWrite,
    crystallizationAttempted: input.crystallization.attempted,
    crystallized: input.crystallization.crystallized
  };

  metadata.approvalMode = input.task.request.constraints?.approvalMode ?? input.session.approvalMode;

  if (input.task.executionTarget) {
    metadata.executionTarget = input.task.executionTarget;
  }
  if (input.crystallization.skillId) {
    metadata.skillId = input.crystallization.skillId;
  }
  if (input.executionResult?.status) {
    metadata.executionStatus = input.executionResult.status;
  }
  if (input.task.result?.status) {
    metadata.taskResultStatus = input.task.result.status;
  }

  return metadata;
}

function buildRecordedEvent(record: ReflectionLearningRecord): LearningWorkflowEvent {
  return {
    id: `learning_event:${record.id}:recorded`,
    recordId: record.id,
    recordKind: record.kind,
    eventType: "recorded",
    toStatus: record.status,
    approvalStatus: record.approval.status,
    ownership: {
      ...record.ownership,
      primary: { ...record.ownership.primary },
      timelineEventIds: [...record.ownership.timelineEventIds]
    },
    createdAt: record.createdAt
  };
}

export function buildLearningRecord(input: BuildLearningRecordInput): ReflectionLearningRecord {
  const result = input.task.result;
  if (!result) {
    throw new Error(`Cannot build learning record for task ${input.task.id} without task.result`);
  }

  const whatWorked = buildWhatWorked(input);
  const whatFailed = buildWhatFailed(input);
  const followUps = buildFollowUps(input, whatFailed);
  const observations = buildObservations(input);
  const generatedAt = input.generatedAt;
  const threadId = input.task.threadId ?? input.session.threadId;
  const workspaceId = input.task.workspaceId ?? input.session.workspaceId;

  return {
    id: `learning:${input.task.id}`,
    kind: "reflection",
    title: input.task.title,
    summary: buildReflectionSummary(input.task, input.crystallization),
    status: "captured",
    approval: {
      mode: "none",
      status: "not_required"
    },
    ownership: {
      primary: {
        kind: "task",
        id: input.task.id
      },
      ...(workspaceId ? { workspaceId } : {}),
      sessionId: input.task.sessionId,
      ...(threadId ? { threadId } : {}),
      taskId: input.task.id,
      timelineEventIds: input.timeline.map((event) => event.id)
    },
    author: {
      kind: "platform",
      id: "engram-platform",
      displayName: "Engram Platform"
    },
    tags: [
      "platform-native-learning",
      input.task.taskType,
      ...(input.crystallization.crystallized ? ["auto-crystallized"] : [])
    ],
    evidence: {
      timelineEventIds: input.timeline.map((event) => event.id),
      artifactIds: [...result.artifactIds],
      executionRunIds: [...result.executionRunIds],
      memoryRecordIds: [...result.memoryRecordIds],
      relatedRecordIds: [],
      taskResultId: result.id
    },
    metadata: buildLearningMetadata(input),
    content: {
      ...(input.task.request.instruction ? { prompt: input.task.request.instruction } : {}),
      summary: result.summary,
      observations,
      whatWorked,
      whatFailed,
      followUps
    },
    createdAt: generatedAt,
    updatedAt: generatedAt,
    lastStatusChangeAt: generatedAt
  };
}

export async function persistLearningRecord(
  store: LearningStore | undefined,
  record: ReflectionLearningRecord
): Promise<LearningPersistence> {
  const operationalStore = ensureOperationalLearningStore(store);
  if (!operationalStore) {
    return {
      mode: "embedded_only",
      recordId: record.id,
      status: "skipped"
    };
  }

  try {
    const existing = await operationalStore.get(record.id);
    await operationalStore.upsert(record);
    if (!existing) {
      await operationalStore.appendEvent(buildRecordedEvent(record));
    }

    return {
      mode: "learning_store",
      recordId: record.id,
      status: existing ? "updated" : "created"
    };
  } catch (error: unknown) {
    return {
      mode: "learning_store",
      recordId: record.id,
      status: "rejected",
      detail: error instanceof Error ? error.message : String(error)
    };
  }
}

function serializeLearningRecord(record: LearningRecord): JsonObject {
  return cloneJsonObject(record) ?? {};
}

export function attachLearningToTask(
  task: TaskState,
  record: ReflectionLearningRecord,
  persistence: LearningPersistence
): void {
  if (!task.result) {
    return;
  }

  const crystallized = record.tags.includes("auto-crystallized");
  const skillId = typeof record.metadata?.skillId === "string" ? record.metadata.skillId : undefined;

  task.result.outputs = {
    ...(task.result.outputs ?? {}),
    platformLearning: {
      record: serializeLearningRecord(record),
      persistence: {
        mode: persistence.mode,
        recordId: persistence.recordId,
        status: persistence.status,
        ...(persistence.detail ? { detail: persistence.detail } : {})
      }
    }
  };

  task.metadata = {
    ...(task.metadata ?? {}),
    platformLearning: {
      schemaVersion: PLATFORM_LEARNING_SCHEMA_VERSION,
      recordId: record.id,
      recordKind: record.kind,
      taskId: record.ownership.taskId ?? task.id,
      sessionId: record.ownership.sessionId ?? task.sessionId,
      ...(record.ownership.threadId ? { threadId: record.ownership.threadId } : {}),
      ...(record.ownership.workspaceId ? { workspaceId: record.ownership.workspaceId } : {}),
      status: record.status,
      approvalStatus: record.approval.status,
      persistenceMode: persistence.mode,
      persistenceStatus: persistence.status,
      crystallized,
      ...(skillId ? { skillId } : {})
    }
  };
}
