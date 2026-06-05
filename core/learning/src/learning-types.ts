import type { JsonObject, SkillSnapshot, Timestamp } from "@engram/shared-types";

export type LearningRecordKind =
  | "reflection"
  | "learning"
  | "skill_crystallization_outcome";

export type LearningOwnerKind =
  | "task"
  | "session"
  | "thread"
  | "skill"
  | "timeline";

export type LearningOwnerRef = {
  kind: LearningOwnerKind;
  id: string;
};

export type LearningOwnership = {
  primary: LearningOwnerRef;
  workspaceId?: string;
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  skillId?: string;
  timelineEventIds: string[];
};

export type LearningOwnershipInput = {
  primary: LearningOwnerRef;
  workspaceId?: string;
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  skillId?: string;
  timelineEventIds?: string[];
};

export type LearningActorKind = "user" | "agent" | "system" | "platform";

export type LearningActorRef = {
  kind: LearningActorKind;
  id?: string;
  displayName?: string;
};

export type LearningApprovalMode =
  | "none"
  | "human"
  | "policy"
  | "human_or_policy";

export type LearningApprovalStatus =
  | "not_required"
  | "pending"
  | "approved"
  | "rejected";

export type LearningRecordStatus =
  | "captured"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "applied"
  | "superseded"
  | "archived";

export type LearningApprovalState = {
  mode: LearningApprovalMode;
  status: LearningApprovalStatus;
  requestedAt?: Timestamp;
  reviewedAt?: Timestamp;
  requestedBy?: LearningActorRef;
  reviewedBy?: LearningActorRef;
  note?: string;
  policyReference?: string;
};

export type LearningApprovalDecision = {
  decision: "approved" | "rejected";
  actor: LearningActorRef;
  note?: string;
  policyReference?: string;
  metadata?: JsonObject;
};

export type LearningEvidence = {
  timelineEventIds: string[];
  artifactIds: string[];
  executionRunIds: string[];
  memoryRecordIds: string[];
  relatedRecordIds: string[];
  taskResultId?: string;
};

export type LearningEvidenceInput = {
  timelineEventIds?: string[];
  artifactIds?: string[];
  executionRunIds?: string[];
  memoryRecordIds?: string[];
  relatedRecordIds?: string[];
  taskResultId?: string;
};

export type ReflectionRecordContent = {
  prompt?: string;
  summary: string;
  observations: string[];
  whatWorked: string[];
  whatFailed: string[];
  followUps: string[];
};

export type LearningCategory =
  | "execution"
  | "quality"
  | "coordination"
  | "tooling"
  | "skill"
  | "domain";

export type LearningApplicability =
  | "task"
  | "session"
  | "thread"
  | "skill"
  | "workspace"
  | "platform";

export type LearningContent = {
  statement: string;
  category: LearningCategory;
  applicability: LearningApplicability;
  confidence: number;
  evidence: string[];
  recommendedActions: string[];
  invalidationSignals: string[];
};

export type SkillCrystallizationOutcomeState =
  | "proposed"
  | "published"
  | "rejected"
  | "skipped";

export type SkillCrystallizationOutcomeContent = {
  outcome: SkillCrystallizationOutcomeState;
  reason: string;
  sourceLearningRecordIds: string[];
  proposedSkill?: SkillSnapshot;
  publishedSkillId?: string;
  publishedSkillVersion?: string;
  blockers: string[];
};

export type BaseLearningRecord<
  Kind extends LearningRecordKind,
  Content
> = {
  id: string;
  kind: Kind;
  title: string;
  summary: string;
  status: LearningRecordStatus;
  approval: LearningApprovalState;
  ownership: LearningOwnership;
  author: LearningActorRef;
  tags: string[];
  evidence: LearningEvidence;
  metadata?: JsonObject;
  content: Content;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  lastStatusChangeAt: Timestamp;
  approvedAt?: Timestamp;
  rejectedAt?: Timestamp;
  appliedAt?: Timestamp;
  archivedAt?: Timestamp;
  supersededById?: string;
};

export type ReflectionLearningRecord = BaseLearningRecord<
  "reflection",
  ReflectionRecordContent
>;

export type InsightLearningRecord = BaseLearningRecord<
  "learning",
  LearningContent
>;

export type SkillCrystallizationOutcomeRecord = BaseLearningRecord<
  "skill_crystallization_outcome",
  SkillCrystallizationOutcomeContent
>;

export type LearningRecord =
  | ReflectionLearningRecord
  | InsightLearningRecord
  | SkillCrystallizationOutcomeRecord;

export type LearningWorkflowEventType =
  | "recorded"
  | "approval_requested"
  | "approval_approved"
  | "approval_rejected"
  | "applied"
  | "superseded"
  | "archived"
  | "policy_flagged"
  | "automation_nudged"
  | "effect_evaluated"
  | "relearning_requested";

export type LearningWorkflowEvent = {
  id: string;
  recordId: string;
  recordKind: LearningRecordKind;
  eventType: LearningWorkflowEventType;
  fromStatus?: LearningRecordStatus;
  toStatus: LearningRecordStatus;
  approvalStatus: LearningApprovalStatus;
  ownership: LearningOwnership;
  actor?: LearningActorRef;
  note?: string;
  metadata?: JsonObject;
  createdAt: Timestamp;
};

export type LearningRecordQuery = {
  ids?: string[];
  kinds?: LearningRecordKind[];
  statuses?: LearningRecordStatus[];
  approvalStatuses?: LearningApprovalStatus[];
  ownerKind?: LearningOwnerKind;
  ownerId?: string;
  workspaceId?: string;
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  skillId?: string;
  timelineEventId?: string;
  tags?: string[];
  limit?: number;
};

export type LearningWorkflowEventQuery = {
  recordId?: string;
  recordKind?: LearningRecordKind;
  eventTypes?: LearningWorkflowEventType[];
  ownerKind?: LearningOwnerKind;
  ownerId?: string;
  workspaceId?: string;
  sessionId?: string;
  threadId?: string;
  taskId?: string;
  skillId?: string;
  timelineEventId?: string;
  limit?: number;
};
