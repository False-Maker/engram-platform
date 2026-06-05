import { describe, expect, it } from "vitest";

import { createInMemorySessionStore } from "../session-store-memory.js";

describe("InMemorySessionStore", () => {
  it("stores and filters sessions, tasks, and timeline entries", async () => {
    const store = createInMemorySessionStore();

    await store.upsert({
      id: "session_1",
      threadId: "thread_1",
      source: "gateway",
      memoryScopeOrder: ["session"],
      approvalMode: "inherit",
      createdAt: "2026-04-20T00:00:00.000Z",
      updatedAt: "2026-04-20T00:00:00.000Z"
    });

    await store.attachTaskState({
      id: "task_1",
      sessionId: "session_1",
      taskType: "analysis",
      title: "Analyze",
      status: "completed",
      priority: "normal",
      request: {
        id: "task_1",
        sessionId: "session_1",
        priority: "normal",
        instruction: "Analyze",
        requester: { source: "user" },
        inputArtifactIds: [],
        createdAt: "2026-04-20T00:00:00.000Z"
      },
      routing: {
        taskType: "analysis",
        requiresPlanner: true,
        requiresMemoryRead: false,
        requiresMemoryWrite: false,
        executionTarget: "none",
        orchestrationMode: "planner",
        artifactPolicy: "standard"
      },
      artifactIds: [],
      createdAt: "2026-04-20T00:00:00.000Z",
      updatedAt: "2026-04-20T00:00:00.000Z"
    });

    await store.appendTimeline({
      id: "timeline_1",
      taskId: "task_1",
      sessionId: "session_1",
      eventType: "task_created",
      message: "created",
      createdAt: "2026-04-20T00:00:00.000Z"
    });

    expect((await store.listSessions()).map((item) => item.id)).toEqual(["session_1"]);
    expect((await store.listTasks({ status: "completed" })).map((item) => item.id)).toEqual(["task_1"]);
    expect((await store.listTimeline({ taskId: "task_1" })).map((item) => item.id)).toEqual(["timeline_1"]);
  });
});
