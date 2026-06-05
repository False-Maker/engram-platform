import type { JsonObject } from "@engram/shared-types";
import {
  buildLearningAutomationState,
  buildLearningGovernanceState,
  buildLearningImpactSummary,
  buildLearningVersionComparison,
  createLearningDomain,
  ensureOperationalLearningStore,
  type LearningRecord as DomainLearningRecord,
  type LearningRecordTransition,
  type LearningWorkflowEvent as DomainLearningWorkflowEvent,
  type SkillCrystallizationOutcomeRecord
} from "@engram/core-learning";
import type { SkillSnapshot } from "@engram/shared-types";

import type {
  GatewayLearningAction,
  GatewayLearningBatchTransitionResponse,
  GatewayLearningApprovalStatus,
  GatewayLearningAvailability,
  GatewayLearningDetailResponse,
  GatewayLearningListQuery,
  GatewayLearningRecord,
  GatewayLearningSummary,
  GatewayLearningTransitionResponse,
  GatewayLearningWorkflowEvent,
  GatewayVisibilitySummary
} from "./gateway-api-types.js";
import { buildGatewayLearningSkillSummary } from "./gateway-learning-skill-summary.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayLearningAccess = {
  visibility: GatewayVisibilitySummary;
  admin?: boolean;
  principalId?: string | undefined;
  taskIds?: Iterable<string>;
  sessionIds?: Iterable<string>;
  workspaceIds?: Iterable<string>;
};

type GatewayLearningStoreListResult = {
  items?: unknown[];
  records?: unknown[];
};

type GatewayLearningStoreLike = {
  list?(query?: Record<string, unknown>): Promise<unknown[] | GatewayLearningStoreListResult>;
  listRecords?(query?: Record<string, unknown>): Promise<unknown[] | GatewayLearningStoreListResult>;
  get?(id: string): Promise<unknown>;
  getRecord?(id: string): Promise<unknown>;
  inspect?(id: string): Promise<unknown>;
  inspectRecord?(id: string): Promise<unknown>;
  upsert?(record: unknown): Promise<unknown>;
  appendEvent?(event: unknown): Promise<void>;
  listEvents?(query?: Record<string, unknown>): Promise<unknown[]>;
};

type NormalizedLearningRecord = GatewayLearningRecord & {
  raw?: JsonObject | undefined;
};

const LEARNING_LINKS = {
  list: "/api/admin/learning",
  listV1: "/api/v1/admin/learning",
  detailTemplate: "/api/admin/learning/{id}",
  detailTemplateV1: "/api/v1/admin/learning/{id}"
} as const;

export class GatewayLearningStoreUnavailableError extends Error {
  constructor(
    message: string,
    readonly availability: GatewayLearningAvailability = "unavailable"
  ) {
    super(message);
    this.name = "GatewayLearningStoreUnavailableError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asJsonObject(value: unknown): JsonObject | undefined {
  return isObject(value) ? value as JsonObject : undefined;
}

function isDomainLearningRecord(value: unknown): value is DomainLearningRecord {
  return isObject(value)
    && isObject(value.ownership)
    && isObject(value.approval)
    && isObject(value.evidence)
    && "content" in value;
}

function readPath(source: Record<string, unknown>, path: string[]): unknown {
  let current: unknown = source;
  for (const segment of path) {
    if (!isObject(current) || !(segment in current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function readFirstString(source: Record<string, unknown>, paths: string[][]): string | undefined {
  for (const path of paths) {
    const value = asString(readPath(source, path));
    if (value) {
      return value;
    }
  }
  return undefined;
}

function readStringArray(value: unknown): string[] {
  if (typeof value === "string") {
    return value.trim().length > 0 ? [value.trim()] : [];
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => {
      if (typeof entry === "string") {
        return entry.trim();
      }
      if (isObject(entry)) {
        return asString(entry.id) ?? asString(entry.artifactId) ?? asString(entry.label);
      }
      return undefined;
    })
    .filter((entry): entry is string => Boolean(entry));
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function normalizeApprovalStatus(value: string | undefined): GatewayLearningApprovalStatus {
  const normalized = value?.toLowerCase();
  if (!normalized) {
    return "unknown";
  }
  if (normalized === "pending" || normalized === "awaiting_approval" || normalized === "needs_approval" || normalized === "requested" || normalized === "open") {
    return "pending";
  }
  if (normalized === "approved" || normalized === "accepted" || normalized === "promoted" || normalized === "merged") {
    return "approved";
  }
  if (normalized === "rejected" || normalized === "denied" || normalized === "rolled_back" || normalized === "rollback") {
    return "rejected";
  }
  if (normalized === "not_required" || normalized === "not-required" || normalized === "auto_approved" || normalized === "auto-approved" || normalized === "skipped") {
    return "not_required";
  }
  return "unknown";
}

function buildLearningLinks(record: {
  id: string;
  taskId?: string;
  sessionId?: string;
  workspaceId?: string;
}): GatewayLearningRecord["links"] {
  return {
    self: `${LEARNING_LINKS.list}/${encodeURIComponent(record.id)}`,
    selfV1: `${LEARNING_LINKS.listV1}/${encodeURIComponent(record.id)}`,
    ...(record.taskId ? { task: `/api/tasks/${encodeURIComponent(record.taskId)}/debug` } : {}),
    ...(record.sessionId ? { session: `/api/sessions/${encodeURIComponent(record.sessionId)}` } : {}),
    ...(record.workspaceId ? { workspace: `/api/workspaces/${encodeURIComponent(record.workspaceId)}` } : {})
  };
}

function normalizeLearningWorkflowEvent(raw: unknown): GatewayLearningWorkflowEvent | undefined {
  if (!isObject(raw)) {
    return undefined;
  }

  const id = readFirstString(raw, [["id"]]);
  const eventType = readFirstString(raw, [["eventType"], ["type"]]);
  const toStatus = readFirstString(raw, [["toStatus"], ["status"]]);
  const approvalStatus = normalizeApprovalStatus(
    readFirstString(raw, [["approvalStatus"]])
  );
  const createdAt = readFirstString(raw, [["createdAt"]]);

  if (!id || !eventType || !toStatus || !createdAt) {
    return undefined;
  }

  const fromStatus = readFirstString(raw, [["fromStatus"]]);
  const actorId = readFirstString(raw, [["actor", "id"]]);
  const actorDisplayName = readFirstString(raw, [["actor", "displayName"]]);
  const note = readFirstString(raw, [["note"]]);

  return {
    id,
    eventType,
    ...(fromStatus ? { fromStatus } : {}),
    toStatus,
    approvalStatus,
    ...(actorId ? { actorId } : {}),
    ...(actorDisplayName ? { actorDisplayName } : {}),
    createdAt,
    ...(note ? { note } : {})
  };
}

function normalizeLearningRecord(record: unknown): NormalizedLearningRecord | undefined {
  if (!isObject(record)) {
    return undefined;
  }

  const id = readFirstString(record, [
    ["id"],
    ["recordId"],
    ["learningId"]
  ]);
  if (!id) {
    return undefined;
  }

  const workspaceId = readFirstString(record, [
    ["workspaceId"],
    ["workspace", "id"],
    ["ownership", "workspaceId"]
  ]);
  const sessionId = readFirstString(record, [
    ["sessionId"],
    ["session", "id"],
    ["ownership", "sessionId"]
  ]);
  const taskId = readFirstString(record, [
    ["taskId"],
    ["task", "id"],
    ["ownership", "taskId"]
  ]);
  const principalId = readFirstString(record, [
    ["principalId"],
    ["principal", "id"],
    ["actorPrincipalId"]
  ]);
  const approvalStatus = normalizeApprovalStatus(
    readFirstString(record, [
      ["approvalStatus"],
      ["approval", "status"],
      ["review", "status"],
      ["decision"]
    ])
  );
  const kind = readFirstString(record, [
    ["kind"],
    ["type"],
    ["category"],
    ["recordType"]
  ]) ?? "learning_record";
  const title = readFirstString(record, [
    ["title"],
    ["label"],
    ["name"],
    ["summary"]
  ]) ?? `Learning record ${id}`;
  const summary = readFirstString(record, [
    ["summary"],
    ["description"],
    ["reason"],
    ["message"]
  ]);
  const source = readFirstString(record, [
    ["source"],
    ["sourceType"],
    ["trigger"],
    ["origin"]
  ]);
  const createdAt = readFirstString(record, [
    ["createdAt"],
    ["recordedAt"],
    ["observedAt"],
    ["generatedAt"]
  ]) ?? new Date(0).toISOString();
  const updatedAt = readFirstString(record, [
    ["updatedAt"],
    ["reviewedAt"],
    ["decidedAt"],
    ["approvedAt"]
  ]) ?? createdAt;
  const status = readFirstString(record, [
    ["status"],
    ["state"],
    ["lifecycleStatus"]
  ]) ?? (
    approvalStatus === "pending"
      ? "pending_approval"
      : approvalStatus === "approved"
        ? "approved"
        : approvalStatus === "rejected"
          ? "rejected"
          : "recorded"
  );
  const artifactIds = uniqueStrings([
    ...readStringArray(readPath(record, ["artifactIds"])),
    ...readStringArray(readPath(record, ["artifacts"])),
    ...readStringArray(readPath(record, ["relatedArtifactIds"])),
    ...readStringArray(readPath(record, ["source", "artifactId"]))
  ]);
  const tags = uniqueStrings([
    ...readStringArray(readPath(record, ["tags"])),
    ...readStringArray(readPath(record, ["labels"]))
  ]);

  return {
    id,
    kind,
    status,
    title,
    ...(summary ? { summary } : {}),
    ...(source ? { source } : {}),
    ...(principalId ? { principalId } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(taskId ? { taskId } : {}),
    artifactIds,
    tags,
    createdAt,
    ...(updatedAt ? { updatedAt } : {}),
    approvalStatus,
    links: buildLearningLinks({
      id,
      ...(taskId ? { taskId } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(workspaceId ? { workspaceId } : {})
    }),
    ...(asJsonObject(record) ? { raw: asJsonObject(record) } : {})
  };
}

function sortLearningRecords(records: NormalizedLearningRecord[]): NormalizedLearningRecord[] {
  return [...records].sort((left, right) => {
    const leftValue = left.updatedAt ?? left.createdAt;
    const rightValue = right.updatedAt ?? right.createdAt;
    return rightValue.localeCompare(leftValue);
  });
}

function matchesLearningQuery(record: GatewayLearningRecord, query: GatewayLearningListQuery): boolean {
  if (query.workspaceId && record.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.sessionId && record.sessionId !== query.sessionId) {
    return false;
  }
  if (query.taskId && record.taskId !== query.taskId) {
    return false;
  }
  if (query.principalId && record.principalId !== query.principalId) {
    return false;
  }
  if (query.kind && record.kind !== query.kind) {
    return false;
  }
  if (query.status && record.status !== query.status) {
    return false;
  }
  if (query.approvalStatus && record.approvalStatus !== query.approvalStatus) {
    return false;
  }
  return true;
}

function canAccessLearningRecord(record: GatewayLearningRecord, access: GatewayLearningAccess): boolean {
  if (access.admin) {
    return true;
  }

  const taskIds = new Set(access.taskIds ?? []);
  const sessionIds = new Set(access.sessionIds ?? []);
  const workspaceIds = new Set(access.workspaceIds ?? []);

  if (record.taskId && taskIds.has(record.taskId)) {
    return true;
  }
  if (record.sessionId && sessionIds.has(record.sessionId)) {
    return true;
  }
  if (record.workspaceId && workspaceIds.has(record.workspaceId)) {
    return true;
  }
  if (record.principalId && access.principalId && record.principalId === access.principalId) {
    return true;
  }

  return false;
}

function summarizeLearningRecords(
  records: GatewayLearningRecord[],
  availability: GatewayLearningAvailability,
  message?: string
): GatewayLearningSummary {
  const byKind = new Map<string, number>();
  const byStatus = new Map<string, number>();
  const taskIds = new Set<string>();
  const workspaceIds = new Set<string>();
  let pendingApprovalCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let latestUpdatedAt: string | undefined;

  for (const record of records) {
    byKind.set(record.kind, (byKind.get(record.kind) ?? 0) + 1);
    byStatus.set(record.status, (byStatus.get(record.status) ?? 0) + 1);

    if (record.approvalStatus === "pending") {
      pendingApprovalCount += 1;
    } else if (record.approvalStatus === "approved") {
      approvedCount += 1;
    } else if (record.approvalStatus === "rejected") {
      rejectedCount += 1;
    }

    if (record.taskId) {
      taskIds.add(record.taskId);
    }
    if (record.workspaceId) {
      workspaceIds.add(record.workspaceId);
    }

    const candidateUpdatedAt = record.updatedAt ?? record.createdAt;
    if (!latestUpdatedAt || candidateUpdatedAt > latestUpdatedAt) {
      latestUpdatedAt = candidateUpdatedAt;
    }
  }

  return {
    availability,
    total: records.length,
    pendingApprovalCount,
    approvedCount,
    rejectedCount,
    linkedTaskCount: taskIds.size,
    linkedWorkspaceCount: workspaceIds.size,
    ...(latestUpdatedAt ? { latestUpdatedAt } : {}),
    ...(message ? { message } : {}),
    byKind: [...byKind.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((left, right) => right.count - left.count || left.kind.localeCompare(right.kind)),
    byStatus: [...byStatus.entries()]
      .map(([status, count]) => ({ status, count }))
      .sort((left, right) => right.count - left.count || left.status.localeCompare(right.status)),
    links: { ...LEARNING_LINKS }
  };
}

function buildLearningStoreQuery(query: GatewayLearningListQuery): Record<string, unknown> {
  return {
    ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
    ...(query.sessionId ? { sessionId: query.sessionId } : {}),
    ...(query.taskId ? { taskId: query.taskId } : {}),
    ...(query.principalId ? { principalId: query.principalId } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.approvalStatus ? { approvalStatus: query.approvalStatus } : {})
  };
}

function resolveGatewayLearningStore(env: GatewayEnvironment): GatewayLearningStoreLike | undefined {
  const services = env.services as Record<string, unknown>;
  return isObject(services) && "learningStore" in services
    ? services.learningStore as GatewayLearningStoreLike | undefined
    : undefined;
}

function resolveGatewayOperationalLearningStore(env: GatewayEnvironment) {
  return ensureOperationalLearningStore(resolveGatewayLearningStore(env));
}

function resolveAvailableLearningActions(record: GatewayLearningRecord, raw?: JsonObject): GatewayLearningAction[] {
  const actions: GatewayLearningAction[] = ["mark_helpful", "mark_needs_review"];

  if (record.kind !== "skill_crystallization_outcome") {
    return actions;
  }

  if (record.approvalStatus === "pending") {
    actions.push("approve", "reject");
    return actions;
  }

  if (
    record.status === "approved" &&
    isObject(raw?.content) &&
    isObject(raw.content.proposedSkill)
  ) {
    actions.push("apply");
    return actions;
  }

  if (record.status === "applied") {
    actions.push("archive");
    return actions;
  }

  return actions;
}

async function loadComparableLearningRecords(
  env: GatewayEnvironment,
  record: DomainLearningRecord
): Promise<DomainLearningRecord[]> {
  const learningStore = resolveGatewayOperationalLearningStore(env);
  if (!learningStore) {
    return [];
  }

  const queries = [
    record.ownership.workspaceId ? { workspaceId: record.ownership.workspaceId, limit: 60 } : undefined,
    record.ownership.sessionId ? { sessionId: record.ownership.sessionId, limit: 40 } : undefined,
    record.ownership.threadId ? { threadId: record.ownership.threadId, limit: 20 } : undefined
  ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  const recordsById = new Map<string, DomainLearningRecord>();

  for (const query of queries) {
    const records = await learningStore.list(query);
    for (const candidate of records) {
      if (!recordsById.has(candidate.id)) {
        recordsById.set(candidate.id, candidate);
      }
    }
  }

  return [...recordsById.values()];
}

function createGatewayLearningDetail(
  env: GatewayEnvironment,
  access: GatewayLearningAccess,
  normalized: NormalizedLearningRecord,
  rawRecord: DomainLearningRecord,
  domainWorkflowEvents: DomainLearningWorkflowEvent[],
  workflowEvents: GatewayLearningWorkflowEvent[],
  comparableRecords: DomainLearningRecord[]
): GatewayLearningDetailResponse {
  const governance = buildLearningGovernanceState(
    rawRecord,
    domainWorkflowEvents,
    env.clock.now()
  );
  const skill = buildGatewayLearningSkillSummary({
    skillStore: env.services.skillStore,
    normalized,
    rawRecord
  });

  return {
    visibility: access.visibility,
    learning: normalized,
    availableActions: resolveAvailableLearningActions(normalized, normalized.raw),
    workflowEvents,
    governance,
    impact: buildLearningImpactSummary(rawRecord),
    versionComparison: buildLearningVersionComparison(rawRecord, comparableRecords),
    automation: buildLearningAutomationState(rawRecord, domainWorkflowEvents),
    ...(skill ? { skill } : {}),
    ...(normalized.raw ? { raw: normalized.raw } : {}),
    related: {
      ...(normalized.taskId
        ? {
            task: {
              id: normalized.taskId,
              link: `/api/tasks/${encodeURIComponent(normalized.taskId)}/debug`
            }
          }
        : {}),
      ...(normalized.sessionId
        ? {
            session: {
              id: normalized.sessionId,
              link: `/api/sessions/${encodeURIComponent(normalized.sessionId)}`
            }
          }
        : {}),
      ...(normalized.workspaceId
        ? {
            workspace: {
              id: normalized.workspaceId,
              link: `/api/workspaces/${encodeURIComponent(normalized.workspaceId)}`
            }
          }
        : {}),
      artifacts: normalized.artifactIds.map((artifactId) => ({
        id: artifactId,
        link: `/api/v1/artifacts/${encodeURIComponent(artifactId)}`
      }))
    }
  };
}

function createFallbackGatewayLearningDetail(
  env: GatewayEnvironment,
  access: GatewayLearningAccess,
  normalized: NormalizedLearningRecord
): GatewayLearningDetailResponse {
  const fallbackGovernance = {
    policyMode: normalized.kind.includes("skill")
      ? "promotion"
      : normalized.approvalStatus === "pending"
        ? "review"
        : "observe",
    priority: normalized.approvalStatus === "pending" ? "medium" : "low",
    reasons: normalized.approvalStatus === "pending"
      ? ["pending approval requires operator review"]
      : [],
    batchEligible: normalized.approvalStatus === "pending" || normalized.status === "approved",
    stalePending: false,
    requiresRelearning: false
  } as const;
  const skill = buildGatewayLearningSkillSummary({
    skillStore: env.services.skillStore,
    normalized
  });

  return {
    visibility: access.visibility,
    learning: normalized,
    availableActions: resolveAvailableLearningActions(normalized, normalized.raw),
    workflowEvents: [],
    governance: fallbackGovernance,
    impact: {
      scope: normalized.workspaceId ? "workspace" : normalized.taskId ? "task" : "session",
      explanation: "Fallback impact summary derived from the normalized learning payload.",
      taskLinked: Boolean(normalized.taskId),
      sessionLinked: Boolean(normalized.sessionId),
      threadLinked: false,
      workspaceLinked: Boolean(normalized.workspaceId),
      artifactCount: normalized.artifactIds.length,
      memoryRecordCount: 0,
      executionRunCount: 0,
      relatedRecordCount: 0
    },
    versionComparison: {
      basis: normalized.id,
      changed: false,
      summary: "Version comparison unavailable for fallback learning payloads.",
      addedTags: [],
      removedTags: [],
      changedFields: []
    },
    automation: {
      nudgeCount: 0,
      relearningRequested: false,
      effectiveness: {
        usedCount: 0,
        helpfulCount: 0,
        harmfulCount: 0
      }
    },
    ...(skill ? { skill } : {}),
    ...(normalized.raw ? { raw: normalized.raw } : {}),
    related: {
      ...(normalized.taskId
        ? {
            task: {
              id: normalized.taskId,
              link: `/api/tasks/${encodeURIComponent(normalized.taskId)}/debug`
            }
          }
        : {}),
      ...(normalized.sessionId
        ? {
            session: {
              id: normalized.sessionId,
              link: `/api/sessions/${encodeURIComponent(normalized.sessionId)}`
            }
          }
        : {}),
      ...(normalized.workspaceId
        ? {
            workspace: {
              id: normalized.workspaceId,
              link: `/api/workspaces/${encodeURIComponent(normalized.workspaceId)}`
            }
          }
        : {}),
      artifacts: normalized.artifactIds.map((artifactId) => ({
        id: artifactId,
        link: `/api/v1/artifacts/${encodeURIComponent(artifactId)}`
      }))
    }
  };
}

function resolveLearningDomain(env: GatewayEnvironment) {
  const learningStore = resolveGatewayOperationalLearningStore(env);
  if (!learningStore) {
    throw new GatewayLearningStoreUnavailableError(
      "Gateway learningStore is not configured yet.",
      "unavailable"
    );
  }

  return createLearningDomain({
    store: learningStore,
    clock: env.clock,
    ids: env.ids
  });
}

function toLearningActor(principal: {
  id: string;
  displayName?: string;
}) {
  return {
    kind: "user" as const,
    id: principal.id,
    ...(principal.displayName ? { displayName: principal.displayName } : {})
  };
}

function withSkillLifecycleMetadata(
  record: DomainLearningRecord,
  metadata: JsonObject
): DomainLearningRecord {
  return {
    ...record,
    metadata: {
      ...(record.metadata ?? {}),
      ...metadata
    }
  };
}

function withEffectEvaluationMetadata(
  record: DomainLearningRecord,
  outcome: "helpful" | "needs_review",
  principal: {
    id: string;
    displayName?: string;
  },
  now: string,
  note?: string
): DomainLearningRecord {
  const existing = isObject(record.metadata?.effectiveness)
    ? record.metadata?.effectiveness as Record<string, unknown>
    : undefined;
  const nextUsedCount = (typeof existing?.usedCount === "number" ? existing.usedCount : 0) + 1;
  const nextHelpfulCount = (typeof existing?.helpfulCount === "number" ? existing.helpfulCount : 0) + (outcome === "helpful" ? 1 : 0);
  const nextHarmfulCount = (typeof existing?.harmfulCount === "number" ? existing.harmfulCount : 0) + (outcome === "needs_review" ? 1 : 0);

  return {
    ...record,
    updatedAt: now,
    metadata: {
      ...(record.metadata ?? {}),
      effectiveness: {
        ...(existing ?? {}),
        usedCount: nextUsedCount,
        helpfulCount: nextHelpfulCount,
        harmfulCount: nextHarmfulCount,
        lastEvaluatedAt: now,
        lastEvaluatedBy: principal.id,
        lastOutcome: outcome,
        ...(note ? { lastNote: note } : {})
      }
    }
  };
}

function applyLearningSkillLifecycle(
  env: GatewayEnvironment,
  record: DomainLearningRecord,
  action: GatewayLearningAction
): DomainLearningRecord {
  if (record.kind !== "skill_crystallization_outcome") {
    return record;
  }

  if (!env.services.skillStore) {
    return record;
  }

  const now = env.clock.now();
  if (action === "apply" && record.content.proposedSkill) {
    const skill: SkillSnapshot = {
      ...record.content.proposedSkill,
      enabled: true,
      updatedAt: now,
      metadata: {
        ...(record.content.proposedSkill.metadata ?? {}),
        learningRecordId: record.id,
        learningAppliedAt: now
      }
    };
    env.services.skillStore.upsert(skill);
    return {
      ...record,
      content: {
        ...record.content,
        outcome: "published",
        publishedSkillId: skill.id,
        ...(skill.version ? { publishedSkillVersion: skill.version } : {})
      },
      updatedAt: now,
      metadata: {
        ...(record.metadata ?? {}),
        publishedSkillId: skill.id,
        skillLifecycle: "published"
      }
    };
  }

  if (action === "archive" && record.content.publishedSkillId) {
    const existing = env.services.skillStore.get(record.content.publishedSkillId);
    if (existing) {
      env.services.skillStore.upsert({
        ...existing,
        enabled: false,
        updatedAt: now,
        metadata: {
          ...(existing.metadata ?? {}),
          learningRollbackRecordId: record.id,
          learningRollbackAt: now
        }
      });
    }
    return withSkillLifecycleMetadata(record, {
      skillLifecycle: "rolled_back",
      rolledBackSkillId: record.content.publishedSkillId
    });
  }

  if (action === "reject") {
    return {
      ...record,
      content: {
        ...record.content,
        outcome: "rejected"
      },
      updatedAt: now
    };
  }

  return record;
}

async function createRollbackRelearningRecord(
  env: GatewayEnvironment,
  record: SkillCrystallizationOutcomeRecord,
  principal: {
    id: string;
    displayName?: string;
  },
  note?: string
): Promise<string | undefined> {
  const learningStore = resolveGatewayOperationalLearningStore(env);
  if (!learningStore) {
    return undefined;
  }

  const learningDomain = createLearningDomain({
    store: learningStore,
    clock: env.clock,
    ids: env.ids
  });
  const relearningRecord = await learningDomain.captureLearning({
    title: `Re-learning after rollback for ${record.title}`,
    summary: `Rollback requested a fresh learning pass before this pattern is promoted again.`,
    ownership: {
      primary: { ...record.ownership.primary },
      ...(record.ownership.workspaceId ? { workspaceId: record.ownership.workspaceId } : {}),
      ...(record.ownership.sessionId ? { sessionId: record.ownership.sessionId } : {}),
      ...(record.ownership.threadId ? { threadId: record.ownership.threadId } : {}),
      ...(record.ownership.taskId ? { taskId: record.ownership.taskId } : {}),
      timelineEventIds: [...record.ownership.timelineEventIds]
    },
    author: toLearningActor(principal),
    tags: uniqueStrings([
      "rollback-relearning",
      ...record.tags
    ]),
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
      rollbackLearningRecordId: record.id
    },
    content: {
      statement: `Re-learn the rolled-back pattern represented by ${record.id} before re-promoting it.`,
      category: "skill",
      applicability: record.ownership.workspaceId ? "workspace" : "session",
      confidence: 0.9,
      evidence: [
        `Rollback triggered for learning record ${record.id}.`,
        ...(note ? [note] : [])
      ],
      recommendedActions: [
        "Compare the current candidate with the rolled-back version before re-approval.",
        "Document why the rollback happened and what changed."
      ],
      invalidationSignals: [
        "A future approved replacement supersedes this rollback re-learning record."
      ]
    }
  });

  return relearningRecord.id;
}

function mapLearningActionToTransition(input: {
  action: GatewayLearningAction;
  principal: {
    id: string;
    displayName?: string;
  };
  note?: string;
}): LearningRecordTransition {
  const actor = toLearningActor(input.principal);
  switch (input.action) {
    case "request_approval":
      return {
        type: "request_approval",
        actor,
        ...(input.note ? { note: input.note } : {})
      };
    case "approve":
      return {
        type: "decide_approval",
        decision: {
          decision: "approved",
          actor,
          ...(input.note ? { note: input.note } : {})
        }
      };
    case "reject":
      return {
        type: "decide_approval",
        decision: {
          decision: "rejected",
          actor,
          ...(input.note ? { note: input.note } : {})
        }
      };
    case "apply":
      return {
        type: "apply",
        actor,
        ...(input.note ? { note: input.note } : {})
      };
    case "archive":
      return {
        type: "archive",
        actor,
        ...(input.note ? { note: input.note } : {})
      };
    case "mark_helpful":
    case "mark_needs_review":
      throw new Error(`Learning action ${input.action} is handled outside workflow transitions.`);
  }
}

async function loadGatewayLearningRawRecords(
  env: GatewayEnvironment,
  query: GatewayLearningListQuery
): Promise<unknown[]> {
  const learningStore = resolveGatewayLearningStore(env);
  if (!learningStore) {
    throw new GatewayLearningStoreUnavailableError(
      "Gateway learningStore is not configured yet.",
      "unavailable"
    );
  }

  const storeQuery = buildLearningStoreQuery(query);
  try {
    const payload = learningStore.listRecords
      ? await learningStore.listRecords(storeQuery)
      : learningStore.list
        ? await learningStore.list(storeQuery)
        : undefined;

    if (Array.isArray(payload)) {
      return payload;
    }
    if (isObject(payload) && Array.isArray(payload.items)) {
      return payload.items;
    }
    if (isObject(payload) && Array.isArray(payload.records)) {
      return payload.records;
    }

    return [];
  } catch (error) {
    throw new GatewayLearningStoreUnavailableError(
      `Gateway learningStore query failed: ${error instanceof Error ? error.message : String(error)}`,
      "degraded"
    );
  }
}

async function loadGatewayLearningRawRecordById(
  env: GatewayEnvironment,
  learningId: string
): Promise<unknown | undefined> {
  const learningStore = resolveGatewayLearningStore(env);
  if (!learningStore) {
    throw new GatewayLearningStoreUnavailableError(
      "Gateway learningStore is not configured yet.",
      "unavailable"
    );
  }

  try {
    if (learningStore.getRecord) {
      return await learningStore.getRecord(learningId);
    }
    if (learningStore.get) {
      return await learningStore.get(learningId);
    }
    if (learningStore.inspectRecord) {
      return await learningStore.inspectRecord(learningId);
    }
    if (learningStore.inspect) {
      return await learningStore.inspect(learningId);
    }

    return (await loadGatewayLearningRawRecords(env, {})).find((record) => {
      if (!isObject(record)) {
        return false;
      }
      return asString(record.id) === learningId
        || asString(record.recordId) === learningId
        || asString(record.learningId) === learningId;
    });
  } catch (error) {
    throw new GatewayLearningStoreUnavailableError(
      `Gateway learningStore detail query failed: ${error instanceof Error ? error.message : String(error)}`,
      "degraded"
    );
  }
}

export async function listGatewayLearningRecords(
  env: GatewayEnvironment,
  query: GatewayLearningListQuery,
  access: GatewayLearningAccess
): Promise<{
  summary: GatewayLearningSummary;
  items: GatewayLearningRecord[];
}> {
  try {
    const rawRecords = await loadGatewayLearningRawRecords(env, query);
    const operationalStore = resolveGatewayOperationalLearningStore(env);
    const operationalRecords = operationalStore
      ? await operationalStore.list({
          ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
          ...(query.sessionId ? { sessionId: query.sessionId } : {}),
          ...(query.taskId ? { taskId: query.taskId } : {}),
          ...(typeof query.limit === "number" ? { limit: query.limit } : {})
        })
      : [];
    const normalizedById = new Map<string, NormalizedLearningRecord>();
    for (const record of [...rawRecords, ...operationalRecords]) {
      const normalizedRecord = normalizeLearningRecord(record);
      if (!normalizedRecord) {
        continue;
      }
      normalizedById.set(normalizedRecord.id, normalizedRecord);
    }
    const normalized = sortLearningRecords([...normalizedById.values()]);
    const visible = normalized.filter((record) => canAccessLearningRecord(record, access));
    const filtered = visible.filter((record) => matchesLearningQuery(record, query));

    return {
      summary: summarizeLearningRecords(filtered, "available"),
      items: filtered
    };
  } catch (error) {
    if (error instanceof GatewayLearningStoreUnavailableError) {
      return {
        summary: summarizeLearningRecords([], error.availability, error.message),
        items: []
      };
    }
    throw error;
  }
}

export async function getGatewayLearningRecordDetail(
  env: GatewayEnvironment,
  learningId: string,
  access: GatewayLearningAccess
): Promise<GatewayLearningDetailResponse | undefined> {
  const operationalStore = resolveGatewayOperationalLearningStore(env);
  const rawRecord = await loadGatewayLearningRawRecordById(env, learningId);
  const domainRecord = operationalStore
    ? await operationalStore.get(learningId)
    : undefined;
  const normalized = normalizeLearningRecord(rawRecord ?? domainRecord);
  if (!normalized) {
    return undefined;
  }
  if (!canAccessLearningRecord(normalized, access)) {
    return undefined;
  }
  if (!operationalStore) {
    return createFallbackGatewayLearningDetail(env, access, normalized);
  }
  if (!isDomainLearningRecord(domainRecord)) {
    return createFallbackGatewayLearningDetail(env, access, normalized);
  }

  const domainWorkflowEvents = await operationalStore.listEvents({
    recordId: learningId
  });
  const workflowEvents = domainWorkflowEvents
    .map((event: DomainLearningWorkflowEvent) => normalizeLearningWorkflowEvent(event))
    .filter((event: GatewayLearningWorkflowEvent | undefined): event is GatewayLearningWorkflowEvent => Boolean(event));
  const comparableRecords = await loadComparableLearningRecords(env, domainRecord);

  return createGatewayLearningDetail(
    env,
    access,
    normalized,
    domainRecord,
    domainWorkflowEvents,
    workflowEvents,
    comparableRecords
  );
}

export async function transitionGatewayLearningRecord(
  env: GatewayEnvironment,
  learningId: string,
  input: {
    action: GatewayLearningAction;
    principal: {
      id: string;
      displayName?: string;
    };
    note?: string;
  },
  access: GatewayLearningAccess
): Promise<GatewayLearningTransitionResponse | undefined> {
  const learningDomain = resolveLearningDomain(env);
  const operationalStore = resolveGatewayOperationalLearningStore(env);
  const existing = await learningDomain.getRecord(learningId);
  if (!existing) {
    return undefined;
  }
  const existingVisible = normalizeLearningRecord(existing);
  if (!existingVisible || !canAccessLearningRecord(existingVisible, access)) {
    return undefined;
  }

  if (input.action === "mark_helpful" || input.action === "mark_needs_review") {
    const outcome = input.action === "mark_helpful" ? "helpful" : "needs_review";
    const nextRecord = withEffectEvaluationMetadata(
      existing,
      outcome,
      input.principal,
      env.clock.now(),
      input.note
    );
    await operationalStore?.upsert(nextRecord);
    await operationalStore?.appendEvent({
      id: env.ids.next("learning_event"),
      recordId: nextRecord.id,
      recordKind: nextRecord.kind,
      eventType: "effect_evaluated",
      toStatus: nextRecord.status,
      approvalStatus: nextRecord.approval.status,
      ownership: {
        ...nextRecord.ownership,
        primary: { ...nextRecord.ownership.primary },
        timelineEventIds: [...nextRecord.ownership.timelineEventIds]
      },
      actor: toLearningActor(input.principal),
      ...(input.note ? { note: input.note } : {}),
      metadata: {
        outcome,
        actorSource: "operator_manual"
      },
      createdAt: env.clock.now()
    });

    const payload = await getGatewayLearningRecordDetail(env, learningId, access);
    if (!payload) {
      return undefined;
    }

    return {
      ...payload,
      action: input.action
    };
  }

  const transitioned = await learningDomain.transitionRecord(
    learningId,
    mapLearningActionToTransition(input)
  );
  let nextRecord = applyLearningSkillLifecycle(env, transitioned.record, input.action);
  if (input.action === "archive" && nextRecord.kind === "skill_crystallization_outcome") {
    const relearningRecordId = await createRollbackRelearningRecord(
      env,
      nextRecord as SkillCrystallizationOutcomeRecord,
      input.principal,
      input.note
    );
    if (relearningRecordId) {
      nextRecord = withSkillLifecycleMetadata(nextRecord, {
        rollbackRelearningRecordId: relearningRecordId
      });
      await operationalStore?.upsert(nextRecord);
      await operationalStore?.appendEvent({
        id: env.ids.next("learning_event"),
        recordId: nextRecord.id,
        recordKind: nextRecord.kind,
        eventType: "relearning_requested",
        toStatus: nextRecord.status,
        approvalStatus: nextRecord.approval.status,
        ownership: {
          ...nextRecord.ownership,
          primary: { ...nextRecord.ownership.primary },
          timelineEventIds: [...nextRecord.ownership.timelineEventIds]
        },
        actor: toLearningActor(input.principal),
        ...(input.note ? { note: input.note } : {}),
        metadata: {
          relearningRecordId
        },
        createdAt: env.clock.now()
      });
    }
  }
  if (nextRecord !== transitioned.record) {
    await operationalStore?.upsert(nextRecord);
  }

  const payload = await getGatewayLearningRecordDetail(env, learningId, access);
  if (!payload) {
    return undefined;
  }

  return {
    ...payload,
    action: input.action
  };
}

export async function batchTransitionGatewayLearningRecords(
  env: GatewayEnvironment,
  input: {
    ids: string[];
    action: GatewayLearningAction;
    principal: {
      id: string;
      displayName?: string;
    };
    note?: string;
  },
  access: GatewayLearningAccess
): Promise<GatewayLearningBatchTransitionResponse> {
  const results: GatewayLearningBatchTransitionResponse["results"] = [];

  for (const id of uniqueStrings(input.ids)) {
    try {
      const result = await transitionGatewayLearningRecord(
        env,
        id,
        {
          action: input.action,
          principal: input.principal,
          ...(input.note ? { note: input.note } : {})
        },
        access
      );
      if (!result) {
        results.push({
          id,
          status: "skipped",
          detail: "record not found or not visible"
        });
        continue;
      }
      results.push({
        id,
        status: "applied"
      });
    } catch (error) {
      results.push({
        id,
        status: "failed",
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  }

  const succeededCount = results.filter((result) => result.status === "applied").length;
  const failedCount = results.filter((result) => result.status === "failed").length;

  return {
    action: input.action,
    count: results.length,
    succeededCount,
    failedCount,
    results
  };
}
