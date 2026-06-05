import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { getCurrentToolExecutionContext } from "../tool-context.js";

export function createCronListTool(): RegisteredTool {
  return {
    name: "cron_list",
    toolset: "default",
    description: "List all scheduled cron jobs.",
    schema: {
      name: "cron_list",
      description: "List all cron jobs with their schedule, instruction, and status.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
      required: [],
    },
    capabilities: ["readonly"],
    requiresApproval: false,
    checkAvailability() {
      return getCurrentToolExecutionContext()?.cron !== undefined;
    },
    async handler(): Promise<ToolExecutionResult> {
      try {
        const cronContext = getCurrentToolExecutionContext()?.cron;
        if (!cronContext) {
          return {
            output: "Error: cron_list is unavailable in the current task context",
            exitCode: 1
          };
        }

        const jobs = cronContext.list();
        if (jobs.length === 0) {
          return { output: "No cron jobs found.", exitCode: 0 };
        }

        const lines = jobs.map((j, i) => {
          const parts = [
            `[${i + 1}] id: ${j.id}`,
            `  cron: ${j.cron}`,
            `  instruction: ${j.instruction}`,
            `  enabled: ${String(j.enabled)}`,
          ];
          if (j.taskType !== undefined) {
            parts.push(`  taskType: ${j.taskType}`);
          }
          if (j.lastRunAt !== undefined) {
            parts.push(`  lastRunAt: ${j.lastRunAt}`);
          }
          if (j.nextRunAt !== undefined) {
            parts.push(`  nextRunAt: ${j.nextRunAt}`);
          }
          parts.push(`  createdAt: ${j.createdAt}`);
          return parts.join("\n");
        });

        return { output: lines.join("\n\n"), exitCode: 0 };
      } catch (err: unknown) {
        return {
          output: `Error: ${err instanceof Error ? err.message : String(err)}`,
          exitCode: 1,
        };
      }
    },
  };
}
