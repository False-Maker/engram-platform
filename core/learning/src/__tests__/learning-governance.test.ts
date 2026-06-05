import { describe, expect, it } from "vitest";

import type { SessionContext, TaskState } from "@engram/shared-types";

import {
  buildLearningAutomationState,
  buildLearningGovernanceState,
  buildLearningImpactSummary,
  buildLearningVersionComparison,
  evaluateLearningAutomation
} from "../index.js";
import type {
  LearningRecord,
  LearningWorkflowEvent,
  ReflectionLearningRecord,
  SkillCrystallizationOutcomeRecord
} from "../learning-types.js";

const NOW = "2026-04-20T12:00:00.000Z";

function createSession(): SessionContext {
  return {
    id: "session_governance",
    threadId: "thread_governance",
    workspaceId: "workspace_main",
    userId: "user_governance",
    source: "gateway",
    memoryScopeOrder: ["task", "session", "workspace", "user"],
    approvalMode: "inherit",
    createdAt: NOW,
    updatedAt: NOW
  };
}

function createTask(): TaskState {
  return {
    id: "task_governance",
    sessionId: "session_governance",
    threadId: "thread_governance",
    workspaceId: "workspace_main",
    taskType: "coding",
    title: "Govern learning automation",
    status: "completed",
    priority: "normal",
    request: {
      id: "task_governance",
      sessionId: "session_governance",
      threadId: "thread_governance",
      taskTypeHint: "coding",
      priority: "normal",
      title: "Govern learning automation",
      instruction: "Promote a repeated success pattern into an approved skill.",
      objective: "Exercise repeated success auto-promotion.",
      requester: {
        source: "user",
        userId: "user_governance"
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
    result: {
      id: "task_result_governance",
      taskId: "task_governance",
      status: "success",
      summary: "Repeated success should promote the gateway recall skill.",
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

function createReflection(id: string, status: "success" | "failed"): ReflectionLearningRecord {
  return {
    id,
    kind: "reflection",
    title: `Reflection ${id}`,
    summary: status === "success" ? "Successful coding recall run." : "Failed coding recall run.",
    status: "captured",
    approval: {
      mode: "none",
      status: "not_required"
    },
    ownership: {
      primary: {
        kind: "task",
        id
      },
      workspaceId: "workspace_main",
      sessionId: "session_governance",
      taskId: id,
      timelineEventIds: []
    },
    author: {
      kind: "platform",
      id: "engram-platform"
    },
    tags: ["platform-native-learning", "coding"],
    evidence: {
      timelineEventIds: [],
      artifactIds: [],
      executionRunIds: [],
      memoryRecordIds: [],
      relatedRecordIds: [],
      taskResultId: `${id}:result`
    },
    metadata: {
      taskResultStatus: status
    },
    content: {
      summary: status === "success" ? "Successful coding recall run." : "Failed coding recall run.",
      observations: [],
      whatWorked: status === "success" ? ["Recalled learning helped."] : [],
      whatFailed: status === "failed" ? ["Recall path still failed."] : [],
      followUps: ["Promote the successful pattern."]
    },
    createdAt: NOW,
    updatedAt: NOW,
    lastStatusChangeAt: NOW
  };
}

function createSkillOutcome(): SkillCrystallizationOutcomeRecord {
  return {
    id: "skill_candidate_governance",
    kind: "skill_crystallization_outcome",
    title: "Gateway recall candidate",
    summary: "Candidate skill for the gateway recall path.",
    status: "approved",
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
      sessionId: "session_governance",
      taskId: "task_previous",
      skillId: "skill.gateway.recall",
      timelineEventIds: []
    },
    author: {
      kind: "platform",
      id: "engram-platform"
    },
    tags: ["skill-candidate", "coding"],
    evidence: {
      timelineEventIds: [],
      artifactIds: ["artifact_1"],
      executionRunIds: ["run_1"],
      memoryRecordIds: ["memory_1"],
      relatedRecordIds: ["reflection_success_1"],
      taskResultId: "task_previous:result"
    },
    metadata: {
      taskResultStatus: "success",
      effectiveness: {
        usedCount: 2,
        helpfulCount: 2,
        harmfulCount: 0,
        lastEvaluatedAt: NOW
      }
    },
    content: {
      outcome: "proposed",
      reason: "Repeated success showed the pattern is reusable.",
      sourceLearningRecordIds: ["reflection_success_1"],
      proposedSkill: {
        id: "skill.gateway.recall",
        name: "Gateway Recall Pattern",
        description: "Recall learning before execution.",
        format: "markdown",
        version: "1.0.0",
        tags: ["gateway", "recall"],
        enabled: false,
        loadedAt: NOW
      },
      blockers: []
    },
    createdAt: NOW,
    updatedAt: NOW,
    lastStatusChangeAt: NOW,
    approvedAt: NOW
  };
}

describe("learning governance and automation", () => {
  it("derives governance, impact, version comparison, and repeated-success automation", () => {
    const task = createTask();
    const session = createSession();
    const currentSkillOutcome = createSkillOutcome();
    const previousVersion: LearningRecord = {
      ...currentSkillOutcome,
      id: "skill_candidate_governance_previous",
      updatedAt: "2026-04-18T12:00:00.000Z",
      tags: ["skill-candidate", "coding", "previous"]
    };
    const workflowEvents: LearningWorkflowEvent[] = [
      {
        id: "event_nudge",
        recordId: currentSkillOutcome.id,
        recordKind: currentSkillOutcome.kind,
        eventType: "automation_nudged",
        toStatus: currentSkillOutcome.status,
        approvalStatus: currentSkillOutcome.approval.status,
        ownership: currentSkillOutcome.ownership,
        createdAt: NOW
      },
      {
        id: "event_effect",
        recordId: currentSkillOutcome.id,
        recordKind: currentSkillOutcome.kind,
        eventType: "effect_evaluated",
        toStatus: currentSkillOutcome.status,
        approvalStatus: currentSkillOutcome.approval.status,
        ownership: currentSkillOutcome.ownership,
        createdAt: NOW,
        metadata: {
          outcome: "helpful"
        }
      }
    ];

    const governance = buildLearningGovernanceState(currentSkillOutcome, workflowEvents, NOW);
    expect(governance).toMatchObject({
      policyMode: "promotion",
      priority: "high",
      batchEligible: true
    });

    const impact = buildLearningImpactSummary(currentSkillOutcome);
    expect(impact).toMatchObject({
      scope: "skill",
      artifactCount: 1,
      executionRunCount: 1,
      memoryRecordCount: 1
    });

    const comparison = buildLearningVersionComparison(currentSkillOutcome, [
      currentSkillOutcome,
      previousVersion
    ]);
    expect(comparison.previousRecordId).toBe("skill_candidate_governance_previous");
    expect(comparison.changed).toBe(true);

    const automationState = buildLearningAutomationState(currentSkillOutcome, workflowEvents);
    expect(automationState.nudgeCount).toBe(1);
    expect(automationState.effectiveness.helpfulCount).toBe(2);

    const automationDecision = evaluateLearningAutomation({
      task,
      session,
      generatedAt: NOW,
      reflection: createReflection("reflection_current", "success"),
      relatedRecords: [
        createReflection("reflection_success_1", "success"),
        createReflection("reflection_success_2", "success"),
        createReflection("reflection_success_3", "success"),
        currentSkillOutcome
      ],
      relatedEventsByRecordId: new Map([[currentSkillOutcome.id, workflowEvents]]),
      currentSkillOutcomeRecord: currentSkillOutcome
    });

    expect(automationDecision.shouldAutoPromoteSkill).toBe(true);
    expect(automationDecision.repeatedSuccessCount).toBe(3);
    expect(automationDecision.nudgeRecordIds).toEqual([]);
  });
});
