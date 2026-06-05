import { describe, expect, it } from "vitest";

import type { SessionContext, TaskState } from "@engram/shared-types";

import {
  buildTaskLearningInsightSeed,
  buildTaskLearningMemoryRecords,
  evaluateTaskLearningPolicy
} from "../learning-policy.js";
import type { ReflectionLearningRecord } from "../learning-types.js";

const NOW = "2026-04-20T12:00:00.000Z";
const USER_ID = "user_learning_policy";
const WORKSPACE_ID = "workspace_main";
const THREAD_ID = "thread_learning_policy";

function createSession(): SessionContext {
  return {
    id: "session_learning_policy",
    threadId: THREAD_ID,
    workspaceId: WORKSPACE_ID,
    userId: USER_ID,
    source: "gateway",
    memoryScopeOrder: ["task", "session", "workspace", "user"],
    approvalMode: "inherit",
    createdAt: NOW,
    updatedAt: NOW
  };
}

function createTask(session: SessionContext): TaskState {
  return {
    id: "task_learning_policy",
    sessionId: session.id,
    threadId: THREAD_ID,
    workspaceId: WORKSPACE_ID,
    taskType: "coding",
    title: "Learning policy task",
    status: "completed",
    priority: "normal",
    request: {
      id: "task_learning_policy",
      sessionId: session.id,
      threadId: session.threadId,
      taskTypeHint: "coding",
      priority: "normal",
      title: "Learning policy task",
      instruction: "Implement a change and preserve a reusable learning insight.",
      objective: "Generate user model and workspace recall records.",
      requester: {
        source: "user",
        userId: USER_ID
      },
      workspace: {
        workspaceId: WORKSPACE_ID
      },
      inputArtifactIds: [],
      createdAt: NOW
    },
    routing: {
      taskType: "coding",
      requiresPlanner: true,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "opencode",
      orchestrationMode: "planner_then_execute",
      artifactPolicy: "standard"
    },
    executionTarget: "opencode",
    artifactIds: [],
    executionRuns: [],
    result: {
      id: "task_result_learning_policy",
      taskId: "task_learning_policy",
      status: "success",
      summary: "Use recent coding learnings for this user and workspace before similar implementation tasks.",
      artifactIds: [],
      executionRunIds: [],
      memoryRecordIds: [],
      completedAt: NOW
    },
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    completedAt: NOW
  };
}

function createReflection(task: TaskState, session: SessionContext): ReflectionLearningRecord {
  return {
    id: "learning_reflection_policy",
    kind: "reflection",
    title: task.title,
    summary: task.result!.summary,
    status: "captured",
    approval: {
      mode: "none",
      status: "not_required"
    },
    ownership: {
      primary: {
        kind: "task",
        id: task.id
      },
      workspaceId: WORKSPACE_ID,
      sessionId: session.id,
      threadId: THREAD_ID,
      taskId: task.id,
      timelineEventIds: ["timeline_learning_policy"]
    },
    author: {
      kind: "platform",
      id: "engram-platform"
    },
    tags: ["platform-native-learning", task.taskType],
    evidence: {
      timelineEventIds: ["timeline_learning_policy"],
      artifactIds: [],
      executionRunIds: [],
      memoryRecordIds: [],
      relatedRecordIds: [],
      taskResultId: task.result!.id
    },
    content: {
      prompt: task.request.instruction,
      summary: task.result!.summary,
      observations: ["task_completed: coding workflow succeeded"],
      whatWorked: ["Execution succeeded on opencode."],
      whatFailed: [],
      followUps: ["Recall this learning before similar coding tasks."]
    },
    metadata: {
      taskId: task.id
    },
    createdAt: NOW,
    updatedAt: NOW,
    lastStatusChangeAt: NOW
  };
}

describe("learning policy", () => {
  it("derives insight seeds and user/workspace recall memory records", () => {
    const session = createSession();
    const task = createTask(session);
    const reflection = createReflection(task, session);

    const decision = evaluateTaskLearningPolicy({
      task,
      session,
      reflection,
      generatedAt: NOW
    });

    expect(decision).toEqual({
      createInsightRecord: true,
      createUserModelMemory: true,
      createWorkspaceRecallMemory: true,
      category: "tooling",
      applicability: "workspace",
      reasons: expect.arrayContaining([
        "successful task reflection should become a reusable learning insight",
        "session has userId, so user-scoped learning recall should be maintained",
        "workspace-scoped recall index should capture recent learning summaries"
      ])
    });

    const insightSeed = buildTaskLearningInsightSeed(
      {
        task,
        session,
        reflection,
        generatedAt: NOW
      },
      decision
    );

    expect(insightSeed).toMatchObject({
      title: "Insight for Learning policy task",
      tags: expect.arrayContaining(["insight", "user-model", "workspace-recall"]),
      content: {
        category: "tooling",
        applicability: "workspace"
      }
    });

    const memoryRecords = buildTaskLearningMemoryRecords({
      decision,
      task,
      session,
      reflection,
      generatedAt: NOW
    });

    expect(memoryRecords).toHaveLength(2);
    expect(memoryRecords[0]).toMatchObject({
      id: "user:user_learning_policy:learning_user_model",
      scope: "user",
      type: "preference",
      tags: expect.arrayContaining(["learning_policy", "user_model"]),
      expiresAt: "2026-06-19T12:00:00.000Z",
      metadata: expect.objectContaining({
        policyVersion: "learning_policy_v2",
        taskTypeStats: {
          coding: 1
        }
      })
    });
    expect(memoryRecords[1]).toMatchObject({
      id: "workspace:workspace_main:learning_recall_index",
      scope: "workspace",
      type: "fact",
      tags: expect.arrayContaining(["learning_policy", "recall_index"]),
      expiresAt: "2026-06-04T12:00:00.000Z",
      metadata: expect.objectContaining({
        policyVersion: "learning_policy_v2",
        taskTypeStats: {
          coding: 1
        }
      })
    });
  });
});
