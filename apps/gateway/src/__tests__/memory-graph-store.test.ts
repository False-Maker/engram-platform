import { describe, expect, it, vi } from "vitest";
import type {
  MemoryBackend,
  MemoryQuery,
  MemorySearchResult
} from "@engram/core-memory";
import type { MemoryRecord } from "@engram/shared-types";

import { MemoryGraphStore } from "../../../../services/memory-graph/src/store.js";

const NOW = "2026-04-18T00:00:00.000Z";

function createRecord(params: {
  id: string;
  scope: MemoryRecord["scope"];
  scopeId: string;
  type?: MemoryRecord["type"];
  content: string;
}): MemoryRecord {
  return {
    id: params.id,
    scope: params.scope,
    scopeId: params.scopeId,
    type: params.type ?? "fact",
    content: params.content,
    tags: [],
    visibility: "model",
    owner: "platform",
    confidence: 0.9,
    freshness: 0.9,
    pinned: false,
    sourceRef: {
      sourceType: "manual",
      sourceId: params.id
    },
    createdAt: NOW,
    updatedAt: NOW
  };
}

describe("MemoryGraphStore.bundle", () => {
  it("queries each preferred scope independently and respects limitPerScope", async () => {
    const search = vi.fn(async (query: MemoryQuery): Promise<MemorySearchResult> => {
      if (query.scopes?.[0] === "task" && query.scopeIds?.[0] === "task_1") {
        return {
          records: [
            createRecord({
              id: "mem_task_1",
              scope: "task",
              scopeId: "task_1",
              type: "decision",
              content: "Task decision"
            })
          ],
          total: 1
        };
      }

      if (query.scopes?.[0] === "session" && query.scopeIds?.[0] === "session_1") {
        return {
          records: [
            createRecord({
              id: "mem_session_1",
              scope: "session",
              scopeId: "session_1",
              type: "summary",
              content: "Session summary"
            })
          ],
          total: 1
        };
      }

      if (query.scopes?.[0] === "workspace" && query.scopeIds?.[0] === "workspace_main") {
        return {
          records: [
            createRecord({
              id: "mem_workspace_1",
              scope: "workspace",
              scopeId: "workspace_main",
              content: "Workspace fact"
            })
          ],
          total: 1
        };
      }

      if (query.scopes?.[0] === "user" && query.scopeIds?.[0] === "user_1") {
        return {
          records: [
            createRecord({
              id: "mem_user_1",
              scope: "user",
              scopeId: "user_1",
              type: "preference",
              content: "User preference"
            })
          ],
          total: 1
        };
      }

      return {
        records: [],
        total: 0
      };
    });

    const backend: MemoryBackend = {
      upsert: vi.fn(),
      batchUpsert: vi.fn(),
      delete: vi.fn(),
      search,
      sync: {
        push: vi.fn(),
        pull: vi.fn(),
        state: vi.fn()
      }
    } as unknown as MemoryBackend;

    const store = new MemoryGraphStore(backend);
    const bundle = await store.bundle({
      objective: "Should not override per-scope selection",
      taskId: "task_1",
      sessionId: "session_1",
      workspaceId: "workspace_main",
      userId: "user_1",
      preferredScopes: ["task", "session", "workspace", "user"],
      limitPerScope: 1
    });

    expect(search).toHaveBeenCalledTimes(4);
    expect(search).toHaveBeenNthCalledWith(1, {
      scopes: ["task"],
      scopeIds: ["task_1"],
      limit: 1
    });
    expect(search).toHaveBeenNthCalledWith(2, {
      scopes: ["session"],
      scopeIds: ["session_1"],
      limit: 1
    });
    expect(search).toHaveBeenNthCalledWith(3, {
      scopes: ["workspace"],
      scopeIds: ["workspace_main"],
      limit: 1
    });
    expect(search).toHaveBeenNthCalledWith(4, {
      scopes: ["user"],
      scopeIds: ["user_1"],
      limit: 1
    });
    expect(bundle.relevantDecisions).toEqual(["Task decision"]);
    expect(bundle.workspaceFacts).toEqual(["Workspace fact"]);
    expect(bundle.userPreferences).toEqual(["User preference"]);
    expect(bundle.objectiveSummary).toBe("Session summary");
  });
});
