import type {
  SessionContext,
  TaskState,
  Timestamp
} from "@engram/shared-types";

import type { LearningRecallProfile } from "./learning-recall.js";
import type {
  LearningRecord,
  LearningWorkflowEvent,
  ReflectionLearningRecord,
  SkillCrystallizationOutcomeRecord
} from "./learning-types.js";

const AUTO_PROMOTE_SUCCESS_THRESHOLD = 3;
const NUDGE_AFTER_DAYS = 1;

export type LearningAutomationDecision = {
  repeatedSuccessCount: number;
  recentFailureCount: number;
  shouldCreateFailureRelearning: boolean;
  shouldAutoPromoteSkill: boolean;
  nudgeRecordIds: string[];
  effectEvaluationRecordIds: string[];
  effectOutcome: "helpful" | "needs_review";
  summary: string[];
};

export type EvaluateLearningAutomationInput = {
  task: TaskState;
  session: SessionContext;
  generatedAt: Timestamp;
  reflection: ReflectionLearningRecord;
  relatedRecords: LearningRecord[];
  relatedEventsByRecordId?: Map<string, LearningWorkflowEvent[]>;
  recallProfile?: LearningRecallProfile;
  currentSkillOutcomeRecord?: SkillCrystallizationOutcomeRecord;
  forceNudge?: boolean;
};

function parseTimestampMs(value: Timestamp | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function ageDays(now: Timestamp, value: Timestamp | undefined): number {
  if (!value) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(0, parseTimestampMs(now) - parseTimestampMs(value)) / (24 * 60 * 60 * 1000);
}

function readTaskResultStatus(record: LearningRecord): string | undefined {
  const raw = record.metadata?.taskResultStatus;
  return typeof raw === "string" ? raw : undefined;
}

function matchesCurrentTaskType(record: LearningRecord, task: TaskState): boolean {
  return record.tags.includes(task.taskType);
}

function countRelevantSuccesses(records: LearningRecord[], task: TaskState): number {
  return records.filter((record) =>
    matchesCurrentTaskType(record, task)
    && readTaskResultStatus(record) === "success"
    && record.kind === "reflection"
  ).length;
}

function countRelevantFailures(records: LearningRecord[], task: TaskState): number {
  return records.filter((record) =>
    matchesCurrentTaskType(record, task)
    && readTaskResultStatus(record) !== undefined
    && readTaskResultStatus(record) !== "success"
    && record.kind === "reflection"
  ).length;
}

function readLastNudgedAt(events: LearningWorkflowEvent[] | undefined): Timestamp | undefined {
  if (!events || events.length === 0) {
    return undefined;
  }

  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.eventType === "automation_nudged") {
      return event.createdAt;
    }
  }

  return undefined;
}

function collectNudgeRecordIds(
  input: EvaluateLearningAutomationInput
): string[] {
  return input.relatedRecords
    .filter((record) =>
      record.kind === "skill_crystallization_outcome"
      && matchesCurrentTaskType(record, input.task)
      && (record.approval.status === "pending" || record.status === "approved")
    )
    .filter((record) => {
      if (input.forceNudge) {
        return true;
      }
      const lastNudgedAt = readLastNudgedAt(input.relatedEventsByRecordId?.get(record.id));
      return ageDays(input.generatedAt, lastNudgedAt ?? record.updatedAt) >= NUDGE_AFTER_DAYS;
    })
    .map((record) => record.id);
}

export function evaluateLearningAutomation(
  input: EvaluateLearningAutomationInput
): LearningAutomationDecision {
  const repeatedSuccessCount = countRelevantSuccesses(input.relatedRecords, input.task);
  const recentFailureCount = countRelevantFailures(input.relatedRecords, input.task);
  const taskSucceeded = input.task.result?.status === "success";
  const shouldAutoPromoteSkill = Boolean(
    taskSucceeded
    && input.currentSkillOutcomeRecord?.content.proposedSkill
    && repeatedSuccessCount >= AUTO_PROMOTE_SUCCESS_THRESHOLD
    && recentFailureCount === 0
  );
  const shouldCreateFailureRelearning = !taskSucceeded;
  const nudgeRecordIds = collectNudgeRecordIds(input);
  const effectEvaluationRecordIds = input.recallProfile?.effectEvaluationRecordIds ?? [];

  const summary = [
    `repeated_success_count=${repeatedSuccessCount}`,
    `recent_failure_count=${recentFailureCount}`,
    ...(shouldAutoPromoteSkill ? ["auto_promote_skill=true"] : []),
    ...(shouldCreateFailureRelearning ? ["failure_relearning=true"] : []),
    ...(nudgeRecordIds.length > 0 ? [`nudge_records=${nudgeRecordIds.length}`] : []),
    ...(effectEvaluationRecordIds.length > 0 ? [`effect_eval_targets=${effectEvaluationRecordIds.length}`] : [])
  ];

  return {
    repeatedSuccessCount,
    recentFailureCount,
    shouldCreateFailureRelearning,
    shouldAutoPromoteSkill,
    nudgeRecordIds,
    effectEvaluationRecordIds,
    effectOutcome: taskSucceeded ? "helpful" : "needs_review",
    summary
  };
}
