import type {
  ExecutionTargetKind,
  JsonObject,
  TaskResultStatus,
  TaskState,
  Timestamp
} from "@engram/shared-types";

export type LearningRecordKind = "task_reflection";

export type LearningRecordStatus =
  | "recorded"
  | "pending_approval"
  | "approved"
  | "rejected";

export type LearningApprovalMode = "none" | "operator_review" | "system";

export type LearningApprovalStatus =
  | "not_required"
  | "pending"
  | "approved"
  | "rejected";

export type LearningApprovalDecision = {
  mode: LearningApprovalMode;
  status: LearningApprovalStatus;
  decidedAt?: Timestamp;
  decidedBy?: string;
  reason?: string;
};

export type LearningTimelineEvidence = {
  eventType: string;
  message: string;
  createdAt: Timestamp;
  metadata?: JsonObject;
};

export type LearningSkillCrystallizationStatus =
  | "not_evaluated"
  | "not_crystallized"
  | "auto_crystallized";

export type LearningSkillCrystallization = {
  status: LearningSkillCrystallizationStatus;
  reason: string;
  skillId?: string;
};

export type TaskLearningOutcome =
  | "success"
  | "partial"
  | "failed"
  | "cancelled";

export type TaskLearningReflection = {
  outcome: TaskLearningOutcome;
  summary: string;
  strengths: string[];
  improvements: string[];
  nextActions: string[];
  plannerUsed: boolean;
  executionUsed: boolean;
  executionTarget?: ExecutionTargetKind;
  turnCount: number;
  toolCallCount: number;
  timelineEventCount: number;
  artifactCount: number;
  memoryRecordCount: number;
};

export type LearningRecordOwnership = {
  taskId: string;
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
};

export type LearningRecord = {
  id: string;
  kind: LearningRecordKind;
  title: string;
  summary: string;
  status: LearningRecordStatus;
  ownership: LearningRecordOwnership;
  approval: LearningApprovalDecision;
  reflection: TaskLearningReflection;
  skillCrystallization: LearningSkillCrystallization;
  timeline: LearningTimelineEvidence[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  metadata?: JsonObject;
};

export type LearningRecordQuery = {
  taskId?: string;
  sessionId?: string;
  threadId?: string;
  workspaceId?: string;
  status?: LearningRecordStatus;
  statuses?: LearningRecordStatus[];
  approvalStatus?: LearningApprovalStatus;
  approvalStatuses?: LearningApprovalStatus[];
  limit?: number;
};

export type LearningWriteStatus = "created" | "updated" | "noop";

export type LearningWriteResult = {
  recordId: string;
  status: LearningWriteStatus;
};

export type LearningDecisionInput = {
  recordId: string;
  status: Extract<LearningApprovalStatus, "approved" | "rejected">;
  decidedAt: Timestamp;
  decidedBy?: string;
  reason?: string;
};

export type LearningSummary = {
  total: number;
  recorded: number;
  pendingApproval: number;
  approved: number;
  rejected: number;
  autoCrystallized: number;
};

function mapTaskOutcome(status: TaskResultStatus | undefined): TaskLearningOutcome {
  switch (status) {
    case "success":
      return "success";
    case "partial":
      return "partial";
    case "cancelled":
      return "cancelled";
    case "failed":
    default:
      return "failed";
  }
}

function clampMetric(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.trunc(value));
}

function buildStrengths(input: {
  task: TaskState;
  timelineEventCount: number;
  turnCount: number;
  toolCallCount: number;
  plannerUsed: boolean;
  executionUsed: boolean;
}): string[] {
  const strengths: string[] = [];

  if (input.task.result?.status === "success") {
    strengths.push("Task completed successfully.");
  } else if (input.task.result?.status === "partial") {
    strengths.push("Task produced a partial but usable outcome.");
  }

  if (input.plannerUsed && input.task.plan) {
    strengths.push(`Planner produced ${input.task.plan.steps.length} step(s).`);
  }

  if (input.executionUsed && input.task.executionTarget) {
    strengths.push(`Execution ran on ${input.task.executionTarget}.`);
  }

  if (input.task.result && input.task.result.artifactIds.length > 0) {
    strengths.push(`Generated ${input.task.result.artifactIds.length} artifact(s).`);
  }

  if (input.task.result && input.task.result.memoryRecordIds.length > 0) {
    strengths.push(`Persisted ${input.task.result.memoryRecordIds.length} memory record(s).`);
  }

  if (input.timelineEventCount > 0) {
    strengths.push(`Captured ${input.timelineEventCount} timeline evidence event(s).`);
  }

  if (input.toolCallCount > 0) {
    strengths.push(`Observed ${input.toolCallCount} tool call(s) during execution.`);
  }

  if (input.turnCount > 1) {
    strengths.push(`Execution required ${input.turnCount} turn(s), indicating reusable procedure depth.`);
  }

  return strengths;
}

function buildImprovements(input: {
  task: TaskState;
  toolCallCount: number;
  skillCrystallization: LearningSkillCrystallization;
}): string[] {
  const improvements: string[] = [];

  if (input.task.result?.status === "failed") {
    improvements.push(input.task.result.error?.message ?? input.task.error?.message ?? "Task failed and needs operator review.");
  }

  if (input.task.result?.status === "cancelled") {
    improvements.push("Task was cancelled before completion.");
  }

  if (
    input.task.result?.status === "success" &&
    input.toolCallCount >= 3 &&
    input.skillCrystallization.status !== "auto_crystallized"
  ) {
    improvements.push("Procedural signal was present, but no skill was crystallized yet.");
  }

  if (input.task.result && input.task.result.artifactIds.length === 0 && input.task.taskType === "coding") {
    improvements.push("Coding task completed without persisted artifacts.");
  }

  if (improvements.length === 0) {
    improvements.push("No blocking gaps were detected in the reflection summary.");
  }

  return improvements;
}

function buildNextActions(input: {
  task: TaskState;
  skillCrystallization: LearningSkillCrystallization;
}): string[] {
  if (input.skillCrystallization.status === "auto_crystallized" && input.skillCrystallization.skillId) {
    return [`Review crystallized skill ${input.skillCrystallization.skillId} in operator surfaces.`];
  }

  if (input.task.result?.status === "failed") {
    return ["Inspect the learning record, timeline, and execution summary before retrying the task."];
  }

  if (input.task.result?.status === "cancelled") {
    return ["Determine whether the task should be resumed or intentionally closed."];
  }

  return ["Retain this reflection as task-scoped learning evidence for future operator review."];
}

export type BuildTaskLearningRecordInput = {
  recordId: string;
  task: TaskState;
  timeline: LearningTimelineEvidence[];
  createdAt: Timestamp;
  turnCount?: number;
  toolCallCount?: number;
  skillCrystallization?: {
    crystallized: boolean;
    skillId?: string;
    reason: string;
  };
};

export function buildTaskLearningRecord(
  input: BuildTaskLearningRecordInput
): LearningRecord {
  const task = input.task;
  const turnCount = clampMetric(input.turnCount, task.progress?.completedSteps ?? 1);
  const toolCallCount = clampMetric(
    input.toolCallCount,
    task.lastExecutionResult?.events.filter((event) => event.type === "tool").length ?? 0
  );
  const skillCrystallization: LearningSkillCrystallization = input.skillCrystallization
    ? input.skillCrystallization.crystallized
      ? {
          status: "auto_crystallized",
          reason: input.skillCrystallization.reason,
          ...(input.skillCrystallization.skillId ? { skillId: input.skillCrystallization.skillId } : {})
        }
      : {
          status: "not_crystallized",
          reason: input.skillCrystallization.reason
        }
    : {
        status: "not_evaluated",
        reason: "Skill crystallization was not evaluated for this task."
      };
  const plannerUsed = Boolean(task.routing.requiresPlanner || task.plan);
  const executionUsed = Boolean(task.executionRuns && task.executionRuns.length > 0);
  const approval: LearningApprovalDecision = skillCrystallization.status === "auto_crystallized"
    ? {
        mode: "system",
        status: "approved",
        decidedAt: input.createdAt,
        reason: "Task learning promoted an auto-crystallized skill."
      }
    : {
        mode: "none",
        status: "not_required"
      };

  const summary = task.result?.summary ?? task.title;
  const reflection: TaskLearningReflection = {
    outcome: mapTaskOutcome(task.result?.status),
    summary,
    strengths: buildStrengths({
      task,
      timelineEventCount: input.timeline.length,
      turnCount,
      toolCallCount,
      plannerUsed,
      executionUsed
    }),
    improvements: buildImprovements({
      task,
      toolCallCount,
      skillCrystallization
    }),
    nextActions: buildNextActions({
      task,
      skillCrystallization
    }),
    plannerUsed,
    executionUsed,
    ...(task.executionTarget ? { executionTarget: task.executionTarget } : {}),
    turnCount,
    toolCallCount,
    timelineEventCount: input.timeline.length,
    artifactCount: task.result?.artifactIds.length ?? 0,
    memoryRecordCount: task.result?.memoryRecordIds.length ?? 0
  };

  return {
    id: input.recordId,
    kind: "task_reflection",
    title: task.title,
    summary,
    status: skillCrystallization.status === "auto_crystallized" ? "approved" : "recorded",
    ownership: {
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {})
    },
    approval,
    reflection,
    skillCrystallization,
    timeline: [...input.timeline],
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    metadata: {
      taskType: task.taskType,
      resultStatus: task.result?.status ?? "failed",
      routingMode: task.routing.orchestrationMode ?? "none"
    }
  };
}

export function summarizeLearningRecords(
  records: readonly LearningRecord[]
): LearningSummary {
  return records.reduce<LearningSummary>((summary, record) => {
    summary.total += 1;
    switch (record.status) {
      case "recorded":
        summary.recorded += 1;
        break;
      case "pending_approval":
        summary.pendingApproval += 1;
        break;
      case "approved":
        summary.approved += 1;
        break;
      case "rejected":
        summary.rejected += 1;
        break;
    }

    if (record.skillCrystallization.status === "auto_crystallized") {
      summary.autoCrystallized += 1;
    }

    return summary;
  }, {
    total: 0,
    recorded: 0,
    pendingApproval: 0,
    approved: 0,
    rejected: 0,
    autoCrystallized: 0
  });
}
