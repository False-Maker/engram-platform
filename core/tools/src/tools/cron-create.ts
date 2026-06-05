import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { getCurrentToolExecutionContext } from "../tool-context.js";

export function createCronCreateTool(): RegisteredTool {
  return {
    name: "cron_create",
    toolset: "default",
    description: "Create a scheduled cron job.",
    schema: {
      name: "cron_create",
      description:
        "Create a new timed cron job. When it fires, it submits a TaskRequest with the given instruction. " +
        "Uses standard cron expressions (minute hour dom month dow). " +
        "Supports: * (any), N (exact), N-M (range), */N (step), comma-separated lists. " +
        "V1 matches minute and hour fields only.",
      parameters: {
        type: "object",
        properties: {
          cron: {
            type: "string",
            description:
              'Cron expression, e.g. "*/5 * * * *" (every 5 min), "0 9 * * *" (daily 9am)',
          },
          instruction: {
            type: "string",
            description: "The task instruction to execute when the job fires",
          },
          task_type: {
            type: "string",
            description: "Optional task type label for the submitted TaskRequest",
          },
        },
        required: ["cron", "instruction"],
      },
      required: ["cron", "instruction"],
    },
    capabilities: ["filesystem"],
    requiresApproval: false,
    checkAvailability() {
      return getCurrentToolExecutionContext()?.cron !== undefined;
    },
    async handler(args): Promise<ToolExecutionResult> {
      const cron = String(args.cron ?? "");
      const instruction = String(args.instruction ?? "");

      if (!cron) {
        return { output: "Error: cron expression is required", exitCode: 1 };
      }
      if (!instruction) {
        return { output: "Error: instruction is required", exitCode: 1 };
      }

      const cronContext = getCurrentToolExecutionContext()?.cron;
      if (!cronContext) {
        return {
          output: "Error: cron_create is unavailable in the current task context",
          exitCode: 1
        };
      }

      try {
        const params: {
          cron: string;
          instruction: string;
          taskType?: string;
          enabled?: boolean;
        } = { cron, instruction };

        if (typeof args.task_type === "string" && args.task_type) {
          params.taskType = args.task_type;
        }

        const job = cronContext.create(params);
        return {
          output:
            `Cron job created (id: ${job.id})\n` +
            `  cron: ${job.cron}\n` +
            `  instruction: ${job.instruction}\n` +
            `  enabled: ${String(job.enabled)}`,
          exitCode: 0,
        };
      } catch (err: unknown) {
        return {
          output: `Error: ${err instanceof Error ? err.message : String(err)}`,
          exitCode: 1,
        };
      }
    },
  };
}
