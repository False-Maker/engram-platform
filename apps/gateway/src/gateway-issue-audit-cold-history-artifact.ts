import type { Artifact, TaskState } from "@engram/shared-types";

import type {
  GatewayIssueAuditColdHistoryArtifactSummary,
  GatewayIssueAuditColdHistoryIntegrityReason,
  GatewayIssueAuditRepairSummary,
  GatewayIssueAuditTrailRollupRecord,
  GatewayIssueAuditTrailRollupSummary,
  GatewayIssueRecord
} from "./gateway-api-types.js";
import { buildGatewayIssueAuditColdHistoryReconcileLinks } from "./gateway-issue-audit-cold-history-reconcile-artifact.js";
import { buildGatewayIssueAuditRunArtifactId, buildGatewayIssueAuditRunLinks } from "./gateway-issue-audit-run-artifact.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayIssueAuditColdHistoryRecord = {
  totalEntries: number;
  detectedEntries: number;
  archivedEntries: number;
  firstObservedAt: string;
  lastObservedAt: string;
  firstRunId: string;
  lastRunId: string;
};

type GatewayIssueAuditColdHistoryRetentionConfig = {
  visibleRollupLimit?: number;
  visibleHistoryLimit?: number;
  replaceExisting?: boolean;
  metadata?: Record<string, string | number | boolean>;
  repairSummary?: Pick<
    GatewayIssueAuditRepairSummary,
    | "count"
    | "applyCount"
    | "dryRunCount"
    | "lastReconcileId"
    | "lastReconcileArtifactId"
    | "lastReason"
    | "lastReconciledAt"
  >;
};

type GatewayIssueAuditColdHistoryArtifactPayload = {
  version: 1 | 2;
  generatedAt: string;
  issueId: string;
  items: GatewayIssueAuditColdHistoryRecord[];
  summary: GatewayIssueAuditTrailRollupSummary;
  retention?: GatewayIssueAuditColdHistoryRetentionConfig;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : undefined;
}

function normalizeReconcileReason(
  value: unknown
): GatewayIssueAuditColdHistoryIntegrityReason | undefined {
  return value === "missing_artifact" || value === "mismatched_artifact" || value === "orphan_artifact"
    ? value
    : undefined;
}

function buildIssueScopedReconcileLinks(issueId: string) {
  return {
    reconciles: `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issueId)}`,
    reconcilesV1: `/api/v1/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(issueId)}`,
    reconcileMutations: `/api/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(issueId)}`,
    reconcileMutationsV1: `/api/v1/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(issueId)}`
  };
}

function createColdHistoryKey(record: GatewayIssueAuditColdHistoryRecord): string {
  return [
    record.firstRunId,
    record.lastRunId,
    record.firstObservedAt,
    record.lastObservedAt,
    record.totalEntries,
    record.detectedEntries,
    record.archivedEntries
  ].join(":");
}

function sortColdHistoryRecords(
  records: GatewayIssueAuditColdHistoryRecord[]
): GatewayIssueAuditColdHistoryRecord[] {
  return [...records].sort((left, right) => {
    const leftKey = `${left.firstObservedAt}:${left.firstRunId}:${left.lastRunId}`;
    const rightKey = `${right.firstObservedAt}:${right.firstRunId}:${right.lastRunId}`;
    return leftKey.localeCompare(rightKey);
  });
}

function summarizeColdHistory(
  records: GatewayIssueAuditColdHistoryRecord[]
): GatewayIssueAuditTrailRollupSummary | undefined {
  if (records.length === 0) {
    return undefined;
  }

  return {
    totalRollups: records.length,
    totalEntries: records.reduce((count, record) => count + record.totalEntries, 0),
    detectedEntries: records.reduce((count, record) => count + record.detectedEntries, 0),
    archivedEntries: records.reduce((count, record) => count + record.archivedEntries, 0),
    firstObservedAt: records[0]!.firstObservedAt,
    lastObservedAt: records[records.length - 1]!.lastObservedAt,
    firstRunId: records[0]!.firstRunId,
    lastRunId: records[records.length - 1]!.lastRunId
  };
}

function readColdHistoryRecord(
  value: unknown
): GatewayIssueAuditColdHistoryRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const totalEntries = normalizeCount(value.totalEntries);
  const detectedEntries = normalizeCount(value.detectedEntries);
  const archivedEntries = normalizeCount(value.archivedEntries);
  const firstObservedAt = normalizeString(value.firstObservedAt);
  const lastObservedAt = normalizeString(value.lastObservedAt);
  const firstRunId = normalizeString(value.firstRunId);
  const lastRunId = normalizeString(value.lastRunId);
  if (
    totalEntries === undefined
    || detectedEntries === undefined
    || archivedEntries === undefined
    || !firstObservedAt
    || !lastObservedAt
    || !firstRunId
    || !lastRunId
  ) {
    return undefined;
  }

  return {
    totalEntries,
    detectedEntries,
    archivedEntries,
    firstObservedAt,
    lastObservedAt,
    firstRunId,
    lastRunId
  };
}

function readColdHistorySummary(
  value: unknown
): GatewayIssueAuditTrailRollupSummary | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const totalRollups = normalizeCount(value.totalRollups);
  const totalEntries = normalizeCount(value.totalEntries);
  const detectedEntries = normalizeCount(value.detectedEntries);
  const archivedEntries = normalizeCount(value.archivedEntries);
  const firstObservedAt = normalizeString(value.firstObservedAt);
  const lastObservedAt = normalizeString(value.lastObservedAt);
  const firstRunId = normalizeString(value.firstRunId);
  const lastRunId = normalizeString(value.lastRunId);
  if (
    totalRollups === undefined
    || totalEntries === undefined
    || detectedEntries === undefined
    || archivedEntries === undefined
    || !firstObservedAt
    || !lastObservedAt
    || !firstRunId
    || !lastRunId
  ) {
    return undefined;
  }

  return {
    totalRollups,
    totalEntries,
    detectedEntries,
    archivedEntries,
    firstObservedAt,
    lastObservedAt,
    firstRunId,
    lastRunId
  };
}

function readColdHistoryRetention(
  value: unknown
): GatewayIssueAuditColdHistoryRetentionConfig | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const visibleRollupLimit = normalizeCount(value.visibleRollupLimit);
  const visibleHistoryLimit = normalizeCount(value.visibleHistoryLimit);
  if (visibleRollupLimit === undefined && visibleHistoryLimit === undefined) {
    return undefined;
  }

  return {
    ...(visibleRollupLimit !== undefined ? { visibleRollupLimit } : {}),
    ...(visibleHistoryLimit !== undefined ? { visibleHistoryLimit } : {})
  };
}

export function buildGatewayIssueAuditColdHistoryArtifactId(
  taskId: string,
  issueId: string
): string {
  return `${taskId}:issue-audit-cold-history:${Buffer.from(issueId, "utf8").toString("base64url")}`;
}

export function parseGatewayIssueAuditColdHistoryArtifactId(
  artifactId: string
): {
  taskId: string;
  issueId: string;
} | undefined {
  const separator = ":issue-audit-cold-history:";
  const separatorIndex = artifactId.indexOf(separator);
  if (separatorIndex <= 0) {
    return undefined;
  }

  const taskId = artifactId.slice(0, separatorIndex).trim();
  const encodedIssueId = artifactId.slice(separatorIndex + separator.length).trim();
  if (!taskId || !encodedIssueId) {
    return undefined;
  }

  try {
    const issueId = Buffer.from(encodedIssueId, "base64url").toString("utf8").trim();
    return issueId.length > 0
      ? {
          taskId,
          issueId
        }
      : undefined;
  } catch {
    return undefined;
  }
}

export function readGatewayIssueAuditColdHistoryArtifactPayload(
  artifact: Pick<Artifact, "content">
): GatewayIssueAuditColdHistoryArtifactPayload | undefined {
  if (!artifact.content) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(artifact.content) as unknown;
    if (!isObject(parsed) || (parsed.version !== 1 && parsed.version !== 2)) {
      return undefined;
    }

    const issueId = normalizeString(parsed.issueId);
    const summary = readColdHistorySummary(parsed.summary);
    const retention = readColdHistoryRetention(parsed.retention);
    const items = Array.isArray(parsed.items)
      ? parsed.items.flatMap((item) => {
          const parsedItem = readColdHistoryRecord(item);
          return parsedItem ? [parsedItem] : [];
        })
      : [];

    if (!issueId || !summary) {
      return undefined;
    }

    return {
      version: parsed.version,
      generatedAt: normalizeString(parsed.generatedAt) ?? "",
      issueId,
      items,
      summary,
      ...(retention ? { retention } : {})
    };
  } catch {
    return undefined;
  }
}

function toRollupRecord(
  record: GatewayIssueAuditColdHistoryRecord,
  options: {
    hasArtifactForRunId?: (runId: string) => boolean;
  } = {}
): GatewayIssueAuditTrailRollupRecord {
  const firstHasArtifact = options.hasArtifactForRunId?.(record.firstRunId) !== false;
  const lastHasArtifact = options.hasArtifactForRunId?.(record.lastRunId) !== false;
  return {
    totalEntries: record.totalEntries,
    detectedEntries: record.detectedEntries,
    archivedEntries: record.archivedEntries,
    firstObservedAt: record.firstObservedAt,
    lastObservedAt: record.lastObservedAt,
    firstRunId: record.firstRunId,
    lastRunId: record.lastRunId,
    links: {
      ...(firstHasArtifact
        ? {
            firstRun: buildGatewayIssueAuditRunLinks({
              runId: record.firstRunId
            }).self,
            firstArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(record.firstRunId))}`
          }
        : {}),
      ...(lastHasArtifact
        ? {
            lastRun: buildGatewayIssueAuditRunLinks({
              runId: record.lastRunId
            }).self,
            lastArtifact: `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(record.lastRunId))}`
          }
        : {})
    }
  };
}

export async function persistGatewayIssueAuditColdHistoryArtifact(
  env: GatewayEnvironment,
  task: Pick<TaskState, "id" | "sessionId" | "threadId" | "workspaceId">,
  issue: Pick<GatewayIssueRecord, "id" | "code">,
  records: GatewayIssueAuditColdHistoryRecord[],
  options: GatewayIssueAuditColdHistoryRetentionConfig = {}
): Promise<Artifact | undefined> {
  if (!env.artifactStore || records.length === 0) {
    return undefined;
  }

  const artifactId = buildGatewayIssueAuditColdHistoryArtifactId(task.id, issue.id);
  const existing = await env.artifactStore.get(artifactId);
  const existingPayload = existing
    ? readGatewayIssueAuditColdHistoryArtifactPayload(existing)
    : undefined;
  const {
    repairCountBase: _repairCountBase,
    ...customMetadata
  } = options.metadata ?? {};
  const existingRepairCount = normalizeCount(existing?.metadata?.repairCount) ?? 0;
  const existingRepairApplyCount = normalizeCount(existing?.metadata?.repairApplyCount) ?? existingRepairCount;
  const existingRepairDryRunCount = normalizeCount(existing?.metadata?.repairDryRunCount) ?? 0;
  const repairCountBase = normalizeCount(options.metadata?.repairCountBase) ?? 0;
  const priorRepairCount = Math.max(existingRepairCount, repairCountBase);
  const reconcileId = normalizeString(options.metadata?.reconcileId);
  const reconcileArtifactId = normalizeString(options.metadata?.reconcileArtifactId);
  const reconcileReason = normalizeReconcileReason(options.metadata?.reconcileReason);
  const reconciledAt = normalizeString(options.metadata?.reconciledAt);
  const repairingFromSummary = options.metadata?.reconciledFromSummary === true && Boolean(reconcileId);
  const repairSummary = options.repairSummary;
  const items = options.replaceExisting
    ? sortColdHistoryRecords(records)
    : (() => {
        const merged = new Map<string, GatewayIssueAuditColdHistoryRecord>();
    for (const record of existingPayload?.items ?? []) {
      merged.set(createColdHistoryKey(record), record);
    }
        for (const record of records) {
          merged.set(createColdHistoryKey(record), record);
        }
        return sortColdHistoryRecords([...merged.values()]);
      })();
  const summary = summarizeColdHistory(items);
  if (!summary) {
    return existing;
  }

  const now = env.clock.now();
  const payload: GatewayIssueAuditColdHistoryArtifactPayload = {
    version: 2,
    generatedAt: now,
    issueId: issue.id,
    items,
    summary,
    ...(options.visibleRollupLimit !== undefined || options.visibleHistoryLimit !== undefined
      ? {
          retention: {
            ...(options.visibleRollupLimit !== undefined ? { visibleRollupLimit: options.visibleRollupLimit } : {}),
            ...(options.visibleHistoryLimit !== undefined ? { visibleHistoryLimit: options.visibleHistoryLimit } : {})
          }
        }
      : {})
  };

  const artifact: Artifact = {
    id: artifactId,
    kind: "structured_output",
    scope: "task",
    label: `gateway issue audit cold history (${issue.code})`,
    description: "Persisted gateway issue audit cold-history archive.",
    taskId: task.id,
    sessionId: task.sessionId,
    ...(task.threadId ? { threadId: task.threadId } : {}),
    ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
    mimeType: "application/json",
    content: JSON.stringify(payload, null, 2),
    metadata: {
      gatewayIssueAuditColdHistory: true,
      generatedAt: now,
      issueId: issue.id,
      issueCode: issue.code,
      segmentCount: summary.totalRollups,
      totalEntries: summary.totalEntries,
      firstObservedAt: summary.firstObservedAt,
      lastObservedAt: summary.lastObservedAt,
      firstRunId: summary.firstRunId,
      lastRunId: summary.lastRunId,
      ...(repairingFromSummary
        ? (repairSummary
          ? {
              repairCount: repairSummary.count,
              repairApplyCount: repairSummary.applyCount,
              repairDryRunCount: repairSummary.dryRunCount,
              lastReconcileId: repairSummary.lastReconcileId,
              ...(repairSummary.lastReconcileArtifactId ? { lastReconcileArtifactId: repairSummary.lastReconcileArtifactId } : {}),
              ...(repairSummary.lastReason ? { lastReconcileReason: repairSummary.lastReason } : {}),
              ...(repairSummary.lastReconciledAt ? { lastReconciledAt: repairSummary.lastReconciledAt } : {})
            }
          : {
              repairCount: priorRepairCount + 1,
              repairApplyCount: Math.max(existingRepairApplyCount, priorRepairCount) + 1,
              repairDryRunCount: existingRepairDryRunCount,
              ...(reconcileId ? { lastReconcileId: reconcileId } : {}),
              ...(reconcileArtifactId ? { lastReconcileArtifactId: reconcileArtifactId } : {}),
              ...(reconcileReason ? { lastReconcileReason: reconcileReason } : {}),
              ...(reconciledAt ? { lastReconciledAt: reconciledAt } : {})
            })
        : {
            ...(existingRepairCount > 0 ? { repairCount: existingRepairCount } : {}),
            ...(existingRepairApplyCount > 0 ? { repairApplyCount: existingRepairApplyCount } : {}),
            ...(existingRepairDryRunCount > 0 ? { repairDryRunCount: existingRepairDryRunCount } : {}),
            ...(normalizeString(existing?.metadata?.lastReconcileId) ? { lastReconcileId: normalizeString(existing?.metadata?.lastReconcileId)! } : {}),
            ...(normalizeString(existing?.metadata?.lastReconcileArtifactId) ? { lastReconcileArtifactId: normalizeString(existing?.metadata?.lastReconcileArtifactId)! } : {}),
            ...(normalizeReconcileReason(existing?.metadata?.lastReconcileReason) ? { lastReconcileReason: normalizeReconcileReason(existing?.metadata?.lastReconcileReason)! } : {}),
            ...(normalizeString(existing?.metadata?.lastReconciledAt) ? { lastReconciledAt: normalizeString(existing?.metadata?.lastReconciledAt)! } : {})
          }),
      ...(options.visibleRollupLimit !== undefined ? { visibleRollupLimit: options.visibleRollupLimit } : {}),
      ...(options.visibleHistoryLimit !== undefined ? { visibleHistoryLimit: options.visibleHistoryLimit } : {}),
      ...(options.replaceExisting ? { replaceExisting: true } : {}),
      ...customMetadata
    },
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };

  await env.artifactStore.upsert(artifact);
  return artifact;
}

export async function loadGatewayIssueAuditColdHistoryArtifact(
  env: GatewayEnvironment,
  taskId: string,
  issueId: string,
  options: {
    hasArtifactForRunId?: (runId: string) => boolean;
  } = {}
): Promise<{
  items: GatewayIssueAuditTrailRollupRecord[];
  summary?: GatewayIssueAuditTrailRollupSummary;
  retention?: GatewayIssueAuditColdHistoryRetentionConfig;
  artifact?: GatewayIssueAuditColdHistoryArtifactSummary;
} | undefined> {
  if (!env.artifactStore) {
    return undefined;
  }

  const artifact = await env.artifactStore.get(buildGatewayIssueAuditColdHistoryArtifactId(taskId, issueId));
  if (!artifact) {
    return undefined;
  }

  const payload = readGatewayIssueAuditColdHistoryArtifactPayload(artifact);
  if (!payload || payload.issueId !== issueId) {
    return undefined;
  }

  return {
    items: payload.items.map((record) => toRollupRecord(record, options)),
    summary: payload.summary,
    ...(payload.retention ? { retention: payload.retention } : {}),
    artifact: (() => {
      const reconcileId = normalizeString(artifact.metadata?.reconcileId);
      const reconcileLinks = reconcileId
        ? buildGatewayIssueAuditColdHistoryReconcileLinks({
            reconcileId
          })
        : undefined;
      return {
        artifactId: artifact.id,
        createdAt: artifact.createdAt,
        ...(artifact.updatedAt ? { updatedAt: artifact.updatedAt } : {}),
        ...(payload.generatedAt ? { generatedAt: payload.generatedAt } : {}),
        segmentCount: payload.summary.totalRollups,
        totalEntries: payload.summary.totalEntries,
        firstObservedAt: payload.summary.firstObservedAt,
        lastObservedAt: payload.summary.lastObservedAt,
        firstRunId: payload.summary.firstRunId,
        lastRunId: payload.summary.lastRunId,
        ...(payload.retention?.visibleRollupLimit !== undefined ? { visibleRollupLimit: payload.retention.visibleRollupLimit } : {}),
        ...(payload.retention?.visibleHistoryLimit !== undefined ? { visibleHistoryLimit: payload.retention.visibleHistoryLimit } : {}),
        ...(reconcileId
          ? {
              reconcile: {
                reconcileId,
                mode: "summary_rebuild" as const,
                ...(normalizeReconcileReason(artifact.metadata?.reconcileReason) ? { reason: normalizeReconcileReason(artifact.metadata?.reconcileReason)! } : {}),
                ...(normalizeString(artifact.metadata?.reconciledAt) ? { reconciledAt: normalizeString(artifact.metadata?.reconciledAt)! } : {}),
                links: {
                  self: reconcileLinks!.self,
                  artifact: reconcileLinks!.artifact
                }
              }
            }
          : {}),
        ...((normalizeCount(artifact.metadata?.repairCount) ?? 0) > 0 && normalizeString(artifact.metadata?.lastReconcileId)
          ? {
              repair: {
                count: normalizeCount(artifact.metadata?.repairCount)!,
                applyCount: normalizeCount(artifact.metadata?.repairApplyCount) ?? normalizeCount(artifact.metadata?.repairCount)!,
                dryRunCount: normalizeCount(artifact.metadata?.repairDryRunCount) ?? 0,
                lastReconcileId: normalizeString(artifact.metadata?.lastReconcileId)!,
                ...(normalizeString(artifact.metadata?.lastReconcileArtifactId)
                  ? { lastReconcileArtifactId: normalizeString(artifact.metadata?.lastReconcileArtifactId)! }
                  : {}),
                ...(normalizeReconcileReason(artifact.metadata?.lastReconcileReason) ? { lastReason: normalizeReconcileReason(artifact.metadata?.lastReconcileReason)! } : {}),
                ...(normalizeString(artifact.metadata?.lastReconciledAt) ? { lastReconciledAt: normalizeString(artifact.metadata?.lastReconciledAt)! } : {}),
                links: {
                  reconcile: buildGatewayIssueAuditColdHistoryReconcileLinks({
                    reconcileId: normalizeString(artifact.metadata?.lastReconcileId)!
                  }).self,
                  ...(normalizeString(artifact.metadata?.lastReconcileArtifactId)
                    ? { reconcileArtifact: `/api/v1/artifacts/${encodeURIComponent(normalizeString(artifact.metadata?.lastReconcileArtifactId)! )}` }
                    : {
                        reconcileArtifact: buildGatewayIssueAuditColdHistoryReconcileLinks({
                          reconcileId: normalizeString(artifact.metadata?.lastReconcileId)!
                        }).artifact
                      }),
                  ...buildIssueScopedReconcileLinks(issueId)
                }
              }
            }
          : {})
      };
    })()
  };
}
