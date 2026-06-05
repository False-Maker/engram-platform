import { describe, expect, it } from "vitest";
import { HeuristicTaskRouter } from "../heuristic-task-router.js";
import { createRoutingDecision } from "../task-router.js";

describe("createRoutingDecision", () => {
  it("returns the expected decision for analysis tasks", () => {
    expect(createRoutingDecision("analysis")).toEqual({
      taskType: "analysis",
      requiresPlanner: true,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "none",
      orchestrationMode: "planner",
      artifactPolicy: "standard"
    });
  });

  it("returns the expected decision for coding tasks", () => {
    expect(createRoutingDecision("coding")).toEqual({
      taskType: "coding",
      requiresPlanner: false,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "opencode",
      orchestrationMode: "none",
      artifactPolicy: "full"
    });
  });

  it("returns the expected decision for hybrid tasks", () => {
    expect(createRoutingDecision("hybrid")).toEqual({
      taskType: "hybrid",
      requiresPlanner: true,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "opencode",
      orchestrationMode: "planner_then_execute",
      artifactPolicy: "full"
    });
  });

  it("returns the expected decision for conversation tasks", () => {
    expect(createRoutingDecision("conversation")).toEqual({
      taskType: "conversation",
      requiresPlanner: false,
      requiresMemoryRead: true,
      requiresMemoryWrite: false,
      executionTarget: "none",
      orchestrationMode: "none",
      artifactPolicy: "minimal"
    });
  });

  it("returns the expected decision for memory maintenance tasks", () => {
    expect(createRoutingDecision("memory_maintenance")).toEqual({
      taskType: "memory_maintenance",
      requiresPlanner: false,
      requiresMemoryRead: false,
      requiresMemoryWrite: true,
      executionTarget: "none",
      orchestrationMode: "none",
      artifactPolicy: "minimal"
    });
  });
});


describe("HeuristicTaskRouter", () => {
  const router = new HeuristicTaskRouter();

  it("routes code-like workspace requests to hybrid planning", async () => {
    const decision = await router.route({
      request: {
        id: "task_1",
        sessionId: "session_1",
        priority: "normal",
        instruction: "Analyze the failing build and patch the TypeScript error in the workspace",
        requester: { source: "user" },
        workspace: { rootDir: "/tmp/workspace", cwd: "/tmp/workspace" },
        inputArtifactIds: [],
        createdAt: new Date().toISOString()
      },
      availableExecutionTargets: ["opencode"]
    });

    expect(decision.taskType).toBe("hybrid");
    expect(decision.executionTarget).toBe("opencode");
    expect(decision.requiresPlanner).toBe(true);
  });

  it("routes plain questions to analysis", async () => {
    const decision = await router.route({
      request: {
        id: "task_2",
        sessionId: "session_1",
        priority: "normal",
        instruction: "Why is the gateway returning partial results?",
        requester: { source: "user" },
        inputArtifactIds: [],
        createdAt: new Date().toISOString()
      },
      availableExecutionTargets: ["opencode"]
    });

    expect(decision.taskType).toBe("analysis");
    expect(decision.executionTarget).toBe("none");
  });

  it("falls back to analysis when execution targets are unavailable", async () => {
    const decision = await router.route({
      request: {
        id: "task_3",
        sessionId: "session_1",
        priority: "normal",
        instruction: "Fix the failing build in the repository",
        requester: { source: "user" },
        workspace: { rootDir: "/tmp/workspace" },
        inputArtifactIds: [],
        createdAt: new Date().toISOString()
      },
      availableExecutionTargets: []
    });

    expect(decision.taskType).toBe("analysis");
    expect(decision.executionTarget).toBe("none");
  });
});
