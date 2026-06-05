import { describe, expect, it, vi } from "vitest";
import type {
  MemoryBatchWriteResult,
  MemoryDeleteResult,
  MemorySearchResult,
  MemoryStore,
  SyncPullResult,
  SyncPushResult,
  SyncState
} from "@engram/core-memory";
import type { MemoryRecord } from "@engram/shared-types";

import { createGatewayManagedMemoryStore } from "../gateway-memory-runtime.js";

const NOW = "2026-04-18T00:00:00.000Z";

function createRecord(id = "mem_1"): MemoryRecord {
  return {
    id,
    scope: "workspace",
    scopeId: "workspace_main",
    type: "fact",
    content: "Workspace fact",
    tags: [],
    visibility: "model",
    owner: "platform",
    confidence: 0.9,
    freshness: 0.9,
    pinned: false,
    workspaceId: "workspace_main",
    sourceRef: {
      sourceType: "manual",
      sourceId: "test"
    },
    createdAt: NOW,
    updatedAt: NOW
  };
}

function createDelegate(overrides: Partial<MemoryStore> = {}): MemoryStore {
  return {
    upsert: vi.fn().mockResolvedValue({
      recordId: "mem_1",
      status: "created"
    }),
    batchUpsert: vi.fn().mockResolvedValue({
      results: [
        {
          recordId: "mem_1",
          status: "created"
        }
      ]
    } satisfies MemoryBatchWriteResult),
    delete: vi.fn().mockResolvedValue({
      id: "mem_1",
      deleted: true
    } satisfies MemoryDeleteResult),
    search: vi.fn().mockResolvedValue({
      records: [createRecord()],
      total: 1
    } satisfies MemorySearchResult),
    bundle: vi.fn().mockResolvedValue({
      pinnedFacts: ["Workspace fact"],
      relevantDecisions: [],
      workspaceFacts: ["Workspace fact"],
      userPreferences: [],
      openQuestions: [],
      sourceRefs: ["test"],
      generatedAt: NOW
    }),
    sync: {
      push: vi.fn().mockResolvedValue({
        results: [
          {
            externalId: "file.ts",
            status: "created"
          }
        ]
      } satisfies SyncPushResult),
      pull: vi.fn().mockResolvedValue({
        changes: []
      } satisfies SyncPullResult),
      state: vi.fn().mockResolvedValue({
        workspaceId: "workspace_main"
      } satisfies SyncState)
    },
    ...overrides
  };
}

describe("GatewayManagedMemoryStore", () => {
  it("degrades reads to empty results without throwing and records state", async () => {
    const delegate = createDelegate({
      search: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:8100")),
      bundle: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:8100"))
    });
    const memoryStore = createGatewayManagedMemoryStore({
      backend: "memory-graph",
      mode: "external_service",
      now: () => NOW,
      delegate,
      validateOnBoot: true,
      bootHealth: {
        checkedAt: NOW,
        ok: false,
        detail: "connect ECONNREFUSED 127.0.0.1:8100",
        baseUrl: "http://127.0.0.1:8100"
      }
    });

    const searchResult = await memoryStore.search({
      text: "workspace knowledge"
    });
    const bundle = await memoryStore.bundle({
      objective: "Remember workspace knowledge"
    });
    const snapshot = memoryStore.inspect();

    expect(searchResult.records).toEqual([]);
    expect(searchResult.warnings).toEqual([
      "Gateway memory backend degraded during search: connect ECONNREFUSED 127.0.0.1:8100"
    ]);
    expect(bundle.pinnedFacts).toEqual([]);
    expect(bundle.workspaceFacts).toEqual([]);
    expect(snapshot.backend).toBe("memory-graph");
    expect(snapshot.mode).toBe("external_service");
    expect(snapshot.status).toBe("degraded");
    expect(snapshot.available).toBe(false);
    expect(snapshot.boot).toMatchObject({
      validateOnBoot: true,
      checkedAt: NOW,
      ok: false
    });
    expect(snapshot.degradedOperations).toEqual({
      readCount: 2,
      writeCount: 0,
      syncCount: 0
    });
    expect(snapshot.lastError).toMatchObject({
      operation: "bundle",
      at: NOW,
      message: "connect ECONNREFUSED 127.0.0.1:8100"
    });
  });

  it("converts failed writes and sync calls into contract-safe fallback results", async () => {
    const delegate = createDelegate({
      batchUpsert: vi.fn().mockRejectedValue(new Error("memory graph unavailable")),
      sync: {
        push: vi.fn().mockRejectedValue(new Error("sync endpoint unavailable")),
        pull: vi.fn().mockRejectedValue(new Error("sync endpoint unavailable")),
        state: vi.fn().mockRejectedValue(new Error("sync endpoint unavailable"))
      }
    });
    const memoryStore = createGatewayManagedMemoryStore({
      backend: "memory-graph",
      mode: "external_service",
      now: () => NOW,
      delegate,
      validateOnBoot: false
    });

    const batchResult = await memoryStore.batchUpsert([createRecord("mem_1"), createRecord("mem_2")]);
    const pushResult = await memoryStore.sync.push(
      {
        sourceSystem: "engram_platform",
        workspaceId: "workspace_main"
      },
      [
        {
          externalId: "src/file.ts",
          recordType: "workspace_file_change",
          content: "update: src/file.ts"
        }
      ]
    );
    const pullResult = await memoryStore.sync.pull({
      sourceSystem: "engram_platform",
      workspaceId: "workspace_main"
    });
    const stateResult = await memoryStore.sync.state({
      sourceSystem: "engram_platform",
      workspaceId: "workspace_main"
    });
    const snapshot = memoryStore.inspect();

    expect(batchResult.results.map((entry) => entry.status)).toEqual(["rejected", "rejected"]);
    expect(batchResult.results.every((entry) => entry.detail?.includes("batchUpsert"))).toBe(true);
    expect(pushResult.results).toEqual([
      {
        externalId: "src/file.ts",
        status: "rejected",
        detail: "Gateway memory backend degraded during sync.push: sync endpoint unavailable"
      }
    ]);
    expect(pullResult.changes).toEqual([]);
    expect(stateResult.metadata).toMatchObject({
      degraded: true,
      sourceSystem: "engram_platform"
    });
    expect(snapshot.degradedOperations).toEqual({
      readCount: 0,
      writeCount: 1,
      syncCount: 3
    });
    expect(snapshot.status).toBe("degraded");
  });

  it("returns to healthy after the external service starts succeeding again", async () => {
    const delegate = createDelegate();
    const search = vi.fn()
      .mockRejectedValueOnce(new Error("temporary outage"))
      .mockResolvedValue({
        records: [createRecord()],
        total: 1
      } satisfies MemorySearchResult);
    delegate.search = search;

    const memoryStore = createGatewayManagedMemoryStore({
      backend: "memory-graph",
      mode: "external_service",
      now: () => NOW,
      delegate,
      validateOnBoot: false
    });

    const failed = await memoryStore.search({
      text: "workspace knowledge"
    });
    const recovered = await memoryStore.search({
      text: "workspace knowledge"
    });
    const snapshot = memoryStore.inspect();

    expect(failed.records).toEqual([]);
    expect(recovered.records).toHaveLength(1);
    expect(snapshot.status).toBe("healthy");
    expect(snapshot.available).toBe(true);
    expect(snapshot.degradedOperations.readCount).toBe(1);
  });
});
