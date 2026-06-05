import type { MemoryGraphCreateRequest } from "@engram/adapter-memory-graph";

import { checkMemoryGraphHealth } from "./health.js";
import { createMemoryGraphStore } from "./store.js";
import { createMemoryGraphTransport } from "./transport.js";
import type {
  MemoryGraphSmokeInput,
  MemoryGraphSmokeResult
} from "./types.js";

export async function runMemoryGraphSmoke(
  input: MemoryGraphSmokeInput
): Promise<MemoryGraphSmokeResult> {
  const health = await checkMemoryGraphHealth(input.config);
  if (!health.ok) {
    return {
      health
    };
  }

  const transport = createMemoryGraphTransport(input.config);
  const createRequest: MemoryGraphCreateRequest = {
    content: input.content
  };
  if (input.metadata) {
    createRequest.metadata = input.metadata;
  }

  const created = await transport.createMemory(createRequest);
  const fetched = await transport.getMemory?.(created.id);

  let queryResult: MemoryGraphSmokeResult["queryResult"];
  if (input.queryText) {
    queryResult = await transport.query({
      question: input.queryText,
      strategy: "hybrid",
      retrieval_mode: "hybrid",
      top_k: 5,
      include_sources: true
    });
  }

  let deleted: boolean | undefined;
  if (input.deleteAfter !== false && transport.deleteMemory) {
    const deleteResult = await transport.deleteMemory(created.id);
    deleted = deleteResult.deleted;
  }

  const result: MemoryGraphSmokeResult = {
    health,
    created
  };

  if (fetched) {
    result.fetched = fetched;
  }

  if (queryResult) {
    result.queryResult = queryResult;
  }

  if (typeof deleted === "boolean") {
    result.deleted = deleted;
  }

  if (input.sync) {
    const store = createMemoryGraphStore(input.config);
    const stateBefore = await store.sync.state(input.sync.source);
    const push = await store.sync.push(input.sync.source, [input.sync.record]);
    const pull = await store.sync.pull(
      input.sync.source,
      input.sync.pullCursor ?? stateBefore.lastChangeCursor
    );
    const stateAfter = await store.sync.state(input.sync.source);

    result.sync = {
      source: input.sync.source,
      stateBefore,
      push,
      pull,
      stateAfter
    };
  }

  return result;
}
