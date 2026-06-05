import { describe, expect, it } from "vitest";
import type { ExecutionTarget, TaskRequest, TaskState } from "@engram/shared-types";

import { PlatformTaskOrchestrator } from "../task-orchestrator.js";

function createTaskRequest(): TaskRequest {
  return {
    id: "task_request_orchestrator",
    sessionId: "session_orchestrator",
    threadId: "thread_orchestrator",
    taskTypeHint: "hybrid",
    priority: "normal",
    title: "Orchestrator task",
    instruction: "Plan a coding task using memory and sandbox constraints.",
    requester: {
      source: "user",
      userId: "user_orchestrator"
    },
    workspace: {
      workspaceId: "workspace_main",
      rootDir: "/workspace",
      cwd: "/workspace"
    },
    inputArtifactIds: [],
    constraints: {
      sandboxProfile: "workspace-write",
      maxPlanDepth: 3
    },
    createdAt: "2026-04-20T08:00:00.000Z"
  };
}

function createTaskState(): TaskState {
  const request = createTaskRequest();
  const task: TaskState = {
    id: request.id,
    sessionId: request.sessionId,
    taskType: "hybrid",
    title: request.title ?? "Orchestrator task",
    status: "running",
    priority: request.priority,
    request,
    routing: {
      taskType: "hybrid",
      requiresPlanner: true,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "opencode",
      orchestrationMode: "planner_then_execute",
      artifactPolicy: "full"
    },
    artifactIds: [],
    createdAt: request.createdAt,
    updatedAt: request.createdAt
  };
  if (request.threadId) {
    task.threadId = request.threadId;
  }
  if (request.workspace?.workspaceId) {
    task.workspaceId = request.workspace.workspaceId;
  }
  return task;
}

const EXECUTION_TARGET: ExecutionTarget = {
  id: "exec_target_opencode",
  kind: "opencode",
  displayName: "OpenCode Local Runtime",
  adapter: "@engram/adapter-execution-opencode",
  capabilities: ["shell", "filesystem", "patch"],
  supportsStreaming: true,
  supportsResumableSessions: true
};

describe("PlatformTaskOrchestrator", () => {
  it("uses memory and recall signals to produce orchestration diagnostics and memory-aware plan steps", async () => {
    const orchestrator = new PlatformTaskOrchestrator();
    const task = createTaskState();

    const result = await orchestrator.orchestrate({
      task,
      memoryBundle: {
        objectiveSummary: "Remember gateway admin and task timeline visibility.",
        pinnedFacts: [],
        relevantDecisions: ["Platform owns orchestration semantics."],
        workspaceFacts: ["apps/gateway exposes operator surface."],
        userPreferences: [],
        openQuestions: ["Should execution be delegated?"],
        sourceRefs: ["memory:gateway"]
      },
      recall: {
        matchedRecordIds: ["learn_1"],
        recalledSkillIds: ["skill.orchestration"],
        learningHighlights: ["Use memory before execution."],
        learningWarnings: ["Avoid read-only execution."],
        recommendedActions: ["Inject a memory step before execution."]
      },
      workspace: {
        workspaceId: "workspace_main",
        rootDir: "/workspace",
        cwd: "/workspace",
        sandboxProfile: "workspace-write",
        readOnly: false,
        hasWritableRoot: true
      },
      runtime: {
        availableExecutionTargets: [EXECUTION_TARGET],
        preferredExecutionTarget: "opencode",
        approvalMode: "on_request",
        maxPlanDepth: 3,
        maxExecutionRuns: 1,
        agentLoopAvailable: false
      },
      now: task.updatedAt,
      nextId: (prefix) => `${prefix}_generated`
    });

    expect(result.decision.memory.used).toBe(true);
    expect(result.diagnostics.memorySignals.length).toBeGreaterThan(0);
    expect(result.plan.steps.some((step) => step.kind === "memory")).toBe(true);
    expect(result.decision.execution.mode).toBe("execution_adapter");
  });

  it("lets sandbox constraints force planner-only orchestration decisions", async () => {
    const orchestrator = new PlatformTaskOrchestrator();
    const task = createTaskState();
    task.request.constraints = {
      ...task.request.constraints,
      readOnly: true,
      sandboxProfile: "workspace-write"
    };

    const result = await orchestrator.orchestrate({
      task,
      workspace: {
        workspaceId: "workspace_main",
        rootDir: "/workspace",
        cwd: "/workspace",
        sandboxProfile: "workspace-write",
        readOnly: true,
        hasWritableRoot: false
      },
      runtime: {
        availableExecutionTargets: [EXECUTION_TARGET],
        preferredExecutionTarget: "opencode",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        agentLoopAvailable: false
      },
      now: task.updatedAt,
      nextId: (prefix) => `${prefix}_blocked`
    });

    expect(result.decision.execution.shouldExecute).toBe(false);
    expect(result.decision.sandbox.decision).not.toBe("allow_execution");
    expect(result.plan.steps.find((step) => step.kind === "execution")?.status).toBe("blocked");
  });

  it("selects the platform agent loop when tool execution is available", async () => {
    const orchestrator = new PlatformTaskOrchestrator();
    const task = createTaskState();

    const result = await orchestrator.orchestrate({
      task,
      workspace: {
        workspaceId: "workspace_main",
        rootDir: "/workspace",
        cwd: "/workspace",
        sandboxProfile: "workspace-write",
        readOnly: false,
        hasWritableRoot: true
      },
      runtime: {
        availableExecutionTargets: [EXECUTION_TARGET],
        preferredExecutionTarget: "opencode",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        maxSiblingSubagents: 4,
        maxConcurrentExecutionRuns: 1,
        maxConcurrentMemoryJobs: 1,
        agentLoopAvailable: true
      },
      now: task.updatedAt,
      nextId: (prefix) => `${prefix}_agent_loop`
    });

    expect(result.decision.execution.shouldExecute).toBe(true);
    expect(result.decision.execution.mode).toBe("agent_loop");
    expect(result.decision.execution.maxConcurrentExecutionRuns).toBe(1);
    expect(result.decision.execution.maxConcurrentMemoryJobs).toBe(1);
    expect(result.decision.subagents.maxSiblingSubagents).toBe(4);
  });

  it("keeps orchestration planner-only when execution concurrency budget is zero", async () => {
    const orchestrator = new PlatformTaskOrchestrator();
    const task = createTaskState();

    const result = await orchestrator.orchestrate({
      task,
      workspace: {
        workspaceId: "workspace_main",
        rootDir: "/workspace",
        cwd: "/workspace",
        sandboxProfile: "workspace-write",
        readOnly: false,
        hasWritableRoot: true
      },
      runtime: {
        availableExecutionTargets: [EXECUTION_TARGET],
        preferredExecutionTarget: "opencode",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        maxConcurrentExecutionRuns: 0,
        maxConcurrentMemoryJobs: 0,
        agentLoopAvailable: true
      },
      now: task.updatedAt,
      nextId: (prefix) => `${prefix}_zero_budget`
    });

    expect(result.decision.execution.shouldExecute).toBe(false);
    expect(result.decision.execution.mode).toBe("none");
    expect(result.decision.sandbox.decision).toBe("plan_only");
    expect(result.decision.execution.maxConcurrentExecutionRuns).toBe(0);
    expect(result.decision.execution.maxConcurrentMemoryJobs).toBe(0);
  });
});
