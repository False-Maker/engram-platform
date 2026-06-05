import {
  buildLearningAutomationState,
  buildLearningGovernanceState,
  createLearningDomain,
  ensureOperationalLearningStore,
  type LearningRecord,
  type LearningStore,
  type LearningWorkflowEvent
} from "@engram/core-learning";
import type {
  Artifact,
  JsonObject,
  SessionContext,
  TaskRequest,
  TaskState,
  Timestamp
} from "@engram/shared-types";

import type { PlatformServices } from "./platform-types.js";

export const PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION = "__platform_learning_governance_sweep__";
export const PLATFORM_LEARNING_GOVERNANCE_SWEEP_CRON_DESCRIPTION =
  "Run the platform-native learning governance sweep and reduce approval/review/relearning backlog.";
export const PLATFORM_LEARNING_GOVERNANCE_SWEEP_METADATA_KEY = "platformLearningGovernanceSweep";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export type PlatformLearningGovernanceSweepResult = {
  summary: string;
  finalResponse: string;
  artifact: Artifact;
  metrics: {
    scannedCount: number;
    pendingApprovalCount: number;
    pendingReviewCount: number;
    pendingRollbackCount: number;
    pendingRelearningCount: number;
    nudgedCount: number;
    rollbackFlagCount: number;
    relearningCreatedCount: number;
  };
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseTimestampMs(value: Timestamp | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim().length > 0)))];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function cloneOwnership(record: LearningRecord): LearningRecord["ownership"] {
  return {
    ...record.ownership,
    primary: { ...record.ownership.primary },
    timelineEventIds: [...record.ownership.timelineEventIds]
  };
}

function buildSweepActor() {
  return {
    kind: "system" as const,
    id: "engram-learning-governance-sweep",
    displayName: "Engram Learning Governance Sweep"
  };
}

function lastEventOfType(
  events: LearningWorkflowEvent[],
  eventType: LearningWorkflowEvent["eventType"]
): LearningWorkflowEvent | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.eventType === eventType) {
      return event;
    }
  }
  return undefined;
}

function shouldRefreshSweepEvent(
  events: LearningWorkflowEvent[],
  eventType: LearningWorkflowEvent["eventType"],
  now: Timestamp
): boolean {
  const previous = lastEventOfType(events, eventType);
  const nowMs = parseTimestampMs(now);
  const previousMs = parseTimestampMs(previous?.createdAt);
  if (nowMs === undefined || previousMs === undefined) {
    return true;
  }
  return nowMs - previousMs >= ONE_DAY_MS;
}

function withSweepMetadata(record: LearningRecord, now: Timestamp): LearningRecord {
  return {
    ...record,
    updatedAt: now,
    metadata: {
      ...(record.metadata ?? {}),
      governanceSweep: {
        ...((isObject(record.metadata?.governanceSweep) ? record.metadata?.governanceSweep : {}) as JsonObject),
        lastScannedAt: now
      }
    }
  };
}

async function appendSweepEvent(
  store: LearningStore,
  services: Pick<PlatformServices, "ids">,
  record: LearningRecord,
  eventType: LearningWorkflowEvent["eventType"],
  now: Timestamp,
  input: {
    note: string;
    metadata?: JsonObject;
  }
): Promise<void> {
  await store.appendEvent({
    id: services.ids.next("learning_event"),
    recordId: record.id,
    recordKind: record.kind,
    eventType,
    toStatus: record.status,
    approvalStatus: record.approval.status,
    ownership: cloneOwnership(record),
    actor: buildSweepActor(),
    note: input.note,
    ...(input.metadata ? { metadata: input.metadata } : {}),
    createdAt: now
  });
}

function isGovernanceSweepTask(input: {
  task: Pick<TaskState, "taskType" | "request">;
}): boolean {
  if (input.task.taskType !== "memory_maintenance") {
    return false;
  }
  if (input.task.request.instruction === PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION) {
    return true;
  }
  return input.task.request.metadata?.[PLATFORM_LEARNING_GOVERNANCE_SWEEP_METADATA_KEY] === true;
}

async function createArchivedRelearningRecord(
  store: LearningStore,
  services: Pick<PlatformServices, "clock" | "ids">,
  record: LearningRecord
): Promise<string> {
  const learningDomain = createLearningDomain({
    store,
    clock: services.clock,
    ids: services.ids
  });
  const relearning = await learningDomain.captureLearning({
    title: `Re-learning backlog follow-up for ${record.title}`,
    summary: `Governance sweep created a follow-up re-learning record for archived learning ${record.id}.`,
    ownership: {
      primary: { ...record.ownership.primary },
      ...(record.ownership.workspaceId ? { workspaceId: record.ownership.workspaceId } : {}),
      ...(record.ownership.sessionId ? { sessionId: record.ownership.sessionId } : {}),
      ...(record.ownership.threadId ? { threadId: record.ownership.threadId } : {}),
      ...(record.ownership.taskId ? { taskId: record.ownership.taskId } : {}),
      timelineEventIds: [...record.ownership.timelineEventIds]
    },
    author: buildSweepActor(),
    tags: uniqueStrings(["governance-sweep", "relearning", ...record.tags]),
    evidence: {
      timelineEventIds: [...record.evidence.timelineEventIds],
      artifactIds: [...record.evidence.artifactIds],
      executionRunIds: [...record.evidence.executionRunIds],
      memoryRecordIds: [...record.evidence.memoryRecordIds],
      relatedRecordIds: uniqueStrings([record.id, ...record.evidence.relatedRecordIds]),
      ...(record.evidence.taskResultId ? { taskResultId: record.evidence.taskResultId } : {})
    },
    metadata: {
      ...(record.metadata ?? {}),
      governanceSweepSourceRecordId: record.id
    },
    content: {
      statement: `Archived learning ${record.id} still needs an explicit re-learning follow-up before reuse.`,
      category: "skill",
      applicability: record.ownership.workspaceId ? "workspace" : "session",
      confidence: 0.88,
      evidence: [`Archived learning ${record.id} had no re-learning follow-up recorded.`],
      recommendedActions: [
        "Review why the archived learning was rolled back.",
        "Capture a replacement pattern before approving promotion again."
      ],
      invalidationSignals: [
        "A newer approved replacement supersedes this re-learning follow-up."
      ]
    }
  });

  return relearning.id;
}

function createSweepArtifact(
  services: Pick<PlatformServices, "ids">,
  task: Pick<TaskState, "id" | "sessionId" | "threadId" | "workspaceId">,
  now: Timestamp,
  metrics: PlatformLearningGovernanceSweepResult["metrics"],
  flaggedRecordIds: string[],
  nudgedRecordIds: string[],
  relearningRecordIds: string[]
): Artifact {
  return {
    id: services.ids.next("artifact"),
    kind: "report",
    scope: "task",
    label: "learning governance sweep report",
    description: "Periodic platform-native learning governance backlog scan.",
    taskId: task.id,
    sessionId: task.sessionId,
    ...(task.threadId ? { threadId: task.threadId } : {}),
    ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
    mimeType: "application/json",
    content: JSON.stringify({
      generatedAt: now,
      metrics,
      nudgedRecordIds,
      flaggedRecordIds,
      relearningRecordIds
    }, null, 2),
    createdAt: now
  };
}

export async function runPlatformLearningGovernanceSweep(input: {
  services: PlatformServices;
  task: TaskState;
  session: SessionContext;
}): Promise<PlatformLearningGovernanceSweepResult> {
  const store = ensureOperationalLearningStore(input.services.learningStore);
  const now = input.services.clock.now();
  const emptyMetrics: PlatformLearningGovernanceSweepResult["metrics"] = {
    scannedCount: 0,
    pendingApprovalCount: 0,
    pendingReviewCount: 0,
    pendingRollbackCount: 0,
    pendingRelearningCount: 0,
    nudgedCount: 0,
    rollbackFlagCount: 0,
    relearningCreatedCount: 0
  };

  if (!store) {
    const artifact = createSweepArtifact(
      input.services,
      input.task,
      now,
      emptyMetrics,
      [],
      [],
      []
    );

    return {
      summary: "Learning governance sweep skipped: learning store unavailable.",
      finalResponse: "Learning governance sweep skipped because no learning store is configured.",
      artifact,
      metrics: emptyMetrics
    };
  }

  const records = await store.list({ limit: 400 });
  const metrics: PlatformLearningGovernanceSweepResult["metrics"] = {
    scannedCount: records.length,
    pendingApprovalCount: 0,
    pendingReviewCount: 0,
    pendingRollbackCount: 0,
    pendingRelearningCount: 0,
    nudgedCount: 0,
    rollbackFlagCount: 0,
    relearningCreatedCount: 0
  };
  const flaggedRecordIds: string[] = [];
  const nudgedRecordIds: string[] = [];
  const relearningRecordIds: string[] = [];

  for (const record of records) {
    const events = await store.listEvents({
      recordId: record.id
    });
    const governance = buildLearningGovernanceState(record, events, now);
    const automation = buildLearningAutomationState(record, events);

    const pendingApproval = record.approval.status === "pending";
    const pendingReview = governance.stalePending || automation.effectiveness.harmfulCount > 0;
    const pendingRollback = record.kind === "skill_crystallization_outcome"
      && record.status === "applied"
      && automation.effectiveness.harmfulCount > 0;
    const pendingRelearning = record.status === "archived" && !automation.relearningRequested;

    if (pendingApproval) {
      metrics.pendingApprovalCount += 1;
    }
    if (pendingReview) {
      metrics.pendingReviewCount += 1;
    }
    if (pendingRollback) {
      metrics.pendingRollbackCount += 1;
    }
    if (pendingRelearning) {
      metrics.pendingRelearningCount += 1;
    }

    let nextRecord = withSweepMetadata(record, now);
    let mutated = nextRecord.updatedAt !== record.updatedAt;

    if (pendingReview && shouldRefreshSweepEvent(events, "automation_nudged", now)) {
      const currentNudgeCount = asNumber((nextRecord.metadata?.automation as JsonObject | undefined)?.nudgeCount);
      nextRecord = {
        ...nextRecord,
        metadata: {
          ...(nextRecord.metadata ?? {}),
          automation: {
            ...((isObject(nextRecord.metadata?.automation) ? nextRecord.metadata?.automation : {}) as JsonObject),
            nudgeCount: (currentNudgeCount ?? 0) + 1,
            lastNudgedAt: now
          }
        }
      };
      await store.upsert(nextRecord);
      await appendSweepEvent(store, input.services, nextRecord, "automation_nudged", now, {
        note: "Governance sweep nudged this record because it still needs review."
      });
      nudgedRecordIds.push(nextRecord.id);
      metrics.nudgedCount += 1;
      mutated = false;
    }

    if (pendingRollback && shouldRefreshSweepEvent(events, "policy_flagged", now)) {
      await store.upsert(nextRecord);
      await appendSweepEvent(store, input.services, nextRecord, "policy_flagged", now, {
        note: "Governance sweep flagged this applied skill for rollback review.",
        metadata: {
          reason: "applied_skill_needs_review"
        }
      });
      flaggedRecordIds.push(nextRecord.id);
      metrics.rollbackFlagCount += 1;
      mutated = false;
    }

    if (pendingRelearning) {
      const relearningRecordId = await createArchivedRelearningRecord(
        store,
        input.services,
        nextRecord
      );
      await appendSweepEvent(store, input.services, nextRecord, "relearning_requested", now, {
        note: "Governance sweep created a backlog re-learning follow-up for this archived record.",
        metadata: {
          relearningRecordId
        }
      });
      nextRecord = {
        ...nextRecord,
        metadata: {
          ...(nextRecord.metadata ?? {}),
          automation: {
            ...((isObject(nextRecord.metadata?.automation) ? nextRecord.metadata?.automation : {}) as JsonObject),
            relearningRequested: true,
            relearningRecordId,
            lastUpdatedAt: now
          }
        }
      };
      await store.upsert(nextRecord);
      relearningRecordIds.push(relearningRecordId);
      metrics.relearningCreatedCount += 1;
      mutated = false;
    }

    if (mutated) {
      await store.upsert(nextRecord);
    }
  }

  const summary = [
    `scanned ${metrics.scannedCount} learning record(s)`,
    `pending approval ${metrics.pendingApprovalCount}`,
    `pending review ${metrics.pendingReviewCount}`,
    `pending rollback ${metrics.pendingRollbackCount}`,
    `pending relearning ${metrics.pendingRelearningCount}`,
    `nudged ${metrics.nudgedCount}`,
    `rollback flagged ${metrics.rollbackFlagCount}`,
    `relearning created ${metrics.relearningCreatedCount}`
  ].join(" · ");

  const artifact = createSweepArtifact(
    input.services,
    input.task,
    now,
    metrics,
    flaggedRecordIds,
    nudgedRecordIds,
    relearningRecordIds
  );

  return {
    summary: `Learning governance sweep completed: ${summary}.`,
    finalResponse: `Learning governance sweep completed.\n\n${summary}.`,
    artifact,
    metrics
  };
}

export function isPlatformLearningGovernanceSweepTask(
  request: TaskRequest,
  taskType: TaskState["taskType"]
): boolean {
  return isGovernanceSweepTask({
    task: {
      taskType,
      request
    }
  });
}
