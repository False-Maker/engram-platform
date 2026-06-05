import type { Timestamp } from "@engram/shared-types";

import type {
  LearningRecord,
  LearningWorkflowEvent
} from "./learning-types.js";

const NUDGE_STALE_AFTER_DAYS = 1;

export type LearningGovernancePriority = "low" | "medium" | "high";

export type LearningEffectivenessSummary = {
  usedCount: number;
  helpfulCount: number;
  harmfulCount: number;
  lastEvaluatedAt?: Timestamp;
};

export type LearningGovernanceState = {
  policyMode: "observe" | "review" | "promotion" | "rollback_watch";
  priority: LearningGovernancePriority;
  reasons: string[];
  batchEligible: boolean;
  stalePending: boolean;
  requiresRelearning: boolean;
};

export type LearningImpactSummary = {
  scope: "task" | "session" | "thread" | "workspace" | "skill" | "platform";
  explanation: string;
  taskLinked: boolean;
  sessionLinked: boolean;
  threadLinked: boolean;
  workspaceLinked: boolean;
  artifactCount: number;
  memoryRecordCount: number;
  executionRunCount: number;
  relatedRecordCount: number;
  publishedSkillId?: string;
};

export type LearningVersionComparison = {
  basis: string;
  changed: boolean;
  summary: string;
  previousRecordId?: string;
  addedTags: string[];
  removedTags: string[];
  changedFields: string[];
};

export type LearningAutomationState = {
  nudgeCount: number;
  lastNudgedAt?: Timestamp;
  relearningRequested: boolean;
  relearningRecordId?: string;
  effectiveness: LearningEffectivenessSummary;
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

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim().length > 0)))];
}

function changedFields(current: LearningRecord, previous: LearningRecord): string[] {
  const fields: string[] = [];
  if (current.summary !== previous.summary) {
    fields.push("summary");
  }
  if (current.status !== previous.status) {
    fields.push("status");
  }
  if (current.approval.status !== previous.approval.status) {
    fields.push("approval");
  }
  if (JSON.stringify(current.content) !== JSON.stringify(previous.content)) {
    fields.push("content");
  }
  return fields;
}

function resolveComparisonKey(record: LearningRecord): string {
  if (record.kind === "skill_crystallization_outcome") {
    return record.content.proposedSkill?.id
      ?? record.content.publishedSkillId
      ?? record.metadata?.skillId as string
      ?? record.title;
  }
  return `${record.kind}:${record.title}`;
}

export function buildLearningEffectivenessSummary(
  record: LearningRecord,
  workflowEvents: LearningWorkflowEvent[]
): LearningEffectivenessSummary {
  const metadata = record.metadata?.effectiveness as Record<string, unknown> | undefined;
  const eventEvaluations = workflowEvents.filter((event) => event.eventType === "effect_evaluated");
  const helpfulByEvent = eventEvaluations.filter((event) => event.metadata?.outcome === "helpful").length;
  const harmfulByEvent = eventEvaluations.filter((event) => event.metadata?.outcome === "needs_review").length;
  const lastEvaluatedAt = eventEvaluations[eventEvaluations.length - 1]?.createdAt;

  return {
    usedCount: typeof metadata?.usedCount === "number" ? metadata.usedCount : eventEvaluations.length,
    helpfulCount: typeof metadata?.helpfulCount === "number" ? metadata.helpfulCount : helpfulByEvent,
    harmfulCount: typeof metadata?.harmfulCount === "number" ? metadata.harmfulCount : harmfulByEvent,
    ...(typeof metadata?.lastEvaluatedAt === "string"
      ? { lastEvaluatedAt: metadata.lastEvaluatedAt }
      : lastEvaluatedAt
        ? { lastEvaluatedAt }
        : {})
  };
}

export function buildLearningAutomationState(
  record: LearningRecord,
  workflowEvents: LearningWorkflowEvent[]
): LearningAutomationState {
  const automationEvents = workflowEvents.filter((event) => event.eventType === "automation_nudged");
  let relearningEvent: LearningWorkflowEvent | undefined;
  for (let index = workflowEvents.length - 1; index >= 0; index -= 1) {
    const candidate = workflowEvents[index];
    if (candidate?.eventType === "relearning_requested") {
      relearningEvent = candidate;
      break;
    }
  }
  const relearningRecordId = typeof relearningEvent?.metadata?.relearningRecordId === "string"
    ? relearningEvent.metadata.relearningRecordId
    : undefined;

  const automationState: LearningAutomationState = {
    nudgeCount: automationEvents.length,
    relearningRequested: Boolean(relearningEvent),
    effectiveness: buildLearningEffectivenessSummary(record, workflowEvents)
  };

  const lastNudgedAt = automationEvents.length > 0
    ? automationEvents[automationEvents.length - 1]?.createdAt
    : undefined;
  if (lastNudgedAt) {
    automationState.lastNudgedAt = lastNudgedAt;
  }
  if (relearningRecordId) {
    automationState.relearningRecordId = relearningRecordId;
  }

  return automationState;
}

export function buildLearningGovernanceState(
  record: LearningRecord,
  workflowEvents: LearningWorkflowEvent[],
  now: Timestamp
): LearningGovernanceState {
  const reasons: string[] = [];
  let policyMode: LearningGovernanceState["policyMode"] = "observe";
  let priority: LearningGovernancePriority = "low";

  if (record.kind === "skill_crystallization_outcome") {
    policyMode = record.status === "archived" ? "rollback_watch" : "promotion";
    priority = record.content.proposedSkill || record.content.publishedSkillId ? "high" : "medium";
    reasons.push("skill candidate affects reusable execution behavior");
  } else if (record.approval.status === "pending") {
    policyMode = "review";
    priority = "medium";
    reasons.push("pending approval requires operator review");
  }

  const stalePending = (
    (record.approval.status === "pending" || record.status === "approved")
    && ageDays(now, record.updatedAt) >= NUDGE_STALE_AFTER_DAYS
  );
  if (stalePending) {
    priority = "high";
    reasons.push("record is waiting on governance follow-up");
  }

  const automation = buildLearningAutomationState(record, workflowEvents);
  if (automation.effectiveness.harmfulCount > 0) {
    priority = "high";
    reasons.push("effect evaluation recorded a harmful reuse");
  }
  if (automation.relearningRequested) {
    policyMode = "rollback_watch";
    reasons.push("rollback or failure requested another learning pass");
  }

  return {
    policyMode,
    priority,
    reasons: uniqueStrings(reasons),
    batchEligible: record.approval.status === "pending" || record.status === "approved" || record.status === "applied",
    stalePending,
    requiresRelearning: automation.relearningRequested
  };
}

export function buildLearningImpactSummary(record: LearningRecord): LearningImpactSummary {
  const scope: LearningImpactSummary["scope"] =
    record.ownership.skillId ? "skill"
      : record.ownership.workspaceId ? "workspace"
        : record.ownership.threadId ? "thread"
          : record.ownership.sessionId ? "session"
            : record.ownership.taskId ? "task"
              : "platform";

  const publishedSkillId = record.kind === "skill_crystallization_outcome"
    ? record.content.publishedSkillId ?? record.content.proposedSkill?.id
    : undefined;
  const explanation = [
    scope === "workspace"
      ? "Affects workspace-scoped recall and operator review for similar tasks."
      : scope === "skill"
        ? "Affects reusable execution behavior through the skill surface."
        : "Primarily affects the owning task/session thread.",
    publishedSkillId
      ? `Published skill path: ${publishedSkillId}.`
      : undefined
  ]
    .filter((value): value is string => Boolean(value))
    .join(" ");

  return {
    scope,
    explanation,
    taskLinked: Boolean(record.ownership.taskId),
    sessionLinked: Boolean(record.ownership.sessionId),
    threadLinked: Boolean(record.ownership.threadId),
    workspaceLinked: Boolean(record.ownership.workspaceId),
    artifactCount: record.evidence.artifactIds.length,
    memoryRecordCount: record.evidence.memoryRecordIds.length,
    executionRunCount: record.evidence.executionRunIds.length,
    relatedRecordCount: record.evidence.relatedRecordIds.length,
    ...(publishedSkillId ? { publishedSkillId } : {})
  };
}

export function buildLearningVersionComparison(
  record: LearningRecord,
  records: LearningRecord[]
): LearningVersionComparison {
  const basis = resolveComparisonKey(record);
  const previous = records
    .filter((candidate) => candidate.id !== record.id && resolveComparisonKey(candidate) === basis)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];

  if (!previous) {
    return {
      basis,
      changed: false,
      summary: "No previous comparable learning record was found.",
      addedTags: [],
      removedTags: [],
      changedFields: []
    };
  }

  const previousTags = new Set(previous.tags);
  const currentTags = new Set(record.tags);
  const addedTags = [...currentTags].filter((tag) => !previousTags.has(tag));
  const removedTags = [...previousTags].filter((tag) => !currentTags.has(tag));
  const changed = addedTags.length > 0
    || removedTags.length > 0
    || JSON.stringify(record.content) !== JSON.stringify(previous.content)
    || record.summary !== previous.summary;

  return {
    basis,
    changed,
    summary: changed
      ? `Compared with ${previous.id}; tags or content changed.`
      : `Compared with ${previous.id}; no material delta detected.`,
    previousRecordId: previous.id,
    addedTags,
    removedTags,
    changedFields: changedFields(record, previous)
  };
}
