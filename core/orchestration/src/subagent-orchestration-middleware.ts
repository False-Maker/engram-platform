import type { JsonObject } from "@engram/shared-types";

import type {
  OrchestrationSubagentRequest
} from "./orchestration-domain.js";
import type { MiddlewareContext, OrchestrationMiddleware } from "./middleware-pipeline.js";

function inferPurpose(title: string): OrchestrationSubagentRequest["purpose"] {
  const normalized = title.toLowerCase();
  if (normalized.includes("research") || normalized.includes("investigate") || normalized.includes("trace")) {
    return "research";
  }
  if (normalized.includes("memory") || normalized.includes("recall")) {
    return "memory_job";
  }
  if (normalized.includes("implement") || normalized.includes("patch") || normalized.includes("write") || normalized.includes("fix")) {
    return "coding";
  }
  return "analysis";
}

export class SubagentOrchestrationMiddleware implements OrchestrationMiddleware {
  readonly name = "subagent-orchestration";
  readonly order = 35;

  async after(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    if (!ctx.plan || !ctx.decision.subagents.enabled) {
      return ctx;
    }

    const subagentRequests = ctx.plan.steps
      .filter((step) => step.kind === "subtask")
      .map<OrchestrationSubagentRequest>((step) => {
        const metadata: JsonObject = {
          planId: ctx.plan!.id,
          taskId: ctx.task.id,
          stepTitle: step.title
        };
        if (step.summary) {
          metadata.stepSummary = step.summary;
        }
        return {
          stepId: step.id,
          title: step.title,
          purpose: inferPurpose(step.title),
          mode: ctx.plan!.steps.filter((candidate) => candidate.kind === "subtask").length > 1 ? "parallel" : "serial",
          reason: step.summary ?? "planner marked this step as a delegated subtask",
          ...(step.executionTarget ? { executionTarget: step.executionTarget } : {}),
          metadata
        };
      });

    if (subagentRequests.length === 0) {
      return ctx;
    }

    return {
      ...ctx,
      subagentRequests,
      events: [
        ...ctx.events,
        {
          type: "subagent_requests_prepared",
          message: `Prepared ${subagentRequests.length} subagent orchestration request(s).`,
          timestamp: new Date().toISOString()
        }
      ]
    };
  }
}
