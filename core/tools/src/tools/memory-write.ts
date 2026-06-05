import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";

export type MemoryWriteContext = {
  write(content: string, scope: string, metadata?: Record<string, string>): Promise<string>;
};

export function createMemoryWriteTool(ctx: MemoryWriteContext): RegisteredTool {
  return {
    name: "memory_write",
    toolset: "default",
    description: "Write a record to the memory store.",
    schema: {
      name: "memory_write",
      description: "Persist information to memory. Use for environment facts, user preferences, learned lessons, or working checkpoints.",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "Content to remember" },
          scope: { type: "string", description: "Memory scope: turn_local | task | session | workspace | user" },
          summary: { type: "string", description: "One-line summary of the memory" }
        },
        required: ["content", "scope"]
      },
      required: ["content", "scope"]
    },
    capabilities: ["filesystem"],
    requiresApproval: false,
    async handler(args): Promise<ToolExecutionResult> {
      const content = String(args.content ?? "");
      const scope = String(args.scope ?? "task");

      if (!content) {
        return { output: "Error: content is required", exitCode: 1 };
      }

      const validScopes = ["turn_local", "task", "session", "workspace", "user"];
      if (!validScopes.includes(scope)) {
        return { output: `Error: scope must be one of: ${validScopes.join(", ")}`, exitCode: 1 };
      }

      try {
        const metadata: Record<string, string> = {};
        if (typeof args.summary === "string") {
          metadata.summary = args.summary;
        }
        const id = await ctx.write(content, scope, metadata);
        return { output: `Memory written (id: ${id}, scope: ${scope})`, exitCode: 0 };
      } catch (err: unknown) {
        return { output: `Error: ${err instanceof Error ? err.message : String(err)}`, exitCode: 1 };
      }
    }
  };
}
