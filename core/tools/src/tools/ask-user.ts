import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";

export function createAskUserTool(): RegisteredTool {
  return {
    name: "ask_user",
    toolset: "default",
    description: "Interrupt execution to ask the user a question.",
    schema: {
      name: "ask_user",
      description: "Pause and ask the user for a decision, additional info, or confirmation. Use when facing unresolvable blockers.",
      parameters: {
        type: "object",
        properties: {
          question: { type: "string", description: "Question for the user" },
          candidates: {
            type: "array",
            items: { type: "string" },
            description: "Optional quick-select choices"
          }
        },
        required: ["question"]
      },
      required: ["question"]
    },
    capabilities: ["interruptible"],
    requiresApproval: false,
    async handler(args): Promise<ToolExecutionResult> {
      const question = String(args.question ?? "");
      if (!question) {
        return { output: "Error: question is required", exitCode: 1 };
      }

      const candidates = Array.isArray(args.candidates)
        ? (args.candidates as unknown[]).filter((c): c is string => typeof c === "string")
        : undefined;

      let output = `[ASK_USER] ${question}`;
      if (candidates && candidates.length > 0) {
        output += `\nOptions: ${candidates.join(" | ")}`;
      }

      return {
        output,
        exitCode: 0,
        metadata: {
          type: "ask_user",
          question,
          ...(candidates ? { candidates } : {})
        }
      };
    }
  };
}
