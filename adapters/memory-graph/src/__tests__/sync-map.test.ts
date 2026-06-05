import { describe, expect, it, vi } from "vitest";

import { MemoryGraphBackend } from "../adapter.js";
import { mapSyncPullResult, mapSyncPushResult, mapSyncState, toSyncPayload } from "../sync-map.js";
import type { MemoryGraphTransport } from "../types.js";

describe("memory-graph sync mapping", () => {
  it("fills the compat sync payload with required fields and metadata-derived scope fields", () => {
    const payload = toSyncPayload({
      externalId: "notes/launch.md",
      recordType: "workspace_file_change",
      content: "update: notes/launch.md",
      metadata: {
        scope: "workspace",
        scope_id: "workspace_main",
        visibility: "system",
        owner: "platform",
        session_id: "session_1",
        thread_id: "thread_1",
        task_id: "task_1",
        summary: "Launch notes changed",
        pinned: false
      }
    });

    expect(payload).toMatchObject({
      external_id: "notes/launch.md",
      source_path: "notes/launch.md",
      record_type: "workspace_file_change",
      content: "update: notes/launch.md",
      scope: "workspace",
      scope_id: "workspace_main",
      visibility: "system",
      owner: "platform",
      session_id: "session_1",
      thread_id: "thread_1",
      task_id: "task_1",
      summary: "Launch notes changed",
      pinned: false
    });
    expect(payload.content_checksum).toMatch(/^sha256:/);
    expect(payload.client_mutation_id).toMatch(/^engram:/);
  });

  it("maps compat sync responses from camelCase payloads", () => {
    const push = mapSyncPushResult({
      results: [
        {
          externalId: "notes/launch.md",
          status: "updated",
          memoryId: "memory_1",
          serverVersion: 2,
          detail: "updated"
        }
      ]
    });
    const pull = mapSyncPullResult({
      nextCursor: 4,
      changes: [
        {
          cursor: 4,
          changeType: "updated",
          memoryId: "memory_1",
          externalId: "notes/launch.md",
          serverVersion: 2,
          record: {
            externalId: "notes/launch.md"
          }
        }
      ]
    });
    const state = mapSyncState({
      workspaceId: "workspace_main",
      activeRecords: 3,
      tombstones: 1,
      conflicts: 0,
      lastChangeCursor: 4,
      metadata: {
        sourceSystem: "engram_platform"
      }
    });

    expect(push.results).toEqual([
      {
        externalId: "notes/launch.md",
        status: "updated",
        memoryId: "memory_1",
        serverVersion: 2,
        detail: "updated"
      }
    ]);
    expect(pull).toEqual({
      nextCursor: "4",
      changes: [
        {
          cursor: "4",
          changeType: "updated",
          memoryId: "memory_1",
          externalId: "notes/launch.md",
          serverVersion: 2,
          record: {
            externalId: "notes/launch.md"
          }
        }
      ]
    });
    expect(state).toEqual({
      workspaceId: "workspace_main",
      activeRecords: 3,
      tombstones: 1,
      conflicts: 0,
      lastChangeCursor: "4",
      metadata: {
        sourceSystem: "engram_platform"
      }
    });
  });
});

describe("MemoryGraphBackend.sync", () => {
  function createTransport(): MemoryGraphTransport {
    return {
      createMemory: vi.fn(),
      query: vi.fn(),
      post: vi.fn().mockResolvedValue({
        results: [
          {
            externalId: "notes/launch.md",
            status: "created",
            memoryId: "memory_1",
            serverVersion: 1
          }
        ]
      }),
      get: vi.fn()
        .mockResolvedValueOnce({
          nextCursor: 1,
          changes: [
            {
              cursor: 1,
              changeType: "created",
              memoryId: "memory_1",
              externalId: "notes/launch.md",
              serverVersion: 1
            }
          ]
        })
        .mockResolvedValueOnce({
          workspaceId: "workspace_main",
          activeRecords: 1,
          tombstones: 0,
          conflicts: 0,
          lastChangeCursor: 1
        })
    };
  }

  it("uses the compat sync endpoints with required top-level fields and camelCase query params", async () => {
    const transport = createTransport();
    const backend = new MemoryGraphBackend(transport);

    const push = await backend.sync.push(
      {
        sourceSystem: "engram_platform",
        workspaceId: "workspace_main",
        clientId: "engram-platform.test"
      },
      [
        {
          externalId: "notes/launch.md",
          recordType: "workspace_file_change",
          content: "update: notes/launch.md"
        }
      ]
    );
    const pull = await backend.sync.pull({
      sourceSystem: "engram_platform",
      workspaceId: "workspace_main"
    });
    const state = await backend.sync.state({
      sourceSystem: "engram_platform",
      workspaceId: "workspace_main"
    });

    expect(transport.post).toHaveBeenCalledWith(
      "/api/v1/sync/push",
      expect.objectContaining({
        source_system: "engram_platform",
        workspace_id: "workspace_main",
        client_id: "engram-platform.test"
      })
    );
    expect(transport.get).toHaveBeenNthCalledWith(1, "/api/v1/sync/pull", {
      sourceSystem: "engram_platform",
      workspaceId: "workspace_main",
      cursor: undefined
    });
    expect(transport.get).toHaveBeenNthCalledWith(2, "/api/v1/sync/state", {
      sourceSystem: "engram_platform",
      workspaceId: "workspace_main"
    });
    expect(push.results[0]?.status).toBe("created");
    expect(pull.nextCursor).toBe("1");
    expect(state.workspaceId).toBe("workspace_main");
  });

  it("rejects sync calls that do not provide a workspace boundary", async () => {
    const backend = new MemoryGraphBackend(createTransport());

    await expect(
      backend.sync.push(
        {
          sourceSystem: "engram_platform"
        },
        [
          {
            externalId: "notes/launch.md",
            recordType: "workspace_file_change",
            content: "update: notes/launch.md"
          }
        ]
      )
    ).rejects.toThrow("Memory_graph sync requires source.workspaceId");
  });
});
