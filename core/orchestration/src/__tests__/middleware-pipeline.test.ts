import type { TaskRequest, TaskState } from "@engram/shared-types";
import { describe, expect, it } from "vitest";
import {
  MiddlewarePipeline,
  type MiddlewareContext,
  type OrchestrationMiddleware
} from "../middleware-pipeline.js";
import { createInitialOrchestrationDecision, createInitialOrchestrationDiagnostics } from "../orchestration-domain.js";

function createTaskRequest(): TaskRequest {
  return {
    id: "task_request_1",
    sessionId: "session_1",
    threadId: "thread_1",
    taskTypeHint: "analysis",
    priority: "normal",
    title: "Pipeline test request",
    instruction: "Verify middleware pipeline behavior.",
    requester: {
      source: "user",
      userId: "user_1"
    },
    inputArtifactIds: [],
    createdAt: "2026-04-16T00:00:00.000Z"
  };
}

function createTaskState(): TaskState {
  const request = createTaskRequest();
  const task: TaskState = {
    id: "task_1",
    sessionId: request.sessionId,
    taskType: "analysis",
    title: "Pipeline test task",
    status: "queued",
    priority: request.priority,
    request,
    routing: {
      taskType: "analysis",
      requiresPlanner: true,
      requiresMemoryRead: true,
      requiresMemoryWrite: true,
      executionTarget: "none",
      orchestrationMode: "planner",
      artifactPolicy: "standard"
    },
    artifactIds: [],
    createdAt: request.createdAt,
    updatedAt: request.createdAt
  };

  if (request.threadId !== undefined) {
    task.threadId = request.threadId;
  }

  return task;
}

function createContext(): MiddlewareContext {
  const task = createTaskState();
  return {
    task,
    workspace: {
      readOnly: false,
      hasWritableRoot: true
    },
    runtime: {
      availableExecutionTargets: [],
      preferredExecutionTarget: "none",
      approvalMode: "on_request",
      maxPlanDepth: 2,
      maxExecutionRuns: 1,
      agentLoopAvailable: false
    },
    decision: createInitialOrchestrationDecision({
      task,
      workspace: {
        readOnly: false,
        hasWritableRoot: true
      },
      runtime: {
        availableExecutionTargets: [],
        preferredExecutionTarget: "none",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        agentLoopAvailable: false
      },
      now: task.updatedAt,
      nextId: (prefix) => `${prefix}_1`
    }),
    diagnostics: createInitialOrchestrationDiagnostics({
      task,
      workspace: {
        readOnly: false,
        hasWritableRoot: true
      },
      runtime: {
        availableExecutionTargets: [],
        preferredExecutionTarget: "none",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        agentLoopAvailable: false
      },
      now: task.updatedAt,
      nextId: (prefix) => `${prefix}_1`
    }),
    subagentRequests: [],
    events: [],
    metadata: {}
  };
}

describe("MiddlewarePipeline", () => {
  it("runs before hooks in ascending order and after hooks in descending order", async () => {
    const steps: string[] = [];
    const middlewares: OrchestrationMiddleware[] = [
      {
        name: "second",
        order: 20,
        async before(ctx) {
          steps.push("before:second");
          return ctx;
        },
        async after(ctx) {
          steps.push("after:second");
          return ctx;
        }
      },
      {
        name: "first",
        order: 10,
        async before(ctx) {
          steps.push("before:first");
          return ctx;
        },
        async after(ctx) {
          steps.push("after:first");
          return ctx;
        }
      }
    ];

    const result = await new MiddlewarePipeline({ middlewares }).execute(createContext());

    expect(result.aborted).toBe(false);
    expect(steps).toEqual([
      "before:first",
      "before:second",
      "after:second",
      "after:first"
    ]);
  });

  it("aborts immediately when middleware marks the context as aborted", async () => {
    const steps: string[] = [];
    const middlewares: OrchestrationMiddleware[] = [
      {
        name: "aborter",
        order: 10,
        async before(ctx) {
          steps.push("before:aborter");
          return {
            ...ctx,
            metadata: {
              ...ctx.metadata,
              _abort: true,
              _abortReason: "stop-now"
            }
          };
        }
      },
      {
        name: "skipped",
        order: 20,
        async before(ctx) {
          steps.push("before:skipped");
          return ctx;
        },
        async after(ctx) {
          steps.push("after:skipped");
          return ctx;
        }
      }
    ];

    const result = await new MiddlewarePipeline({ middlewares }).execute(createContext());

    expect(result.aborted).toBe(true);
    expect(result.abortReason).toBe("stop-now");
    expect(steps).toEqual(["before:aborter"]);
  });

  it("keeps only the first middleware for duplicate names after ordering", async () => {
    const steps: string[] = [];
    const middlewares: OrchestrationMiddleware[] = [
      {
        name: "duplicate",
        order: 20,
        async before(ctx) {
          steps.push("before:duplicate-late");
          return ctx;
        }
      },
      {
        name: "duplicate",
        order: 10,
        async before(ctx) {
          steps.push("before:duplicate-early");
          return ctx;
        }
      }
    ];

    await new MiddlewarePipeline({ middlewares }).execute(createContext());

    expect(steps).toEqual(["before:duplicate-early"]);
  });

  it("lets memory and sandbox middlewares change the orchestration result", async () => {
    const context = createContext();
    context.task.routing.executionTarget = "opencode";
    context.task.request.constraints = {
      readOnly: true,
      sandboxProfile: "workspace-write"
    };
    context.decision = createInitialOrchestrationDecision({
      task: context.task,
      memoryBundle: {
        pinnedFacts: [],
        relevantDecisions: ["Prefer memory-aware planning."],
        workspaceFacts: ["Workspace contains gateway code."],
        userPreferences: [],
        openQuestions: [],
        sourceRefs: ["memory:1"]
      },
      workspace: {
        readOnly: true,
        hasWritableRoot: false,
        sandboxProfile: "workspace-write"
      },
      runtime: {
        availableExecutionTargets: [{
          id: "exec_target_opencode",
          kind: "opencode",
          displayName: "OpenCode",
          adapter: "@engram/adapter-execution-opencode",
          capabilities: ["shell"],
          supportsStreaming: true,
          supportsResumableSessions: true
        }],
        preferredExecutionTarget: "opencode",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        agentLoopAvailable: false
      },
      now: context.task.updatedAt,
      nextId: (prefix) => `${prefix}_2`
    });
    context.diagnostics = createInitialOrchestrationDiagnostics({
      task: context.task,
      memoryBundle: {
        pinnedFacts: [],
        relevantDecisions: ["Prefer memory-aware planning."],
        workspaceFacts: ["Workspace contains gateway code."],
        userPreferences: [],
        openQuestions: [],
        sourceRefs: ["memory:1"]
      },
      workspace: {
        readOnly: true,
        hasWritableRoot: false,
        sandboxProfile: "workspace-write"
      },
      runtime: {
        availableExecutionTargets: [{
          id: "exec_target_opencode",
          kind: "opencode",
          displayName: "OpenCode",
          adapter: "@engram/adapter-execution-opencode",
          capabilities: ["shell"],
          supportsStreaming: true,
          supportsResumableSessions: true
        }],
        preferredExecutionTarget: "opencode",
        approvalMode: "on_request",
        maxPlanDepth: 2,
        maxExecutionRuns: 1,
        agentLoopAvailable: false
      },
      now: context.task.updatedAt,
      nextId: (prefix) => `${prefix}_2`
    });
    context.memoryBundle = {
      pinnedFacts: [],
      relevantDecisions: ["Prefer memory-aware planning."],
      workspaceFacts: ["Workspace contains gateway code."],
      userPreferences: [],
      openQuestions: [],
      sourceRefs: ["memory:1"]
    };
    context.plan = {
      id: "plan_1",
      taskId: context.task.id,
      status: "active",
      mode: "planner_then_execute",
      steps: [{
        id: "step_exec",
        title: "Execute the change",
        kind: "execution",
        status: "in_progress",
        executionTarget: "opencode",
        dependsOn: []
      }],
      version: 1,
      createdAt: context.task.createdAt,
      updatedAt: context.task.updatedAt
    };

    const result = await new MiddlewarePipeline({
      middlewares: [
        {
          name: "memory-orchestration",
          order: 15,
          before: async (ctx) => ({
            ...ctx,
            diagnostics: {
              ...ctx.diagnostics,
              memorySignals: [...ctx.diagnostics.memorySignals, "memory-added"]
            }
          }),
          after: async (ctx) => {
            if (!ctx.plan) {
              return ctx;
            }

            return {
              ...ctx,
              plan: {
                ...ctx.plan,
                steps: [
                  {
                    id: "memory_step",
                    title: "Apply memory",
                    kind: "memory",
                    status: "completed",
                    dependsOn: []
                  },
                  ...ctx.plan.steps
                ]
              }
            };
          }
        },
        {
          name: "sandbox-orchestration",
          order: 25,
          after: async (ctx) => {
            if (!ctx.plan) {
              return ctx;
            }

            return {
              ...ctx,
              events: [...ctx.events, {
                type: "sandbox_orchestration_blocked",
                message: "Execution blocked by sandbox",
                timestamp: new Date().toISOString()
              }],
              plan: {
                ...ctx.plan,
                status: "blocked",
                steps: ctx.plan.steps.map((step) => step.kind === "execution"
                  ? { ...step, status: "blocked", error: "workspace is read-only" }
                  : step)
              }
            };
          }
        }
      ]
    }).execute(context);

    expect(result.aborted).toBe(false);
    expect(result.context.plan?.steps[0]?.kind).toBe("memory");
    expect(result.context.plan?.steps.find((step) => step.kind === "execution")?.status).toBe("blocked");
    expect(result.context.events.some((event) => event.type === "sandbox_orchestration_blocked")).toBe(true);
  });
});
