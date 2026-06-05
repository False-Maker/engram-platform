import type { JsonObject, SkillSnapshot, Timestamp } from "@engram/shared-types";

import type { LearningStore } from "./learning-store.js";
import type {
  InsightLearningRecord,
  LearningActorRef,
  LearningApprovalDecision,
  LearningApprovalMode,
  LearningApprovalState,
  LearningEvidence,
  LearningEvidenceInput,
  LearningOwnership,
  LearningOwnershipInput,
  LearningRecord,
  LearningRecordKind,
  LearningRecordQuery,
  LearningRecordStatus,
  LearningWorkflowEvent,
  ReflectionLearningRecord,
  ReflectionRecordContent,
  SkillCrystallizationOutcomeContent,
  SkillCrystallizationOutcomeRecord
} from "./learning-types.js";

export type LearningDomainErrorCode =
  | "invalid_ownership"
  | "record_not_found"
  | "invalid_transition";

export class LearningDomainError extends Error {
  readonly code: LearningDomainErrorCode;

  constructor(code: LearningDomainErrorCode, message: string) {
    super(message);
    this.name = "LearningDomainError";
    this.code = code;
  }
}

export type LearningClock = {
  now(): Timestamp;
};

export type LearningIdGenerator = {
  next(prefix: string): string;
};

export type CreateLearningDomainInput = {
  store: LearningStore;
  clock: LearningClock;
  ids: LearningIdGenerator;
};

type CreateLearningRecordInputBase = {
  title: string;
  summary?: string;
  ownership: LearningOwnershipInput;
  author: LearningActorRef;
  tags?: string[];
  evidence?: LearningEvidenceInput;
  approvalMode?: LearningApprovalMode;
  autoRequestApproval?: boolean;
  metadata?: JsonObject;
};

export type CaptureReflectionRecordInput = CreateLearningRecordInputBase & {
  content: ReflectionRecordContent;
};

export type CaptureLearningRecordInput = CreateLearningRecordInputBase & {
  content: InsightLearningRecord["content"];
};

export type CaptureSkillCrystallizationOutcomeInput = CreateLearningRecordInputBase & {
  content: SkillCrystallizationOutcomeContent;
};

export type LearningRecordTransition =
  | {
      type: "request_approval";
      actor?: LearningActorRef;
      note?: string;
      metadata?: JsonObject;
    }
  | {
      type: "decide_approval";
      decision: LearningApprovalDecision;
    }
  | {
      type: "apply";
      actor?: LearningActorRef;
      note?: string;
      metadata?: JsonObject;
    }
  | {
      type: "supersede";
      actor?: LearningActorRef;
      supersededById: string;
      note?: string;
      metadata?: JsonObject;
    }
  | {
      type: "archive";
      actor?: LearningActorRef;
      note?: string;
      metadata?: JsonObject;
    };

export type LearningRecordTransitionResult = {
  record: LearningRecord;
  events: LearningWorkflowEvent[];
};

export type LearningDomain = {
  captureReflection(input: CaptureReflectionRecordInput): Promise<ReflectionLearningRecord>;
  captureLearning(input: CaptureLearningRecordInput): Promise<InsightLearningRecord>;
  captureSkillCrystallizationOutcome(
    input: CaptureSkillCrystallizationOutcomeInput
  ): Promise<SkillCrystallizationOutcomeRecord>;
  getRecord(id: string): Promise<LearningRecord | undefined>;
  listRecords(query?: LearningRecordQuery): Promise<LearningRecord[]>;
  listWorkflowEvents(query?: Parameters<LearningStore["listEvents"]>[0]): Promise<LearningWorkflowEvent[]>;
  transitionRecord(
    recordId: string,
    transition: LearningRecordTransition
  ): Promise<LearningRecordTransitionResult>;
};

function uniqueStrings(values: readonly string[] | undefined): string[] {
  if (!values || values.length === 0) {
    return [];
  }

  return [...new Set(values.filter((value) => value.trim().length > 0))];
}

function cloneActor(actor: LearningActorRef | undefined): LearningActorRef | undefined {
  if (!actor) {
    return undefined;
  }

  const cloned: LearningActorRef = { kind: actor.kind };
  if (actor.id) {
    cloned.id = actor.id;
  }
  if (actor.displayName) {
    cloned.displayName = actor.displayName;
  }
  return cloned;
}

function normalizeOwnership(input: LearningOwnershipInput): LearningOwnership {
  const ownership: LearningOwnership = {
    primary: {
      kind: input.primary.kind,
      id: input.primary.id
    },
    timelineEventIds: uniqueStrings(input.timelineEventIds)
  };

  if (input.workspaceId) {
    ownership.workspaceId = input.workspaceId;
  }
  if (input.sessionId) {
    ownership.sessionId = input.sessionId;
  }
  if (input.threadId) {
    ownership.threadId = input.threadId;
  }
  if (input.taskId) {
    ownership.taskId = input.taskId;
  }
  if (input.skillId) {
    ownership.skillId = input.skillId;
  }

  switch (ownership.primary.kind) {
    case "task":
      ownership.taskId = ownership.taskId ?? ownership.primary.id;
      break;
    case "session":
      ownership.sessionId = ownership.sessionId ?? ownership.primary.id;
      break;
    case "thread":
      ownership.threadId = ownership.threadId ?? ownership.primary.id;
      break;
    case "skill":
      ownership.skillId = ownership.skillId ?? ownership.primary.id;
      break;
    case "timeline":
      ownership.timelineEventIds = uniqueStrings([
        ownership.primary.id,
        ...ownership.timelineEventIds
      ]);
      break;
  }

  const hasAnchor =
    typeof ownership.sessionId === "string" ||
    typeof ownership.threadId === "string" ||
    typeof ownership.taskId === "string" ||
    typeof ownership.skillId === "string" ||
    ownership.timelineEventIds.length > 0;

  if (!hasAnchor) {
    throw new LearningDomainError(
      "invalid_ownership",
      "Learning records must anchor to task, session, thread, skill, or timeline context."
    );
  }

  return ownership;
}

function normalizeEvidence(input: LearningEvidenceInput | undefined): LearningEvidence {
  const evidence: LearningEvidence = {
    timelineEventIds: uniqueStrings(input?.timelineEventIds),
    artifactIds: uniqueStrings(input?.artifactIds),
    executionRunIds: uniqueStrings(input?.executionRunIds),
    memoryRecordIds: uniqueStrings(input?.memoryRecordIds),
    relatedRecordIds: uniqueStrings(input?.relatedRecordIds)
  };

  if (input?.taskResultId) {
    evidence.taskResultId = input.taskResultId;
  }

  return evidence;
}

function createApprovalState(mode: LearningApprovalMode): LearningApprovalState {
  if (mode === "none") {
    return {
      mode,
      status: "not_required"
    };
  }

  return {
    mode,
    status: "pending"
  };
}

function createWorkflowEvent(
  ids: LearningIdGenerator,
  now: Timestamp,
  record: LearningRecord,
  eventType: LearningWorkflowEvent["eventType"],
  toStatus: LearningRecordStatus,
  input?: {
    fromStatus?: LearningRecordStatus;
    actor?: LearningActorRef | undefined;
    note?: string | undefined;
    metadata?: JsonObject | undefined;
  }
): LearningWorkflowEvent {
  const event: LearningWorkflowEvent = {
    id: ids.next("learning_event"),
    recordId: record.id,
    recordKind: record.kind,
    eventType,
    toStatus,
    approvalStatus: record.approval.status,
    ownership: {
      ...record.ownership,
      primary: { ...record.ownership.primary },
      timelineEventIds: [...record.ownership.timelineEventIds]
    },
    createdAt: now
  };

  if (input?.fromStatus) {
    event.fromStatus = input.fromStatus;
  }
  if (input?.actor) {
    const actor = cloneActor(input.actor);
    if (actor) {
      event.actor = actor;
    }
  }
  if (input?.note) {
    event.note = input.note;
  }
  if (input?.metadata) {
    event.metadata = input.metadata;
  }

  return event;
}

function cloneEvidence(evidence: LearningEvidence): LearningEvidence {
  const cloned: LearningEvidence = {
    timelineEventIds: [...evidence.timelineEventIds],
    artifactIds: [...evidence.artifactIds],
    executionRunIds: [...evidence.executionRunIds],
    memoryRecordIds: [...evidence.memoryRecordIds],
    relatedRecordIds: [...evidence.relatedRecordIds]
  };

  if (evidence.taskResultId) {
    cloned.taskResultId = evidence.taskResultId;
  }

  return cloned;
}

function cloneApproval(approval: LearningApprovalState): LearningApprovalState {
  const cloned: LearningApprovalState = {
    mode: approval.mode,
    status: approval.status
  };

  if (approval.requestedAt) {
    cloned.requestedAt = approval.requestedAt;
  }
  if (approval.reviewedAt) {
    cloned.reviewedAt = approval.reviewedAt;
  }
  if (approval.requestedBy) {
    const requestedBy = cloneActor(approval.requestedBy);
    if (requestedBy) {
      cloned.requestedBy = requestedBy;
    }
  }
  if (approval.reviewedBy) {
    const reviewedBy = cloneActor(approval.reviewedBy);
    if (reviewedBy) {
      cloned.reviewedBy = reviewedBy;
    }
  }
  if (approval.note) {
    cloned.note = approval.note;
  }
  if (approval.policyReference) {
    cloned.policyReference = approval.policyReference;
  }

  return cloned;
}

function cloneSkillSnapshot(skill: SkillSnapshot | undefined): SkillSnapshot | undefined {
  if (!skill) {
    return undefined;
  }

  const cloned: SkillSnapshot = {
    ...skill,
    tags: [...skill.tags]
  };

  if (skill.metadata) {
    cloned.metadata = skill.metadata;
  }

  return cloned;
}

function cloneRecord(record: LearningRecord): LearningRecord {
  switch (record.kind) {
    case "reflection": {
      const cloned: ReflectionLearningRecord = {
        ...record,
        ownership: {
          ...record.ownership,
          primary: { ...record.ownership.primary },
          timelineEventIds: [...record.ownership.timelineEventIds]
        },
        author: cloneActor(record.author) ?? { kind: record.author.kind },
        tags: [...record.tags],
        evidence: cloneEvidence(record.evidence),
        approval: cloneApproval(record.approval),
        content: {
          ...record.content,
          observations: [...record.content.observations],
          whatWorked: [...record.content.whatWorked],
          whatFailed: [...record.content.whatFailed],
          followUps: [...record.content.followUps]
        }
      };
      if (record.metadata) {
        cloned.metadata = record.metadata;
      }
      return cloned;
    }
    case "learning": {
      const cloned: InsightLearningRecord = {
        ...record,
        ownership: {
          ...record.ownership,
          primary: { ...record.ownership.primary },
          timelineEventIds: [...record.ownership.timelineEventIds]
        },
        author: cloneActor(record.author) ?? { kind: record.author.kind },
        tags: [...record.tags],
        evidence: cloneEvidence(record.evidence),
        approval: cloneApproval(record.approval),
        content: {
          ...record.content,
          evidence: [...record.content.evidence],
          recommendedActions: [...record.content.recommendedActions],
          invalidationSignals: [...record.content.invalidationSignals]
        }
      };
      if (record.metadata) {
        cloned.metadata = record.metadata;
      }
      return cloned;
    }
    case "skill_crystallization_outcome": {
      const cloned: SkillCrystallizationOutcomeRecord = {
        ...record,
        ownership: {
          ...record.ownership,
          primary: { ...record.ownership.primary },
          timelineEventIds: [...record.ownership.timelineEventIds]
        },
        author: cloneActor(record.author) ?? { kind: record.author.kind },
        tags: [...record.tags],
        evidence: cloneEvidence(record.evidence),
        approval: cloneApproval(record.approval),
        content: {
          ...record.content,
          sourceLearningRecordIds: [...record.content.sourceLearningRecordIds],
          blockers: [...record.content.blockers]
        }
      };
      const proposedSkill = cloneSkillSnapshot(record.content.proposedSkill);
      if (proposedSkill) {
        cloned.content.proposedSkill = proposedSkill;
      }
      if (record.metadata) {
        cloned.metadata = record.metadata;
      }
      return cloned;
    }
  }
}

function baseSummary(
  kind: LearningRecordKind,
  input: {
    title: string;
    summary?: string;
    content:
      | ReflectionRecordContent
      | InsightLearningRecord["content"]
      | SkillCrystallizationOutcomeContent;
  }
): string {
  if (input.summary) {
    return input.summary;
  }

  switch (kind) {
    case "reflection":
      return (input.content as ReflectionRecordContent).summary;
    case "learning":
      return (input.content as InsightLearningRecord["content"]).statement;
    case "skill_crystallization_outcome":
      return (input.content as SkillCrystallizationOutcomeContent).reason;
  }
}

function createRecord<
  Kind extends LearningRecordKind,
  Record extends LearningRecord
>(
  deps: Pick<CreateLearningDomainInput, "clock" | "ids">,
  kind: Kind,
  input: CreateLearningRecordInputBase & {
    content: Record["content"];
  }
): Record {
  const now = deps.clock.now();
  const mode = input.approvalMode ?? "none";
  const record = {
    id: deps.ids.next("learning_record"),
    kind,
    title: input.title,
    summary: baseSummary(kind, input),
    status: "captured",
    approval: createApprovalState(mode),
    ownership: normalizeOwnership(input.ownership),
    author: cloneActor(input.author) ?? { kind: input.author.kind },
    tags: uniqueStrings(input.tags),
    evidence: normalizeEvidence(input.evidence),
    content: input.content,
    createdAt: now,
    updatedAt: now,
    lastStatusChangeAt: now
  } as Record;

  if (input.metadata) {
    record.metadata = input.metadata;
  }

  return record;
}

function transitionLearningRecord(
  ids: LearningIdGenerator,
  now: Timestamp,
  record: LearningRecord,
  transition: LearningRecordTransition
): LearningRecordTransitionResult {
  const current = cloneRecord(record);

  switch (transition.type) {
    case "request_approval": {
      if (current.approval.mode === "none") {
        throw new LearningDomainError(
          "invalid_transition",
          `Learning record ${current.id} does not require approval.`
        );
      }

      if (current.status !== "captured") {
        throw new LearningDomainError(
          "invalid_transition",
          `Learning record ${current.id} can only request approval from captured state.`
        );
      }

      const next = cloneRecord(current);
      next.status = "awaiting_approval";
      next.updatedAt = now;
      next.lastStatusChangeAt = now;
      next.approval.status = "pending";
      next.approval.requestedAt = now;
      if (transition.actor) {
        const requestedBy = cloneActor(transition.actor);
        if (requestedBy) {
          next.approval.requestedBy = requestedBy;
        }
      }
      if (transition.note) {
        next.approval.note = transition.note;
      }

      return {
        record: next,
        events: [
          createWorkflowEvent(ids, now, next, "approval_requested", next.status, {
            fromStatus: current.status,
            actor: transition.actor,
            note: transition.note,
            metadata: transition.metadata
          })
        ]
      };
    }

    case "decide_approval": {
      if (current.status !== "awaiting_approval" || current.approval.status !== "pending") {
        throw new LearningDomainError(
          "invalid_transition",
          `Learning record ${current.id} is not awaiting approval.`
        );
      }

      const next = cloneRecord(current);
      next.updatedAt = now;
      next.lastStatusChangeAt = now;
      next.approval.reviewedAt = now;
      const reviewedBy = cloneActor(transition.decision.actor);
      if (reviewedBy) {
        next.approval.reviewedBy = reviewedBy;
      }
      if (transition.decision.note) {
        next.approval.note = transition.decision.note;
      }
      if (transition.decision.policyReference) {
        next.approval.policyReference = transition.decision.policyReference;
      }

      if (transition.decision.decision === "approved") {
        next.status = "approved";
        next.approval.status = "approved";
        next.approvedAt = now;
        return {
          record: next,
          events: [
            createWorkflowEvent(ids, now, next, "approval_approved", next.status, {
              fromStatus: current.status,
              actor: transition.decision.actor,
              note: transition.decision.note,
              metadata: transition.decision.metadata
            })
          ]
        };
      }

      next.status = "rejected";
      next.approval.status = "rejected";
      next.rejectedAt = now;
      return {
        record: next,
        events: [
          createWorkflowEvent(ids, now, next, "approval_rejected", next.status, {
            fromStatus: current.status,
            actor: transition.decision.actor,
            note: transition.decision.note,
            metadata: transition.decision.metadata
          })
        ]
      };
    }

    case "apply": {
      const canApply =
        current.status === "approved" ||
        (current.status === "captured" && current.approval.status === "not_required");

      if (!canApply) {
        throw new LearningDomainError(
          "invalid_transition",
          `Learning record ${current.id} must be approved before apply.`
        );
      }

      const next = cloneRecord(current);
      next.status = "applied";
      next.updatedAt = now;
      next.lastStatusChangeAt = now;
      next.appliedAt = now;

      return {
        record: next,
        events: [
          createWorkflowEvent(ids, now, next, "applied", next.status, {
            fromStatus: current.status,
            actor: transition.actor,
            note: transition.note,
            metadata: transition.metadata
          })
        ]
      };
    }

    case "supersede": {
      if (current.status === "archived" || current.status === "superseded") {
        throw new LearningDomainError(
          "invalid_transition",
          `Learning record ${current.id} cannot be superseded from ${current.status}.`
        );
      }

      const next = cloneRecord(current);
      next.status = "superseded";
      next.updatedAt = now;
      next.lastStatusChangeAt = now;
      next.supersededById = transition.supersededById;

      return {
        record: next,
        events: [
          createWorkflowEvent(ids, now, next, "superseded", next.status, {
            fromStatus: current.status,
            actor: transition.actor,
            note: transition.note,
            metadata: transition.metadata
          })
        ]
      };
    }

    case "archive": {
      if (current.status === "archived") {
        throw new LearningDomainError(
          "invalid_transition",
          `Learning record ${current.id} is already archived.`
        );
      }

      const next = cloneRecord(current);
      next.status = "archived";
      next.updatedAt = now;
      next.lastStatusChangeAt = now;
      next.archivedAt = now;

      return {
        record: next,
        events: [
          createWorkflowEvent(ids, now, next, "archived", next.status, {
            fromStatus: current.status,
            actor: transition.actor,
            note: transition.note,
            metadata: transition.metadata
          })
        ]
      };
    }
  }
}

async function persistWithEvents(
  store: LearningStore,
  record: LearningRecord,
  events: LearningWorkflowEvent[]
): Promise<void> {
  await store.upsert(record);
  for (const event of events) {
    await store.appendEvent(event);
  }
}

export function createLearningDomain(input: CreateLearningDomainInput): LearningDomain {
  return {
    async captureReflection(seed) {
      const record = createRecord<"reflection", ReflectionLearningRecord>(
        input,
        "reflection",
        seed
      );
      const recordedAt = input.clock.now();
      const events = [
        createWorkflowEvent(input.ids, recordedAt, record, "recorded", record.status)
      ];
      await persistWithEvents(input.store, record, events);

      if (seed.autoRequestApproval && record.approval.mode !== "none") {
        const transitioned = await this.transitionRecord(record.id, {
          type: "request_approval",
          actor: seed.author
        });
        return transitioned.record as ReflectionLearningRecord;
      }

      return record;
    },

    async captureLearning(seed) {
      const record = createRecord<"learning", InsightLearningRecord>(
        input,
        "learning",
        seed
      );
      const recordedAt = input.clock.now();
      const events = [
        createWorkflowEvent(input.ids, recordedAt, record, "recorded", record.status)
      ];
      await persistWithEvents(input.store, record, events);

      if (seed.autoRequestApproval && record.approval.mode !== "none") {
        const transitioned = await this.transitionRecord(record.id, {
          type: "request_approval",
          actor: seed.author
        });
        return transitioned.record as InsightLearningRecord;
      }

      return record;
    },

    async captureSkillCrystallizationOutcome(seed) {
      const record = createRecord<
        "skill_crystallization_outcome",
        SkillCrystallizationOutcomeRecord
      >(input, "skill_crystallization_outcome", seed);
      const recordedAt = input.clock.now();
      const events = [
        createWorkflowEvent(input.ids, recordedAt, record, "recorded", record.status)
      ];
      await persistWithEvents(input.store, record, events);

      if (seed.autoRequestApproval && record.approval.mode !== "none") {
        const transitioned = await this.transitionRecord(record.id, {
          type: "request_approval",
          actor: seed.author
        });
        return transitioned.record as SkillCrystallizationOutcomeRecord;
      }

      return record;
    },

    async getRecord(id) {
      return input.store.get(id);
    },

    async listRecords(query = {}) {
      return input.store.list(query);
    },

    async listWorkflowEvents(query = {}) {
      return input.store.listEvents(query);
    },

    async transitionRecord(recordId, transition) {
      const current = await input.store.get(recordId);
      if (!current) {
        throw new LearningDomainError(
          "record_not_found",
          `Learning record ${recordId} was not found.`
        );
      }

      const transitioned = transitionLearningRecord(
        input.ids,
        input.clock.now(),
        current,
        transition
      );

      await persistWithEvents(input.store, transitioned.record, transitioned.events);
      return transitioned;
    }
  };
}

export { transitionLearningRecord };
