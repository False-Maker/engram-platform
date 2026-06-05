import type {
  MemoryRecord,
  SessionContext,
  TaskState,
  Timestamp
} from "@engram/shared-types";

import type {
  LearningApplicability,
  LearningCategory,
  ReflectionLearningRecord
} from "./learning-types.js";

const POLICY_VERSION = "learning_policy_v2";
const HISTORY_LIMIT = 5;
const MAX_SUMMARY_LENGTH = 180;
const USER_MODEL_EXPIRY_DAYS = 60;
const WORKSPACE_RECALL_EXPIRY_DAYS = 45;

export type TaskLearningPolicyInput = {
  task: TaskState;
  session: SessionContext;
  reflection: ReflectionLearningRecord;
  generatedAt: Timestamp;
};

export type TaskLearningPolicyDecision = {
  createInsightRecord: boolean;
  createUserModelMemory: boolean;
  createWorkspaceRecallMemory: boolean;
  category: LearningCategory;
  applicability: LearningApplicability;
  reasons: string[];
};

export type TaskLearningInsightSeed = {
  title: string;
  summary: string;
  tags: string[];
  metadata: NonNullable<ReflectionLearningRecord["metadata"]>;
  content: {
    statement: string;
    category: LearningCategory;
    applicability: LearningApplicability;
    confidence: number;
    evidence: string[];
    recommendedActions: string[];
    invalidationSignals: string[];
  };
};

export type TaskLearningMemoryRecordInput = {
  decision: TaskLearningPolicyDecision;
  task: TaskState;
  session: SessionContext;
  reflection: ReflectionLearningRecord;
  generatedAt: Timestamp;
  existingUserModelRecord?: MemoryRecord;
  existingWorkspaceRecallRecord?: MemoryRecord;
};

function truncate(value: string, limit = MAX_SUMMARY_LENGTH): string {
  const normalized = value.trim();
  if (normalized.length <= limit) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(0, limit - 1)).trimEnd()}...`;
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim().length > 0)))];
}

function extractContextTerms(task: TaskState): string[] {
  return uniqueStrings(
    [
      task.title,
      task.request.objective,
      task.request.instruction
    ]
      .filter((value): value is string => typeof value === "string")
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9_\- ]+/g, " ")
      .split(/\s+/)
      .filter((entry) => entry.length >= 4)
      .slice(0, 12)
  ).slice(0, 8);
}

function readHistory(record: MemoryRecord | undefined): string[] {
  const raw = record?.metadata?.recentSummaries;
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.filter((entry): entry is string => typeof entry === "string");
}

function readTaskHistory(record: MemoryRecord | undefined): string[] {
  const raw = record?.metadata?.recentTaskIds;
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.filter((entry): entry is string => typeof entry === "string");
}

function mergeRecentEntries(
  existing: string[],
  next: string
): string[] {
  return uniqueStrings([next, ...existing]).slice(0, HISTORY_LIMIT);
}

function readTaskTypeStats(record: MemoryRecord | undefined): Record<string, number> {
  const raw = record?.metadata?.taskTypeStats;
  if (typeof raw !== "object" || raw === null) {
    return {};
  }

  const stats: Record<string, number> = {};
  for (const [taskType, count] of Object.entries(raw)) {
    if (typeof count === "number" && Number.isFinite(count) && count > 0) {
      stats[taskType] = Math.trunc(count);
    }
  }
  return stats;
}

function incrementTaskTypeStats(
  record: MemoryRecord | undefined,
  taskType: string
): Record<string, number> {
  const stats = readTaskTypeStats(record);
  stats[taskType] = (stats[taskType] ?? 0) + 1;
  return stats;
}

function addDays(value: Timestamp, days: number): Timestamp {
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

function deriveCategory(task: TaskState): LearningCategory {
  if (task.executionTarget) {
    return "tooling";
  }

  if (task.plan && task.plan.steps.length > 1) {
    return "coordination";
  }

  if (task.taskType === "coding") {
    return "execution";
  }

  return "domain";
}

function deriveApplicability(task: TaskState, session: SessionContext): LearningApplicability {
  if (task.workspaceId || session.workspaceId) {
    return "workspace";
  }
  if (task.threadId || session.threadId) {
    return "thread";
  }
  return "task";
}

export function evaluateTaskLearningPolicy(
  input: TaskLearningPolicyInput
): TaskLearningPolicyDecision {
  const reasons: string[] = [];
  const successful = input.task.result?.status === "success";
  const createInsightRecord = successful;
  const createUserModelMemory = successful && typeof input.session.userId === "string";
  const createWorkspaceRecallMemory = successful && Boolean(input.task.workspaceId ?? input.session.workspaceId);

  if (createInsightRecord) {
    reasons.push("successful task reflection should become a reusable learning insight");
  }
  if (createUserModelMemory) {
    reasons.push("session has userId, so user-scoped learning recall should be maintained");
  }
  if (createWorkspaceRecallMemory) {
    reasons.push("workspace-scoped recall index should capture recent learning summaries");
  }

  return {
    createInsightRecord,
    createUserModelMemory,
    createWorkspaceRecallMemory,
    category: deriveCategory(input.task),
    applicability: deriveApplicability(input.task, input.session),
    reasons
  };
}

export function buildTaskLearningInsightSeed(
  input: TaskLearningPolicyInput,
  decision: TaskLearningPolicyDecision
): TaskLearningInsightSeed | undefined {
  if (!decision.createInsightRecord) {
    return undefined;
  }

  const summary = truncate(input.reflection.summary);
  const workspaceId = input.task.workspaceId ?? input.session.workspaceId;

  return {
    title: `Insight for ${input.task.title}`,
    summary,
    tags: uniqueStrings([
      "platform-native-learning",
      "insight",
      input.task.taskType,
      ...(workspaceId ? ["workspace-recall"] : []),
      ...(input.session.userId ? ["user-model"] : [])
    ]),
    metadata: {
      policyVersion: POLICY_VERSION,
      decisionReasons: decision.reasons,
      reflectionRecordId: input.reflection.id,
      taskId: input.task.id,
      sessionId: input.task.sessionId,
      ...(input.task.threadId ? { threadId: input.task.threadId } : {}),
      ...(workspaceId ? { workspaceId } : {})
    },
    content: {
      statement: summary,
      category: decision.category,
      applicability: decision.applicability,
      confidence: input.task.result?.status === "success" ? 0.82 : 0.6,
      evidence: [...input.reflection.content.observations],
      recommendedActions: [...input.reflection.content.followUps],
      invalidationSignals: [...input.reflection.content.whatFailed]
    }
  };
}

export function buildTaskLearningMemoryRecords(
  input: TaskLearningMemoryRecordInput
): MemoryRecord[] {
  const generated: MemoryRecord[] = [];
  const workspaceId = input.task.workspaceId ?? input.session.workspaceId;
  const latestSummary = truncate(input.reflection.summary);

  if (input.decision.createUserModelMemory && input.session.userId) {
    const recentSummaries = mergeRecentEntries(
      readHistory(input.existingUserModelRecord),
      latestSummary
    );
    const recentTaskIds = mergeRecentEntries(
      readTaskHistory(input.existingUserModelRecord),
      input.task.id
    );

    generated.push({
      id: `user:${input.session.userId}:learning_user_model`,
      scope: "user",
      scopeId: input.session.userId,
      type: "preference",
      content: [
        `Recall recent ${input.task.taskType} learnings for user ${input.session.userId}.`,
        "Recent learnings:",
        ...recentSummaries.map((entry) => `- ${entry}`)
      ].join("\n"),
      summary: `User model: recall recent ${input.task.taskType} preferences before similar tasks.`,
      tags: ["learning_policy", "user_model", input.task.taskType],
      visibility: "model",
      owner: "platform",
      confidence: 0.72,
      freshness: 0.88,
      pinned: false,
      sessionId: input.task.sessionId,
      ...(input.task.threadId ? { threadId: input.task.threadId } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      sourceRef: {
        sourceType: "task_result",
        sourceId: input.task.id,
        taskId: input.task.id,
        sessionId: input.task.sessionId,
        ...(input.task.threadId ? { threadId: input.task.threadId } : {})
      },
      metadata: {
        policyVersion: POLICY_VERSION,
        reflectionRecordId: input.reflection.id,
        recentSummaries,
        recentTaskIds,
        taskTypeStats: incrementTaskTypeStats(input.existingUserModelRecord, input.task.taskType),
        contextTerms: extractContextTerms(input.task)
      },
      createdAt: input.generatedAt,
      updatedAt: input.generatedAt,
      expiresAt: addDays(input.generatedAt, USER_MODEL_EXPIRY_DAYS)
    });
  }

  if (input.decision.createWorkspaceRecallMemory && workspaceId) {
    const recentSummaries = mergeRecentEntries(
      readHistory(input.existingWorkspaceRecallRecord),
      latestSummary
    );
    const recentTaskIds = mergeRecentEntries(
      readTaskHistory(input.existingWorkspaceRecallRecord),
      input.task.id
    );

    generated.push({
      id: `workspace:${workspaceId}:learning_recall_index`,
      scope: "workspace",
      scopeId: workspaceId,
      type: "fact",
      content: [
        `Workspace recall index for ${workspaceId}.`,
        "Recent learnings:",
        ...recentSummaries.map((entry) => `- ${entry}`)
      ].join("\n"),
      summary: `Learning recall: ${latestSummary}`,
      tags: ["learning_policy", "recall_index", input.task.taskType],
      visibility: "model",
      owner: "platform",
      confidence: 0.78,
      freshness: 0.9,
      pinned: false,
      sessionId: input.task.sessionId,
      ...(input.task.threadId ? { threadId: input.task.threadId } : {}),
      workspaceId,
      sourceRef: {
        sourceType: "task_result",
        sourceId: input.task.id,
        taskId: input.task.id,
        sessionId: input.task.sessionId,
        ...(input.task.threadId ? { threadId: input.task.threadId } : {})
      },
      metadata: {
        policyVersion: POLICY_VERSION,
        reflectionRecordId: input.reflection.id,
        recentSummaries,
        recentTaskIds,
        taskTypeStats: incrementTaskTypeStats(input.existingWorkspaceRecallRecord, input.task.taskType),
        contextTerms: extractContextTerms(input.task)
      },
      createdAt: input.generatedAt,
      updatedAt: input.generatedAt,
      expiresAt: addDays(input.generatedAt, WORKSPACE_RECALL_EXPIRY_DAYS)
    });
  }

  return generated;
}
