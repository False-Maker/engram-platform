import { describe, expect, it } from "vitest";
import type { TaskState } from "@engram/shared-types";

import {
  applyGatewayTaskControl,
  finalizeGatewayManagedTask,
  finalizeGatewayTask,
  finalizeRecoveredGatewayTask,
  markGatewayTaskCancellationRequested,
  markGatewayTaskDispatchStarted
} from "../task-lifecycle-coordinator.js";

const NOW = "2026-04-17T15:00:00.000Z";

function createTask(overrides: Partial<TaskState> = {}): TaskState {
  return {
    id: "task_1",
    sessionId: "session_1",
    threadId: "thread_1",
    taskType: "coding",
    title: "Test task",
    status: "queued",
    priority: "normal",
    request: {
      id: "task_1",
      sessionId: "session_1",
      threadId: "thread_1",
      priority: "normal",
      instruction: "Do the thing",
      requester: {
        source: "user"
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
    updatedAt: NOW,
    ...overrides
  };
}

function createControl(overrides: Record<string, unknown> = {}) {
  return {
    mode: "async" as const,
    workerId: "gateway_worker_1",
    attempt: 1,
    status: "queued" as const,
    enqueuedAt: NOW,
    ...overrides
  };
}

describe("task lifecycle coordinator", () => {
  it("applies gateway control metadata without disturbing existing metadata", () => {
    const task = createTask({
      metadata: {
        gatewayAsync: {
          dispatchDelayMs: 100
        }
      }
    });

    const next = applyGatewayTaskControl(task, createControl());

    expect(next.metadata?.gatewayAsync).toEqual({
      dispatchDelayMs: 100
    });
    expect(next.metadata?.gatewayControl).toEqual(createControl());
  });

  it("marks dispatch started as running and updates the progress message", () => {
    const task = createTask();
    const next = markGatewayTaskDispatchStarted(task, {
      control: createControl({
        status: "running",
        startedAt: NOW
      }),
      startedAt: NOW,
      message: "Task accepted by the async gateway worker"
    });

    expect(next.status).toBe("running");
    expect(next.updatedAt).toBe(NOW);
    expect(next.progress?.lastMessage).toBe("Task accepted by the async gateway worker");
    expect(next.metadata?.gatewayControl).toMatchObject({
      status: "running",
      startedAt: NOW
    });
  });

  it("marks cancellation requested without forcing terminal task status", () => {
    const task = createTask({
      status: "running"
    });
    const next = markGatewayTaskCancellationRequested(task, {
      control: createControl({
        status: "cancellation_requested",
        cancellationRequestedAt: NOW,
        cancellationReason: "Cancellation requested"
      }),
      now: NOW,
      reason: "Cancellation requested"
    });

    expect(next.status).toBe("running");
    expect(next.progress?.lastMessage).toBe("Cancellation requested");
    expect(next.metadata?.gatewayControl).toMatchObject({
      status: "cancellation_requested",
      cancellationRequestedAt: NOW,
      cancellationReason: "Cancellation requested"
    });
  });

  it("finalizes cancelled tasks with terminal result metadata", () => {
    const task = createTask({
      status: "running"
    });
    const next = finalizeGatewayTask(task, {
      control: createControl({
        status: "cancelled",
        finishedAt: NOW,
        cancellationRequestedAt: NOW
      }),
      status: "cancelled",
      resultStatus: "cancelled",
      summary: "Task cancelled before execution completed.",
      now: NOW,
      nextResultId: "task_result_1",
      error: {
        code: "task_cancelled",
        message: "Task cancelled",
        retryable: true
      }
    });

    expect(next.status).toBe("cancelled");
    expect(next.completedAt).toBe(NOW);
    expect(next.result).toMatchObject({
      id: "task_result_1",
      status: "cancelled",
      summary: "Task cancelled before execution completed."
    });
    expect(next.error).toEqual({
      code: "task_cancelled",
      message: "Task cancelled",
      retryable: true
    });
    expect(next.metadata?.gatewayControl).toMatchObject({
      status: "cancelled",
      finishedAt: NOW
    });
  });

  it("finalizes recovered tasks as failed terminal states with recovery metadata", () => {
    const task = createTask({
      status: "running"
    });
    const next = finalizeRecoveredGatewayTask(task, {
      control: createControl({
        status: "failed",
        finishedAt: NOW,
        recoveredAt: NOW,
        recoveryReason: "gateway_worker_restart"
      }),
      summary: "Async task was left in progress when the gateway worker restarted.",
      now: NOW,
      nextResultId: "task_result_2",
      error: {
        code: "async_task_recovered",
        message: "Async task was left in progress when the gateway worker restarted.",
        retryable: true
      }
    });

    expect(next.status).toBe("failed");
    expect(next.result?.status).toBe("failed");
    expect(next.metadata?.gatewayControl).toMatchObject({
      status: "failed",
      recoveredAt: NOW,
      recoveryReason: "gateway_worker_restart"
    });
  });

  it("adds completedAt when finalizing already-terminal managed tasks", () => {
    const task = createTask({
      status: "completed",
      updatedAt: "2026-04-17T14:59:00.000Z"
    });
    const next = finalizeGatewayManagedTask(task, {
      control: createControl({
        status: "completed",
        finishedAt: NOW
      }),
      finishedAt: NOW
    });

    expect(next.updatedAt).toBe(NOW);
    expect(next.completedAt).toBe(NOW);
    expect(next.metadata?.gatewayControl).toMatchObject({
      status: "completed",
      finishedAt: NOW
    });
  });
});
