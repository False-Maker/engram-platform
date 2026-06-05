import type { LearningRecord } from "@engram/core-learning";
import type { JsonObject, SkillSnapshot } from "@engram/shared-types";

import type {
  GatewayLearningApprovalStatus,
  GatewayLearningSkillLifecycle,
  GatewayLearningSkillSnapshotSummary,
  GatewayLearningSkillSummary
} from "./gateway-api-types.js";

type GatewayLearningSkillSummaryRecord = {
  kind: string;
  status: string;
  approvalStatus: GatewayLearningApprovalStatus;
  raw?: JsonObject | undefined;
};

type GatewaySkillStoreReader = {
  get(id: string): SkillSnapshot | undefined;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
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

function summarizeSkillSnapshot(raw: unknown): GatewayLearningSkillSnapshotSummary | undefined {
  if (!isObject(raw)) {
    return undefined;
  }

  const id = asString(raw.id);
  if (!id) {
    return undefined;
  }
  const version = asString(raw.version);
  const workspaceId = asString(raw.workspaceId);
  const sourceUri = asString(raw.sourceUri);
  const loadedAt = asString(raw.loadedAt);
  const updatedAt = asString(raw.updatedAt);

  return {
    id,
    name: asString(raw.name) ?? id,
    description: asString(raw.description) ?? "No skill description recorded.",
    tags: readStringArray(raw.tags),
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : false,
    ...(version ? { version } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(sourceUri ? { sourceUri } : {}),
    ...(loadedAt ? { loadedAt } : {}),
    ...(updatedAt ? { updatedAt } : {})
  };
}

function resolveLearningSkillLifecycle(input: {
  status: string;
  approvalStatus: GatewayLearningApprovalStatus;
  outcome?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
}): GatewayLearningSkillLifecycle {
  const lifecycle = asString(input.metadata?.skillLifecycle);
  if (lifecycle === "rolled_back" || input.status === "archived") {
    return "rolled_back";
  }
  if (asString(input.metadata?.rollbackRelearningRecordId)) {
    return "relearning_requested";
  }
  if (input.outcome === "rejected" || input.approvalStatus === "rejected") {
    return "rejected";
  }
  if (input.outcome === "published" || input.status === "applied") {
    return "published";
  }
  if (input.approvalStatus === "approved" || input.status === "approved") {
    return "approved";
  }
  return "proposed";
}

export function buildGatewayLearningSkillSummary(input: {
  skillStore?: GatewaySkillStoreReader | undefined;
  normalized: GatewayLearningSkillSummaryRecord;
  rawRecord?: LearningRecord | undefined;
}): GatewayLearningSkillSummary | undefined {
  const { normalized, rawRecord, skillStore } = input;
  if (normalized.kind !== "skill_crystallization_outcome" && rawRecord?.kind !== "skill_crystallization_outcome") {
    return undefined;
  }

  const rawContent = isObject(normalized.raw?.content)
    ? normalized.raw.content as Record<string, unknown>
    : undefined;
  const rawMetadata = isObject(normalized.raw?.metadata)
    ? normalized.raw.metadata as Record<string, unknown>
    : undefined;
  const content = rawRecord?.kind === "skill_crystallization_outcome"
    ? rawRecord.content
    : rawContent;
  if (!isObject(content)) {
    return undefined;
  }

  const proposed = rawRecord?.kind === "skill_crystallization_outcome"
    ? summarizeSkillSnapshot(rawRecord.content.proposedSkill)
    : summarizeSkillSnapshot(content.proposedSkill);
  const publishedSkillId = rawRecord?.kind === "skill_crystallization_outcome"
    ? rawRecord.content.publishedSkillId
    : asString(content.publishedSkillId);
  const publishedSkillVersion = rawRecord?.kind === "skill_crystallization_outcome"
    ? rawRecord.content.publishedSkillVersion
    : asString(content.publishedSkillVersion);
  const published = publishedSkillId
    ? summarizeSkillSnapshot(skillStore?.get(publishedSkillId))
    : undefined;
  const metadata = isObject(rawRecord?.metadata)
    ? rawRecord.metadata as Record<string, unknown>
    : rawMetadata;
  const lifecycle = resolveLearningSkillLifecycle({
    status: normalized.status,
    approvalStatus: normalized.approvalStatus,
    outcome: rawRecord?.kind === "skill_crystallization_outcome"
      ? rawRecord.content.outcome
      : asString(content.outcome),
    metadata
  });
  const reason = asString(content.reason);
  const rolledBackSkillId = asString(metadata?.rolledBackSkillId);
  const rollbackRelearningRecordId = asString(metadata?.rollbackRelearningRecordId);

  return {
    lifecycle,
    ...(reason ? { reason } : {}),
    ...(proposed ? { proposed } : {}),
    ...(published ? { published } : {}),
    ...(publishedSkillId ? { publishedSkillId } : {}),
    ...(publishedSkillVersion ? { publishedSkillVersion } : {}),
    ...(rolledBackSkillId ? { rolledBackSkillId } : {}),
    ...(rollbackRelearningRecordId ? { rollbackRelearningRecordId } : {}),
    sourceLearningRecordIds: rawRecord?.kind === "skill_crystallization_outcome"
      ? [...rawRecord.content.sourceLearningRecordIds]
      : readStringArray(content.sourceLearningRecordIds),
    blockers: rawRecord?.kind === "skill_crystallization_outcome"
      ? [...rawRecord.content.blockers]
      : readStringArray(content.blockers)
  };
}
