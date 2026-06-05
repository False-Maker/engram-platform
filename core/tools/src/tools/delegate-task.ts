import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { getCurrentToolExecutionContext } from "../tool-context.js";

export function createDelegateTaskTool(): RegisteredTool {
  return {
    name: "delegate_task",
    toolset: "default",
    description: "Delegate a subtask to a subagent for parallel or specialized execution.",
    schema: {
      name: "delegate_task",
      description: "Spawn a subtask handled by a subagent. Use for parallelizable work or tasks requiring different capabilities.",
      parameters: {
        type: "object",
        properties: {
          instruction: { type: "string", description: "What the subtask should accomplish" },
          task_type: { type: "string", description: "Task type hint: coding | research | analysis | conversation" }
        },
        required: ["instruction"]
      },
      required: ["instruction"]
    },
    capabilities: ["interruptible"],
    requiresApproval: false,
    checkAvailability() {
      return getCurrentToolExecutionContext()?.delegate !== undefined;
    },
    async handler(args): Promise<ToolExecutionResult> {
      const instruction = String(args.instruction ?? "");
      if (!instruction) {
        return { output: "Error: instruction is required", exitCode: 1 };
      }

      const taskType = typeof args.task_type === "string" ? args.task_type : undefined;
      const delegate = getCurrentToolExecutionContext()?.delegate;
      if (!delegate) {
        return { output: "Error: delegate_task is unavailable in the current task context", exitCode: 1 };
      }

      try {
        const result = await delegate.submitTask(instruction, taskType);
        return { output: `Subtask created: ${result.taskId}`, exitCode: 0 };
      } catch (err: unknown) {
        return { output: `Error: ${err instanceof Error ? err.message : String(err)}`, exitCode: 1 };
      }
    }
  };
}
