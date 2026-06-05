import { describe, expect, it, vi } from "vitest";
import { MemoryGraphBackend } from "../adapter.js";
import type { MemoryGraphTransport } from "../types.js";

const NOW = "2026-04-17T00:00:00.000Z";

function createTransport(): MemoryGraphTransport {
  return {
    createMemory: vi.fn(),
    query: vi.fn().mockResolvedValue({
      answer: "query answer",
      sources: [
        {
          memory_id: "memory_1",
          content: "workspace knowledge",
          relevance: 0.9,
          scope: "workspace",
          scope_id: "workspace_main",
          record_type: "fact",
          visibility: "model",
          owner: "platform",
          thread_id: "thread_1",
          tags: [],
          confidence: 0.8,
          freshness: 0.7,
          pinned: false,
          timestamp: NOW
        }
      ],
      processing_time_ms: 12
    })
  };
}

describe("MemoryGraphBackend.search", () => {
  it("returns query mapping warnings only when filters still need local fallback", async () => {
    const backend = new MemoryGraphBackend(createTransport());

    const result = await backend.search({
      text: "workspace knowledge",
      scopes: ["workspace"],
      scopeIds: ["workspace_main"],
      types: ["fact"],
      visibility: ["model", "system"],
      threadId: "thread_1",
      cursor: "cursor_1",
      includeExpired: false
    });

    expect(result.warnings).toEqual([
      "当前文本检索仍存在 adapter 本地过滤；服务端 diagnostics 仅覆盖原始候选窗口",
      "multi-value visibility filters 当前仍通过 adapter 本地过滤兑现"
    ]);
    expect(result.records).toHaveLength(1);
    expect(result.total).toBe(1);
  });

  it("omits warnings when the query is fully supported", async () => {
    const backend = new MemoryGraphBackend(createTransport());

    const result = await backend.search({
      text: "workspace knowledge",
      limit: 3
    });

    expect("warnings" in result).toBe(false);
    expect(result.records).toHaveLength(1);
    expect(result.total).toBe(1);
  });

  it("uses service-side list filtering for structured queries when the contract is fully supported", async () => {
    const transport: MemoryGraphTransport = {
      createMemory: vi.fn(),
      query: vi.fn(),
      listMemories: vi.fn().mockResolvedValue({
        memories: [
          {
            id: "memory_workspace_1",
            content: "workspace record 1",
            metadata: {
              scope: "workspace",
              scope_id: "workspace_main",
              record_type: "fact",
              visibility: "model",
              owner: "platform",
              tags: []
            },
            created_at: NOW
          }
        ],
        total: 2,
        limit: 1,
        offset: 0,
        next_cursor: "1"
      })
    };
    const backend = new MemoryGraphBackend(transport);

    const result = await backend.search({
      scopes: ["workspace"],
      scopeIds: ["workspace_main"],
      limit: 1
    });

    expect(transport.query).not.toHaveBeenCalled();
    expect(result.records.map((record) => record.id)).toEqual(["memory_workspace_1"]);
    expect(result.total).toBe(2);
    expect(result.nextCursor).toBe("1");
    expect("warnings" in result).toBe(false);
  });

  it("filters text-query candidates locally when an unsupported filter remains", async () => {
    const transport: MemoryGraphTransport = {
      createMemory: vi.fn(),
      query: vi.fn().mockResolvedValue({
        answer: "query answer",
        sources: [
        {
          memory_id: "memory_workspace_1",
          content: "workspace knowledge",
          relevance: 0.9,
          scope: "workspace",
          scope_id: "workspace_main",
          record_type: "fact",
          visibility: "model",
          owner: "platform",
          tags: [],
          timestamp: NOW
        },
        {
          memory_id: "memory_session_1",
          content: "workspace knowledge",
          relevance: 0.8,
          scope: "session",
          scope_id: "session_1",
          record_type: "fact",
          visibility: "model",
          owner: "platform",
          tags: [],
          timestamp: NOW
        }
      ],
      processing_time_ms: 10
      })
    };
    const backend = new MemoryGraphBackend(transport);

    const result = await backend.search({
      text: "workspace knowledge",
      scopes: ["workspace"],
      scopeIds: ["workspace_main"],
      visibility: ["model", "system"],
      limit: 1
    });

    expect(transport.query).toHaveBeenCalledTimes(1);
    expect(result.records.map((record) => record.id)).toEqual(["memory_workspace_1"]);
    expect(result.total).toBe(1);
    expect(result.warnings).toEqual([
      "当前文本检索仍存在 adapter 本地过滤；服务端 diagnostics 仅覆盖原始候选窗口",
      "multi-value visibility filters 当前仍通过 adapter 本地过滤兑现"
    ]);
  });

  it("exhausts paginated list fallback results without truncating unsupported-filter scans", async () => {
    const transport: MemoryGraphTransport = {
      createMemory: vi.fn(),
      query: vi.fn(),
      listMemories: vi.fn()
        .mockResolvedValueOnce({
          memories: [
            {
              id: "memory_workspace_1",
              content: "workspace record 1",
              metadata: {
                scope: "workspace",
                scope_id: "workspace_main",
                record_type: "fact",
                visibility: "model",
                owner: "platform",
                tags: []
              },
              created_at: NOW
            }
          ],
          total: 3,
          limit: 1,
          offset: 0,
          next_cursor: "1"
        })
        .mockResolvedValueOnce({
          memories: [
            {
              id: "memory_workspace_2",
              content: "workspace record 2",
              metadata: {
                scope: "workspace",
                scope_id: "workspace_main",
                record_type: "fact",
                visibility: "model",
                owner: "platform",
                tags: []
              },
              created_at: NOW
            }
          ],
          total: 3,
          limit: 1,
          offset: 1,
          next_cursor: "2"
        })
        .mockResolvedValueOnce({
          memories: [
            {
              id: "memory_workspace_3",
              content: "workspace record 3",
              metadata: {
                scope: "workspace",
                scope_id: "workspace_main",
                record_type: "fact",
                visibility: "model",
                owner: "platform",
                tags: []
              },
              created_at: NOW
            }
          ],
          total: 3,
          limit: 1,
          offset: 2
        })
    };
    const backend = new MemoryGraphBackend(transport);

    const result = await backend.search({
      scopes: ["workspace"],
      scopeIds: ["workspace_main"],
      visibility: ["model", "system"]
    });

    expect(transport.listMemories).toHaveBeenCalledTimes(3);
    expect(result.records.map((record) => record.id)).toEqual([
      "memory_workspace_1",
      "memory_workspace_2",
      "memory_workspace_3"
    ]);
    expect(result.total).toBe(3);
    expect(result.warnings).toEqual([
      "multi-value visibility filters 当前仍通过 adapter 本地过滤兑现"
    ]);
  });
});
