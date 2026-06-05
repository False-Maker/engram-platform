import { describe, expect, it } from "vitest";

import type { MemoryRecord, SessionContext, TaskState } from "@engram/shared-types";

import {
  applyLearningRecallToMemoryBundle,
  buildLearningRecallProfile
} from "../learning-recall.js";
import type {
  LearningRecord,
  SkillCrystallizationOutcomeRecord
} from "../learning-types.js";

const NOW = "2026-04-20T12:00:00.000Z";

function createSession(): SessionContext {
  return {
    id: "session_recall",
    threadId: "thread_recall",
    workspaceId: "workspace_main",
    userId: "user_recall",
    source: "gateway",
    memoryScopeOrder: ["task", "session", "workspace", "user"],
    approvalMode: "inherit",
    createdAt: NOW,
    updatedAt: NOW
  };
}

function createTask(): TaskState {
  return {
    id: "task_recall",
    sessionId: "session_recall",
    threadId: "thread_recall",
    workspaceId: "workspace_main",
    taskType: "coding",
    title: "Fix gateway learning recall",
    status: "running",
    priority: "normal",
    request: {
      id: "task_recall",
      sessionId: "session_recall",
      threadId: "thread_recall",
      taskTypeHint: "coding",
      priority: "normal",
      title: "Fix gateway learning recall",
      instruction: "Fix the gateway learning recall injection path and keep the rollout stable.",
      objective: "Use prior learning before editing the gateway recall path.",
      requester: {
        source: "user",
        userId: "user_recall"
      },
      workspace: {
        workspaceId: "workspace_main"
      },
      inputArtifactIds: [],
      createdAt: NOW
    },
    routing: {
      taskType: "coding",
      requiresPlanner: false,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "opencode",
      orchestrationMode: "none",
      artifactPolicy: "full"
    },
    artifactIds: [],
    executionRuns: [],
    createdAt: NOW,
    updatedAt: NOW
  };
}

function createReflectionRecord(): LearningRecord {
  return {
    id: "learning_reflection_recall",
    kind: "reflection",
    title: "Gateway learning recall fix",
    summary: "Inject recalled learning into gateway coding tasks before execution starts.",
    status: "captured",
    approval: {
      mode: "none",
      status: "not_required"
    },
    ownership: {
      primary: {
        kind: "task",
        id: "task_previous"
      },
      workspaceId: "workspace_main",
      sessionId: "session_previous",
      taskId: "task_previous",
      timelineEventIds: []
    },
    author: {
      kind: "platform",
      id: "engram-platform"
    },
    tags: ["platform-native-learning", "coding", "gateway"],
    evidence: {
      timelineEventIds: [],
      artifactIds: [],
      executionRunIds: [],
      memoryRecordIds: [],
      relatedRecordIds: [],
      taskResultId: "task_result_previous"
    },
    metadata: {
      taskResultStatus: "success"
    },
    content: {
      summary: "Inject recalled learning into gateway coding tasks before execution starts.",
      observations: ["memory bundle included gateway recall hints"],
      whatWorked: ["Recalled workspace learning before execution."],
      whatFailed: ["Old stale recall should not be reused."],
      followUps: ["Keep recalled learning in the execution system prompt."]
    },
    createdAt: NOW,
    updatedAt: NOW,
    lastStatusChangeAt: NOW
  };
}

function createSkillOutcomeRecord(): SkillCrystallizationOutcomeRecord {
  return {
    id: "learning_skill_recall",
    kind: "skill_crystallization_outcome",
    title: "Gateway recall skill",
    summary: "Promote the gateway recall pattern into a reusable skill.",
    status: "applied",
    approval: {
      mode: "human_or_policy",
      status: "approved"
    },
    ownership: {
      primary: {
        kind: "task",
        id: "task_previous"
      },
      workspaceId: "workspace_main",
      sessionId: "session_previous",
      taskId: "task_previous",
      skillId: "skill.gateway.recall",
      timelineEventIds: []
    },
    author: {
      kind: "platform",
      id: "engram-platform"
    },
    tags: ["skill-candidate", "coding", "gateway"],
    evidence: {
      timelineEventIds: [],
      artifactIds: [],
      executionRunIds: [],
      memoryRecordIds: [],
      relatedRecordIds: ["learning_reflection_recall"],
      taskResultId: "task_result_previous"
    },
    metadata: {
      taskResultStatus: "success"
    },
    content: {
      outcome: "published",
      reason: "Repeated success showed this gateway recall pattern is reusable.",
      sourceLearningRecordIds: ["learning_reflection_recall"],
      proposedSkill: {
        id: "skill.gateway.recall",
        name: "Gateway Recall Pattern",
        description: "Reuse recalled learning before execution.",
        format: "markdown",
        version: "1.0.0",
        tags: ["gateway", "recall"],
        enabled: true,
        loadedAt: NOW
      },
      publishedSkillId: "skill.gateway.recall",
      publishedSkillVersion: "1.0.0",
      blockers: []
    },
    createdAt: NOW,
    updatedAt: NOW,
    lastStatusChangeAt: NOW,
    appliedAt: NOW
  };
}

function createMemoryRecords(): MemoryRecord[] {
  return [
    {
      id: "user:user_recall:learning_user_model",
      scope: "user",
      scopeId: "user_recall",
      type: "preference",
      content: "Prefer recalled gateway patterns before editing.",
      summary: "User model: prefer recalled gateway patterns before editing.",
      tags: ["learning_policy", "user_model", "coding"],
      visibility: "model",
      owner: "platform",
      confidence: 0.9,
      freshness: 0.9,
      pinned: false,
      sessionId: "session_recall",
      workspaceId: "workspace_main",
      sourceRef: {
        sourceType: "task_result",
        sourceId: "task_previous",
        taskId: "task_previous",
        sessionId: "session_previous"
      },
      createdAt: NOW,
      updatedAt: NOW
    },
    {
      id: "workspace:workspace_main:learning_recall_index",
      scope: "workspace",
      scopeId: "workspace_main",
      type: "fact",
      content: "Workspace recall index for gateway fixes.",
      summary: "Learning recall: inject gateway recall before execution.",
      tags: ["learning_policy", "recall_index", "coding"],
      visibility: "model",
      owner: "platform",
      confidence: 0.9,
      freshness: 0.9,
      pinned: false,
      sessionId: "session_recall",
      workspaceId: "workspace_main",
      sourceRef: {
        sourceType: "task_result",
        sourceId: "task_previous",
        taskId: "task_previous",
        sessionId: "session_previous"
      },
      createdAt: NOW,
      updatedAt: NOW
    }
  ];
}

describe("learning recall", () => {
  it("ranks, summarizes, and injects learning context into a memory bundle", () => {
    const profile = buildLearningRecallProfile({
      task: createTask(),
      session: createSession(),
      generatedAt: NOW,
      learningRecords: [createReflectionRecord(), createSkillOutcomeRecord()],
      memoryRecords: createMemoryRecords()
    });

    expect(profile.matchedRecords[0]).toMatchObject({
      recordId: "learning_skill_recall",
      suggestedSkillId: "skill.gateway.recall"
    });
    expect(profile.recalledSkills).toContain("skill.gateway.recall");
    expect(profile.learningHighlights.some((entry) => entry.includes("Gateway recall skill"))).toBe(true);
    expect(profile.learningWarnings.some((entry) => entry.includes("stale"))).toBe(true);

    const bundle = applyLearningRecallToMemoryBundle(undefined, profile);
    expect(bundle.learningHighlights).toEqual(expect.arrayContaining(profile.learningHighlights));
    expect(bundle.recalledSkills).toContain("skill.gateway.recall");
    expect(bundle.userPreferences).toContain("User model: prefer recalled gateway patterns before editing.");
    expect(bundle.workspaceFacts).toContain("Learning recall: inject gateway recall before execution.");
  });
});
