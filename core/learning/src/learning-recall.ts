import type {
  MemoryBundle,
  MemoryRecord,
  SessionContext,
  SkillSnapshot,
  TaskState,
  Timestamp
} from "@engram/shared-types";

import type {
  InsightLearningRecord,
  LearningRecord,
  ReflectionLearningRecord,
  SkillCrystallizationOutcomeRecord
} from "./learning-types.js";

const MAX_MATCHED_RECORDS = 6;
const MAX_RECOMMENDED_ACTIONS = 6;
const MAX_WARNINGS = 6;
const MAX_RECALLED_SKILLS = 4;
const STALE_RECORD_AGE_DAYS = 45;
const STOP_WORDS = new Set([
  "the",
  "and",
  "that",
  "with",
  "from",
  "into",
  "this",
  "then",
  "have",
  "will",
  "task",
  "user",
  "after",
  "before",
  "should",
  "about",
  "into",
  "when",
  "where",
  "what",
  "which",
  "while",
  "your",
  "their",
  "session",
  "thread",
  "workspace",
  "learning",
  "platform"
]);

export type LearningRecallMatch = {
  recordId: string;
  kind: LearningRecord["kind"];
  title: string;
  summary: string;
  status: LearningRecord["status"];
  approvalStatus: LearningRecord["approval"]["status"];
  score: number;
  reasons: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  suggestedSkillId?: string;
};

export type LearningRecallProfile = {
  generatedAt: Timestamp;
  objective: string;
  matchedRecords: LearningRecallMatch[];
  learningHighlights: string[];
  learningWarnings: string[];
  recalledSkills: string[];
  recommendedActions: string[];
  userModelHints: string[];
  workspaceRecallHints: string[];
  sourceRefs: string[];
  effectEvaluationRecordIds: string[];
  stats: {
    consideredRecords: number;
    staleFilteredCount: number;
    dedupedCount: number;
    userModelCount: number;
    workspaceRecallCount: number;
  };
};

export type BuildLearningRecallProfileInput = {
  task: TaskState;
  session: SessionContext;
  generatedAt: Timestamp;
  learningRecords: LearningRecord[];
  memoryRecords?: MemoryRecord[];
  availableSkills?: readonly SkillSnapshot[];
};

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim().length > 0)))];
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_\- ]+/g, " ")
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length >= 3 && !STOP_WORDS.has(entry));
}

function buildTaskTokens(task: TaskState): Set<string> {
  return new Set(tokenize([
    task.title,
    task.request.objective,
    task.request.instruction,
    task.taskType
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")));
}

function parseTimestampMs(value: Timestamp): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function ageDays(now: Timestamp, value: Timestamp): number {
  const deltaMs = Math.max(0, parseTimestampMs(now) - parseTimestampMs(value));
  return deltaMs / (24 * 60 * 60 * 1000);
}

function buildRecordText(record: LearningRecord): string {
  if (record.kind === "reflection") {
    const content = record.content as ReflectionLearningRecord["content"];
    return [
      record.title,
      record.summary,
      content.summary,
      ...content.observations,
      ...content.whatWorked,
      ...content.whatFailed,
      ...content.followUps,
      ...record.tags
    ].join(" ");
  }

  if (record.kind === "learning") {
    const content = record.content as InsightLearningRecord["content"];
    return [
      record.title,
      record.summary,
      content.statement,
      ...content.evidence,
      ...content.recommendedActions,
      ...content.invalidationSignals,
      ...record.tags
    ].join(" ");
  }

  const content = record.content as SkillCrystallizationOutcomeRecord["content"];
  return [
    record.title,
    record.summary,
    content.reason,
    content.proposedSkill?.id,
    content.proposedSkill?.name,
    content.publishedSkillId,
    ...content.blockers,
    ...record.tags
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ");
}

function overlapCount(taskTokens: Set<string>, record: LearningRecord): number {
  const recordTokens = tokenize(buildRecordText(record));
  let matches = 0;
  for (const token of recordTokens) {
    if (taskTokens.has(token)) {
      matches += 1;
    }
  }
  return matches;
}

function readTaskResultStatus(record: LearningRecord): string | undefined {
  const status = record.metadata?.taskResultStatus;
  return typeof status === "string" ? status : undefined;
}

function isStaleRecord(record: LearningRecord, now: Timestamp): boolean {
  return ageDays(now, record.updatedAt) >= STALE_RECORD_AGE_DAYS;
}

function extractSuggestedSkillId(
  record: LearningRecord,
  availableSkills: readonly SkillSnapshot[] | undefined
): string | undefined {
  if (record.kind !== "skill_crystallization_outcome") {
    const direct = record.metadata?.skillId;
    return typeof direct === "string" ? direct : undefined;
  }

  const content = record.content as SkillCrystallizationOutcomeRecord["content"];
  const preferred = content.publishedSkillId ?? content.proposedSkill?.id;
  if (!preferred) {
    return undefined;
  }
  if (!availableSkills || availableSkills.length === 0) {
    return preferred;
  }

  return availableSkills.some((skill) => skill.id === preferred) ? preferred : preferred;
}

function scoreRecord(
  input: BuildLearningRecallProfileInput,
  taskTokens: Set<string>,
  record: LearningRecord,
  availableSkills: readonly SkillSnapshot[] | undefined
): LearningRecallMatch | undefined {
  const reasons: string[] = [];
  let score = 0;

  if (record.tags.includes(input.task.taskType)) {
    score += 24;
    reasons.push(`tag:${input.task.taskType}`);
  }

  if (record.ownership.workspaceId && record.ownership.workspaceId === (input.task.workspaceId ?? input.session.workspaceId)) {
    score += 18;
    reasons.push("same_workspace");
  }

  if (record.ownership.sessionId && record.ownership.sessionId === input.session.id) {
    score += 10;
    reasons.push("same_session");
  }

  if (record.ownership.threadId && record.ownership.threadId === input.task.threadId) {
    score += 10;
    reasons.push("same_thread");
  }

  const overlap = overlapCount(taskTokens, record);
  if (overlap > 0) {
    score += Math.min(20, overlap * 4);
    reasons.push(`context_overlap:${Math.min(overlap, 5)}`);
  }

  if (record.approval.status === "approved") {
    score += 12;
    reasons.push("approved");
  } else if (record.approval.status === "not_required") {
    score += 8;
    reasons.push("not_required");
  } else if (record.approval.status === "pending") {
    score += 3;
    reasons.push("pending");
  }

  if (record.status === "applied") {
    score += 16;
    reasons.push("applied");
  } else if (record.status === "approved") {
    score += 12;
    reasons.push("record_approved");
  } else if (record.status === "archived" || record.status === "rejected") {
    score -= 12;
    reasons.push("historical_warning");
  }

  if (record.kind === "learning") {
    score += 8;
  } else if (record.kind === "skill_crystallization_outcome") {
    score += 10;
  } else {
    score += 4;
  }

  const taskResultStatus = readTaskResultStatus(record);
  if (taskResultStatus === "success") {
    score += 6;
  } else if (taskResultStatus && taskResultStatus !== "success") {
    score -= 4;
  }

  const recordAgeDays = ageDays(input.generatedAt, record.updatedAt);
  if (recordAgeDays <= 7) {
    score += 8;
  } else if (recordAgeDays <= 21) {
    score += 4;
  }

  if (isStaleRecord(record, input.generatedAt)) {
    score -= 18;
    reasons.push("stale");
  }

  if (score < 12) {
    return undefined;
  }

  const suggestedSkillId = extractSuggestedSkillId(record, availableSkills);
  return {
    recordId: record.id,
    kind: record.kind,
    title: record.title,
    summary: record.summary,
    status: record.status,
    approvalStatus: record.approval.status,
    score,
    reasons,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(suggestedSkillId ? { suggestedSkillId } : {})
  };
}

function dedupeKey(record: LearningRecord, match: LearningRecallMatch): string {
  if (match.suggestedSkillId) {
    return `skill:${match.suggestedSkillId}`;
  }

  return [
    record.kind,
    record.title.trim().toLowerCase(),
    record.summary.trim().toLowerCase()
  ].join("|");
}

function toWarningLines(record: LearningRecord): string[] {
  if (record.kind === "reflection") {
    return record.content.whatFailed;
  }
  if (record.kind === "learning") {
    return record.content.invalidationSignals;
  }
  return [
    ...record.content.blockers,
    ...(record.status === "archived" ? [`Rolled back: ${record.summary}`] : []),
    ...(record.status === "rejected" ? [`Rejected: ${record.summary}`] : [])
  ];
}

function toRecommendedActions(record: LearningRecord): string[] {
  if (record.kind === "reflection") {
    return record.content.followUps;
  }
  if (record.kind === "learning") {
    return record.content.recommendedActions;
  }
  const actions: string[] = [];
  if (record.content.publishedSkillId) {
    actions.push(`Prefer published skill ${record.content.publishedSkillId} when the same pattern appears again.`);
  } else if (record.content.proposedSkill?.id) {
    actions.push(`Review candidate skill ${record.content.proposedSkill.id} before repeating this task shape.`);
  }
  return actions;
}

function buildHighlightLine(match: LearningRecallMatch): string {
  const status = `${match.status}/${match.approvalStatus}`;
  return `${match.title}: ${match.summary} [${status}; score=${match.score}]`;
}

function isUserModelRecord(record: MemoryRecord): boolean {
  return record.tags.includes("user_model") || record.id.includes(":learning_user_model");
}

function isWorkspaceRecallRecord(record: MemoryRecord): boolean {
  return record.tags.includes("recall_index") || record.id.includes(":learning_recall_index");
}

function buildMemoryHint(record: MemoryRecord): string {
  return record.summary ?? record.content;
}

function mergeUnique(base: string[], next: string[], limit?: number): string[] {
  const merged = uniqueStrings([...base, ...next]);
  return typeof limit === "number" ? merged.slice(0, limit) : merged;
}

export function buildLearningRecallProfile(
  input: BuildLearningRecallProfileInput
): LearningRecallProfile {
  const objective = input.task.request.objective ?? input.task.request.instruction;
  const taskTokens = buildTaskTokens(input.task);
  const memoryRecords = input.memoryRecords ?? [];
  let staleFilteredCount = 0;
  let dedupedCount = 0;
  const matchedByKey = new Map<string, LearningRecallMatch>();
  const sourceRefs = new Set<string>();

  for (const record of input.learningRecords) {
    if (isStaleRecord(record, input.generatedAt)) {
      staleFilteredCount += 1;
    }

    const match = scoreRecord(input, taskTokens, record, input.availableSkills);
    if (!match) {
      continue;
    }

    sourceRefs.add(record.id);
    const key = dedupeKey(record, match);
    const existing = matchedByKey.get(key);
    if (!existing || match.score > existing.score) {
      if (existing) {
        dedupedCount += 1;
      }
      matchedByKey.set(key, match);
    } else {
      dedupedCount += 1;
    }
  }

  const matchedRecords = [...matchedByKey.values()]
    .sort((left, right) =>
      right.score - left.score
      || right.updatedAt.localeCompare(left.updatedAt)
      || left.recordId.localeCompare(right.recordId))
    .slice(0, MAX_MATCHED_RECORDS);

  const matchedRecordIds = new Set(matchedRecords.map((entry) => entry.recordId));
  const matchedRecordMap = new Map(
    input.learningRecords
      .filter((record) => matchedRecordIds.has(record.id))
      .map((record) => [record.id, record] as const)
  );

  const learningHighlights = matchedRecords.map(buildHighlightLine);
  const learningWarnings = mergeUnique(
    [],
    matchedRecords.flatMap((match) => toWarningLines(matchedRecordMap.get(match.recordId)!)),
    MAX_WARNINGS
  );
  const recommendedActions = mergeUnique(
    [],
    matchedRecords.flatMap((match) => toRecommendedActions(matchedRecordMap.get(match.recordId)!)),
    MAX_RECOMMENDED_ACTIONS
  );
  const recalledSkills = mergeUnique(
    [],
    matchedRecords
      .map((match) => match.suggestedSkillId)
      .filter((value): value is string => Boolean(value)),
    MAX_RECALLED_SKILLS
  );

  const userModelHints = memoryRecords
    .filter((record) => isUserModelRecord(record))
    .map(buildMemoryHint)
    .slice(0, 4);
  const workspaceRecallHints = memoryRecords
    .filter((record) => isWorkspaceRecallRecord(record))
    .map(buildMemoryHint)
    .slice(0, 4);

  for (const record of memoryRecords) {
    sourceRefs.add(record.id);
  }

  return {
    generatedAt: input.generatedAt,
    objective,
    matchedRecords,
    learningHighlights,
    learningWarnings,
    recalledSkills,
    recommendedActions,
    userModelHints,
    workspaceRecallHints,
    sourceRefs: [...sourceRefs],
    effectEvaluationRecordIds: matchedRecords.map((entry) => entry.recordId).slice(0, 4),
    stats: {
      consideredRecords: input.learningRecords.length,
      staleFilteredCount,
      dedupedCount,
      userModelCount: userModelHints.length,
      workspaceRecallCount: workspaceRecallHints.length
    }
  };
}

export function applyLearningRecallToMemoryBundle(
  bundle: MemoryBundle | undefined,
  profile: LearningRecallProfile
): MemoryBundle {
  const next: MemoryBundle = bundle
    ? {
        ...bundle,
        pinnedFacts: [...bundle.pinnedFacts],
        relevantDecisions: [...bundle.relevantDecisions],
        workspaceFacts: [...bundle.workspaceFacts],
        userPreferences: [...bundle.userPreferences],
        openQuestions: [...bundle.openQuestions],
        sourceRefs: [...bundle.sourceRefs],
        ...(bundle.learningHighlights ? { learningHighlights: [...bundle.learningHighlights] } : {}),
        ...(bundle.learningWarnings ? { learningWarnings: [...bundle.learningWarnings] } : {}),
        ...(bundle.recalledSkills ? { recalledSkills: [...bundle.recalledSkills] } : {})
      }
    : {
        pinnedFacts: [],
        relevantDecisions: [],
        workspaceFacts: [],
        userPreferences: [],
        openQuestions: [],
        sourceRefs: [],
        generatedAt: profile.generatedAt
      };

  next.learningHighlights = mergeUnique(
    next.learningHighlights ?? [],
    [
      ...profile.learningHighlights,
      ...profile.workspaceRecallHints
    ],
    8
  );
  next.learningWarnings = mergeUnique(next.learningWarnings ?? [], profile.learningWarnings, 8);
  next.recalledSkills = mergeUnique(next.recalledSkills ?? [], profile.recalledSkills, 6);
  next.workspaceFacts = mergeUnique(next.workspaceFacts, profile.workspaceRecallHints, 8);
  next.userPreferences = mergeUnique(next.userPreferences, profile.userModelHints, 8);
  next.openQuestions = mergeUnique(next.openQuestions, profile.learningWarnings, 6);
  next.pinnedFacts = mergeUnique(next.pinnedFacts, profile.recommendedActions, 6);
  next.sourceRefs = mergeUnique(next.sourceRefs, profile.sourceRefs, 20);
  if (!next.generatedAt) {
    next.generatedAt = profile.generatedAt;
  }
  if (!next.objectiveSummary && profile.learningHighlights[0]) {
    next.objectiveSummary = `Use recalled learning before acting: ${profile.learningHighlights[0]}`;
  }

  return next;
}

export function renderLearningRecallPrompt(profile: LearningRecallProfile | undefined): string | undefined {
  if (!profile) {
    return undefined;
  }

  const lines = [
    "<learning_recall>",
    `Objective: ${profile.objective}`,
    `Matched learning count: ${profile.matchedRecords.length}`,
    profile.learningHighlights.length > 0
      ? `Learning highlights:\n- ${profile.learningHighlights.join("\n- ")}`
      : "Learning highlights:\n- None",
    profile.recalledSkills.length > 0
      ? `Recalled skills:\n- ${profile.recalledSkills.join("\n- ")}`
      : "Recalled skills:\n- None",
    profile.recommendedActions.length > 0
      ? `Recommended actions:\n- ${profile.recommendedActions.join("\n- ")}`
      : "Recommended actions:\n- None",
    profile.learningWarnings.length > 0
      ? `Warnings:\n- ${profile.learningWarnings.join("\n- ")}`
      : "Warnings:\n- None",
    "</learning_recall>"
  ];

  return lines.join("\n");
}
