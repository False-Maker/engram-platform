import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { getCurrentToolExecutionContext } from "../tool-context.js";

export function createCronDeleteTool(): RegisteredTool {
  return {
    name: "cron_delete",
    toolset: "default",
    description: "Delete a scheduled cron job by ID.",
    schema: {
      name: "cron_delete",
      description: "Delete a cron job by its ID. Returns success or failure.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "The ID of the cron job to delete",
          },
        },
        required: ["id"],
      },
      required: ["id"],
    },
    capabilities: ["filesystem"],
    requiresApproval: false,
    checkAvailability() {
      return getCurrentToolExecutionContext()?.cron !== undefined;
    },
    async handler(args): Promise<ToolExecutionResult> {
      const id = String(args.id ?? "");
      if (!id) {
        return { output: "Error: id is required", exitCode: 1 };
      }

      const cronContext = getCurrentToolExecutionContext()?.cron;
      if (!cronContext) {
        return {
          output: "Error: cron_delete is unavailable in the current task context",
          exitCode: 1
        };
      }

      try {
        const deleted = cronContext.delete(id);
        if (deleted) {
          return { output: `Cron job deleted (id: ${id})`, exitCode: 0 };
        }
        return { output: `Error: cron job not found (id: ${id})`, exitCode: 1 };
      } catch (err: unknown) {
        return {
          output: `Error: ${err instanceof Error ? err.message : String(err)}`,
          exitCode: 1,
        };
      }
    },
  };
}
