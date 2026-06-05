import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import {
  evaluateToolApproval,
  getCurrentToolExecutionContext,
  resolveToolDirectory
} from "../tool-context.js";

export function createCodeRunTool(): RegisteredTool {
  return {
    name: "code_run",
    toolset: "default",
    description: "Execute a shell command with timeout. Returns stdout, stderr, and exit code.",
    schema: {
      name: "code_run",
      description: "Execute a shell command. Prefer Python for complex logic. Supports timeout and working directory.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute" },
          timeout: { type: "number", description: "Timeout in seconds (default 60)" },
          cwd: { type: "string", description: "Working directory" }
        },
        required: ["command"]
      },
      required: ["command"]
    },
    capabilities: ["destructive", "shell"],
    requiresApproval: true,
    checkAvailability() {
      return getCurrentToolExecutionContext()?.command !== undefined;
    },
    async handler(args): Promise<ToolExecutionResult> {
      const command = String(args.command ?? "");
      if (!command) {
        return { output: "Error: command is required", exitCode: 1 };
      }

      const timeoutMs = (typeof args.timeout === "number" ? args.timeout : 60) * 1000;
      const context = getCurrentToolExecutionContext();
      if (!context?.command) {
        return { output: "Error: code_run is unavailable outside an execution context", exitCode: 1 };
      }

      const directoryResult = resolveToolDirectory(
        typeof args.cwd === "string" ? args.cwd : undefined,
        "write"
      );
      if (!directoryResult.ok) {
        return { output: `Error: ${directoryResult.error}`, exitCode: 1 };
      }

      const approval = evaluateToolApproval({
        toolName: "code_run",
        command,
        isDestructive: true
      });
      if (!approval.allowed) {
        return { output: `Error: ${approval.reason ?? "Approval required"}`, exitCode: 1 };
      }

      try {
        const result = await context.command.executeCommand({
          command,
          cwd: directoryResult.path,
          timeoutMs
        });
        return {
          output: result.output,
          exitCode: result.exitCode,
          ...(typeof result.truncated === "boolean" ? { truncated: result.truncated } : {}),
          ...(result.metadata ? { metadata: result.metadata } : {})
        };
      } catch (err: unknown) {
        return {
          output: `Error: ${err instanceof Error ? err.message : String(err)}`,
          exitCode: 1
        };
      }
    }
  };
}
