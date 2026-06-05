import type { JsonObject } from "@engram/shared-types";
import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";

export type MemoryToolContext = {
  search(query: string, scope?: string): Promise<Array<{ id: string; content: string; score?: number }>>;
};

export function createMemoryReadTool(ctx: MemoryToolContext): RegisteredTool {
  return {
    name: "memory_read",
    toolset: "default",
    description: "Search memory for relevant records.",
    schema: {
      name: "memory_read",
      description: "Query the memory store for records relevant to a search query. Use to recall past context, decisions, or facts.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query (semantic)" },
          scope: { type: "string", description: "Memory scope filter: turn_local | task | session | workspace | user" }
        },
        required: ["query"]
      },
      required: ["query"]
    },
    capabilities: ["readonly"],
    requiresApproval: false,
    async handler(args): Promise<ToolExecutionResult> {
      const query = String(args.query ?? "");
      if (!query) {
        return { output: "Error: query is required", exitCode: 1 };
      }

      const scope = typeof args.scope === "string" ? args.scope : undefined;
      try {
        const results = await ctx.search(query, scope);
        if (results.length === 0) {
          return { output: "No memory records found.", exitCode: 0 };
        }
        const formatted = results.map((r, i) =>
          `[${i + 1}] (id: ${r.id}${r.score !== undefined ? `, score: ${r.score.toFixed(2)}` : ""})\n${r.content}`
        ).join("\n\n");
        return { output: formatted, exitCode: 0 };
      } catch (err: unknown) {
        return { output: `Error: ${err instanceof Error ? err.message : String(err)}`, exitCode: 1 };
      }
    }
  };
}
