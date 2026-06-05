import type {
  MemoryBundle,
  MemoryRecord,
  Timestamp
} from "@engram/shared-types";

function unique(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))];
}

function parseTimestampMs(value: Timestamp | undefined): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isExpiredRecord(record: MemoryRecord, nowMs: number): boolean {
  const expiresAtMs = parseTimestampMs(record.expiresAt);
  return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

const summaryRulePriority: Record<string, number> = {
  session_execution_summary: 100
};

const workspaceFactRulePriority: Record<string, number> = {
  workspace_recent_activity: 100,
  workspace_artifact_inventory: 90
};

function policyRuleId(record: MemoryRecord): string | undefined {
  const value = record.metadata?.policyRuleId;
  return typeof value === "string" ? value : undefined;
}

function sortByPolicyPriority(
  records: MemoryRecord[],
  priorities: Record<string, number>
): MemoryRecord[] {
  return [...records].sort((left, right) => {
    const leftPriority = priorities[policyRuleId(left) ?? ""] ?? 0;
    const rightPriority = priorities[policyRuleId(right) ?? ""] ?? 0;
    if (leftPriority !== rightPriority) {
      return rightPriority - leftPriority;
    }

    return left.id.localeCompare(right.id);
  });
}

export function buildMemoryBundle(
  records: MemoryRecord[],
  generatedAt: Timestamp = new Date().toISOString()
): MemoryBundle {
  const generatedAtMs = parseTimestampMs(generatedAt) ?? Date.now();
  const activeRecords = records.filter((record) => !isExpiredRecord(record, generatedAtMs));
  const summaryRecords = sortByPolicyPriority(
    activeRecords.filter((record) => record.type === "summary"),
    summaryRulePriority
  );
  const workspaceFactRecords = sortByPolicyPriority(
    activeRecords.filter((record) => record.scope === "workspace" && record.type === "fact"),
    workspaceFactRulePriority
  );
  const objectiveSummary = summaryRecords[0]?.summary
    ?? summaryRecords[0]?.content;

  const bundle: MemoryBundle = {
    pinnedFacts: unique(
      activeRecords
        .filter((record) => record.pinned)
        .map((record) => record.summary ?? record.content)
    ),
    relevantDecisions: unique(
      activeRecords
        .filter((record) => record.type === "decision")
        .map((record) => record.summary ?? record.content)
    ),
    workspaceFacts: unique(
      workspaceFactRecords
        .map((record) => record.summary ?? record.content)
    ),
    userPreferences: unique(
      activeRecords
        .filter((record) => record.type === "preference")
        .map((record) => record.summary ?? record.content)
    ),
    openQuestions: unique(
      activeRecords
        .filter((record) => record.type === "state_hint")
        .map((record) => record.summary ?? record.content)
    ),
    sourceRefs: unique(
      activeRecords.map((record) => record.sourceRef.sourceId)
    ),
    generatedAt
  };

  if (objectiveSummary) {
    bundle.objectiveSummary = objectiveSummary;
  }

  return bundle;
}
